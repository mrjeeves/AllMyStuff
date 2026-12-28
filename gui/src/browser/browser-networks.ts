import { ordinaryMesh } from "./browser-visible";
import {
  browserMeshConfig, browserMeshKey, forgetBrowserPeer, joinBrowserMesh, loadBrowserRoster, mergeBrowserRoster,
  rememberBrowserPeers, type BrowserDevice, type BrowserIdentity, type BrowserIdentityInfo,
  type BrowserMeshAddress, type BrowserMeshSession,
} from "./index.mjs";
import { ownershipChannel, type ClaimSource, type ClaimTarget } from "./browser-claims";
import type { Capability, NetworkConfigFull } from "../types";

export function meshAddress(config: NetworkConfigFull, previous?: BrowserMeshAddress): BrowserMeshAddress {
  const relays = [...new Set((config.signaling?.servers ?? []).map(url =>
    browserMeshConfig(config.network_id, url).relay))];
  if (!relays.length) throw new Error("This mesh needs a WebSocket venue the browser can reach.");
  return {
    mesh: config.network_id,
    label: config.label ?? previous?.label,
    // The original relay is part of legacy storage keys. Never move a roster
    // just because its venue assignment changed.
    relay: previous?.relay ?? relays[0], relays,
    publicFallback: config.signaling?.public_fallback,
    denylist: config.signaling?.denylist,
    iceServers: [
      ...(config.stun_servers ?? []).map(server => ({ urls: [...server.urls] })),
      ...(config.turn_servers ?? []).map(server => ({
        urls: [...server.urls], username: server.username ?? undefined, credential: server.credential ?? undefined,
      })),
    ],
  };
}

type Link = {
  config: BrowserMeshAddress;
  session?: BrowserMeshSession;
  peers: BrowserDevice[];
  connected: boolean;
  ready?: boolean;
  retry?: ReturnType<typeof setTimeout>;
  release?: () => void;
  done?: Promise<void>;
};

// One device may be reachable on several meshes or at several venues. A
// signaling failure retires only that link, never a sibling's roster/routes.
export function createBrowserNetworks(options: {
  identity(): BrowserIdentity & BrowserIdentityInfo & { capabilities: Capability[] };
  active(address: BrowserMeshAddress): boolean;
  changed(): void;
  latency(peer: string, ms: number): void;
  receive(peer: string, channel: string, payload: unknown, reply: (message: unknown) => boolean, source: ClaimSource, link: BrowserMeshSession): void;
  error(reason: unknown): void;
  retry(reason: string): void;
  readinessChanged(): void;
}) {
  const links = new Map<string, Link>();
  // An ordinary public offer covers all joined meshes. Setup targets just one.
  let fleet: Pick<BrowserIdentity, "owner" | "fleetId" | "fleetName"> = {};
  let home:string | undefined;
  let chatFleet:BrowserIdentity["chatFleet"];
  const publicProfile = (id:string) => ({...fleet, chatFleet:ordinaryMesh(id,home)?chatFleet:undefined});
  let claimScope: boolean | string = false;
  const advertised = (config: BrowserMeshAddress) => claimScope === true || claimScope === browserMeshKey(config);
  const rosters = new Map<string, Map<string, BrowserDevice>>();

  async function load(config: BrowserMeshAddress) {
    const id = browserMeshKey(config);
    if (!rosters.has(id)) rosters.set(id, new Map((await loadBrowserRoster(config)).map(peer => [peer.id, peer])));
  }

  function start(config: BrowserMeshAddress) {
    const id = browserMeshKey(config);
    const existing = links.get(id);
    if (existing) {
      existing.config = config;
      existing.session?.setVenues(config);
      return;
    }
    const device = options.identity();
    const link: Link = { config, peers: [], connected: false };
    links.set(id, link);
    const current = () => links.get(id) === link;
    // Only initialization failures (for example an unavailable WASM
    // module) rebuild the session. The venue owns signaling backoff.
    let delay = 2000;
    let warned = false;
    function dial() {
      if (!current()) return;
      const address = { ...link.config, iceServers: link.config.iceServers ?? [] };
      link.session = joinBrowserMesh(address, { ...options.identity(), ...publicProfile(config.mesh), claimable: advertised(config) }, {
        onReady(ready) {
          if (!current() || link.ready === ready) return;
          link.ready = ready;
          options.readinessChanged();
        },
        onRetry(detail) {
          if (!current()) return;
          link.connected = false;
          if (!warned) options.retry(config.mesh + ": " + detail + " Retrying…");
          warned = true;
          options.changed();
        },
        onStatus(phase, detail) {
          if (!current()) return;
          link.connected = phase === "joined";
          if (link.connected) { delay = 2000; warned = false; }
          if (phase === "idle") {
            link.peers = [];
            link.session = undefined;
            if (delay === 2000) options.retry(config.mesh + ": " + detail + " Retrying…");
            link.retry = setTimeout(dial, delay);
            delay = Math.min(30000, delay * 2);
          }
          options.changed();
        },
        onLatency: options.latency,
        onDevices(peers) {
          if (!current()) return;
          link.peers = peers;
          if (peers.length) warned = false;
          const changes = mergeBrowserRoster(rosters.get(browserMeshKey(config))!, peers);
          if (changes.length) void rememberBrowserPeers(config, changes).catch(options.error);
          options.changed();
        },
        onChannel(peer, channel, payload) {
          if (current()) {
            const session = link.session;
            if (session) options.receive(peer, channel, payload, message => session.sendChannel(peer, ownershipChannel, message),
              { meshKey: browserMeshKey(config) }, session);
          }
        },
      });
    }
    const run = async () => {
      if (!current()) return;
      const lifetime = new Promise<void>(resolve => { link.release = resolve; });
      dial();
      await lifetime;
    };
    const lockName = JSON.stringify(["ams", device.id, config.mesh, config.relay]);
    link.done = (navigator.locks ? navigator.locks.request(lockName, { ifAvailable: true }, async lock => {
      if (!lock) throw new Error("This mesh is open in another tab.");
      await run();
    }) : run()).then(() => undefined).catch(error => {
      if (!current()) return;
      links.delete(id);
      options.error(error);
      options.changed();
    });
  }

  async function stop(id?: string) {
    const pending = [];
    for (const [key, link] of links) {
      if (id && browserMeshKey(link.config) !== id) continue;
      links.delete(key);
      clearTimeout(link.retry);
      link.session?.close();
      link.release?.();
      pending.push(link.done);
    }
    options.changed();
    await Promise.all(pending);
  }

  return {
    load, stop,
    chatLinks: () => [...links.values()],
    setFleetProfile({chatFleet:proof,...profile}:typeof fleet & Pick<BrowserIdentity,"chatFleet">, network?:string) {
      fleet = profile;
      home = network;
      chatFleet = proof;
      for (const link of links.values()) link.session?.setProfile(publicProfile(link.config.mesh));
    },
    offerClaim(scope: boolean | string) {
      if (scope === claimScope) return;
      claimScope = scope;
      for (const link of links.values()) link.session?.setProfile({ claimable: advertised(link.config) });
    },
    async removePeer(config: BrowserMeshAddress, peer: string) {
      await forgetBrowserPeer(config, peer);
      rosters.get(browserMeshKey(config))?.delete(peer);
      options.changed();
    },
    forget(id: string) { rosters.delete(id); },
    roster(id: string) { return [...(rosters.get(id)?.values() ?? [])]; },
    joined(id: string) { return [...links.values()].some(link => browserMeshKey(link.config) === id && link.connected); },
    online(id: string) {
      return [...links.values()].filter(link => browserMeshKey(link.config) === id).flatMap(link => link.peers);
    },
    // Send on the link that advertised the offer, never a stored profile or
    // a different mesh on which that device also happens to be reachable.
    claimTarget(peer: string): ClaimTarget | undefined {
      for (const link of links.values()) {
        const device = link.peers.find(item => item.id === peer);
        const session = link.session;
        if (session && device?.app && !device.owner &&
            (device.presence as { claimable?: boolean } | undefined)?.claimable === true) {
          return { local: false, peer, label: device.name || peer.slice(0, 12),
            send: message => session.sendChannel(peer, ownershipChannel, message) };
        }
      }
      return undefined;
    },
    reconnectPeer(peer:string, network?:string) {
      let restarted = false;
      for (const link of links.values()) {
        if (network && browserMeshKey(link.config) !== network && link.config.mesh !== network) continue;
        if (link.session?.reconnectPeer(peer)) restarted = true;
      }
      return restarted;
    },
    probe(peer: string) {
      for (const link of links.values()) {
        if (link.session && link.peers.some(item => item.id === peer)) return link.session.probe(peer);
      }
      return Promise.reject(new Error("Device offline"));
    },
    rename(name: string) { for (const link of links.values()) link.session?.rename(name); },
    mediaSession(peer: string) {
      for (const link of links.values()) if (link.session?.hasPeer(peer)) return link.session;
      return undefined;
    },
    send(peer: string, channel: string, payload: unknown) {
      for (const link of links.values()) if (link.session?.sendChannel(peer, channel, payload)) return true;
      return false;
    },
    async open(config: BrowserMeshAddress) {
      await load(config);
      const relays = [...new Set(config.relays ?? [config.relay])]
        .map(url => browserMeshConfig(config.mesh, url).relay)
        .filter(relay => options.active({ ...config, relay }));
      if (!relays.length) return stop(browserMeshKey(config));
      const iceServers = config.iceServers ?? browserMeshConfig(config.mesh, relays[0]).iceServers;
      start({ ...config, relays, iceServers });
    },
  };
}
