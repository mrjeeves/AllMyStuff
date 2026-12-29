import type { Action } from "./app-room";
import type { Installation } from "./fleet-apps";
import { roomTransport } from "./room-transport";
import { roomPlayers, type PlayerSource } from "./room-players";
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
type Packet = {
  type: string; key?:string; members?: string[]; kind?: string; sdp?: string; to?: string; id?: string; lobby?:boolean;
  session?:string; epoch?:number; revision?:number; keys?:string[]; generation?:number;
};
const valid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
// Only the AMS shell sees a seat. The replacement device creates its own
// ephemeral signing key. No key material or Chat identity goes to a game.
export type RoomSeat = {
  me:string; members:string[]; keys:string[]; session:string; epoch:number; revision:number;
  code:string; matching:boolean; local:boolean;
};
const keyOk=(s:unknown):s is string=>typeof s==="string" && /^[0-9a-f]{64}$/.test(s);
export function validSeat(s:RoomSeat,limit:number) {
  return !!s && valid(s.me) && valid(s.session) && Number.isSafeInteger(s.epoch) && s.epoch>=0 &&
    Number.isSafeInteger(s.revision) && s.revision>0 && Array.isArray(s.members) &&
    s.members.length>0 && s.members.length<=limit && (!s.matching || s.members.length===2) && s.members.every(valid) && s.members.includes(s.me) &&
    new Set(s.members).size===s.members.length && Array.isArray(s.keys) && s.keys.length===s.members.length &&
    s.keys.every(keyOk) && new Set(s.keys).size===s.keys.length && typeof s.local==="boolean" &&
    typeof s.matching==="boolean" && (!s.local || s.matching) && typeof s.code==="string" && (s.matching ? s.code==="" : /^\d{9}$/.test(s.code));
}
export interface RoomSocket {
  seat():RoomSeat;
  approve(key:string,previous:RoomSeat):Promise<void>;
  signer():string;
  abandon():void;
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
export function publicRoom(record: Installation, action: Action, number: string, nearby: boolean | "browse" | "nearby" = false,
  hasLink: (id:string)=>boolean = () => false, lobby=false, returning?:RoomSeat, expectedRoom?:string): RoomSocket {
  // A secure web page opening the plain LAN socket would run mixed content.
  // Keep the native bridge separate from the offline QR and relay routes.
  if (nearby === true && !isTauri()) throw new Error("Use offline QR pairing in the web app.");
  if(returning && (!record.app.page?.dropIn || !validSeat(returning,record.app.page.players??8)))throw Error("Invalid game seat.");
  const me = returning?.me ?? crypto.randomUUID(),
    matching = action === "match";
  const dropIn = !!record.app.page?.dropIn;
  let session = "";
  let epoch = 0, revision = 0;
  const code =
    returning ? returning.code : action === "host" ? String(100000000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000000)) : number;
  const browsing = nearby === "browse" || nearby==="nearby";
  const players = roomPlayers();
  const visible = () => players.list().filter(p=>nearby!=="nearby" || p.source!=="online");
  let signer="";
  let localMatch = nearby === true;
  let routes: ReturnType<typeof roomTransport> | undefined;
  let codec: Codec | undefined,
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
  // A transfer is pinned to this exact roster. Approval alone never moves
  // a seat. Only a verified event from its designated replacement can do so.
  const moves = new Map<string,{key:string; until:number}>();
  let transfer:{key:string; missing:Set<string>; done:()=>void}|undefined;
  let standby=!!returning;
  let retries:ReturnType<typeof setInterval>|undefined;
  function seat():RoomSeat {
    const snapshot={me,members:[...members],keys:members.map(id=>id===me?signer:signers.get(id)!),
      session,epoch,revision,code:matching?"":code,matching,local:localMatch};
    if(!dropIn || closed || standby || pending || !validSeat(snapshot,record.app.page?.players??8) ||
       api.readyState!==1) throw Error("Wait for the room to reconnect before moving it.");
    return snapshot;
  }
  function approve(key:string, previous:RoomSeat) {
    if(!keyOk(key) || previous.keys.includes(key) || transfer ||
        JSON.stringify(seat())!==JSON.stringify(previous)) throw Error("The room changed. Try again.");
    const missing=new Set(members.filter(id=>id!==me));
    if(!missing.size)return Promise.resolve();
    return new Promise<void>((resolve,reject)=>{
      const ask=()=>{for(const id of missing)transmit(id,{type:"move",session,epoch,key});};
      const retry=setInterval(ask,1100);
      const timeout=setTimeout(()=>finishMove(false),9000);
      function finishMove(ok:boolean){
        clearInterval(retry);clearTimeout(timeout);transfer=undefined;
        if(ok)resolve();else reject(Error("A player could not confirm the move. Keep playing here."));
      }
      transfer={key,missing,done:()=>finishMove(true)};
      ask();
    });
  }
  function activate() {
    if(!returning || !standby || api.readyState!==1) throw Error("Room connection unavailable.");
    standby=false;
    members=[...returning.members]; owner=members[0]; session=returning.session;
    epoch=returning.epoch;revision=returning.revision;localMatch=returning.local;
    members.forEach((id,i)=>{if(id!==me){signers.set(id,returning.keys[i]);last.set(id,Date.now());}});
    lastSeen=Date.now();
    // Re-send the signed arrival until peers have had time to repair their
    // channels. The same signer cannot trigger a second replacement.
    const announce=()=>{for(const peer of members)if(peer!==me)transmit(peer,{type:"moved",session,epoch});};
    announce();
    let count=0;
    retries=setInterval(()=>{if(++count>=12)clearInterval(retries);else announce();},1000);
    roster();
  }
  const emit = (data: object) => {
    if (!closed) api.onmessage?.({ data: JSON.stringify(data) });
  };
  function refresh() {
    if (browsing && !pending && !members.length)
      emit({ type: "players", me, players: visible() });
  }
  let writes = Promise.resolve(),
    reads = Promise.resolve();
  function transmit(to?: string, packet?: Packet, local = localMatch) {
    const path = !to ? "all" : local ? "local" : "online";
    writes = writes
      .then(async () => {
        if (!codec || !routes) return;
        const msg = packet
          ? { kind: "offer", peer_id: me, offer_id: "ams-app-room-v1", sdp: JSON.stringify(packet) }
          : { kind: "announce", peer_id: me };
        const data = await codec.publish(to, JSON.stringify(msg));
        if (data) routes.send(data, path);
      })
      .catch(fail);
  }
  function publishRoster(peer:string) {
    transmit(peer, { type: "roster", members, lobby, ...(dropIn ? {
      session, epoch, revision, keys: members.map(id => id === me ? signer : signers.get(id)!)
    } : {}) });
  }
  function roster() {
    if (dropIn && !session && owner === me) session = crypto.randomUUID();
    if (owner === me) revision++;
    emit({ type: "joined", me, members, code: !matching && owner === me ? code : undefined, local: localMatch, lobby,
      ...(dropIn ? {session,epoch} : {}) });
    if (owner === me) for (const peer of members.slice(1)) publishRoster(peer);
  }
  // Only the approved owner supplies the admission order. Pin the verified
  // temporary signing keys before accepting signals from the other guests.
  function installRoster(msg:Packet, list:string[]) {
    const {keys} = msg;
    if (!valid(msg.session) || (session && session !== msg.session) ||
        typeof msg.epoch!=="number" || !Number.isSafeInteger(msg.epoch) || msg.epoch < 0 || (session && msg.epoch !== epoch) ||
        typeof msg.revision!=="number" || !Number.isSafeInteger(msg.revision) || msg.revision <= revision ||
        !Array.isArray(keys) || keys.length !== list.length || new Set(keys).size !== list.length ||
        !keys.every((key,i) => {
          const pinned = list[i] === me ? signer : signers.get(list[i]);
          return typeof key === "string" && /^[0-9a-f]{64}$/.test(key) && (!pinned || pinned === key);
        })) return false;
    session = msg.session;
    epoch = msg.epoch;
    revision = msg.revision;
    list.forEach((id,i) => {
      if (id !== me) signers.set(id,keys[i]);
      if (!members.includes(id)) last.set(id,Date.now());
    });
    return true;
  }
  function cancel() {
    if (pending) {
      ignored.add(pending);
      players.remove(pending);
    }
    localMatch = nearby === true;
    pending = "";
    approved = agreed = false;
    if (!members.length) owner = "";
    emit({ type: "cancelled" });
    refresh();
  }
  function admit() {
    if (!pending || !approved || !agreed || owner !== me) return;
    members = members.length ? [...members, pending] : [me, pending];
    last.set(pending, Date.now());
    pending = "";
    approved = agreed = false;
    roster();
  }
  function choose(peer: string) {
    if (!browsing || pending || members.length) return;
    const player = visible().find(p => p.id === peer);
    if (!player) return refresh();
    localMatch = player.source === "local";
    owner = me < peer ? me : peer;
    pending = peer;
    approved = true;
    agreed = false;
    lastSeen = Date.now();
    emit({ type: "inviting", id: peer });
    // Either side can pick a player. Keep the existing deterministic owner
    // and answer only that player's invitation if the picks cross.
    transmit(peer, { type: owner === me ? "invite" : "knock" });
  }
  function review(peer: string, source: PlayerSource) {
    localMatch = source === "local";
    pending = peer;
    approved = agreed = false;
    lastSeen = Date.now();
    const binding = !matching && signer && signers.get(peer) ? {
      host:owner, guest:owner===me ? peer : me, hostKey:owner===me ? signer : signers.get(peer),
      guestKey:owner===me ? signers.get(peer) : signer
    } : undefined;
    emit({ type: "review", id: peer, match: matching, binding });
  }
  function leave(peer: string) {
    if (!members.includes(peer)) return;
    moves.delete(peer);
    if (matching || (!dropIn && peer === owner)) return finish();
    if (dropIn && peer !== owner && owner !== me) return;
    members = members.filter((m) => m !== peer);
    last.delete(peer);
    if (dropIn) {
      if (peer === owner) {
        owner = members[0];
        epoch++;
        revision = 0;
      }
      roster();
      if (owner === me) transmit();
      return;
    }
    emit({ type: "left", peer });
    if (owner === me) for (const p of members.slice(1)) transmit(p, { type: "left", id: peer });
  }
  function receive(peer: string, msg: Packet, source: PlayerSource) {
    if (!valid(peer) || peer === me || ignored.has(peer) || !msg) return;
    // A recently advertised player may already be considering another invitation.
    if (matching && (msg.type === "knock" || msg.type === "invite") &&
        ((pending && peer !== pending) || (members.length && !members.includes(peer)) ||
         (nearby==="nearby" && !pending && source==="online" && !visible().some(p=>p.id===peer)))) {
      transmit(peer, { type: "decline" }, source === "local");
      return;
    }
    if (msg.type === "invite" && approved && owner === peer && pending === peer) {
      transmit(peer, { type: "accept" });
    } else if (
      msg.type === "knock" &&
      !pending &&
      members.length < (record.app.page?.players ?? 8) &&
      !members.includes(peer) &&
      ((!matching && owner === me) || (matching && !members.length && me < peer))
    ) {
      owner = me;
      review(peer, source);
      transmit(peer, { type: "invite" });
    } else if (
      msg.type === "invite" &&
      !members.length &&
      !pending &&
      (action === "join" || (matching && peer < me))
    ) {
      owner = peer;
      review(peer, source);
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
      // A closed game joins as a new player with normal mutual approval.
      // Never attach its channels to a different session reusing the number.
      if (expectedRoom && msg.session!==expectedRoom) return finish();
      if (dropIn && !installRoster(msg,list)) return;
      pending = "";
      lobby = !dropIn && msg.lobby===true && (!members.length || lobby);
      members = list;
      lastSeen = Date.now();
      roster();
    } else if (!dropIn && msg.type === "left" && peer === owner && msg.id) leave(msg.id);
    else if (members.includes(peer)) {
      last.set(peer, Date.now());
      if (peer === owner) lastSeen = Date.now();
      if(dropIn && msg.session===session && msg.epoch===epoch && keyOk(msg.key)) {
        if(msg.type==="move" && msg.key!==signer && ![...signers.values()].includes(msg.key)){
          moves.set(peer,{key:msg.key,until:Date.now()+30000});
          transmit(peer,{type:"move-check",session,epoch,key:msg.key});
        }else if(msg.type==="move-ok" && transfer?.key===msg.key){
          transfer.missing.delete(peer);
          if(!transfer.missing.size)transfer.done();
        }
      }
      if (msg.type === "bye") leave(peer);
      if (dropIn && owner === me && msg.type === "alive" &&
          (msg.epoch !== epoch || msg.revision !== revision)) publishRoster(peer);
      if (msg.type === "signal" && typeof msg.sdp === "string")
        emit({ type: "signal", from: peer, kind: msg.kind, sdp: msg.sdp, generation:msg.generation });
    }
  }
  function pulse() {
    if(standby)return;
    if (pending && Date.now() - lastSeen > 60000) cancel();
    refresh();
    if (api.readyState !== 1) return;
    if (((!matching && owner === me) || (matching && !members.length)) && !pending) transmit();
    for (const peer of members) {
      if (peer === me || (owner !== me && peer !== owner)) continue;
      if (dropIn && hasLink(peer)) last.set(peer,Date.now());
      if (!hasLink(peer) && Date.now() - (last.get(peer) ?? lastSeen) > 65000) leave(peer);
      else transmit(peer, { type: "alive", ...(dropIn ? {epoch,revision} : {}) });
    }
  }
  const timer = setInterval(pulse, 12000);
  function cleanup() {
    if (closed) return;
    closed = true;
    api.readyState = 3;
    clearInterval(timer);
    clearInterval(retries);
    routes?.close();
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
    seat,approve,signer:()=>signer,abandon:cleanup,
    readyState: 0,
    onopen: null,
    onclose: null,
    onerror: null,
    onmessage: null,
    close() {
      if (closed) return;
      if(standby)return cleanup();
      api.readyState = 2;
      clearInterval(timer);
      if (pending) transmit(pending, { type: "decline" });
      for (const peer of members)
        if (peer !== me && (dropIn || owner === me || peer === owner)) transmit(peer, { type: "bye" });
      void writes.finally(cleanup);
    },
    send(raw) {
      const msg: Packet = JSON.parse(raw);
      if(standby){if(msg.type===action)activate();return;}
      if (msg.type === action) {
        if (action === "host") roster();
        else if (matching) emit({ type: "waiting" });
        pulse();
      } else if (msg.type==="start" && action==="host" && lobby && members.length>1 && !pending) {
        lobby=false;
        emit({type:"started"});
        for(const peer of members.slice(1))transmit(peer,{type:"roster",members,lobby});
      } else if (dropIn && msg.type === "depart" && msg.id) {
        leave(msg.id);
      } else if (msg.type === "choose" && msg.id) {
        choose(msg.id);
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
      ...(record.app.page ? [dropIn ? "page-drop-in-v1" : "page-v1",record.app.version,record.app.page.players ?? 8] : [])]);
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name)));
    const mesh = "amsapp-" + Array.from(bytes.slice(0, 24), (b) => b.toString(16).padStart(2, "0")).join("");
    if (closed) return;
    const transport = await venue(mesh, me);
    if (closed) {
      transport.close();
      return;
    }
    codec = transport;
    // Read our temporary public signer locally. No Chat identity goes to
    // the venue. Only verified venue events supply the remote signer.
    if ((!matching || dropIn) && record.app.page) {
      const frame=await transport.publish(undefined,JSON.stringify({kind:"announce",peer_id:me}));
      if (closed) return;
      if (frame) signer=JSON.parse(frame)?.[1]?.pubkey ?? "";
      if (dropIn && !signer) return fail();
    }
    let started = false;
    routes = roomTransport(nearby==="nearby" ? "browse" : nearby, mesh, transport.subscriptions, () => {
      if (closed) return;
      api.readyState = 1;
      if (!started) { started = true; api.onopen?.(); }
      else { pulse(); emit({type:"resumed"}); }
    }, (path, offline) => {
      if (closed) return;
      if (nearby === true) return finish();
      players.lost(path);
      if (pending && browsing && localMatch === (path === "local")) cancel();
      else refresh();
      if (!offline) return;
      api.readyState = 0;
      emit({type:"reconnecting"});
    }, processFrame);
    // The codec delivers a signed event just once across all sockets.
    // A second copy can improve its label, never repeat a negotiation.
    const announcements = new Map<string, { peer: string; sent: number }>();
    function processFrame(frame: unknown[], source: PlayerSource, url?: string) {
      reads = reads
        .then(async () => {
          if (closed) return;
          const event = frame[2] as { pubkey?: string; id?: string; created_at?: number; sig?: string };
          const msg = await transport.receive(JSON.stringify(frame));
          if (closed) return;
          const key = event?.id && event.sig && event.id + event.sig;
          const previous = key && announcements.get(key);
          if (!msg && previous && !ignored.has(previous.peer)) {
            players.seen(previous.peer, source, previous.sent);
            refresh();
          }
          if (!msg || !valid(msg.from) || msg.peer_id !== msg.from) return;
          if (url) routes?.received(url);
          const signer = event.pubkey;
          if (!signer) return;
          // Before the old seat leaves, round-trip a signed challenge from
          // each current player through the replacement's actual room route.
          // On standby, do not admit players or negotiate data channels.
          if(standby && returning) {
            if(msg.kind!=="offer" || msg.offer_id!=="ams-app-room-v1" || !msg.sdp ||
                returning.keys[returning.members.indexOf(msg.from)]!==signer)return;
            let check:Packet;
            try {check=JSON.parse(msg.sdp);} catch {return;}
            if(check?.type==="move-check" && check.session===returning.session &&
                check.epoch===returning.epoch && check.key===api.signer())
              transmit(msg.from,{type:"move-reply",session:check.session,epoch:check.epoch},returning.local);
            return;
          }
          if (signers.has(msg.from) && signers.get(msg.from) !== signer) {
            const move=moves.get(msg.from);
            if(!dropIn || msg.kind!=="offer" || !members.includes(msg.from) || !move || move.until<Date.now() ||
                move.key!==signer || msg.offer_id!=="ams-app-room-v1" || !msg.sdp) return;
            let arrived:Packet;
            try {arrived=JSON.parse(msg.sdp);} catch {return;}
            if(arrived?.session!==session || arrived.epoch!==epoch)return;
            if(arrived.type==="move-reply"){
              transmit(msg.from,{type:"move-ok",session,epoch,key:signer});
              return;
            }
            if(arrived.type!=="moved")return;
            moves.delete(msg.from);
            signers.set(msg.from,signer);
            last.set(msg.from,Date.now());
            emit({type:"replaced",peer:msg.from});
            if(owner===me)roster();
            return;
          }
          const firstSeen = !signers.has(msg.from);
          if (firstSeen && signers.size >= 128) return;
          signers.set(msg.from, signer);
          if (
            msg.kind === "announce" &&
            !members.length &&
            !pending &&
            !ignored.has(msg.from)
          ) {
            if (browsing && key && event.created_at) {
              const sent = event.created_at * 1000;
              if (announcements.size >= 256) announcements.delete(announcements.keys().next().value!);
              announcements.set(key, { peer: msg.from, sent });
              players.seen(msg.from, source, sent);
              refresh();
              if (firstSeen) transmit();
            } else if (action === "join" || (matching && me > msg.from)) transmit(msg.from, { type: "knock" });
            // The bridge keeps no presence history. A later arrival may
            // need our announcement to initiate instead of waiting 12s.
            else if (matching && firstSeen) transmit();
          } else if (msg.kind === "offer" && msg.offer_id === "ams-app-room-v1" && msg.sdp) {
            try {
              receive(msg.from, JSON.parse(msg.sdp), source);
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
