import { setBrowserAppearance } from "./browser-presence";
import type { BrowserDevice, BrowserIdentity, BrowserIdentityInfo, BrowserMeshSession } from "./index.mjs";
import { browserMeshConfig, joinBrowserMesh } from "./index.mjs";
import {
  MYOWNMESH_SIGNALING,
  type ConnectionRequest,
  type DeviceRequest, type ContactFile,
  type ConnectionState,
  type sharingConnection,
} from "../tauri";
import type { Grant, OwnedRoster, Share } from "../types";
import type { RouteModule } from "./browser-route-transport";
import { discoverNumber, type SupportProtocol } from "./browser-support";
import { incomingShares } from "./browser-incoming";
import { browserFleetSharing } from "./browser-fleet-sharing";
import { browserDeviceStyles } from "./browser-device-styles";
import type { DeviceStyles } from "../device-map";
import { meshChat, type ChatLink } from "./browser-visible";
import { createChat, nonce, type ChatBook } from "./browser-chat";
import { directPrivacy, endpoint, token, type Side, type Link } from "./direct-privacy";

// The same introduction as desktop Sharing. A number locates a device.
// Only a confirmed pair or a signed fleet manager can install a link.
export const directChannel = "allmystuff/direct/v1";
type Pending = ConnectionRequest & {
  intent?: DeviceRequest["preview"]["intent"];
  peer: string;
  local?: Side;
  accepted?: string;
  reply: (message: unknown) => boolean;
  intro?: BrowserMeshSession;
  timer?: ReturnType<typeof setTimeout>;
  dialTimer?: ReturnType<typeof setTimeout>;
};
type Frame = {
  queued?: boolean;
  code?: string;
  expires?: number;
  token?: string;
  type?: string;
  id?: string;
  link?: Link;
  ticket?: string;
  side?: Side;
  eligible?: string[];
  count?: number;
  fleet?: boolean;
  name?: string;
  device?: string;
};
type Connection = {
  link: Link;
  session: BrowserMeshSession;
  peers: BrowserDevice[];
  retry?: ReturnType<typeof setTimeout>;
  intro?: BrowserMeshSession;
  retryIntro?: ReturnType<typeof setTimeout>;
};
const clean = (s: unknown) =>
  typeof s === "string"
    ? [
        ...s
          .slice(0, 384)
          .trim()
          .replace(/[\x00-\x1F\x7F]/g, ""),
      ]
        .slice(0, 96)
        .join("")
    : "";
const has = (side: Side, id: string) => side.devices.some((d) => d.key === id);
function valid(s?: Side): s is Side {
  return (
    !!s &&
    typeof s.key === "string" &&
    /^[\da-f]{64}$/i.test(s.key) &&
    Number.isSafeInteger(s.revision) &&
    s.revision >= 0 &&
    typeof s.fleet === "boolean" &&
    typeof s.name === "string" &&
    s.name.length <= 384 &&
    Array.isArray(s.devices) &&
    s.devices.length > 0 &&
    s.devices.length <= (s.fleet ? 128 : 1) &&
    s.devices.every(
      (d) =>
        d &&
        typeof d.key === "string" &&
        /^[a-z2-7]{52}$/.test(d.key) &&
        typeof d.label === "string" &&
        d.label.length <= 384,
    ) &&
    new Set(s.devices.map((d) => d.key)).size === s.devices.length &&
    s.devices[0].key === s.anchor
  );
}
function sameRoster(a: Side, b: Side) {
  return (
    a.anchor === b.anchor &&
    a.key === b.key &&
    a.fleet === b.fleet &&
    a.name === b.name &&
    a.devices.length === b.devices.length &&
    a.devices.every((d, i) => d.key === b.devices[i].key && d.label === b.devices[i].label)
  );
}
function same(a: Side, b: Side) {
  return sameRoster(a, b) && a.devices.every(({art}, i) => {
    const other = b.devices[i].art;
    return art?.icon === other?.icon && art?.color === other?.color && art?.trim === other?.trim;
  });
}
const seconds = () => Math.floor(Date.now() / 1000);

export function connectChat(
  identity: BrowserIdentity & BrowserIdentityInfo,
  core: RouteModule,
  protocol: SupportProtocol,
  events: {
    canJoin(): boolean;
    reviewingPhone(): boolean;
    approveJoin(peer: string): string;
    cancelJoin(): void;
    claimApproved(peer: string, code: string): Promise<void>;
    meshes: () => ChatLink[];
    attestChat: (author:string,signature:string) => string | undefined;
    latency: (peer: string, ms: number) => void;
    grants: () => Record<string,Share>;
    fromLink: (id:string, peer:string, name:string, grants:Grant[]) => void;
    changed: () => void;
    styles: (styles: DeviceStyles | null) => void;
    state: (value: ConnectionState, peers: BrowserDevice[]) => void;
    inventory: (value: ConnectionState) => void;
    fleet: (peer: string, channel: string, data: unknown) => boolean;
    receive: (peer: string, channel: string, payload: unknown, link: BrowserMeshSession) => void;
    report: (error: unknown) => void;
  },
) {
  const me = identity.id,
    connections = new Map<string, Connection>(),
    pending = new Map<string, Pending>();
  let contact: ContactFile | undefined;
  let deviceNotice = "";
  const recent = new Map<string,number>();
  let device = identity.name,
    notice = "",
    key = "",
    space = "",
    fleet: OwnedRoster | null = null;
  let home = new Set<string>(),
    links: Link[] = [],
    retired = new Set<string>();
  let suspended = false;
  const members = () => fleet?.members ?? [];
  const role = (id: string) => members().find((m) => m.device === id)?.role;
  const manager = (id: string) => role(id) === "controller" || role(id) === "owner";
  const name = () => fleet?.name || device;
  const owner = () => !!fleet?.is_owner || role(me) === "owner";
  const peerKnown = (id: string) => id === me || !!role(id) || links.some((l) => has(l.remote, id));
  const styles = browserDeviceStyles(me, (peer,msg) => events.fleet(peer,directChannel,msg), value => {
    events.styles(value);
    setBrowserAppearance(identity.displayId, value?.items[me]);
    if (value && links.length) queueMicrotask(() => {
      if (suspended || (fleet?.network_id ? key : "solo") !== value.scope || (fleet && !manager(me))) return;
      try {
        for (const link of [...links]) if (link.local.anchor === me) refreshSide(link);
      } catch (error) { events.report(error); }
    });
  });
  const incoming = incomingShares(core,me,(peer,msg)=>events.fleet(peer,directChannel,msg),events.grants,events.changed);
  const sharing = browserFleetSharing(me, core, events.fleet, nonce);
  const visible = meshChat(core);
  const privacy = directPrivacy(me, value => core.browser_connection_key(value), nonce);
  let meshId:string | undefined;
  const messages = createChat(
    core,
    (peer, thread, channel, wire) => {
      const wrap=(network:string)=>typeof wire==="function"?wire(network):wire;
      if (thread === "own") return !!fleet?.network_id && events.fleet(peer, channel, wrap(fleet.network_id));
      if (thread.startsWith("fleet:mesh:")) return visible.send(peer,thread,channel,wire);
      const c = connections.get(thread.slice(6));
      return !!c && has(c.link.remote, peer) && c.session.sendChannel(peer, channel, wrap("ams-direct-"+c.link.id));
    },
    events.report,
    events.attestChat,
  );
  const chat = {
    ...messages,
    async action(input: Parameters<typeof messages.action>[0]) {
      const thread = await messages.action(input);
      if (input.action === "send" && typeof thread === "string" && thread.startsWith("fleet:")) {
        const link = links.find(l => l.id === thread.slice(6));
        if (link?.privacy?.ticket && !link.privacy.active)
          install({...link, privacy:{...link.privacy, active:true}});
      }
      return thread;
    }
  };
  function refreshSide(link: Link) {
    const local = localSide();
    if (same(link.local, local)) return false;
    local.revision = link.local.revision + 1;
    install({ ...link, local });
    return true;
  }
  function localSide(): Side {
    if (fleet && !manager(me)) throw Error("Only a fleet owner or manager can connect the fleet.");
    const devices = [
      { key: me, label: clean(device), art: styles.art(me) },
      ...members()
        .filter((m) => m.device !== me)
        .map((m) => ({ key: m.device, label: clean(m.label), art: styles.art(m.device) }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    ];
    const side = { key, revision: 1, anchor: me, name: clean(name()), fleet: !!fleet, devices };
    if (!valid(side)) throw Error("Check the signed fleet roster before connecting.");
    return side;
  }
  function snapshot(): ConnectionState {
    return {
      notice,
      meshSources: sharing.meshSources(),
      links: links.map((l) => ({ id:l.id, local:l.local, remote:l.remote, privateContact:!l.privacy?.active,
        number: protocol.number(l.remote.anchor), sources: sharing.sources(l.id,l.local) })),
      deviceNotice, contactExpires: contact?.expires,
      deviceRequests: [...pending.values()].filter(r => !!r.intent).map(
        ({ticket,number,inbound,code,expires,accepting,preview,intent}):DeviceRequest =>
          ({ticket,number,inbound,code,expires,accepting,preview:{...preview,intent:intent!}})),
      requests: [...pending.values()].filter(r => !r.intent).map(
        ({ ticket, number, inbound, received, code, expires, accepting, preview }) => ({
          ticket,
          number,
          inbound,
          received,
          code,
          expires,
          accepting,
          preview,
        }),
      ),
    };
  }
  function emit(onlyChat=false) {
    const peers: BrowserDevice[] = [];
    const book: ChatBook = {
      me,
      space,
      mesh_id: meshId,
      inFleet: !!fleet,
      name: fleet?.name || (fleet ? "My fleet" : device),
      device,
      owner: owner(),
      peers: {},
    };
    for (const link of links) {
      const live = connections.get(link.id)?.peers ?? [];
      peers.push(...live);
      for (const d of link.remote.devices)
        book.peers[d.key] = {
          thread: "fleet:" + link.id,
          name: link.remote.name,
          online: live.some((p) => p.id === d.key),
        };
    }
    for (const m of members())
      if (m.device !== me)
        book.peers[m.device] = {
          thread: "own",
          name: name(),
          owner: m.role === "owner",
          online: home.has(m.device),
        };
    visible.update(book,events.meshes(),fleet?.network_id);
    chat.reconcile(book);
    if (!onlyChat) events.state(snapshot(), peers);
  }
  function save(next: Link[], removed = retired) {
    localStorage.setItem("ams.connections." + space, JSON.stringify({ links: next, retired: [...removed] }));
    links = next;
    retired = removed;
  }
  function stop(id: string) {
    const c = connections.get(id);
    connections.delete(id);
    clearTimeout(c?.retry);
    if (c) stopIntro(c);
    c?.session.close();
  }
  function stopIntro(c:Connection) {
    clearTimeout(c.retryIntro);
    c.intro?.close();
    c.intro=undefined;
  }
  function introduce(c:Connection) {
    const {link}=c, peer=link.remote.anchor, ticket=link.privacy?.ticket;
    if (!ticket || connections.get(link.id)!==c || suspended) return;
    stopIntro(c);
    const session=joinBrowserMesh(
      browserMeshConfig(protocol.room(protocol.number(peer)),MYOWNMESH_SIGNALING),identity,{
        onStatus() {},
        onDevices(list) {
          if (c.intro===session && list.some(d=>d.id===peer))
            session.sendChannel(peer,directChannel,{type:"reach",id:link.id,ticket,device:clean(device)});
        },
        onChannel() {},
      },{targetPeer:peer,directPeers:[peer]});
    c.intro=session;
    c.retryIntro=setTimeout(()=>introduce(c),30000);
  }
  function shareLink(link: Link, peer: string) {
    if (!manager(me) || !has(link.local,peer)) return;
    const contact = privacy.forMember(link,peer);
    if (contact) events.fleet(peer, directChannel, { type: "private_fleet", link: contact });
  }
  function start(link: Link) {
    stop(link.id);
    if (suspended || !link.privacy?.active) return;
    const c: Connection = {
      link,
      peers: [],
      session: joinBrowserMesh(
        browserMeshConfig("ams-direct-" + link.id, MYOWNMESH_SIGNALING),
        identity,
        {
          onStatus(phase) {
            if (phase !== "idle" || connections.get(link.id) !== c) return;
            c.peers = [];
            emit();
            c.retry = setTimeout(() => {
              if (connections.get(link.id) === c) start(link);
            }, 5000);
          },
          onLatency: events.latency,
          onDevices(devices) {
            if (connections.get(link.id) !== c) return;
            if (link.local.anchor === me)
              for (const d of devices)
                if (!c.peers.some((p) => p.id === d.id))
                  c.session.sendChannel(d.id, directChannel, privacy.roster(link,d.id));
            c.peers = devices.filter(d=>has(link.remote,d.id));
            emit();
          },
          onChannel(peer, ch, value) {
            if (connections.get(link.id) !== c || !has(link.remote, peer)) return;
            // A linked desktop sends a full grant snapshot from each source,
            // including non-anchor devices. Only the anchor may edit the link.
            if (ch === directChannel && value && typeof value === "object" &&
                "type" in value && value.type === "grants" && "grants" in value && Array.isArray(value.grants)) {
              events.fromLink(link.id, peer, link.remote.name, value.grants);
              return;
            }
            if (ch === chat.channel) chat.receive(peer, "fleet:" + link.id, value,"ams-direct-"+link.id);
            else if (ch !== directChannel) events.receive(peer, ch, value, c.session);
            if (ch !== directChannel || peer !== link.remote.anchor || !value || typeof value !== "object")
              return;
            const msg = value as Frame;
            try {
              if (msg.type === "remove" && msg.id === link.id) remove(link, false);
              if (
                msg.type === "roster" &&
                valid(msg.side) &&
                msg.side.anchor === peer
              ) {
                if (link.privacy?.ticket) stopIntro(c);
                else {
                  const next=privacy.receive(link,msg.side,msg.eligible);
                  if (next) install(next);
                }
              }
            } catch (e) {
              events.report(e);
            }
          },
        },
        {
          allowPeer: (p) => has(link.remote, p),
          directPeers: link.dial || link.privacy.ticket ? link.remote.devices.map((d) => d.key) : [],
        },
      ),
    };
    connections.set(link.id, c);
    introduce(c);
  }
  function permitted(link: Link) {
    return (
      !!link &&
      token(link.id) &&
      !retired.has(link.id) &&
      valid(link.local) &&
      valid(link.remote) &&
      typeof link.dial === "boolean" &&
      link.local.key === key &&
      link.local.fleet === !!fleet &&
      has(link.local, me) &&
      (!fleet || (manager(link.local.anchor) && link.local.devices.every((d) => !!role(d.key)))) &&
      link.remote.key !== key &&
      !link.remote.devices.some((d) => d.key === me || !!role(d.key)) &&
      !links.some(
        (l) =>
          l.id !== link.id &&
          (l.remote.key === link.remote.key || link.remote.devices.some((d) => has(l.remote, d.key))),
      )
    );
  }
  function install(link: Link) {
    if (!permitted(link)) throw Error("This fleet connection is unavailable or already connected.");
    const old = links.find((l) => l.id === link.id);
    link=privacy.prepare(link);
    if (old) {
      if (link.dial !== old.dial) return;
      if (link.local.anchor!==me && link.privacy) {
        if (link.local.revision<old.local.revision ||
            (link.local.revision===old.local.revision && old.privacy?.ticket && old.privacy.ticket!==link.privacy.ticket)) return;
        if (old.privacy?.active && old.privacy.ticket===link.privacy.ticket) link.privacy.active=true;
      }
      for (const field of ["local", "remote"] as const) {
        const prev = old[field],
          next = link[field];
        if (
          prev.key !== next.key ||
          prev.anchor !== next.anchor ||
          prev.fleet !== next.fleet ||
          (prev.revision === next.revision && !sameRoster(prev, next))
        )
          return;
        if (prev.revision >= next.revision) link[field] = prev;
      }
      if (link.local === old.local && link.remote === old.remote && link.privacy?.ticket===old.privacy?.ticket &&
          link.privacy?.active===old.privacy?.active) return;
    }
    save([...links.filter((l) => l.id !== link.id), link]);
    const active = connections.get(link.id);
    if (active && old && old.privacy?.ticket===link.privacy?.ticket && sameRoster(old.local, link.local) && sameRoster(old.remote, link.remote)) {
      // Keep the existing channel and its callbacks alive for an icon edit.
      const publish = link.local.anchor === me && link.local.revision > old.local.revision;
      Object.assign(active.link, link);
      if (publish) {
        for (const peer of active.peers) {
          active.session.sendChannel(peer.id, directChannel, privacy.roster(link,peer.id));
        }
      }
    } else start(link);
    for (const peer of home) shareLink(link, peer);
    emit();
  }
  function remove(link: Link, notify: boolean) {
    save(
      links.filter((l) => l.id !== link.id),
      new Set([...retired, link.id]),
    );
    sharing.forget(link.id);
    const payload = { type: "remove", id: link.id };
    if (notify)
      for (const d of link.remote.devices)
        connections.get(link.id)?.session.sendChannel(d.key, directChannel, payload);
    if (link.local.anchor === me) for (const peer of home) events.fleet(peer, directChannel, payload);
    stop(link.id);
    emit();
  }
  function finish(p: Pending, message = "") {
    if (pending.get(p.ticket) !== p) return;
    pending.delete(p.ticket);
    clearTimeout(p.timer);
    clearTimeout(p.dialTimer);
    p.intro?.close();
    if (p.intent) deviceNotice = message;
    else notice = message;
    emit();
  }
  function queue(p: Pending) {
    if (
      !token(p.ticket) ||
      pending.size >= 12 ||
      pending.has(p.ticket) ||
      (p.intent ? p.peer === me || !!role(p.peer) : peerKnown(p.peer)) ||
      [...pending.values()].some((r) => r.peer === p.peer)
    )
      return false;
    if (p.inbound && (p.intent === "claim" || p.intent === "ask")) {
      for (const [id, until] of recent) if (until <= seconds()) recent.delete(id);
      if (recent.has(p.peer) || recent.size >= 5) return false;
      recent.set(p.peer, seconds()+30);
    }
    pending.set(p.ticket, p);
    p.timer = setTimeout(() => finish(p, !p.inbound && !p.intent && !p.received
      ? "No confirmation. Check the number and keep AMS open on both devices."
      : "Connection request expired."), Math.max(0, p.expires*1000-Date.now()));
    if (p.intent) deviceNotice = "";
    else notice = "";
    emit();
    return true;
  }
  function exchange(peer: string, msg: Frame, inbound: boolean, reply: Pending["reply"]) {
    if (!msg || !token(msg.ticket)) return;
    const ticket = msg.ticket;
    if (inbound && msg.type==="reach") {
      const link=links.find(l=>l.id===msg.id);
      if (!suspended && link && !role(peer)) {
        const next=privacy.introduce(link,peer,ticket,clean(msg.device));
        if (next) install(next);
      }
      return;
    }
    if (inbound && (msg.type === "device_request" || msg.type === "join_request" || msg.type === "contact")) {
      const now = seconds();
      const intent = msg.type === "contact" ? "contact" : msg.type === "join_request" ? "ask" : "claim";
      let expires = now + 180;
      if (intent === "contact") {
        if (!contact || contact.expires <= now || msg.token !== contact.token) return;
        contact = undefined;
      } else {
        if (typeof msg.expires !== "number" || !Number.isSafeInteger(msg.expires) ||
            msg.expires <= now || msg.expires > now+210) return;
        expires = Math.min(expires,msg.expires);
        if (intent === "ask") {
          if (suspended || !events.reviewingPhone()) { reply({type:"decline",ticket}); return; }
        } else {
          if (fleet || !events.canJoin()) { reply({type:"decline",ticket}); return; }
          // Only a return invitation from the resolved peer replaces our
          // pending request. It still requires an explicit Join fleet.
          const ask = [...pending.values()].find(r => !r.inbound && r.intent === "ask" && r.peer === peer);
          if (ask) finish(ask);
        }
      }
      if (!queue({peer,ticket,inbound,intent,reply,number:protocol.number(peer),code:"",expires,accepting:false,
          preview:{device:clean(msg.device),name:clean(msg.name),fleet:false,count:1}})) {
        if (intent === "contact") emit();
        reply({type:"decline",ticket});
      }
      return;
    }
    if (inbound && msg.type === "invite") {
      if (
        typeof msg.count !== "number" ||
        !Number.isInteger(msg.count) ||
        msg.count < 1 ||
        msg.count > 128 ||
        typeof msg.fleet !== "boolean" ||
        (!msg.fleet && msg.count !== 1)
      )
        return;
      const existing = pending.get(ticket);
      const queued = existing
        ? existing.peer === peer && existing.inbound && !existing.intent && existing.expires > seconds()
        : (!fleet || manager(me)) && queue({
            peer, ticket, inbound, reply,
            number: protocol.number(peer),
            code: core.browser_connection_code(ticket),
            expires: seconds() + 180,
            accepting: false,
            preview: { name: clean(msg.name), device: clean(msg.device), count: msg.count, fleet: msg.fleet },
          });
      reply({ type: "invite_receipt", ticket, queued });
      return;
    }
    const p = pending.get(ticket);
    if (!p || p.peer !== peer || p.inbound !== inbound || p.expires <= seconds()) return;
    if (msg.type === "invite_receipt") {
      // This only acknowledges delivery. Accept and confirm still validate both rosters.
      if (inbound || p.intent || p.received || typeof msg.queued !== "boolean") return;
      if (!msg.queued) {
        finish(p, "That device can’t take a request right now. Try an owner or manager’s Connect Number.");
        return;
      }
      p.received = true;
      emit();
      return;
    }
    if (msg.type === "decline") {
      finish(p, p.intent === "ask" && !p.inbound
        ? "Request declined. Open Add device on your PC before trying again."
        : "Connection request declined.");
      return;
    }
    if (p.intent) {
      if (inbound || p.intent !== "claim" || msg.type !== "device_ready" ||
          typeof msg.code !== "string" || !/^[a-z2-7]{25}[aeimquy4]$/.test(msg.code)) return;
      finish(p,"Adding device…");
      try {
        if (!p.local || !sameRoster(localSide(),p.local)) throw Error("Fleet changed. Send a new request.");
        void events.claimApproved(peer,msg.code).then(() => {
          deviceNotice = "Device added to your fleet."; emit();
        },e => { deviceNotice = String(e); emit(); });
      } catch(e) { deviceNotice = String(e); emit(); }
      return;
    }
    if (
      !p.local ||
      msg.type !== (inbound ? "confirm" : "accept") ||
      !token(msg.id) ||
      !valid(msg.side) ||
      msg.side.anchor !== peer ||
      (inbound &&
        (p.accepted !== msg.id ||
          p.preview.fleet !== msg.side.fleet ||
          p.preview.count !== msg.side.devices.length))
    )
      return;
    const link = { id: msg.id, local: p.local, remote: endpoint(msg.side), dial: !inbound };
    if (!permitted(link) || links.some((l) => l.id === link.id) || !same(localSide(), link.local)) {
      finish(p, "Fleet membership changed. Try connecting again.");
      return;
    }
    if (!inbound && !reply({ type: "confirm", id: link.id, ticket, side: endpoint(p.local) })) {
      finish(p, "Could not confirm the connection.");
      return;
    }
    finish(p);
    install(link);
  }
  async function invite(number: string, intent?: "claim" | "ask", introduction?: string, signal?: AbortSignal) {
    const digits = number.replace(/\s/g, "");
    if (!/^\d{9}$/.test(digits) || digits === protocol.number(me))
      throw Error("Enter the other device’s nine-digit Connect Number.");
    const local = localSide(),
      scope = space;
    const source = introduction === undefined ? undefined : pending.get(introduction);
    if (introduction !== undefined && (!source || (source.intent !== "contact" && source.intent !== "ask") || !source.inbound ||
        source.expires <= seconds() || source.number !== digits)) throw Error("That contact is no longer available.");
    const timeout = AbortSignal.timeout(38000);
    const peer = source?.peer ?? await discoverNumber(identity, protocol, digits,
      signal ? AbortSignal.any([signal,timeout]) : timeout);
    if (signal?.aborted) return;
    if (intent === "ask" && (fleet || !events.canJoin())) throw Error("Finish the current setup first.");
    if (scope !== space || !same(local, localSide()) || suspended)
      throw Error("Your fleet changed. Please try again.");
    if (source) finish(source);
    if (intent ? !!role(peer) : peerKnown(peer)) throw Error("You’re already connected to this device.");
    const ticket = nonce();
    const reply = (value: unknown) => p.intro?.sendChannel(peer, directChannel, value) ?? false;
    const p: Pending = {
      intent,
      peer,
      ticket,
      local,
      number: digits,
      inbound: false,
      expires: seconds() + 180,
      accepting: false,
      reply,
      code: core.browser_connection_code(ticket),
      preview: { name: digits, count: 1, fleet: local.fleet },
    };
    if (!queue(p)) throw Error("A request already exists or the request list is full.");
    let sent = false;
    if (!intent) p.dialTimer = setTimeout(() => {
      if (!sent) finish(p, "Couldn’t reach that device. Check the number and keep AMS open on both devices.");
    }, 38000);
    p.intro = joinBrowserMesh(
      browserMeshConfig(protocol.room(digits), MYOWNMESH_SIGNALING),
      identity,
      {
        onStatus(phase) {
          if (phase === "idle") finish(p, "Connection closed.");
        },
        onDevices(list) {
          if (pending.get(ticket) !== p) return;
          if (!list.some((d) => d.id === peer)) {
            if (sent && !intent) finish(p, "Connection lost. Keep AMS open on both devices and try again.");
            return;
          }
          if (sent) return;
          clearTimeout(p.dialTimer);
          sent = reply(intent === "ask" ? {
            type:"join_request",ticket,device:local.devices[0].label,expires:p.expires,
          } : intent === "claim" ? {
            type:"device_request",ticket,name:local.name,device:local.devices[0].label,expires:p.expires,
          } : {
            type: "invite",
            ticket,
            name: local.name,
            device: local.devices[0].label,
            count: 1,
            fleet: local.fleet,
          });
          if (!sent) finish(p, "Unable to send the request.");
        },
        onChannel(from, name, value) {
          if (from === peer && name === directChannel && pending.get(ticket) === p)
            try {
              exchange(peer, value as Frame, false, reply);
            } catch (e) {
              events.report(e);
            }
        },
      },
      // The directory already resolved the key. Dial it directly, even if the
      // numbered room's announcement was missed. Keep the inbound peer filter.
      { targetPeer: peer, directPeers: [peer] },
    );
  }
  async function action(args: Parameters<typeof sharingConnection>[0]) {
    if (args.action === "invite") await invite(args.number);
    else if (args.action === "request_claim") await invite(args.number,"claim",args.contact);
    else if (args.action === "ask_join") await invite(args.number,"ask",undefined,args.signal);
    else if (args.action === "cancel_contact") { contact = undefined; emit(); }
    else if (args.action === "join_device") {
      const p=pending.get(args.ticket);
      if (!p || !p.inbound || p.intent !== "claim" || p.expires <= seconds() || fleet || !events.canJoin())
        throw Error("This request is no longer available.");
      const code=events.approveJoin(p.peer);
      try {
        if (!p.reply({type:"device_ready", ticket:p.ticket, code})) throw Error("The other device went offline.");
      } catch(e) { events.cancelJoin(); finish(p); throw e; }
      finish(p);
    }
    else if (args.action === "accept" || args.action === "decline") {
      const p = pending.get(args.ticket);
      if (!p || p.expires <= seconds()) throw Error("That request is no longer available.");
      if (args.action === "decline") {
        if (!p.reply({ type: "decline", ticket: p.ticket })) {
          finish(p); throw Error("The other device is offline. Its request will expire.");
        }
        finish(p);
      } else {
        if (p.intent || !p.inbound || p.accepting || peerKnown(p.peer)) throw Error("This request cannot be accepted.");
        const local = localSide(),
          id = nonce();
        if (!p.reply({ type: "accept", ticket: p.ticket, id, side: endpoint(local) }))
          throw Error("The other device is offline.");
        Object.assign(p, { local, accepted: id, accepting: true });
        emit();
      }
    } else if (args.action === "dismiss" || args.action === "restore") {
      incoming.change(args.items,args.action==="dismiss");
    } else if (args.action === "remove") {
      const link = links.find((l) => l.id === args.id);
      if (!link || link.local.anchor !== me)
        throw Error("Disconnect from the device that connected this fleet.");
      remove(link, true);
    } else throw Error("Share browser files using the file picker.");
    return snapshot();
  }
  function reconcile(next: OwnedRoster | null, label: string, online: string[], id=meshId, fleetId?:string, computers:string[] = []) {
    meshId=id;
    const newSpace = me + (next?.network_id ? ":fleet:" + next.network_id : ":solo");
    const change = space !== newSpace;
    const priorHome = home;
    fleet = next;
    home = new Set(online.filter(id => id!==me && !!role(id)));
    sharing.reconcile(fleet,fleetId,home,computers);
    device = label;
    if (change) {
      contact = undefined;
      const previous = [...pending.values()];
      pending.clear();
      for (const p of previous) {
        clearTimeout(p.timer);
        clearTimeout(p.dialTimer);
        p.intro?.close();
      }
      for (const id of connections.keys()) stop(id);
      space = newSpace;
      key = core.browser_connection_key(fleet?.network_id || me);
      links = [];
      retired.clear();
      notice = "";
      try {
        const saved = JSON.parse(localStorage.getItem("ams.connections." + space) ?? "{}");
        retired = new Set(Array.isArray(saved.retired) ? saved.retired.filter(token) : []);
        if (Array.isArray(saved.links)) {
          const restored=saved.links.map((l:Link)=>valid(l?.local) && valid(l?.remote) ? privacy.prepare(l) : l);
          for (const link of restored)
            if (permitted(link) && !links.some((l) => l.id === link.id)) links.push(link);
          localStorage.setItem("ams.connections."+space,JSON.stringify({...saved, links:restored}));
        }
      } catch (e) {
        events.report(e);
      }
    }
    try { styles.reconcile(fleet?.network_id ? key : "solo", home, new Set(members().map(m => m.device))); } catch(e) { events.report(e); }
    try { incoming.reconcile(space,home); } catch(e) { events.report(e); }
    for (const link of [...links]) {
      if (link.local.anchor === me && (!fleet || manager(me)) && refreshSide(link)) continue;
      if (!permitted(link)) {
        stop(link.id);
        sharing.forget(link.id);
        links = links.filter((l) => l !== link);
        continue;
      }
      if (!connections.has(link.id)) start(link);
      for (const peer of home)
        if (change || !priorHome.has(peer)) {
          if (peer === link.local.anchor)
            events.fleet(peer, directChannel, { type: "check_link", id: link.id });
          else shareLink(link, peer);
        }
    }
    emit();
  }
  function homeMessage(peer: string, ch: string, value: unknown) {
    if (sharing.receive(peer,ch,value)) return true;
    if (ch === chat.channel) {
      if(home.has(peer)) chat.receive(peer, "own", value,fleet?.network_id);
      return true;
    }
    if (ch !== directChannel) return false;
    if (!home.has(peer) || !value) return true;
    const msg = value as Frame;
    if (msg.type === "inventory" || msg.type === "mesh_inventory") {
      if (!suspended && !retired.has(msg.id ?? "") && sharing.inventory(peer,value)) events.inventory(snapshot());
      return true;
    }
    if (msg.type === "device_styles") {
      try { styles.receive(peer,value); } catch(e) { events.report(e); }
      return true;
    }
    if (msg.type === "incoming") {
      try { if (incoming.receive(peer,value)) styles.sendSaved(peer); } catch(e) { events.report(e); }
      return true;
    }
    if (msg.type === "check_link" && token(msg.id) && retired.has(msg.id)) {
      events.fleet(peer, directChannel, { type: "remove", id: msg.id });
    }
    if (!manager(peer)) return true;
    try {
      if (msg.type === "private_fleet" && msg.link?.local?.anchor === peer &&
          msg.link.remote?.devices?.length===1 && token(msg.link.privacy?.ticket) && !msg.link.privacy.active)
        install({...msg.link, privacy:{active:false,ticket:msg.link.privacy.ticket}});
      if (msg.type === "remove") {
        const link = links.find((l) => l.id === msg.id && l.local.anchor === peer);
        if (link) remove(link, false);
      }
    } catch (e) {
      events.report(e);
    }
    return true;
  }
  return {
    chat,
    createContact(): ContactFile {
      if (suspended) throw Error("Open AMS before creating a contact file.");
      contact = {kind:"ams-contact-v1",coordinator:me,token:nonce(),expires:seconds()+600};
      emit();
      return {...contact};
    },
    action,
    reconcile,
    homeMessage, incoming, styles, manage: sharing.manage,
    meshesChanged() { if (space) emit(true); },
    meshMessage(peer:string, ch:string, value:unknown, link:BrowserMeshSession) {
      if (ch!==chat.channel) return false;
      const thread=visible.receive(peer,link);
      if (thread) chat.receive(peer,thread,value,visible.network(link));
      return true;
    },
    introduction(peer: string, msg: unknown, reply: Pending["reply"]) {
      try {
        exchange(peer, msg as Frame, true, reply);
      } catch (e) {
        events.report(e);
      }
    },
    session(peer: string) {
      for (const c of connections.values())
        if (has(c.link.remote, peer) && c.session.hasPeer(peer)) return c.session;
      return undefined;
    },
    checkPending() {
      const now = seconds();
      for (const request of pending.values()) {
        if (request.expires <= now) finish(request, "Connection request expired.");
      }
    },
    suspend() {
      suspended = true;
      sharing.reconcile(null,undefined,new Set(),[]);
      for (const p of [...pending.values()]) finish(p);
      for (const id of connections.keys()) stop(id);
      emit();
    },
    resume() {
      suspended = false;
      reconcile(fleet, device, []);
    },
  };
}
