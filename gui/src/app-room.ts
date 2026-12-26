import { playerTag, type RoomPlayer } from "./room-players";
import { publicRoom } from "./app-rendezvous";
import { GameMesh, meshFrame } from "./game-mesh.svelte";
import { MYOWNMESH_STUN, MYOWNMESH_TURN_URL, MYOWNMESH_TURN_USER, MYOWNMESH_TURN_PASS } from "./tauri";
import { neighbors, type Installation } from "./fleet-apps";

export type Action = "host" | "join" | "match";
export type RoomBinding = {host:string;guest:string;hostKey:string;guestKey:string};
export type RoomRoute = boolean | "browse" | "nearby" | "qr-host" | "qr-join";
export type RoomState = {
  status: string;
  search?: { me?: string; players: RoomPlayer[] };
  code?: string;
  qr?: { show?: string; scan?: string };
  review?: string;
  binding?: RoomBinding;
  lobby?: boolean;
  peers?: {id:string;connected:boolean;mesh?:GameMesh}[];
  hosting?: boolean;
  nearbyOnly?: boolean;
  connected: number;
  members: number;
  lines: string[];
  ended: boolean;
};
type Link = { pc: RTCPeerConnection; channel?: RTCDataChannel; mesh?: GameMesh };
// Page messages are always JSON. This host-only control frame cannot
// collide with one, and travels ahead of the host's first move.
const startFrame = "ams.start/1";

// A built-in chat forwards text. A packaged page exchanges JSON only with
// direct app peers. Derive the sender from the channel, never its payload.
export function connectRoom(
  record: Installation,
  action: Action,
  code: string,
  changed: (state: RoomState) => void,
  received?: (from:string, data:unknown) => void,
  nearby: RoomRoute = false,
  lobby = false
) {
  const page = !!record.app.page?.multiplayer;
  const limit = action === "match" ? 2 : record.app.page?.players ?? 8;
  const label = page ? "ams-page-v1" : "text";
  if (nearby && action !== "match") throw Error("Nearby requires matching.");
  const browsing = nearby === "nearby" || (nearby === "browse" && !record.app.signal);
  const endpoint = (!nearby || nearby === "browse") && record.app.signal ? new URL(record.app.signal) : undefined;
  if (
    endpoint &&
    endpoint.protocol !== "wss:" &&
    !(import.meta.env.DEV && ["127.0.0.1", "localhost"].includes(location.hostname))
  ) {
    throw Error("Loopback rooms are only available in local development.");
  }
  const direct = nearby === "qr-host" || nearby === "qr-join";
  const host = nearby === "qr-host";
  let local = direct || nearby === true;
  const scope = JSON.stringify([record.app.id,record.app.version,record.mode]);
  const ws = direct ? undefined : endpoint ? new WebSocket(endpoint, "ams-room-v1")
    : publicRoom(record, action, code, nearby, id => links.get(id)?.channel?.readyState === "open",
      lobby && action==="host" && page && limit>2);
  const state: RoomState = { status: "Connecting…", connected: 0, members: 0, lines: [], ended: false };
  if (browsing) {
    state.search = { players: [] };
    state.nearbyOnly = nearby==="nearby";
  }
  const links = new Map<string, Link>(),
    seen = new Set<string>();
  let me = "",
    accepted = false,
    members: string[] = [];
  function update() {
    state.connected = [...links.values()].filter((l) => l.channel?.readyState === "open").length;
    state.members = members.length;
    state.hosting=action==="host";
    state.peers=members.filter(id=>id!==me).map(id=>{
      const link = links.get(id);
      return {id,connected:link?.channel?.readyState==="open",mesh:link?.mesh};
    });
    if (!state.review) state.binding=undefined;
    changed({ ...state });
  }
  function close(reason: string) {
    if (state.ended) return;
    state.ended = true;
    state.lobby = false;
    state.search = undefined;
    ws?.close();
    state.qr = undefined;
    for (const link of links.values()) {
      link.mesh?.close();
      link.pc.close();
    }
    links.clear();
    members = [];
    state.review = state.code = undefined;
    state.status = reason;
    update();
  }
  function signal(message: object) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }
  function forward(id: string, text: string, source?: Link) {
    if (
      state.ended ||
      seen.has(id) ||
      typeof id !== "string" ||
      !/^[a-f0-9-]{36}$/.test(id) ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > 500
    )
      return;
    seen.add(id);
    if (seen.size > 1024) seen.delete(seen.values().next().value!);
    state.lines = [...state.lines.slice(-99), (source ? "Peer · " : "You · ") + text];
    const message = JSON.stringify({ id, text });
    for (const link of links.values()) {
      const ch = link.channel;
      if (link !== source && ch?.readyState === "open" && ch.bufferedAmount < 65536) ch.send(message);
    }
    update();
  }
  function attach(peer: string, link: Link, channel: RTCDataChannel) {
    if (link.channel || channel.label !== label) return channel.close();
    link.channel = channel;
    channel.onopen = () => {
      if (state.ended || links.get(peer) !== link) return;
      state.qr = undefined;
      state.status = "Room open";
      if (page) link.mesh = new GameMesh(channel);
      if (action === "join") {
        try { sessionStorage.setItem("ams.room.last." + scope,JSON.stringify({code,at:Date.now()})); }
        catch { /* Optional in-tab reconnect shortcut. */ }
      }
      update();
    };
    channel.onclose = () => {
      link.mesh?.close();
      if (state.ended || links.get(peer) !== link) return;
      if (nearby && !state.ended) close("The other participant left.");
      else update();
    };
    channel.onmessage = (event) => {
      if (typeof event.data !== "string" || event.data.length > 4096) return;
      if (state.ended || links.get(peer) !== link) return;
      try {
        if (page) {
          if (event.data.startsWith(meshFrame)) {
            link.mesh?.receive(event.data);
            return;
          }
          if (event.data===startFrame && state.lobby && peer===members[0] && action==="join") {
            state.lobby=false;
            update();
            return;
          }
          if (!state.lobby && new TextEncoder().encode(event.data).length <= 4096) received?.(peer, JSON.parse(event.data));
          return;
        }
        const { id, text } = JSON.parse(event.data);
        forward(id, text, link);
      } catch {
        /* Ignore unsupported frames. */
      }
    };
  }
  async function describe(to: string, link: Link, kind: "offer" | "answer") {
    const pc = link.pc;
    await pc.setLocalDescription(kind === "offer" ? await pc.createOffer() : await pc.createAnswer());
    // Exchange one complete description, including gathered candidates.
    if (pc.iceGatheringState !== "complete")
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5000);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") {
            clearTimeout(timer);
            resolve();
          }
        };
      });
    if (links.get(to) !== link) return;
    const sdp = pc.localDescription?.sdp;
    if (!direct) return signal({ type: "signal", to, kind, sdp });
    if (!sdp || !sdp.includes("a=candidate:")) return failed();
    const show = JSON.stringify({v:"ams.direct/1",scope,kind,members,sdp});
    state.qr = {show,scan:host ? "Scan reply QR code" : undefined};
    state.status = host ? "Show this code to your guest, then scan their reply." : "Have the host scan your reply.";
    update();
  }
  function failed() {
    close("Could not connect. Check network reachability and try again.");
  }
  function reconcile() {
    const wanted = neighbors(members, me, record.mode);
    for (const [peer, link] of links)
      if (!wanted.includes(peer)) {
        links.delete(peer);
        link.mesh?.close();
        link.pc.close();
      }
    for (const peer of wanted) {
      if (links.has(peer)) continue;
      const pc = new RTCPeerConnection({
        iceServers: local ? [] : !endpoint
          ? [
              { urls: MYOWNMESH_STUN },
              { urls: MYOWNMESH_TURN_URL, username: MYOWNMESH_TURN_USER, credential: MYOWNMESH_TURN_PASS },
            ]
          : record.app.stun
            ? [{ urls: record.app.stun }]
            : [],
      });
      const link: Link = { pc };
      links.set(peer, link);
      pc.onconnectionstatechange = () => {
        if (links.get(peer) === link && pc.connectionState === "failed") failed();
      };
      if (me < peer) {
        attach(peer, link, pc.createDataChannel(label));
        void describe(peer, link, "offer").catch(() => {
          if (links.get(peer) === link) failed();
        });
      } else pc.ondatachannel = (event) => attach(peer, link, event.channel);
    }
    state.status = members.length > 1 ? "Room open" : "Waiting for a peer…";
    update();
  }
  if (ws) {
    ws.onopen = () =>
      signal({ type: action, app: record.app.id, mode: record.mode, code: action === "join" ? code : undefined,
        ...(page ? { page: record.app.version, players: record.app.page?.players ?? 8 } : {}) });
    const offline = () => {
      // Local matchmaking always has exactly two participants. After admission,
      // the open data channel can outlive the elected bridge.
      if (!state.connected) close("Can't reach ams.local. Check local network access and try again.");
    };
    ws.onclose = nearby === true ? offline : () => close("Session ended or unavailable. Check the app, mode and number.");
    ws.onerror = nearby === true ? offline : () => close("Couldn’t connect. Try again or play offline.");
    ws.onmessage = async (event: { data: unknown }) => {
      if (state.ended) return;
      try {
        if (typeof event.data !== "string" || event.data.length > 32768) return failed();
        const msg = JSON.parse(event.data);
        if (browsing && msg.type === "players") {
          state.search = { me: playerTag(msg.me).name, players: msg.players };
        } else if (browsing && msg.type === "inviting") {
          accepted = true;
          state.search = undefined;
          state.status = "Waiting for " + playerTag(msg.id).name + "…";
        } else if (msg.type === "reconnecting") state.status = "Reconnecting…";
        else if (msg.type === "resumed") {
          if (state.status === "Reconnecting…") state.status = members.length ? "Room open" : "Looking for a peer…";
        } else if (msg.type === "review" && typeof msg.id === "string") {
          if (members.length >= limit) return signal({ type: "decline", id: msg.id });
          state.review = msg.id;
          state.binding=endpoint ? undefined : msg.binding;
          state.search = undefined;
          state.status = browsing ? "Play with " + playerTag(msg.id).name + "?" : msg.match ? "Match found" : "Join request";
          accepted = false;
        } else if (msg.type === "waiting") state.status = browsing ? "Looking for players…" : nearby ? "Looking for a nearby player…" : "Looking for a match…";
        else if (msg.type === "cancelled") {
          state.review = undefined;
          accepted = false;
          state.status = browsing ? "Looking for players…" : "Request ended";
        } else if (msg.type==="started" && state.lobby && action==="host" && !endpoint) {
          for (const link of links.values()) {
            if (link.channel?.readyState==="open") link.channel.send(startFrame);
          }
          state.lobby=false;
        } else if (msg.type === "joined") {
          const list = msg.members;
          if (
            !Array.isArray(list) ||
            list.length > limit ||
            !list.includes(msg.me) ||
            new Set(list).size !== list.length ||
            list.some((id) => typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) ||
            (me && me !== msg.me) ||
            (!me && action !== "host" && !accepted) ||
            (action === "host" && (!me ? list.length !== 1 : !accepted))
          )
            return failed();
          if (browsing) local = msg.local === true;
          state.search = undefined;
          me = msg.me;
          members = list;
          state.lobby=!endpoint && msg.lobby===true && (!state.members || !!state.lobby);
          accepted = false;
          state.review = undefined;
          state.code = typeof msg.code === "string" && /^\d{9}$/.test(msg.code) ? msg.code : undefined;
          reconcile();
          return;
        } else if (msg.type === "left") {
          members = members.filter((id) => id !== msg.peer);
          if (action === "match") return close("The other participant left.");
          reconcile();
          return;
        } else if (msg.type === "signal") {
          const link = links.get(msg.from);
          if (!link || typeof msg.sdp !== "string" || msg.kind !== (me < msg.from ? "answer" : "offer")) return;
          await link.pc.setRemoteDescription({ type: msg.kind, sdp: msg.sdp });
          if (msg.kind === "offer") await describe(msg.from, link, "answer");
        }
        update();
      } catch {
        failed();
      }
    };
  } else if (host) {
    members = [crypto.randomUUID(), crypto.randomUUID()].sort();
    me = members[0];
    reconcile();
    state.status = "Creating invitation…";
  } else {
    state.qr = {scan:"Scan invitation QR code"};
    state.status = "Scan the host’s code to make a direct connection.";
  }
  update();
  return {
    start() {
      if (!state.lobby || action!=="host" || state.ended || state.review ||
          !state.connected || state.connected!==state.members-1) throw Error("Wait for the players to connect.");
      // This is an in-process built-in room. The data channels may still
      // be connected while its discovery service is reconnecting.
      ws?.send(JSON.stringify({type:"start"}));
    },
    async scan(text: string) {
      if (!direct || state.ended || !state.qr?.scan || text.length > 8192) throw Error("No invitation expected.");
      const {v,scope:app,kind,members:ids,sdp} = JSON.parse(text);
      if (v !== "ams.direct/1" || app !== scope || kind !== (host ? "answer" : "offer") ||
          !Array.isArray(ids) || ids.length !== 2 || !(ids[0] < ids[1]) ||
          !ids.every(id => typeof id === "string" && /^[0-9a-f-]{36}$/.test(id)) ||
          (host && (ids[0] !== me || ids[1] !== members[1])) ||
          typeof sdp !== "string" || !sdp.includes("a=candidate:") ||
          sdp.split(/[\r\n]+/).some(line => (line.startsWith("a=candidate:") && !line.includes(" typ host")) ||
            (line.startsWith("m=") && !line.startsWith("m=application "))))
        throw Error("Scan the matching code from the same app and version.");
      state.qr = undefined;
      state.status = "Connecting…";
      update();
      try {
        if (!host) {
          members = ids;
          me = ids[1];
          reconcile();
        }
        const peer = ids[host ? 1 : 0];
        const link = links.get(peer)!;
        await link.pc.setRemoteDescription({type:kind,sdp});
        if (!host && !state.ended) await describe(peer,link,"answer");
      } catch { failed(); }
    },
    choose(id: string) {
      if (!state.ended && state.search?.players.some(p => p.id === id)) signal({ type: "choose", id });
    },
    answer(yes: boolean) {
      if (!state.review) return;
      accepted = yes;
      const id = state.review;
      state.review = undefined;
      state.status = yes ? "Waiting for approval…" : "Declined";
      signal({ type: yes ? "accept" : "decline", id });
      update();
    },
    send(text: string) {
      if (!page && state.connected) forward(crypto.randomUUID(), text);
    },
    broadcast(data: unknown) {
      if (!page || state.ended || state.lobby || !state.connected) return false;
      const wire = JSON.stringify(data);
      if (!wire || new TextEncoder().encode(wire).length > 4096) return false;
      let sent = false;
      for (const {channel} of links.values()) {
        if (channel?.readyState === "open" && channel.bufferedAmount < 65536) {
          channel.send(wire);
          sent = true;
        }
      }
      return sent;
    },
    leave() {
      close("Left room");
    },
  };
}
