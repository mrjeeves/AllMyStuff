import { recipes } from "./app-feeds.ts";

// Only AMS constructs these descriptions. Never send a file, path, feed query,
// PIN, session token, or the requesting app's MessagePort to another device.
export type Permission =
  | { kind:"microphone" | "camera"; use:"live" | "capture" }
  | { kind:"agent"; actions:string[] }
  | { kind:"feed"; feed:string }
  | { kind:"documents" }
  | { kind:"copy"; requester:string; version:string };
export type Answer = "allow" | "once" | "block" | "cancel";
export type Review = { ref:string; device:string; name:string; permission:Permission; sending:boolean };
type Offer = { type:"ask"; id:string; name:string; permission:Permission; expires:number };
type Wire = Offer | {type:"answer"; id:string; choice:Answer} | {type:"close"; id:string} | {type:"sync"};
type Packet = Wire & { appPermission:1 };
type Remote = { offer:Offer; peer:string; view:Review; until:number; retry?:{choice:Answer; at:number} };
type Local = { offer:Offer; answer:(choice:Answer)=>void; sent:Set<string> };
type Hooks = {
  send:(scope:string,peer:string,packet:Packet)=>void;
  update:(rows:Review[])=>void;
};
const lease = 16_000, maxAge = 600_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function label(value:unknown, limit=96) {
  return typeof value==="string" ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,limit) : "";
}
function describe(p:Permission):Permission|undefined {
  switch (p?.kind) {
    case "camera": case "microphone":
      if (p.use==="live" || p.use==="capture") return {kind:p.kind,use:p.use};
      break;
    case "documents": return {kind:p.kind};
    case "feed": if (recipes.has(p.feed)) return {kind:p.kind,feed:p.feed}; break;
    case "agent":
      if (Array.isArray(p.actions) && p.actions.length && p.actions.length<=32 &&
        p.actions.every(a=>typeof a==="string" && /^[a-z][a-z0-9_-]{0,39}$/.test(a)))
        return {kind:p.kind,actions:p.actions};
      break;
    case "copy":
      if (label(p.requester) && label(p.version)) return {kind:p.kind,requester:label(p.requester),version:label(p.version,40)};
  }
  return undefined;
}
export function choices(p:Permission):[Answer,string][] {
  switch (p.kind) {
    case "agent": return [["allow","Allow connection"],["block","Deny"]];
    case "copy": return [["allow","Approve copy"],["block","Decline"]];
    case "documents": return [["allow","Allow"],["block","Block"]];
    case "feed": return [["allow","Allow feed"],["block","Keep off"]];
    default: return [["once","Allow once"],["allow","Always allow"],["block","Block"],["cancel","Cancel"]];
  }
}
const permits=(p:Permission,choice:Answer)=>choices(p).some(([key])=>key===choice);

// Each original window owns its pending operations. Only that window can
// consume an answer. Home on other devices holds short-lived views, never
// grants. Scope and sender are supplied by the authenticated fleet channel.
export class PermissionRelay {
  private scope = "";
  private me = "";
  private members = new Map<string,string>();
  private online = new Set<string>();
  private local = new Map<string,Local>();
  private remote = new Map<string,Remote>();
  private closed = new Map<string,number>();
  private repeat = new Map<string,{peers:Set<string>; until:number}>();
  private lastSync = new Map<string,number>();
  private hooks:Hooks;
  private inbox:boolean;
  constructor(hooks:Hooks, inbox=true) { this.hooks=hooks; this.inbox=inbox; }
  private send(peer:string,message:Wire) {
    if (this.scope && this.members.has(peer) && peer!==this.me)
      this.hooks.send(this.scope,peer,{appPermission:1,...message});
  }
  private publish() {
    this.hooks.update([...this.remote.values()].map(r=>r.view));
  }
  bind(scope:string,me:string,members:Map<string,string>,online:string[]) {
    if (!members.has(me)) scope="";
    if (scope!==this.scope || me!==this.me) {
      this.stop();
      this.scope=scope;
      this.me=me;
    }
    if (!scope) return;
    this.members=members;
    const next=new Set(online.filter(peer=>peer!==me && members.has(peer)));
    const added=[...next].filter(peer=>!this.online.has(peer));
    this.online=next;
    for (const local of this.local.values()) {
      for (const peer of local.sent) if (!members.has(peer)) local.sent.delete(peer);
      for (const peer of added) this.offerTo(local,peer);
    }
    let changed=false;
    for (const [key,r] of this.remote) {
      if (!members.has(r.peer)) { this.remote.delete(key); changed=true; }
    }
    if (changed) this.publish();
    if (this.inbox) for (const peer of added) this.send(peer,{type:"sync"});
  }
  private offerTo(r:Local,peer:string) {
    r.sent.add(peer);
    this.send(peer,r.offer);
  }
  offer(name:string,permission:Permission,answer:Local["answer"],expires=Date.now()+60_000) {
    const safe=describe(permission);
    if (!this.scope || !safe || !label(name) || expires<=Date.now()) return ()=>{};
    const id=crypto.randomUUID();
    const request:Local={offer:{type:"ask",id,name:label(name),permission:safe,expires},answer,sent:new Set()};
    this.local.set(id,request);
    for (const peer of this.online) this.offerTo(request,peer);
    return ()=>this.finish(id);
  }
  private finish(id:string) {
    const r=this.local.get(id);
    if (!r) return;
    this.local.delete(id);
    for (const peer of r.sent) this.send(peer,{type:"close",id});
    // Repair a dropped close without retaining the request or its decision.
    if (r.sent.size) this.repeat.set(id,{peers:r.sent,until:Date.now()+lease});
  }
  respond(ref:string,choice:Answer) {
    const r=[...this.remote.values()].find(r=>r.view.ref===ref);
    if (!r || r.retry || r.until<=Date.now() || !permits(r.view.permission,choice))
      throw Error("This permission request is no longer available.");
    r.retry={choice,at:Date.now()};
    r.view={...r.view,sending:true};
    this.publish();
    this.send(r.peer,{type:"answer",id:r.offer.id,choice});
  }
  receive(scope:string,peer:string,data:unknown) {
    const p=data as Packet;
    if (!scope || scope!==this.scope || !this.members.has(peer) || peer===this.me || p?.appPermission!==1) return;
    const now=Date.now();
    if (p.type==="sync") {
      if ((!this.local.size && !this.repeat.size) || now-(this.lastSync.get(peer)??-Infinity)<1000) return;
      this.lastSync.set(peer,now);
      for (const r of this.local.values()) if (r.offer.expires>now) this.offerTo(r,peer);
      for (const [id,r] of this.repeat) if (r.peers.has(peer)) this.send(peer,{type:"close",id});
      return;
    }
    if (typeof p.id!=="string" || !uuid.test(p.id)) return;
    if (p.type==="answer") {
      const r=this.local.get(p.id);
      if (!r?.sent.has(peer) || !permits(r.offer.permission,p.choice)) return;
      this.finish(p.id);
      if (now<r.offer.expires) r.answer(p.choice);
      return;
    }
    if (!this.inbox) return;
    const key=peer+"/"+p.id;
    if (p.type==="close") {
      if (this.closed.size>=2048) this.closed.delete(this.closed.keys().next().value!);
      this.closed.set(key,now+maxAge);
      if (this.remote.delete(key)) this.publish();
      return;
    }
    if (p.type!=="ask" || this.closed.has(key) || !Number.isSafeInteger(p.expires) ||
      p.expires<=now || p.expires>now+maxAge+60_000) return;
    const until=Math.min(now+lease,p.expires);
    const prior=this.remote.get(key);
    if (prior) { prior.until=Math.min(until,prior.offer.expires); return; }
    const permission=describe(p.permission), name=label(p.name);
    if (!permission || !name || this.remote.size>=96 ||
        [...this.remote.values()].filter(r=>r.peer===peer).length>=40) return;
    const view={ref:crypto.randomUUID(),device:label(this.members.get(peer)) || "Fleet device",name,permission,sending:false};
    this.remote.set(key,{peer,view,until,offer:{type:"ask",id:p.id,name,permission,expires:p.expires}});
    this.publish();
  }
  tick(resume=false) {
    const now=Date.now();
    for (const [key,until] of this.closed) if (until<=now) this.closed.delete(key);
    for (const [id,r] of this.repeat) {
      if (r.until<=now) this.repeat.delete(id);
      else for (const peer of r.peers) this.send(peer,{type:"close",id});
    }
    for (const [id,r] of this.local) {
      if (r.offer.expires<=now) this.finish(id);
      else for (const peer of this.online) this.offerTo(r,peer);
    }
    let changed=false;
    for (const [key,r] of this.remote) {
      if (r.until<=now) { this.remote.delete(key); changed=true; }
      else if (r.retry) {
        if (now-r.retry.at>10_000) {
          r.retry=undefined; r.view={...r.view,sending:false}; changed=true;
        } else this.send(r.peer,{type:"answer",id:r.offer.id,choice:r.retry.choice});
      }
    }
    if (changed) this.publish();
    if (resume && this.inbox) for (const peer of this.online) this.send(peer,{type:"sync"});
  }
  stop() {
    for (const id of this.local.keys()) this.finish(id);
    this.repeat.clear();
    this.remote.clear();
    this.closed.clear();
    this.lastSync.clear();
    this.online.clear();
    this.scope="";
    this.publish();
  }
}
