import { scopedGrantId } from "../catalog";
import type { Grant, FileEntry, FileEvent } from "../types";

const control = "allmystuff/control/v1";
const media = "allmystuff/media/v1";
type Send = (peer: string, channel: string, payload: unknown) => boolean;
type Index = Map<string, { file?: File; entry: FileEntry }>;
type Publication = { peer: string; grant: Grant; index: Index };
type Session = { pub: Publication; mapping: string; ready: boolean; seq: number; pending: number };
export type PublishedFolder = { key: string; peer: string; grant: Grant; count: number };

function snapshot(files: File[]) {
  if (!files.length || files.length > 2048) throw new Error("Select between 1 and 2,048 files.");
  const index: Index = new Map();
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split("/");
    if (parts.length > 32 || parts.some(p => !p || p === "." || p === ".." || /[\\:\p{Cc}]/u.test(p) || p.length > 255))
      throw new Error("Unsupported name or directory depth.");
    let path = "";
    parts.forEach((name, i) => {
      path += "/" + name;
      const dir = i !== parts.length - 1;
      const existing = index.get(path);
      if (existing && (!dir || !existing.entry.dir)) throw new Error("Files must have distinct names.");
      index.set(path, { file: dir ? undefined : file, entry: { name, dir, size: dir ? 0 : file.size,
        modified: Math.floor(file.lastModified / 1000), symlink: false } });
    });
  }
  return index;
}

/** Only serve selected immutable File handles. No host paths, mutable directory
 * handles, inherited shares, or implicit grant to other members of a fleet. */
export function createPublisher(id: string, name: () => string, send: Send,
  changed: (rows: PublishedFolder[]) => void, inFleet: (peer: string) => boolean) {
  const publications = new Map<string, Publication>();
  const sessions = new Map<string, Session>();
  const local = id.split("-")[0];
  let online = new Set<string>();
  function update() {
    changed([...publications].map(([key, {peer,grant,index}]) => ({
      key, peer, grant, count: [...index.values()].filter(x => x.file).length,
    })));
  }
  function invite(peer: string) {
    const grants = [...publications.values()].filter(p => p.peer === peer).map(p => p.grant);
    return send(peer, control, { t: "share", kind: "invite", from: { id: "person:" + local, name: name() }, grants });
  }
  function revoke(key: string) {
    const pub = publications.get(key);
    if (!pub) return;
    publications.delete(key);
    for (const [route, s] of sessions) if (s.pub === pub) {
      sessions.delete(route);
      send(pub.peer, control, { t: "route", kind: "teardown", route_id: route });
    }
    send(pub.peer, control, { t: "share", kind: "revoke", grant_id: pub.grant.id });
    update();
  }

  async function serve(route: string, session: Session, msg: FileEvent) {
    const {index,peer} = session.pub;
    const {req} = msg;
    const reply = (event: FileEvent) => sessions.get(route) === session &&
      send(peer, media, { t:"file", route, seq: ++session.seq, ...event });
    try {
      if (!("path" in msg) || typeof msg.path !== "string") throw Error();
      const path = msg.path === "/" ? "" : msg.path;
      const node = index.get(path);
      if (msg.kind === "check") return reply({ kind:"exists", req, exists: !path || !!node });
      if (msg.kind === "stat" && node) return reply({kind:"metadata",req,entry:node.entry});
      if (msg.kind === "list" && (!path || node?.entry.dir)) {
        const entries = [...index].filter(([p]) => p.slice(0,p.lastIndexOf("/")) === path).map(([,v]) => v.entry);
        const start = Number(msg.cursor || 0);
        const limit = Math.min(32, Math.max(1, Math.floor(msg.limit || 32)));
        if (!Number.isSafeInteger(start) || start < 0) throw Error();
        return reply({ kind:"entries", req, home:"/", path:path||"/", entries:entries.slice(start,start+limit),
          next_cursor: start + limit < entries.length ? String(start + limit) : null });
      }
      if ((msg.kind !== "read_range" && msg.kind !== "read") || !node?.file) throw Error();
      const file = node.file;
      let offset = msg.kind === "read" ? 0 : msg.offset;
      const len = msg.kind === "read" ? file.size : msg.len;
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > file.size ||
        !Number.isSafeInteger(len) || len < 0 || len > 64 * 1024 * 1024) throw Error();
      const end = Math.min(file.size, offset + len);
      do {
        const next = Math.min(offset + 12 * 1024, end);
        const data = new Uint8Array(await file.slice(offset,next).arrayBuffer());
        if (!reply({kind:"chunk",req,data:btoa(String.fromCharCode(...data)),total:file.size,eof:next===end})) break;
        offset = next;
      } while (offset < end);
    } catch {
      reply({kind:"err",req,reason:"This browser share is read-only. Only the selected files are available."});
    } finally { session.pending--; }
    return false;
  }
  return {
    revoke,
    reset() { for (const key of publications.keys()) revoke(key); },
    peers(next: Set<string>) {
      const prior = online;
      online = next;
      for (const [key, pub] of publications) if (inFleet(pub.peer)) revoke(key);
      for (const [route,s] of sessions) if (!next.has(s.pub.peer)) sessions.delete(route);
      for (const peer of next) if (!prior.has(peer) && [...publications.values()].some(p=>p.peer===peer)) invite(peer);
    },
    publish(peer: string, label: string, files: File[]) {
      if (!online.has(peer) || peer.split("-")[0] === local || inFleet(peer))
        throw new Error("Choose a connected device outside your fleet.");
      const index = snapshot(files);
      if (publications.size >= 16) throw new Error("Stop a share before adding another.");
      const key = "webro" + crypto.randomUUID().replaceAll("-", "");
      const capability = local + ":folder:" + key;
      const grant: Grant = { id: scopedGrantId("person:" + peer,"storage","provide",capability),
        label: label.trim().slice(0,96) || "Browser files", media:"storage", role:"provide", capability };
      publications.set(key, {peer,index,grant});
      if (!invite(peer)) { publications.delete(key); throw new Error("The recipient disconnected."); }
      update();
      return grant.id;
    },
    receive(peer: string, channel: string, payload: unknown) {
      if (!online.has(peer) || !payload || typeof payload !== "object") return;
      const msg = payload as { t:string; kind:string; folder:string; mapping:string; request:string; route:string; route_id:string };
      if (channel === control && msg.t === "app" && msg.kind === "map_folder") {
        const pub = publications.get(msg.folder);
        if (!pub || pub.peer !== peer || ![msg.mapping,msg.request].every(v=>typeof v==="string" && v.length && v.length<=128)) return;
        const from = pub.grant.capability!, to = peer + ":storage-in";
        const route = "route:" + from + "→" + to;
        sessions.set(route,{pub,mapping:msg.mapping,ready:false,seq:0,pending:0});
        if (!send(peer,control,{t:"route",kind:"offer",route:{id:route,from,to,media:"storage"},video:[],audio:[],
          drive:{label:pub.grant.label,mapping:msg.mapping,request:msg.request,mount:""}})) sessions.delete(route);
      } else if (channel === control && msg.t === "app" && msg.kind === "forget_drive") {
        for (const [r,s] of sessions) if (s.pub.peer === peer && s.mapping === msg.mapping) sessions.delete(r);
      } else if (channel === control && msg.t === "route") {
        const session = sessions.get(msg.route_id);
        if (session?.pub.peer !== peer) return;
        if (msg.kind === "accept") session.ready = true;
        if (msg.kind === "teardown" || msg.kind === "reject") sessions.delete(msg.route_id);
      } else if (channel === media && msg.t === "file") {
        const session = sessions.get(msg.route);
        const event = payload as FileEvent;
        if (session?.pub.peer !== peer || !session.ready || !Number.isSafeInteger(event.req) || session.pending >= 12) return;
        session.pending++;
        void serve(msg.route, session, event);
      }
    },
  };
}
