import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { HistoryItem, Notice } from "./notifications";

// Only receipts and known status categories travel. The local notification,
// preview, action and any approval authority stay on the originating device.
export type Action = "read" | "clear" | "seen" | "unseen";
export type Receipt = [token:string, action:Action, revision:number];
export const concerns = {
  update: "AllMyStuff update available", security: "Review security settings",
  claim: "Device ready to claim", approval: "Pending fleet approval",
  offer: "Public claiming is on", resource: "Review app status",
  storage: "Review Fleetfiles storage", browser: "Review browser settings", toolbox: "Review Toolbox",
};
export type Concern = [token:string, category:keyof typeof concerns];
export type Report = {peer:string; rows:Concern[]};
type Packet = { alerts:1; receipts?: Receipt[]; digest?:string; rows?:Concern[]; reply?:boolean };
export type Message = {scope:string; peer:string; packet:Packet};
const hash = (...parts:unknown[]) => bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(parts))));
export const updateToken = (peer:string, target:string) => hash("update",peer,target);
const valid = (key:unknown) => typeof key==="string" && /^[0-9a-f]{64}$/.test(key);
const capacity = 4096, batch = 256;
export function noticeKey(scope:string, event:Notice) {
  return hash(scope, event.kind, event.kind==="app" ? event.event : "",
    event.kind==="app" ? event.syncId ?? event.id : event.id);
}
export function historyKey(scope:string, item:HistoryItem) {
  if (item.syncScope) return item.syncScope===scope ? item.syncKey : undefined;
  // Older Chat and incident rows retain their original event IDs.
  if (item.messageId && (item.kind==="chat" || item.kind==="security"))
    return hash(scope,item.kind,"",item.messageId);
  return undefined;
}
function accepts(next: Receipt, old?: Receipt) {
  if (!old) return true;
  // Clearing is terminal, even after a delayed read from an offline device.
  if (old[1]===next[1]) return next[2]>old[2];
  if (old[1]==="clear") return false;
  if (next[1]==="clear") return true;
  if (next[1]==="read" || old[1]==="read") return false;
  return next[2]>old[2] || (next[2]===old[2] && next[1]>old[1]);
}

type Hooks = {
  send(message:Message):void;
  apply(receipts: Receipt[]):void;
  report(reports: Report[]):void;
};
export class FleetAlerts {
  private hooks:Hooks;
  constructor(hooks:Hooks) { this.hooks=hooks; }
  scope="";
  private key="";
  private roster=new Set<string>();
  private online=new Map<string,string | undefined>();
  private receipts=new Map<string,Receipt>();
  private reports=new Map<string,{rows:Concern[]; at:number}>();
  private local:Concern[]=[];
  private digest="";
  private clock=0;

  bind(me:string, fleet:string|null, members:string[], online:string[], versions?:ReadonlyMap<string,string | undefined>) {
    const roster=new Set(members);
    const scope=me && roster.has(me) ? fleet || "" : "";
    roster.delete(me);
    const key=scope ? "ams.alerts.v1."+hash(me,scope) : "";
    const reset=this.key!==key;
    if (reset) {
      this.key=key;
      this.scope=scope;
      this.online.clear();
      this.reports.clear();
      this.receipts.clear();
      this.local=[];
      this.clock=0;
      this.digest="";
      this.publish();
      if (key) this.reload();
    }
    this.roster=roster;
    const next=new Map<string,string | undefined>();
    for (const id of online) {
      if (!scope || !roster.has(id)) continue;
      const version=versions?.get(id) || this.online.get(id);
      next.set(id,version);
      if (!this.online.has(id)) this.probe(id);
      else if (version && version!==this.online.get(id)) this.refreshUpdate(id,version);
    }
    this.online=next;
    this.prune();
  }
  private reload() {
    try {
      const saved=JSON.parse(localStorage.getItem(this.key) || "[]");
      if (Array.isArray(saved) && saved.length<=capacity) this.merge(saved,false);
    } catch { /* Session-only storage. */ }
  }
  storage(key:string|null) {
    if (this.key && key===this.key) this.reload();
  }
  private merge(rows:Receipt[], persist=true, apply=true) {
    const changed: Receipt[]=[];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length!==3 || !valid(row[0]) ||
          !["read","clear","seen","unseen"].includes(row[1]) ||
          !Number.isSafeInteger(row[2]) || row[2]<=0 || row[2]>Number.MAX_SAFE_INTEGER-1000000 ||
          !accepts(row,this.receipts.get(row[0]))) continue;
      this.clock=Math.max(this.clock,row[2]);
      this.receipts.set(row[0],row);
      changed.push(row);
    }
    if (changed.length) {
      const ordered=[...this.receipts.values()].sort((a,b)=>a[2]-b[2] || (a[0]===b[0]?0:a[0]<b[0]?-1:1)).slice(-capacity);
      this.receipts=new Map(ordered.map(r=>[r[0],r]));
      this.digest=hash(ordered);
      if (persist) {
        try { localStorage.setItem(this.key,JSON.stringify(ordered)); } catch { /* Still sync live. */ }
      }
      if (apply) this.hooks.apply(changed);
    }
    return changed;
  }
  replay() { this.hooks.apply([...this.receipts.values()]); }
  status(key:string) { return this.receipts.get(key)?.[1]; }
  record(keys:string[], action:Action) {
    if (!this.scope || !keys.length) return;
    const changed=this.merge(keys.map(key=>[key,action,this.clock=Math.max(Date.now(),this.clock+1)]),true,false);
    if (changed.length) for (const peer of this.online.keys()) this.send(peer,changed);
  }
  private send(peer:string, rows:Receipt[]) {
    for(let i=0;i<rows.length;i+=batch)
      this.hooks.send({scope:this.scope,peer,packet:{alerts:1,receipts:rows.slice(i,i+batch)}});
  }
  setLocal(rows:Concern[]) {
    if (!this.scope) return;
    rows=rows.slice(0,128);
    if (JSON.stringify(rows)===JSON.stringify(this.local)) return;
    this.local=rows;
    this.tick();
  }
  private publish() {
    this.hooks.report([...this.reports].map(([peer,{rows}])=>({peer,rows})));
  }
  private prune() {
    const size=this.reports.size;
    for (const [id,r] of this.reports)
      if (!this.online.has(id) || Date.now()-r.at>150000) this.reports.delete(id);
    if (this.reports.size!==size) this.publish();
  }
  private probe(peer:string,reply=false) {
    this.hooks.send({scope:this.scope,peer,packet:{alerts:1,digest:this.digest,rows:this.local,reply}});
  }
  private refreshUpdate(peer:string, newVersion?:string) {
    const report=this.reports.get(peer);
    if (!report?.rows.some(([,kind])=>kind==="update")) return;
    // Retire only the cached reminder for this exact release. Always On and
    // the desktop can restart separately, so ask for a fresh report too.
    // A web build ID or a different release still needs confirmation.
    if (newVersion) {
      const completed=updateToken(peer,newVersion);
      const rows=report.rows.filter(([token,kind])=>kind!=="update" || token!==completed);
      if (rows.length!==report.rows.length) {
        report.rows=rows;
        this.publish();
      }
    }
    this.probe(peer);
  }
  refreshUpdates() {
    for (const peer of this.online.keys()) this.refreshUpdate(peer);
  }
  tick() {
    this.prune();
    for(const peer of this.online.keys()) this.probe(peer);
  }
  receive({scope,peer,packet}:Message) {
    if (!scope || scope!==this.scope || !this.roster.has(peer) || packet?.alerts!==1) return;
    if (Array.isArray(packet.receipts) && packet.receipts.length<=batch) this.merge(packet.receipts);
    if (typeof packet.digest!=="string" || (packet.digest && !valid(packet.digest))) return;
    const rows=packet.rows;
    if (Array.isArray(rows) && rows.length<=128 && rows.every(r=>Array.isArray(r) && r.length===2 &&
        valid(r[0]) && typeof r[1]==="string" && Object.hasOwn(concerns,r[1]))) {
      const old=this.reports.get(peer);
      this.reports.set(peer,{rows,at:Date.now()});
      if (JSON.stringify(old?.rows)!==JSON.stringify(rows)) this.publish();
    }
    if (packet.digest!==this.digest) this.send(peer,[...this.receipts.values()]);
    if (!packet.reply) this.probe(peer,true);
  }
}
