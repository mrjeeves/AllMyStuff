import type { Action } from "./app-room";
import type { Installation } from "./fleet-apps";
import { roomRelays } from "./room-relays";
import { wifiGroup } from "./wifi-group";
import { isTauri } from "./tauri";

// No persistent device name, fleet key, Support directory or application
// endpoint. Only the platform venue and a short-lived random peer ID.
type Envelope = { from: string; peer_id: string; kind: string; sdp?: string; offer_id?: string };
type Codec = {
  subscriptions: string[];
  publish: (to: string | undefined, body: string) => Promise<string | null>;
  receive: (text: string) => Promise<Envelope | null>;
  close: () => void;
};
type WasmVenue = {
  subscriptions: (now: number, discovery: boolean) => string[];
  publish: (to: string | undefined, body: string, now: number) => string | undefined;
  receive: (text: string, now: number) => string | undefined;
  free: () => void;
};
const now = () => Math.floor(Date.now() / 1000);
async function venue(mesh: string, session: string): Promise<Codec> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const request = <T>(action: string, value?: string, to?: string) =>
      invoke<T>("app_room_codec", { action, session, value, to });
    return {
      subscriptions: await request<string[]>("open", mesh),
      publish: (to, body) => request("publish", body, to),
      receive: (text) => request("receive", text),
      close: () => void request("close").catch(() => {}),
    };
  }
  const { loadBrowserCore } = await import("./browser/browser-presence");
  const { BrowserVenue } = (await loadBrowserCore()) as unknown as {
    BrowserVenue: new (mesh: string, session: string) => WasmVenue;
  };
  const codec = new BrowserVenue(mesh, session);
  return {
    subscriptions: codec.subscriptions(now(), false),
    publish: async (to, body) => codec.publish(to, body, now()) ?? null,
    receive: async (raw) => JSON.parse(codec.receive(raw, now()) ?? "null") as Envelope | null,
    close: () => codec.free(),
  };
}
type Packet = { type: string; members?: string[]; kind?: string; sdp?: string; to?: string; id?: string };
const valid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export interface RoomSocket {
  readyState: number;
  close: () => void;
  send: (data: string) => void;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
}
// Host admission and pair matching live at the edges. A directed invitation
// and mutual acceptance must precede any exchange of WebRTC descriptions.
export function publicRoom(record: Installation, action: Action, number: string, nearby: boolean | "wifi" = false,
  hasLink: (id:string)=>boolean = () => false): RoomSocket {
  // A secure web page opening the plain LAN socket would run mixed content.
  // Keep the native bridge separate from the offline QR and relay routes.
  if (nearby === true && !isTauri()) throw new Error("Use offline QR pairing in the web app.");
  const me = crypto.randomUUID(),
    matching = action === "match";
  const code =
    action === "host" ? String(100000000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000000)) : number;
  let routes: ReturnType<typeof roomRelays> | undefined;
  let socket: WebSocket | undefined,
    codec: Codec | undefined,
    closed = false;
  let owner = action === "host" ? String(me) : "",
    pending = "",
    approved = false,
    agreed = false;
  let members: string[] = action === "host" ? [me] : [],
    lastSeen = Date.now();
  const last = new Map<string, number>(),
    ignored = new Set<string>(),
    signers = new Map<string, string>();
  const emit = (data: object) => {
    if (!closed) api.onmessage?.({ data: JSON.stringify(data) });
  };
  let writes = Promise.resolve(),
    reads = Promise.resolve();
  function transmit(to?: string, packet?: Packet) {
    writes = writes
      .then(async () => {
        if (!codec || (!routes && socket?.readyState !== 1)) return;
        const msg = packet
          ? { kind: "offer", peer_id: me, offer_id: "ams-app-room-v1", sdp: JSON.stringify(packet) }
          : { kind: "announce", peer_id: me };
        const data = await codec.publish(to, JSON.stringify(msg));
        if (data && routes) routes.send(data);
        else if (data && socket?.readyState === 1) socket.send(data);
      })
      .catch(fail);
  }
  function roster() {
    emit({ type: "joined", me, members, code: action === "host" ? code : undefined });
    if (owner === me) for (const peer of members.slice(1)) transmit(peer, { type: "roster", members });
  }
  function cancel() {
    if (pending) ignored.add(pending);
    pending = "";
    approved = agreed = false;
    if (!members.length) owner = "";
    emit({ type: "cancelled" });
  }
  function admit() {
    if (!pending || !approved || !agreed || owner !== me) return;
    members = members.length ? [...members, pending] : [me, pending];
    last.set(pending, Date.now());
    pending = "";
    approved = agreed = false;
    roster();
  }
  function review(peer: string) {
    pending = peer;
    approved = agreed = false;
    lastSeen = Date.now();
    emit({ type: "review", id: peer, match: matching });
  }
  function leave(peer: string) {
    if (!members.includes(peer)) return;
    if (peer === owner || matching) return finish();
    members = members.filter((m) => m !== peer);
    last.delete(peer);
    emit({ type: "left", peer });
    if (owner === me) for (const p of members.slice(1)) transmit(p, { type: "left", id: peer });
  }
  function receive(peer: string, msg: Packet) {
    if (!valid(peer) || peer === me || ignored.has(peer) || !msg) return;
    if (
      msg.type === "knock" &&
      !pending &&
      members.length < (record.app.page?.players ?? 8) &&
      !members.includes(peer) &&
      (action === "host" || (matching && !members.length && me < peer))
    ) {
      owner = me;
      review(peer);
      transmit(peer, { type: "invite" });
    } else if (
      msg.type === "invite" &&
      !members.length &&
      !pending &&
      (action === "join" || (matching && peer < me))
    ) {
      owner = peer;
      review(peer);
    } else if (msg.type === "accept" && peer === pending && owner === me) {
      agreed = true;
      admit();
    } else if (msg.type === "decline" && peer === pending) cancel();
    else if (
      msg.type === "roster" &&
      peer === owner &&
      peer !== me &&
      (members.length || (pending === peer && approved))
    ) {
      const list = msg.members;
      if (
        !Array.isArray(list) ||
        list[0] !== owner ||
        !list.includes(me) ||
        list.length > (matching ? 2 : record.app.page?.players ?? 8) ||
        !list.every(valid) ||
        new Set(list).size !== list.length
      )
        return;
      pending = "";
      members = list;
      lastSeen = Date.now();
      roster();
    } else if (msg.type === "left" && peer === owner && msg.id) leave(msg.id);
    else if (members.includes(peer)) {
      last.set(peer, Date.now());
      if (peer === owner) lastSeen = Date.now();
      if (msg.type === "bye") leave(peer);
      if (msg.type === "signal" && typeof msg.sdp === "string")
        emit({ type: "signal", from: peer, kind: msg.kind, sdp: msg.sdp });
    }
  }
  function pulse() {
    if (api.readyState !== 1) return;
    if (pending && Date.now() - lastSeen > 60000) cancel();
    if ((action === "host" || (matching && !members.length)) && !pending) transmit();
    for (const peer of members) {
      if (peer === me || (owner !== me && peer !== owner)) continue;
      if (!hasLink(peer) && Date.now() - (last.get(peer) ?? lastSeen) > 65000) leave(peer);
      else transmit(peer, { type: "alive" });
    }
  }
  const timer = setInterval(pulse, 12000);
  function cleanup() {
    if (closed) return;
    closed = true;
    api.readyState = 3;
    clearInterval(timer);
    routes?.close();
    socket?.close();
    codec?.close();
  }
  function fail() {
    if (!closed) {
      cleanup();
      api.onerror?.();
    }
  }
  function finish() {
    if (!closed) {
      cleanup();
      api.onclose?.();
    }
  }
  const api: RoomSocket = {
    readyState: 0,
    onopen: null,
    onclose: null,
    onerror: null,
    onmessage: null,
    close() {
      if (closed) return;
      api.readyState = 2;
      clearInterval(timer);
      for (const peer of members)
        if (peer !== me && (owner === me || peer === owner)) transmit(peer, { type: "bye" });
      void writes.finally(cleanup);
    },
    send(raw) {
      const msg: Packet = JSON.parse(raw);
      if (msg.type === action) {
        if (action === "host") roster();
        else if (matching) emit({ type: "waiting" });
        pulse();
      } else if (pending && msg.id === pending) {
        if (msg.type === "decline") {
          transmit(pending, { type: "decline" });
          cancel();
        } else if (msg.type === "accept") {
          approved = true;
          if (owner === me) admit();
          else transmit(pending, { type: "accept" });
        }
      } else if (msg.type === "signal" && msg.to && members.includes(msg.to)) transmit(msg.to, msg);
    },
  };
  async function open() {
    const name = JSON.stringify([record.app.id, record.mode, matching ? "match" : code,
      ...(nearby === "wifi" ? ["wifi-v1", await wifiGroup()] : []),
      ...(record.app.page ? ["page-v1",record.app.version,record.app.page.players ?? 8] : [])]);
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name)));
    const mesh = "amsapp-" + Array.from(bytes.slice(0, 24), (b) => b.toString(16).padStart(2, "0")).join("");
    if (closed) return;
    const transport = await venue(mesh, me);
    if (closed) {
      transport.close();
      return;
    }
    codec = transport;
    if (nearby !== true) {
      let started = false;
      routes = roomRelays(transport.subscriptions, () => {
        if (closed) return;
        api.readyState = 1;
        if (!started) { started = true; api.onopen?.(); }
        else { pulse(); emit({type:"resumed"}); }
      }, () => {
        if (closed) return;
        api.readyState = 0;
        emit({type:"reconnecting"});
      }, processFrame);
      return;
    }
    const ws = (socket = new WebSocket("ws://ams.local:47837/ams/rooms/v1/" + mesh));
    ws.onopen = () => {
      for (const sub of transport.subscriptions) ws.send(sub);
      api.readyState = 1;
      api.onopen?.();
    };
    ws.onerror = fail;
    ws.onclose = finish;
    ws.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > 65536) return;
      try { processFrame(JSON.parse(data)); } catch { /* Ignore malformed frames. */ }
    };
    function processFrame(frame: unknown[], source?: string) {
      reads = reads
        .then(async () => {
          if (closed) return;
          if (frame?.[0] === "CLOSED") return fail();
          if (frame?.[0] !== "EVENT") return;
          const msg = await transport.receive(JSON.stringify(frame));
          if (closed || !msg || !valid(msg.from) || msg.peer_id !== msg.from) return;
          if (source) routes?.received(source);
          const signer = (frame[2] as {pubkey?:string})?.pubkey;
          if (!signer || (signers.has(msg.from) && signers.get(msg.from) !== signer)) return;
          const firstSeen = !signers.has(msg.from);
          if (firstSeen && signers.size >= 128) return;
          signers.set(msg.from, signer);
          if (
            msg.kind === "announce" &&
            !members.length &&
            !pending &&
            !ignored.has(msg.from)
          ) {
            if (action === "join" || (matching && me > msg.from)) transmit(msg.from, { type: "knock" });
            // The bridge keeps no presence history. A later arrival may
            // need our announcement to initiate instead of waiting 12s.
            else if (matching && firstSeen) transmit();
          } else if (msg.kind === "offer" && msg.offer_id === "ams-app-room-v1" && msg.sdp) {
            try {
              receive(msg.from, JSON.parse(msg.sdp));
            } catch {
              /* Ignore malformed peer packets. */
            }
          }
        })
        .catch(fail);
    };
  }
  void open().catch(fail);
  return api;
}
