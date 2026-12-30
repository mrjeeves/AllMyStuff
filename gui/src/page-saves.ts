import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { CanvasRecord } from "./files-canvas";
import type { CanvasMutation } from "./tauri";
import type { Installation } from "./fleet-apps";

export const saveLimit = 256 * 1024;
export const savePrefix = ":page-save/v1/";
const chunk = 5550; // 7400 base64 characters within an 8 KiB app preference.
const utf8 = new TextEncoder();
export const hash = (s: string) => bytesToHex(sha256(utf8.encode(s)));
export const writer = (device: string) => hash(device).slice(0, 24);

function validSave(value: unknown): value is string {
  if (typeof value !== "string" || value.length > saveLimit || utf8.encode(value).length > saveLimit) return false;
  try {
    const rows = JSON.parse(value);
    return Array.isArray(rows) && rows.every(pair => Array.isArray(pair) && pair.length === 2 &&
      typeof pair[0] === "string" && typeof pair[1] === "string");
  } catch { return false; }
}

// One bounded slot per writing device, independent of package version and Home
// layout. Causal history, not wall time, decides whether play has diverged.
export type Clock = Record<string, number>;
export type Revision = { digest: string; clock: Clock; at: number };
// A short-lived invitation to request admission again. This is shell
// metadata on the selected save, never part of the page's Storage facade.
export type RoomReturn = {code:string; session:string; version:string; mode:string};
type Checkpoint = Revision & { room?: RoomReturn };
type Save = Checkpoint & { value: string; actor: string };
type Preference = { enabled: boolean; base?: Checkpoint };
export type SaveChoice = { id: string; device: string; at: number; local: boolean; cleared: boolean };
export type SaveHost = {
  actor: string;
  records: () => readonly CanvasRecord[];
  commit: (changes: CanvasMutation[]) => Promise<void>;
};

export function validRevision(r: Revision) {
  return typeof r.digest === "string" && /^[a-f0-9]{64}$/.test(r.digest) &&
    Number.isSafeInteger(r.at) && r.at > 0 && r.at <= 8640000000000000 &&
    r.clock && typeof r.clock === "object" && !Array.isArray(r.clock) &&
    Object.entries(r.clock).every(([id,n]) => /^[a-f0-9]{24}$/.test(id) && Number.isSafeInteger(n) && n > 0);
}
export function covers(a: Clock, b: Clock) {
  return Object.entries(b).every(([id,n]) => (a[id] ?? 0) >= n);
}
export function merge(clocks: Clock[]) {
  const result: Clock = {};
  for (const clock of clocks) for (const [id,n] of Object.entries(clock))
    result[id] = Math.max(result[id] ?? 0, n);
  return result;
}
function heads(prefix: string, rows: readonly CanvasRecord[]) {
  const parts = new Map(rows.filter(r => !r.deleted && r.kind === "preference" && r.id.startsWith(prefix))
    .map(r => [r.id,r]));
  const saves: Save[] = [];
  for (const [key,row] of parts) {
    if (key.slice(prefix.length).includes("/")) continue;
    const actor = row.stamp.actor;
    const meta = row.value as Checkpoint & { count: number };
    if (!meta || typeof meta !== "object" || key !== prefix + writer(actor) ||
        !validRevision(meta) || !meta.clock[writer(actor)] ||
        !Number.isInteger(meta.count) || meta.count < 1 || meta.count > Math.ceil(saveLimit / chunk)) continue;
    try {
      // A snapshot can arrive across several patches, in either order.
      // Never expose a mixture of two revisions to an app.
      const bytes = new Uint8Array(meta.count * chunk);
      let size = 0;
      for (let i = 0; i < meta.count; i++) {
        const part = parts.get(key + "/" + i);
        const data = (part?.value as {data?: unknown})?.data;
        if (part?.stamp.actor !== actor || typeof data !== "string" || data.length > 7400) throw Error();
        const raw = atob(data);
        for (let j = 0; j < raw.length; j++) bytes[size++] = raw.charCodeAt(j);
      }
      const value = new TextDecoder("utf-8", {fatal:true}).decode(bytes.subarray(0,size));
      if (validSave(value) && hash(value) === meta.digest)
        saves.push({ value, actor, digest:meta.digest, clock:meta.clock, at:meta.at, room:meta.room });
    } catch { /* Incomplete or invalid. Leave the local checkpoint intact. */ }
  }
  return saves.filter(a => !saves.some(b => covers(b.clock,a.clock) && !covers(a.clock,b.clock)))
    .sort((a,b) => b.at - a.at);
}

function encode(key: string, rev: Checkpoint, value: string, rows: readonly CanvasRecord[]) {
  const changes: CanvasMutation[] = [];
  const bytes = utf8.encode(value);
  const count = Math.ceil(bytes.length / chunk);
  const header = { ...rev, count };
  // An optional invitation must never displace the actual save.
  if (header.room && utf8.encode(JSON.stringify(header)).length > 8192) {
    delete header.room;
    delete rev.room;
  }
  if (utf8.encode(JSON.stringify(header)).length > 8192) throw Error("Too many devices in this save.");
  const previous = new Map(rows.filter(r => !r.deleted && r.id.startsWith(key + "/")).map(r => [r.id, r]));
  for (let i = 0; i < count; i++) {
    const id = key + "/" + i;
    const data = btoa(String.fromCharCode(...bytes.subarray(i * chunk, (i + 1) * chunk)));
    const old = previous.get(id);
    previous.delete(id);
    if (old && key.endsWith("/" + writer(old.stamp.actor)) && (old.value as {data?:unknown})?.data === data) continue;
    changes.push({ id, kind:"preference", value:{data}, deleted:false });
  }
  for (const id of previous.keys()) changes.push({ id, kind:"preference", value:null, deleted:true });
  changes.push({ id:key, kind:"preference", value:header, deleted:false });
  return changes;
}

// The iframe sees only the existing Storage facade. Sync choices, device identity,
// revision history and the fleet document stay in the parent window.
export function discardPageSave(fleet: string, device: string, record: Installation) {
  // Standalone launchers have used both null and "" for no fleet.
  for (const id of fleet ? [fleet] : ["",null]) {
    const scope = JSON.stringify([id, device, record.app.id, record.instance]);
    localStorage.removeItem("ams.page/v1:" + scope);
    localStorage.removeItem("ams.page-sync/v1:" + scope);
  }
}
export function pageStorage(fleet: string | null, device: string, record: Installation, host?: SaveHost) {
  const scope = JSON.stringify([fleet, device, record.app.id, record.instance]);
  const key = "ams.page/v1:" + scope;
  const prefs = "ams.page-sync/v1:" + scope;
  const prefix = savePrefix + record.app.id + "/" + record.instance + "/";
  const eligible = !!(host && fleet && device && record.instance && record.app.page);
  const me = host && writer(host.actor);
  function roomOf(save?:Checkpoint):RoomReturn|undefined {
    const room=save?.room;
    if(!room || !save || !record.app.page?.dropIn || record.app.signal ||
       room.version!==record.app.version || room.mode!==record.mode ||
       typeof room.code!=="string" || !/^\d{9}$/.test(room.code) ||
       typeof room.session!=="string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(room.session) ||
       save.at>Date.now()+60000 || Date.now()-save.at>=3600000)return;
    return {code:room.code,session:room.session,version:room.version,mode:room.mode};
  }
  function returnRoom(){
    const p=preference();
    if(p.enabled && p.base?.digest===hash(read()))return roomOf(p.base);
    return undefined;
  }
  function read() {
    try {
      const value = localStorage.getItem(key);
      if (validSave(value)) return value;
    } catch { /* Local storage may be unavailable in private browsing. */ }
    return "[]";
  }
  function write(value: unknown) {
    if (!validSave(value)) throw Error("Invalid app save.");
    if (value === "[]") localStorage.removeItem(key);
    else localStorage.setItem(key,value);
  }
  function preference(): Preference {
    if (eligible) try {
      const raw = localStorage.getItem(prefs);
      if (raw === null) return {enabled:true};
      const p = JSON.parse(raw);
      if (typeof p.enabled === "boolean" && (!p.base || validRevision(p.base))) return p;
    } catch { /* An unreadable preference is not permission to publish. */ }
    return {enabled:false};
  }
  function set(p: Preference) {
    localStorage.setItem(prefs,JSON.stringify(p));
    window.dispatchEvent(new Event("ams-page-sync"));
  }
  function plan() {
    const { enabled, base } = preference();
    const value = read(), digest = hash(value);
    const dirty = base ? base.digest !== digest : value !== "[]";
    const remote = eligible ? heads(prefix,host!.records()) : [];
    const current = remote.filter(s => !base || !covers(base.clock,s.clock));
    const options: Save[] = [];
    if (dirty || (base && !current.some(s => covers(s.clock,base.clock))))
      options.push({value, digest, actor:"", clock:base?.clock ?? {}, at:dirty ? 0 : base!.at});
    for (const s of current) if (!options.some(o => o.digest === s.digest)) options.push(s);
    // Bind a choice to the whole review. A late third branch must not be
    // silently discarded by accepting a prompt that offered only two.
    const review = current.map(s => JSON.stringify([s.digest,Object.entries(s.clock).sort()])).sort();
    const choices = options.map((s): SaveChoice => ({
      id:hash(JSON.stringify([s.digest,digest,review])),
      device:s.actor, at:s.at, local:!s.actor, cleared:s.value === "[]",
    }));
    return {enabled, base, dirty, current, options, choices};
  }
  async function publish(clock: Clock, force = false, room?:RoomReturn|null) {
    const p = preference();
    if (!host || !eligible || !me || !p.enabled) return;
    const value = read(), digest = hash(value);
    if (!force && (p.base ? digest === p.base.digest : value === "[]") &&
      (room===undefined || JSON.stringify(roomOf(p.base)??null)===JSON.stringify(room))) return;
    const next = merge([clock]);
    next[me] = (next[me] ?? 0) + 1;
    const base:Checkpoint = {clock:next, digest, at:Date.now()};
    const hint=room===undefined && p.base?.digest===digest ? roomOf(p.base) : room;
    if(hint && value!=="[]")base.room=roomOf({...base,room:hint});
    await host.commit(encode(prefix + me,base,value,host.records()));
    // An off switch or another window can win while a commit is in flight.
    const latest = preference();
    if (latest.enabled && JSON.stringify(latest.base) === JSON.stringify(p.base)) set({enabled:true,base});
  }
  function status() {
    const {enabled, choices, current, dirty, base} = plan();
    // Keep reporting incoming saves to CLI clients. Only a conflict needs a choice.
    const offer = enabled && !base && current.length > 0;
    return {available:eligible, enabled, offer, choices,
      conflict:choices.length > 1, pending:!!enabled && dirty, lastSaved:base?.at};
  }
  async function configure(on: boolean, use?: string) {
    if (!eligible) throw Error("Join a fleet to sync this self-contained app.");
    if (!on) { set({...preference(),enabled:false}); return; }
    const {enabled, base, current, options, choices, dirty} = plan();
    const pick = use ? options[choices.findIndex(o => o.id === use)] : options[0];
    if (use && !pick) throw Error("Saves changed. Review the available saves again.");
    if (!use && options.length > 1) {
      set({enabled:true,base}); // Ask before opening the app or publishing either branch.
      return;
    }
    if (pick?.actor) {
      write(pick.value);
      set({enabled:true,base:{digest:pick.digest,clock:pick.clock,at:pick.at,room:roomOf(pick)}});
    } else if (!enabled) set({enabled:true,base});
    if (options.length > 1 || current.length > 1 || (current.length && !pick?.actor))
      await publish(merge([base?.clock ?? {}, ...current.map(s => s.clock)]),true);
    else if (dirty && !pick?.actor) await publish(base?.clock ?? {});
  }
  // Only consult incoming saves before mounting the frame. A peer update
  // during play must never reload the page or become a parent of an unseen edit.
  async function open() {
    if (eligible) {
      const review = status();
      if (review.enabled && review.conflict) return review.choices;
      if (review.enabled) await configure(true);
    }
    return [];
  }
  // A takeover never resolves a divergent branch or enables a device
  // whose owner explicitly chose local play.
  function matches(digest:string) {
    const {enabled,options}=plan();
    return enabled!==false && options.length<=1 && (options[0]?.digest ?? hash(read()))===digest;
  }
  // Preflight both writes before releasing the source. Keep the old
  // preference on a failed move, unless another window updated it.
  function prepareMove(digest:string) {
    const {enabled,options}=plan();
    if(enabled===false || options.length>1)throw Error("Resolve saved progress first.");
    const pick=options[0];
    if((pick?.digest ?? hash(read()))!==digest)throw Error("The save changed. Try again.");
    const old=read(), before=preference();
    const after=pick?.actor ? {enabled:true,base:{digest,clock:pick.clock,at:pick.at,room:roomOf(pick)}} : {...before,enabled:true};
    try {
      if(pick?.actor)write(pick.value);
      set(after);
    } catch(e) {
      if(read()!==old)write(old);
      throw e;
    }
    return ()=>{
      if(hash(read())===digest && JSON.stringify(preference())===JSON.stringify(after)){
        write(old);
        set(before);
      }
    };
  }
  return { read, write, status, configure, open, matches, prepareMove, optedOut:()=>preference().enabled===false,
    returnRoom, flush: (room?:RoomReturn|null) => publish(preference().base?.clock ?? {},false,room) };
}
