import { loadBrowserCore } from "./browser-presence";
import {
  MYOWNMESH_SIGNALING, MYOWNMESH_STUN, MYOWNMESH_TURN_URL, MYOWNMESH_TURN_USER, MYOWNMESH_TURN_PASS,
} from "../tauri";
import { createBrowserPeer } from "./browser-peer.mjs";
import { LOCAL_CLAIM_NETWORK_ID } from "../types";
import { openLocalDiscovery } from "./browser-local.mjs";
import { watchBrowserAppearance } from "./browser-presence";
import { openBrowserVenue } from "./browser-venue.mjs";

const defaultVenue = MYOWNMESH_SIGNALING;
// The same shared ICE services used by the AMS desktop app's standard venue.
const defaultIceServers = [
  { urls: MYOWNMESH_STUN },
  { urls: MYOWNMESH_TURN_URL, username: MYOWNMESH_TURN_USER, credential: MYOWNMESH_TURN_PASS },
];
const maxPeers = 12;
// A single browser device can reach one peer over several meshes. Changing
// mesh or reconnecting a venue must not look like restarting the app.
const boot = crypto.getRandomValues(new Uint32Array(1))[0] || 1;

export function browserMeshConfig(name, venue) {
  const mesh = name.trim().toLowerCase();
  if (mesh === LOCAL_CLAIM_NETWORK_ID) throw new Error("Local discovery is available in the desktop app. Use a QR code or Connect Number to pair this browser.");
  if (!/^[a-z0-9_-]{3,64}$/.test(mesh)) {
    throw new Error("Use 3 to 64 letters, numbers, hyphens, or underscores for the mesh name.");
  }

  let relay;
  try { relay = new URL(venue.trim() || defaultVenue); }
  catch { throw new Error("Enter a valid venue WebSocket URL."); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(relay.hostname);
  if ((relay.protocol !== "wss:" && !(local && relay.protocol === "ws:")) ||
      relay.username || relay.password || relay.search || relay.hash) {
    throw new Error("Use a wss:// venue URL. Local test venues can use ws://.");
  }
  const iceServers = relay.href === defaultVenue + "/" ? defaultIceServers : [];
  return { mesh, relay: relay.href, iceServers };
}

export function joinBrowserMesh(config, identity, { onStatus, onDevices, onLatency, onChannel, onMeshFrame, onRetry, onReady }, { targetPeer, mode, allowPeer, denial, local, directPeers } = {}) {
  const controller = new AbortController();
  const peers = new Map();
  const devices = new Map();
  const cooldowns = new Map();
  let updateVenues;
  const profile = { ...identity };
  watchBrowserAppearance(profile.displayId, () => {
    for (const peer of peers.values()) peer.publishPresence();
  }, controller.signal);
  let core;
  let venue;
  let joined = false;
  let announces;
  let reannounce;

  function close(message = "Disconnected") {
    if (controller.signal.aborted) return;
    controller.abort();
    clearInterval(announces);
    clearTimeout(reannounce);
    for (const peer of peers.values()) peer.close(true);
    onReady?.(false);
    onStatus("idle", message);
    onDevices([]);
  }

  function onMessage(message) {
    const id = message.from;
    if (mode === "announce" || (mode === "answer" && message.kind === "announce")) return;
    if ((targetPeer && id !== targetPeer) || (allowPeer && !allowPeer(id))) return;
    const cooldown = cooldowns.get(id);
    if (cooldown && message.kind === "announce" && performance.now() < cooldown.until) return;
    let peer = peers.get(id);
    if (peer?.supersededBy(message)) {
      peer.close(true);
      peer = undefined;
    }
    if (!peer) {
      if (peers.size >= maxPeers || !["announce", "offer", "candidate"].includes(message.kind)) return;
      try {
        peer = createBrowserPeer({
          core,
          mesh: config.mesh, identity: profile, boot, peerId: id, iceServers: config.iceServers,
          initiate: Boolean(targetPeer || directPeers?.includes(id)), governance: !!onMeshFrame, denial,
          direct: (kind, fields) => venue.direct(id, kind, fields),
          onLatency,
          onDevice: device => {
            if (controller.signal.aborted) return;
            cooldowns.delete(id);
            devices.set(id, device);
            onDevices(Array.from(devices.values()));
          },
          onChannel,
          onMeshFrame,
          onClose: ({ unanswered }) => {
            if (peers.get(id) !== peer) return;
            peers.delete(id);
            if (unanswered && !controller.signal.aborted) {
              const attempt = cooldowns.get(id)?.attempt ?? 0;
              cooldowns.delete(id);
              if (cooldowns.size >= 128) cooldowns.delete(cooldowns.keys().next().value);
              cooldowns.set(id, { attempt: attempt + 1, until: performance.now() + core.mesh_unanswered_delay_ms(attempt) });
            }
            if (!devices.delete(id)) return;
            onDevices(Array.from(devices.values()));
            if (onMeshFrame && !controller.signal.aborted && (!allowPeer || allowPeer(id)) && !reannounce) {
              reannounce = setTimeout(() => {
                reannounce = undefined;
                void venue?.announce();
              }, 2000);
            }
          },
        });
      } catch { return; }
      peers.set(id, peer);
    }
    peer.handle(message);
  }

  function dialRoster() {
    for (const from of directPeers) if (!peers.has(from)) onMessage({kind: "announce", from});
  }

  function admitted(announce) {
    onReady?.(true);
    if (!joined) {
      joined = true;
      onStatus("joined", "Joined " + config.mesh);
      if (controller.signal.aborted) return;
    }
    // Silent networks dial only the approved roster. A targeted support
    // dial listens for the customer without advertising itself.
    if (directPeers) {
      dialRoster();
      if (directPeers.length) announces ??= setInterval(dialRoster, 30_000);
    } else if (!targetPeer) {
      if (announce) announce();
      else void venue.announce();
      announces ??= setInterval(() => void venue.announce(), 30_000);
    }
  }

  onStatus("connecting", "Opening the venue…");
  loadBrowserCore().then(bindings => {
    core = bindings;
    if (controller.signal.aborted) return;
    if (local) return openLocalDiscovery({
      identity, signal: controller.signal, onMessage, onAdmitted: admitted,
      onRetry(detail) {
        joined = false;
        clearInterval(announces);
        announces = undefined;
        onRetry?.(detail);
      },
    });
    return openBrowserVenue({
      ...config, deviceId: identity.id, signal: controller.signal, onMessage, onClose: close,
      discoveryOnly: mode === "announce",
      onConfigure(fn) {
        updateVenues = fn;
        fn(config);
      },
      hasPeers: () => devices.size > 0,
      onAdmitted: admitted,
      onRecheck: () => onReady?.(false),
      onRetry: onRetry && (detail => {
        onReady?.(false);
        joined = false;
        clearInterval(announces);
        announces = undefined;
        onRetry(detail);
      }),
    });
  }).then(connection => {
    if (!connection || controller.signal.aborted) return;
    venue = connection;
    if (local) admitted();
  }).catch(error => close(error.message));

  return {
    close,
    setVenues(next) {
      if (controller.signal.aborted || next.mesh !== config.mesh) return;
      config = next;
      updateVenues?.(next);
    },
    rename(name) {
      if (controller.signal.aborted || name === profile.name) return;
      profile.name = name;
      for (const peer of peers.values()) peer.publishPresence();
    },
    setProfile(update) {
      // Fleet snapshots also change for peer activity. Only an actual
      // change to our own public fields warrants another presence frame.
      if (controller.signal.aborted || Object.keys(update).every(key => profile[key] === update[key])) return;
      Object.assign(profile, update);
      for (const peer of peers.values()) peer.publishPresence();
    },
    prunePeers(predicate) {
      for (const [id, peer] of peers) {
        if (!predicate(id)) peer.close(true);
      }
    },
    sendMeshFrame(id, frame) {
      return peers.get(id)?.sendMeshFrame(frame) ?? false;
    },
    publishPresence(peer, capabilities) {
      peers.get(peer)?.publishPresence(capabilities);
    },
    hasPeer(peer) {
      return !controller.signal.aborted && devices.has(peer);
    },
    isBrowser(peer) {
      return devices.get(peer)?.runtime === "browser";
    },
    callSender(peer, kind) {
      return peers.get(peer)?.callSender(kind);
    },
    receiver(peer, kind, callLane) {
      return peers.get(peer.split("-")[0])?.receiver(kind, callLane);
    },
    canSendMedia(peer) {
      return peers.get(peer)?.canSendMedia() ?? false;
    },
    sendChannel(peer, name, payload) {
      return peers.get(peer.split("-")[0])?.sendChannel(name, payload) ?? false;
    },
    reconnectPeer(id) {
      cooldowns.delete(id);
      const peer = peers.get(id);
      if (!peer || !venue || controller.signal.aborted) return false;
      peer.close(true);
      if (directPeers) {
        if (directPeers.includes(id)) onMessage({kind: "announce", from: id});
      } else void venue.announce();
      return true;
    },
    probe(id) {
      return peers.get(id)?.ping() ?? Promise.reject(new Error("The device is offline."));
    },
  };
}
