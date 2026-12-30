import { app } from "./store.svelte";
import { tick, untrack } from "svelte";
import { notifications } from "./notifications.svelte";
import { content, notify, type AppNotice } from "./notifications";
import { inbox } from "./chat.svelte";
import { appRecipients } from "./app-sharing";
import { deviceLock } from "./device-lock.svelte";
import { isTauri } from "./tauri";
import { combineListings, listing, published, publishedListings, readListing, type Route, type Listing, type Offer } from "./app-catalog";
import { parsePackage, planSharedUpdate, type Installation } from "./fleet-apps";
import type { AppLibrary } from "./app-library.svelte";
import { envelope, hashBlob } from "./app-bundle";
import { checkSpace, getBundle, importPackage, reviewArchive } from "./bundle-cache";

type Frame = Route & {data:string};
type Page = Route & {items:Listing[]; previous?:Listing[]; title:string; nonce:string; complete:boolean};
type Approval = Route & {id:string; ref:string; nonce:string; title:string; record:Installation; expires:number};
type Lease = Approval & {file:Blob; busy:boolean};
type Download = Offer & {
  ref:string; nonce:string; title:string; state:"Starting"|"Requested"|"Downloading"|"Verifying"|"Ready"|"Declined"|"Failed";
  expires:number; size:number; done:number; parts:Blob[]; hash?:string; entry?:Installation; previous?:Installation; error?:string;
};
const ttl=10*60_000, block=32768, burst=4;
const same=(a:Route,b:Route)=>a.thread===b.thread && a.device===b.device;
const ticket=()=>crypto.randomUUID();
const key=(r:Route,nonce:string)=>JSON.stringify([r.thread,r.device,nonce]);
const bytes=(s:string)=>new TextEncoder().encode(s).length;
const finished=(j:Download)=>["Ready","Declined","Failed"].includes(j.state);
const releaseKey=(a:Offer)=>JSON.stringify([a.device,a.item.id,a.item.version]);

function viewing(ref:string) {
  if (app.taskLocation.page!=="library" || app.settingsOpen || document.hidden ||
      !document.hasFocus() || document.querySelector("dialog[open]")) return false;
  const row=document.getElementById("library-alert-"+ref);
  if (!row) return false;
  const rect=row.getBoundingClientRect();
  const x=rect.left+rect.width/2, y=rect.top+Math.min(26,rect.height/2);
  return row.contains(document.elementFromPoint(x,y));
}

// Only a currently routable, direct fleet conversation can serve a library.
// The peer and thread come from the authenticated transport on both platforms.
export function visibleRoutes() {
  if (deviceLock.locked) return [];
  return appRecipients().flatMap(t=>t.kind!=="fleet" || t.key==="own" || t.unavailable ? [] :
    t.peers.filter(p=>p.online && !inbox.ownDevices.has(p.id))
      .map(p=>({thread:t.key,device:p.id,title:t.title})));
}

class FleetLibrary {
  private library=$state.raw<AppLibrary>();
  private scope="";
  private pages=$state.raw<Page[]>([]);
  private leases=new Map<string,Lease>();
  private preparing=new Set<string>();
  private requested=new Map<string,number>();
  private scanUntil=0;
  private checkAfter=0;
  private announced=new Set<string>();
  private releases=new Set<string>();
  private updateAlert?:AppNotice;
  updateCount=$state(0);
  private pending=new Map<string,number>();
  requests=$state.raw<Approval[]>([]);
  jobs=$state.raw<Download[]>([]);
  scanning=$state(false);
  checking=$derived(this.scanning ? this.pages.filter(p=>!p.complete).map(p=>p.device) : []);
  fleets=$derived.by(()=>{
    const routes=visibleRoutes();
    const pages=this.pages.filter(p=>routes.some(r=>same(r,p)));
    // Keep a focused update row mounted during an automatic refresh.
    return combineListings(pages.map(p=>this.scanning && !p.complete && p.previous ?
      {...p,items:p.previous} : p),this.library?.installed??[]);
  });
  private siteOffers=$state.raw<import("./domain-library").Offer[]>([]);
  private siteCheck=0;
  private updates=$derived(this.fleets.flatMap(f=>f.apps.filter(a=>a.availability.state==="update")));

  // Keep just the current actions in the ordinary notification history. Dismissing
  // or reading the history row never changes the transfer or approves a request.
  private syncAlerts() {
    const next:AppNotice[]=[];
    if (notifications.prefs.apps && this.unlocked()) {
      for (const r of this.requests) next.push({kind:"app",event:"request",id:r.ref,syncId:r.nonce,sender:r.title,
        name:r.record.app.name,version:r.record.app.version});
      for (const j of this.jobs) {
        if (!finished(j)) continue;
        next.push({kind:"app",id:j.ref,syncId:j.nonce,sender:j.title,name:j.item.name,version:j.item.version,
          event:j.state==="Ready"?"ready":j.state==="Failed"?"failed":"declined",
          approved:j.item.visibility==="requestable"});
      }
      // A scan arrives in pages. Do not announce partial counts, or re-announce
      // the same releases every minute while App Library is open.
      if (!this.scanning) {
        const releases=new Set(this.updates.map(releaseKey));
        for(const {item,page} of this.siteOffers){
          const installed=this.library?.installed.find(r=>r.app.id===item.id);
          const source=this.library?.domains.receipts.get(item.id);
          if(installed && source?.follow && source.instance===installed.instance &&
            source.pin.url===page.pin.url && source.version!==(item.version) &&
            source.version===(installed.customizedFrom??installed.app.version))
            releases.add(JSON.stringify([page.pin.url,item.id,item.version]));
        }
        this.updateCount=releases.size;
        const added=[...releases].some(id=>!this.releases.has(id));
        if (!releases.size) this.updateAlert=undefined;
        else if (added) {
          this.updateAlert={kind:"app",id:ticket(),sender:"",name:"",event:"updates",syncId:JSON.stringify([...releases].sort()),count:releases.size};
        } else if (this.updateAlert && releases.size<this.releases.size) {
          this.updateAlert.count=releases.size;
          notifications.reduceAppUpdates(this.updateAlert.id,content(this.updateAlert,false).title);
        }
        this.releases=releases;
      }
      if (this.updateAlert) next.push(this.updateAlert);
    } else {
      this.releases.clear();
      this.updateCount=0;
      this.updateAlert=undefined;
    }
    const ids=new Set(next.map(n=>n.id));
    for (const ref of this.announced) if (!ids.has(ref)) notifications.retireApp(ref);
    for (const n of next) {
      if (this.announced.has(n.id) || viewing(n.event==="updates"?"updates":n.id)) continue;
      notify(n);
    }
    this.announced=ids;
  }

  private unlocked() {
    return this.library?.ready && !this.library.error && this.library.policy===deviceLock.policy &&
      this.library.securityScope===(app.fleetNetworkId??"") && !deviceLock.locked;
  }
  private eligible(route:Route) {
    if (!this.unlocked() || this.scope!==this.identity()) return;
    return visibleRoutes().find(p=>same(route,p));
  }
  private identity() { return JSON.stringify([app.localId,app.fleetNetworkId]); }
  private active(a:Approval) {
    return this.eligible(a) && this.library?.installed.includes(a.record) && published(a.record) && a.expires>Date.now();
  }
  private async send(route:Route,packet:object) {
    if (!this.eligible(route) || !await inbox.catalog(route.thread,route.device,JSON.stringify(packet)))
      throw Error("This fleet is no longer available.");
  }
  private clear() {
    this.siteCheck=0;this.siteOffers=[];
    this.scope=this.identity();
    this.jobs=[]; this.requests=[]; this.pages=[]; this.scanning=false;
    this.checkAfter=0;
    this.syncAlerts();
    this.leases.clear(); this.preparing.clear(); this.requested.clear(); this.pending.clear();
  }
  private maintain() {
    if (!this.unlocked() || this.scope!==this.identity()) {
      this.clear();
      return;
    }
    const now=Date.now();
    if (this.scanning && (this.scanUntil<=now || this.pages.every(p=>p.complete))) this.scanning=false;
    for (const [k,lease] of this.leases) if (!this.active(lease)) this.leases.delete(k);
    for (const [k,at] of this.requested) if (at<=now) this.requested.delete(k);
    if (this.requests.some(r=>!this.active(r))) this.requests=this.requests.filter(r=>!!this.active(r));
    for (const j of this.jobs) {
      if (finished(j)) continue;
      if (!this.eligible(j) || now>=j.expires) this.fail(j,"The request expired or the fleet disconnected.");
      else if (j.state==="Downloading" && now>=(this.pending.get(j.nonce)??Infinity)) this.pull(j);
    }
    if (this.jobs.some(j=>finished(j) && j.expires<=now)) this.jobs=this.jobs.filter(j=>!finished(j) || j.expires>now);
  }
  connect(library:AppLibrary) {
    this.library=library;
    this.clear();
    let closed=false, stop:(()=>void)|undefined;
    const handle=(frame:Frame)=>{
      if (!closed) void this.receive(frame).catch(()=>{ /* Ignore invalid or obsolete packets. */ });
    };
    if (isTauri()) {
      void import("@tauri-apps/api/event").then(async({listen})=>{
        stop=await listen<Frame>("allmystuff://chat-library",e=>handle(e.payload));
        if (closed) stop();
      });
    } else {
      const listener=(e:Event)=>handle((e as CustomEvent<Frame>).detail);
      window.addEventListener("allmystuff://chat-library",listener);
      stop=()=>window.removeEventListener("allmystuff://chat-library",listener);
    }
    const observe=$effect.root(()=>{
      $effect(()=>{
        void this.requests; void this.jobs; void this.scanning; void this.updates; void this.siteOffers; void this.library?.domains; void this.library?.installed;
        void notifications.prefs.apps; void deviceLock.locked;
        // Let the row render first, including when the user is already reviewing it.
        untrack(()=>void tick().then(()=>{if (!closed) this.syncAlerts();}));
      });
    });
    const interval=setInterval(()=>{
      this.maintain();
      if(this.unlocked() && notifications.prefs.apps && this.siteCheck<Date.now()){
        const scope=this.scope;
        this.siteCheck=Date.now()+5*60_000;
        void import("./domain-library").then(m=>m.updates(library)).then(result=>{
          if(!closed && this.unlocked() && scope===this.scope)this.siteOffers=result.offers;
        }).catch(()=>{});
      }
      if (!this.scanning && Date.now()>=this.checkAfter && this.unlocked() &&
          notifications.prefs.apps && app.taskLocation.page!=="library") this.scan(true);
    },1000);
    return ()=>{closed=true;observe();stop?.();clearInterval(interval);this.library=undefined;this.clear();};
  }
  scan(publishersOnly=false) {
    this.maintain();
    if (!this.unlocked()) return;
    const publishers=new Set(this.library!.installed.filter(r=>r.source==="copy").map(r=>r.receivedFrom));
    const routes=visibleRoutes().filter(r=>!publishersOnly || publishers.has(r.device));
    if (publishersOnly && !routes.length) {
      this.checkAfter=Date.now()+15_000;
      return;
    }
    this.checkAfter=Date.now()+5*60_000;
    this.scanning=!!routes.length;
    this.scanUntil=Date.now()+6000;
    const pages=routes.map(route=>({...route,nonce:ticket(),items:[],complete:false,
      previous:this.pages.find(p=>p.complete && same(route,p))?.items}));
    const keep=publishersOnly ? this.pages.filter(p=>p.complete && !routes.some(r=>same(p,r))) : [];
    this.pages=[...keep,...pages];
    for (const p of pages) void this.browse(p);
  }
  private async browse(p:Page) {
    try { await this.send(p,{type:"list",nonce:p.nonce,offset:p.items.length}); }
    catch { p.complete=true; }
  }
  request(offer:Offer, switching=false) {
    const route=this.eligible(offer);
    if (!route || !this.fleets.some(f=>f.apps.includes(offer))) throw Error("Refresh this fleet’s library.");
    const previous=this.library!.installed.find(r=>r.app.id===offer.item.id);
    // A source switch can fetch a copy for review. It is never a normal update.
    if (switching !== (offer.availability.state==="conflict"))
      throw Error("Review the source in App Library before switching.");
    if (!switching && offer.availability.state!=="available" && offer.availability.state!=="update")
      throw Error("You already have this version or a newer one.");
    const old=this.jobs.find(j=>j.thread===offer.thread && j.item.id===offer.item.id);
    if (old && !finished(old)) throw Error("A request is already in progress.");
    if (this.jobs.filter(j=>!finished(j)).length>=4) throw Error("Wait for another download to finish.");
    const j:Download={...offer,previous,title:route.title,ref:ticket(),nonce:ticket(),state:"Starting",parts:[],done:0,size:0,expires:Date.now()+20_000};
    this.jobs=[j,...this.jobs.filter(other=>other!==old)];
    const {id,version,visibility}=j.item;
    void this.send(j,{type:"get",nonce:j.nonce,id,version,visibility}).catch(e=>this.fail(j,e.message));
    return j.nonce;
  }
  retryOffer(nonce:string) {
    const j=this.jobs.find(j=>j.nonce===nonce && j.state==="Failed");
    if (!j || j.expires<=Date.now()) throw Error("Choose a failed download.");
    const offer=this.fleets.find(f=>f.thread===j.thread)?.apps.find(a=>
      releaseKey(a)===releaseKey(j) && a.item.visibility===j.item.visibility);
    if (!offer || !this.eligible(j) || this.library!.installed.find(r=>r.app.id===j.item.id)!==j.previous)
      throw Error("The fleet or app changed. Refresh App Library and review the listing.");
    return offer;
  }
  review(nonce:string, switchPrompt=false) {
    const job=this.jobs.find(j=>j.nonce===nonce && j.state==="Ready");
    if (!job?.entry || job.expires<=Date.now()) throw Error("Choose a ready download.");
    if (job.availability.state==="conflict" && !switchPrompt)
      throw Error("Choose Keep data or Clear data in App Library before switching sources.");
    if (!this.unlocked() || this.scope!==this.identity() ||
        this.library!.installed.find(r=>r.app.id===job.item.id)!==job.previous)
      throw Error("The installation changed. Dismiss this download and check for updates again.");
    const ref=job.entry.app.page?.bundle;
    if(ref && !reviewArchive(ref)){
      // A newer download can evict one of the three drafts before review.
      const error="The downloaded package expired. Retry the download.";
      this.jobs=this.jobs.map(j=>j===job?{...j,state:"Failed",error,entry:undefined,expires:Date.now()+ttl}:j);
      throw Error(error);
    }
    return job.entry;
  }
  dismiss(id:string) {
    const job=this.jobs.find(j=>j.nonce===id);
    if (job && !finished(job)) void this.send(job,{type:"done",nonce:id}).catch(()=>{});
    this.jobs=this.jobs.filter(j=>j.nonce!==id);
    this.pending.delete(id);
  }
  async decide(r:Approval,approve:boolean) {
    if (!this.requests.includes(r) || !this.active(r) || r.record.app.visibility!=="requestable")
      throw Error("The request or app changed. Ask the other fleet to try again.");
    this.requests=this.requests.filter(a=>a!==r);
    if (!approve) return this.send(r,{type:"declined",nonce:r.nonce});
    await this.offer(r);
  }
  private async offer(r:Approval) {
    const k=key(r,r.nonce);
    if (this.preparing.size+this.leases.size>=12 || this.preparing.has(k)) {
      await this.send(r,{type:"unavailable",nonce:r.nonce});
      return;
    }
    this.preparing.add(k);
    try {
      if (!this.active(r)) throw Error("The app changed.");
      // Only serialize the definition. No bindings, paths, saved progress,
      // installation identity or permissions from the publishing device.
      const def=r.record.app, body=JSON.stringify(def);
      const file=def.page?.bundle ? envelope(body,(await getBundle(def.page.bundle)).archive) : new Blob([body]);
      const hash=await hashBlob(file);
      if (!this.active(r) || !this.preparing.has(k)) throw Error("The app changed.");
      this.leases.set(k,{...r,expires:Date.now()+60_000,file,busy:false});
      await this.send(r,{type:"offer",nonce:r.nonce,size:file.size,hash});
    } catch (e) {
      this.leases.delete(k);
      await this.send(r,{type:"unavailable",nonce:r.nonce}).catch(()=>{});
      throw e;
    } finally {this.preparing.delete(k);}
  }
  private fail(j:Download,message:string) {
    if (!this.jobs.includes(j) || finished(j)) return;
    j.parts=[]; j.entry=undefined; j.state="Failed"; j.error=message; j.expires=Date.now()+ttl;
    this.pending.delete(j.nonce);
    this.jobs=[...this.jobs];
  }
  private pull(j:Download) {
    this.pending.set(j.nonce,Date.now()+4000);
    void this.send(j,{type:"read",nonce:j.nonce,offset:j.done}).catch(e=>this.fail(j,e.message));
  }
  private async receive(frame:Frame) {
    const route=this.eligible(frame);
    if (!route || typeof frame.data!=="string" || frame.data.length>65536) return;
    const msg=JSON.parse(frame.data);
    const {type,nonce,offset}=msg;
    if (typeof nonce!=="string" || !/^[0-9a-f-]{36}$/.test(nonce)) return;
    const k=key(route,nonce);
    if (type==="list") {
      if (!Number.isSafeInteger(offset) || offset<0) return;
      const items=publishedListings(this.library!.installed);
      const batch:Listing[]=[];
      let size=0;
      for (const item of items.slice(offset,offset+40)) {
        size+=bytes(JSON.stringify(item))+1;
        if (size>64000) break;
        batch.push(item);
      }
      return this.send(route,{type:"page",nonce,offset,items:batch,more:offset+batch.length<items.length});
    }
    if (type==="page") {
      const page=this.pages.find(p=>p.nonce===nonce && same(p,route));
      if (!page || page.complete || Date.now()>this.scanUntil || page.items.length!==offset ||
          !Array.isArray(msg.items) || msg.items.length>40 || offset+msg.items.length>1024) return;
      page.items=page.items.concat(msg.items.map(readListing));
      page.complete=!msg.more || !msg.items.length;
      if (page.complete) page.previous=undefined;
      this.pages=[...this.pages];
      if (!page.complete) await this.browse(page);
      if (this.pages.every(p=>p.complete)) this.scanning=false;
      return;
    }
    if (type==="get") {
      const record=this.library!.installed.find(r=>r.app.id===msg.id);
      if (!record || !published(record) || record.app.version!==msg.version || record.app.visibility!==msg.visibility)
        return this.send(route,{type:"unavailable",nonce});
      const r={...route,record,nonce,id:ticket(),ref:ticket(),expires:Date.now()+ttl};
      const revision=key(r,JSON.stringify([record.app.id,record.app.version]));
      if (this.requests.some(q=>same(q,r) && (q.record===record || q.nonce===nonce)) || this.leases.has(k) ||
          this.preparing.has(k) || this.requests.length>=32 || this.requested.has(revision))
        return this.send(route,{type:"unavailable",nonce});
      this.requested.set(revision,Date.now()+5000);
      if (record.app.visibility==="public") return this.offer(r);
      this.requests=[...this.requests,r];
      return this.send(route,{type:"pending",nonce});
    }
    if (type==="done") {
      this.requests=this.requests.filter(r=>!same(r,route) || r.nonce!==nonce);
      this.preparing.delete(k);
      this.leases.delete(k);
      return;
    }
    if (type==="read") {
      const lease=this.leases.get(k);
      if (!lease || !this.active(lease)) return;
      if (lease.busy || !Number.isSafeInteger(offset) || offset<0 || offset%block || offset>=lease.file.size) return;
      lease.busy=true;
      try {
        lease.expires=Date.now()+60_000;
        for (let i=offset;i<lease.file.size && i<offset+burst*block;i+=block) {
          const data=new Uint8Array(await lease.file.slice(i,i+block).arrayBuffer());
          if (!this.active(lease) || this.leases.get(k)!==lease) return;
          await this.send(route,{type:"chunk",nonce,offset:i,data:btoa(String.fromCharCode(...data))});
        }
      } finally {lease.busy=false;}
      return;
    }
    const j=this.jobs.find(j=>j.nonce===nonce && same(j,route));
    if (!j || finished(j)) return;
    if (type==="declined" || type==="unavailable") {
      if (type==="unavailable") return this.fail(j,"App unavailable. Refresh and try again.");
      j.state="Declined";
      j.expires=Date.now()+ttl;
    } else if (type==="pending" && j.state==="Starting" && j.item.visibility==="requestable") {
      j.state="Requested";
      j.expires=Date.now()+ttl;
    } else if (type==="offer" && (j.state==="Starting" || j.state==="Requested")) {
      if (!Number.isSafeInteger(msg.size) || msg.size<1 || typeof msg.hash!=="string" ||
          !/^[0-9a-f]{64}$/.test(msg.hash)) return;
      j.state="Downloading";
      j.size=msg.size; j.hash=msg.hash;
      try { await checkSpace(j.size); }
      catch (e) { return this.fail(j,String(e)); }
      if (!this.jobs.includes(j) || !this.eligible(j)) return;
      j.expires=Date.now()+60_000;
      this.pull(j);
    } else if (type==="chunk" && j.state==="Downloading" && this.pending.has(nonce)) {
      if (offset!==j.done || typeof msg.data!=="string") return;
      const data=Uint8Array.from(atob(msg.data),c=>c.charCodeAt(0));
      if (data.length!==Math.min(block,j.size-j.done)) return;
      j.parts.push(new Blob([data]));
      j.done+=data.length;
      j.expires=Date.now()+60_000;
      if (j.done===j.size) {
        j.state="Verifying";
        this.pending.delete(nonce);
        void this.send(j,{type:"done",nonce}).catch(()=>{});
        void this.verify(j).catch(e=>this.fail(j,String(e)));
      } else if (j.parts.length%burst===0) this.pull(j);
    }
    this.jobs=[...this.jobs];
  }
  private async verify(j:Download) {
    const file=new Blob(j.parts);
    j.parts=[];
    if (await hashBlob(file)!==j.hash) throw Error("Download did not match the offer.");
    const validate=(body:string)=>{
      if (JSON.parse(body).format!=="ams.app/v1") throw Error("Expected an independent app.");
      const entry=parsePackage(body);
      if (JSON.stringify(listing(entry.app))!==JSON.stringify(j.item)) throw Error("App listing changed.");
      return entry;
    };
    const body=await importPackage(file,validate);
    if (!this.eligible(j) || !this.jobs.includes(j) || j.state!=="Verifying") throw Error("Fleet changed.");
    j.entry={...validate(body),receivedFrom:j.device};
    // Regular updates require the original sender. A switch uses a freshly
    // verified copy and a separate confirmation without inherited bindings.
    if (j.previous && j.availability.state!=="conflict") planSharedUpdate(j.previous,j.entry);
    j.state="Ready"; j.expires=Date.now()+ttl;
    this.jobs=[...this.jobs];
  }
}

export const fleetLibrary=new FleetLibrary();
