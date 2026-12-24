import { publicRoom } from "./app-rendezvous";
import { MYOWNMESH_STUN, MYOWNMESH_TURN_URL, MYOWNMESH_TURN_USER, MYOWNMESH_TURN_PASS } from "./tauri";
import { neighbors, type Installation } from "./fleet-apps";

export type Action = "host" | "join" | "match";
export type RoomState = {
  status: string;
  code?: string;
  review?: string;
  connected: number;
  members: number;
  lines: string[];
  ended: boolean;
};
type Link = { pc: RTCPeerConnection; channel?: RTCDataChannel };

// A built-in chat forwards text. A packaged page exchanges JSON only with
// direct app peers. Derive the sender from the channel, never its payload.
export function connectRoom(
  record: Installation,
  action: Action,
  code: string,
  changed: (state: RoomState) => void,
  received?: (from:string, data:unknown) => void,
  nearby = false
) {
  const page = !!record.app.page?.multiplayer;
  const limit = action === "match" ? 2 : record.app.page?.players ?? 8;
  const label = page ? "ams-page-v1" : "text";
  if (nearby && action !== "match") throw Error("Nearby requires matching.");
  const endpoint = !nearby && record.app.signal ? new URL(record.app.signal) : undefined;
  if (
    endpoint &&
    endpoint.protocol !== "wss:" &&
    !(import.meta.env.DEV && ["127.0.0.1", "localhost"].includes(location.hostname))
  ) {
    throw Error("Loopback rooms are only available in local development.");
  }
  const ws = endpoint ? new WebSocket(endpoint, "ams-room-v1") : publicRoom(record, action, code, nearby);
  const state: RoomState = { status: "Connecting…", connected: 0, members: 0, lines: [], ended: false };
  const links = new Map<string, Link>(),
    seen = new Set<string>();
  let me = "",
    accepted = false,
    members: string[] = [];
  function update() {
    state.connected = [...links.values()].filter((l) => l.channel?.readyState === "open").length;
    state.members = members.length;
    changed({ ...state });
  }
  function close(reason: string) {
    if (state.ended) return;
    state.ended = true;
    ws.close();
    for (const link of links.values()) link.pc.close();
    links.clear();
    members = [];
    state.review = state.code = undefined;
    state.status = reason;
    update();
  }
  function signal(message: object) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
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
    channel.onopen = update;
    channel.onclose = () => {
      if (nearby && !state.ended) close("The other participant left.");
      else update();
    };
    channel.onmessage = (event) => {
      if (typeof event.data !== "string" || event.data.length > 4096) return;
      if (state.ended || links.get(peer) !== link) return;
      try {
        if (page) {
          if (new TextEncoder().encode(event.data).length <= 4096) received?.(peer, JSON.parse(event.data));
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
    if (links.get(to) === link) signal({ type: "signal", to, kind, sdp: pc.localDescription?.sdp });
  }
  function failed() {
    close("Could not connect. Check network reachability and try again.");
  }
  function reconcile() {
    const wanted = neighbors(members, me, record.mode);
    for (const [peer, link] of links)
      if (!wanted.includes(peer)) {
        links.delete(peer);
        link.pc.close();
      }
    for (const peer of wanted) {
      if (links.has(peer)) continue;
      const pc = new RTCPeerConnection({
        iceServers: nearby ? [] : !endpoint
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
  ws.onopen = () =>
    signal({ type: action, app: record.app.id, mode: record.mode, code: action === "join" ? code : undefined,
      ...(page ? { page: record.app.version, players: record.app.page?.players ?? 8 } : {}) });
  const offline = () => {
    // Local matchmaking always has exactly two participants. After admission,
    // the open data channel can outlive the elected bridge.
    if (!state.connected) close("Can't reach ams.local. Check local network access and try again.");
  };
  ws.onclose = nearby ? offline : () => close("Session ended or unavailable. Check the app, mode and number.");
  ws.onerror = nearby ? offline : () => close("Could not reach the signaling server.");
  ws.onmessage = async (event: { data: unknown }) => {
    if (state.ended) return;
    try {
      if (typeof event.data !== "string" || event.data.length > 32768) return failed();
      const msg = JSON.parse(event.data);
      if (msg.type === "review" && typeof msg.id === "string") {
        if (members.length >= limit) return signal({ type: "decline", id: msg.id });
        state.review = msg.id;
        state.status = msg.match ? "Match found" : "Join request";
        accepted = false;
      } else if (msg.type === "waiting") state.status = nearby ? "Looking for a nearby player…" : "Looking for a match…";
      else if (msg.type === "cancelled") {
        state.review = undefined;
        accepted = false;
        state.status = "Request ended";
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
        me = msg.me;
        members = list;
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
  update();
  return {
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
      if (!page || state.ended || !state.connected) return false;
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
