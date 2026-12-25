import type { OwnedRoster } from "../types";

export const pushPlanKey = "ams.webpush.v1";
const lastTarget = pushPlanKey + ".target";
type Sender = { peer:string; slot:string };
type Plan = { fleet:string; only:string; senders:Sender[]; removing?:boolean };
type Send = (peer:string, channel:string, data:unknown)=>boolean;
type Reply = { action:string; value?:string };
type Worker = (slot:string)=>Promise<ServiceWorkerRegistration | undefined>;

// Keep manager selections outside the home roster and outside Automatic.
// Scope the selection to the signer, pinned gateway and bridge generation.
export function managedSender(key:string) {
  const match=/^relay:([a-z2-7]{52}):([a-z2-7]{52}):(ams-mgr-[A-Za-z0-9_-]{32})$/.exec(key);
  return match ? {host:match[1],manager:match[2],bridge:match[3]} : undefined;
}
type Provider = {key:string;name:string};

class PushTimeout extends Error {}

// Wait at the browser API boundary, never race a whole task that could still
// save its results after a retry. Only new, private slots need late cleanup.
export function waitForPush<T>(operation:Promise<T>, message:string, options:{
  ms?:number; signal?:AbortSignal; discard?:(value:T)=>void;
}={}) {
  const {ms=15_000,signal,discard}=options;
  return new Promise<T>((resolve,reject)=>{
    let expired=false;
    function clear() {
      clearTimeout(timer);
      signal?.removeEventListener("abort",abort);
    }
    function abort() {
      expired=true;
      clear();
      reject(signal?.aborted ? signal.reason : new PushTimeout(message));
    }
    const timer=setTimeout(abort,ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort",abort,{once:true});
    operation.then(value=>{
      clear();
      if (expired) discard?.(value);
      else resolve(value);
    },error=>{ clear(); reject(error); });
  });
}

const workerTimeout="The browser’s notification service didn’t start. Try again.";
const subscriptionTimeout="The browser’s push service didn’t respond. Check your connection and try again.";

function stored(): Plan | undefined {
  try {
    const data=JSON.parse(localStorage.getItem(pushPlanKey) ?? "null");
    if (!data?.fleet || typeof data.fleet!=="string") return;
    // An earlier explicit choice must never become consent to add other PCs.
    if (typeof data.peer==="string" && data.peer)
      return {fleet:data.fleet, only:data.peer, senders:[{peer:data.peer,slot:""}]};
    if (typeof data.only==="string" && Array.isArray(data.senders) &&
        data.senders.every((s:Sender)=>s?.peer && typeof s.peer==="string" &&
          (s.slot==="" || /^[a-f0-9-]{36}$/.test(s.slot)))) return data;
  } catch { /* Browser storage can be disabled. */ }
  return undefined;
}

export function initialPushState() {
  return {plan:stored(), providers:[] as Provider[], confirmedManager:"", busy:false, phase:"", error:""};
}

// One opt-in per fleet. Every PC signs with its own key and gets its own
// restricted browser subscription. Peer changes drive discovery, never a timer.
export class FleetPush {
  readonly state:ReturnType<typeof initialPushState>;
  private worker:Worker;
  private allowed:()=>boolean;
  private fleet?:string;
  private members=new Set<string>();
  private signers=new Set<string>();
  private discovered=new Set<string>();
  private online=new Set<string>();
  private channel="";
  private send?:Send;
  private pending=new Map<string,{peer:string; finish:(reply?:Reply)=>void}>();
  private tried=new Set<string>();
  private verify=new Set<string>();
  private queue=Promise.resolve();
  private generation=0;
  private scheduled?:Promise<void>;

  constructor(state:ReturnType<typeof initialPushState>,worker:Worker,allowed:()=>boolean) {
    this.state=state;
    this.worker=worker;
    this.allowed=allowed;
  }

  connect(fleet:OwnedRoster|null, online:string[], channel:string, send:Send) {
    if (fleet && !fleet.network_id) return;
    this.channel=channel;
    this.send=send;
    if (this.fleet!==fleet?.network_id) {
      this.cancel();
      this.state.providers=[];
      this.discovered.clear();
      this.fleet=fleet?.network_id;
    }
    this.members=new Set(fleet?.members.map(m=>m.device));
    this.signers=new Set(fleet?.members.filter(m=>m.role==="owner"||m.role==="controller").map(m=>m.device));
    const prior=this.online;
    this.online=new Set(online.filter(id=>this.members.has(id)));
    for (const host of this.discovered) if (!this.signers.has(host) || !this.online.has(host)) this.discovered.delete(host);
    this.state.providers=this.state.providers.filter(p=>{
      const host=managedSender(p.key)!.host;
      if (this.online.has(host) && this.signers.has(host)) return true;
      if (this.state.confirmedManager===p.key) this.state.confirmedManager="";
      this.tried.delete(p.key);
      this.verify.delete(p.key);
      return false;
    });
    for (const id of prior) if (!this.online.has(id)) {
      this.tried.delete(id);
      this.verify.delete(id);
    }
    for (const op of this.pending.values()) if (!this.reachable(op.peer)) op.finish();
    const plan=this.state.plan;
    if (plan && (plan.fleet!==this.fleet || plan.senders.some(s=>!this.eligible(s.peer)) ||
        (plan.only && !this.eligible(plan.only)) || [...this.online].some(id=>!prior.has(id)))) this.schedule();
  }

  private eligible(key:string) {
    const route=managedSender(key);
    if (!route) return this.members.has(key);
    return this.signers.has(route.host) && !this.members.has(route.manager) &&
      (!this.discovered.has(route.host) || this.state.providers.some(p=>p.key===key));
  }

  private reachable(key:string) {
    return this.online.has(key) || this.state.providers.some(p=>p.key===key);
  }

  private transmit(peer:string,data:Record<string,unknown>) {
    const route=managedSender(peer);
    return this.send?.(route?.host ?? peer,this.channel, route ?
      {...data,manager:route.manager,bridge:route.bridge} : data);
  }

  // A signed home computer names its own live grants. An external Chat peer
  // can never nominate itself, nor does receiving a list enroll a sender.
  async discover(host:string) {
    if (!this.signers.has(host) || !this.online.has(host)) return;
    const generation=this.generation;
    const reply=await this.ask(host,"providers");
    if (generation!==this.generation || !this.signers.has(host) || !this.online.has(host) ||
        reply?.action!=="providers" || !reply.value || reply.value.length>65536) return;
    let rows;
    try { rows=JSON.parse(reply.value); } catch { return; }
    if (!Array.isArray(rows) || rows.length>100) return;
    const providers=this.state.providers.filter(p=>managedSender(p.key)!.host!==host);
    for (const row of rows) {
      if (typeof row?.peer!=="string" || typeof row.bridge!=="string" || typeof row.name!=="string") continue;
      const key=["relay",host,row.peer,row.bridge].join(":");
      if (managedSender(key) && !this.members.has(row.peer) && !providers.some(p=>p.key===key))
        providers.push({key,name:row.name.slice(0,64) || "External manager"});
    }
    this.discovered.add(host);
    this.state.providers=providers;
    const only=this.state.plan?.only;
    if (only && managedSender(only)?.host===host) {
      if (this.reachable(only) && !this.tried.has(only)) this.verify.add(only);
      this.schedule();
    }
  }

  mailbox(peer:string) {
    const plan=this.state.plan;
    if (!plan || plan.fleet!==this.fleet || plan.removing || !this.allowed() ||
        !plan.senders.some(s=>s.peer===plan.only) || !this.eligible(plan.only)) return;
    const route=managedSender(plan.only);
    return route?.manager===peer ? route : undefined;
  }

  // The signed Chat key can arrive after the presence event.
  ready(peer:string) {
    if (!this.discovered.has(peer)) void this.discover(peer);
    if (!this.online.has(peer) || !this.state.plan || this.tried.has(peer)) return;
    // A provider can expire a sender on the PC while the phone still has
    // a subscription. Verify its signing key once per signed connection.
    if (this.state.plan.senders.some(s=>s.peer===peer)) this.verify.add(peer);
    this.schedule();
  }

  private schedule() {
    if (this.scheduled) return;
    const scheduled=this.run(async()=>{
      this.scheduled=undefined;
      await this.reconcile();
    });
    this.scheduled=scheduled;
    // A lock timeout can prevent the callback from running.
    void scheduled.then(()=>{ if (this.scheduled===scheduled) this.scheduled=undefined; });
  }

  private run(task:()=>Promise<void>) {
    // Serialize changes across both reconnects and tabs sharing this identity.
    const work=async()=>{
      this.state.busy=true;
      const change=async()=>{
        this.state.phase="Checking notification senders…";
        this.state.plan=stored();
        await task();
      };
      try {
        if (navigator.locks) {
          // A suspended tab may still hold the lock. Cancel the queued request
          // itself so it can't run later after the user has already retried.
          const controller=new AbortController();
          const timer=setTimeout(()=>controller.abort(new PushTimeout(
            "Another tab is setting up alerts. Close that tab and try again.")),10_000);
          try {
            await navigator.locks.request(pushPlanKey,{signal:controller.signal},()=>{
              clearTimeout(timer);
              return change();
            });
          } finally { clearTimeout(timer); }
        } else await change();
      } catch (e) {
        this.state.error=e instanceof Error ? e.message : String(e);
      } finally { this.state.busy=false; this.state.phase=""; }
    };
    this.queue=this.queue.then(work);
    return this.queue;
  }

  private save(plan?:Plan) {
    if (plan) localStorage.setItem(pushPlanKey,JSON.stringify(plan));
    else localStorage.removeItem(pushPlanKey);
    this.state.plan=plan;
  }

  private cancel() {
    this.generation++;
    this.state.confirmedManager="";
    this.tried.clear();
    this.verify.clear();
    for (const op of this.pending.values()) op.finish();
  }

  receive(peer:string,name:string,data:unknown) {
    if (name!==this.channel || !data || typeof data!=="object" || !("type" in data) || data.type!=="push") return false;
    if (!("request" in data) || typeof data.request!=="string") return true;
    const op=this.pending.get(data.request);
    const route=op && managedSender(op.peer);
    if (op && (route ? route.host===peer && "manager" in data && data.manager===route.manager &&
        "bridge" in data && data.bridge===route.bridge : op.peer===peer) && "action" in data && typeof data.action==="string")
      op.finish({action:data.action, value:"value" in data && typeof data.value==="string" ? data.value : undefined});
    return true;
  }

  private ask(peer:string,action:string,value?:string,publicKey?:string) {
    return new Promise<Reply | undefined>(resolve=>{
      const request=crypto.randomUUID();
      // A newly claimed peer may still be processing the signed introduction.
      // Both operations are idempotent. Retry a lost request once, never poll.
      const attempt=()=>{
        try {
          return this.reachable(peer) && this.transmit(peer,{type:"push",request,action,value,key:publicKey});
        } catch { return false; }
      };
      const retry=setTimeout(attempt,1800);
      const finish=(reply?:Reply)=>{
        clearTimeout(retry);
        clearTimeout(timer);
        this.pending.delete(request);
        resolve(reply);
      };
      const timer=setTimeout(()=>finish(),6500);
      this.pending.set(request,{peer,finish});
      if (action==="prepare") this.tried.add(peer);
      if (attempt()) return;
      if (action==="prepare") this.tried.delete(peer);
      finish();
    });
  }

  private async pair(fleet:string,peer:string) {
    const generation=this.generation;
    const valid=()=>generation===this.generation && fleet===this.fleet && this.eligible(peer) && this.reachable(peer) && this.allowed();
    if (!valid()) return;
    const managed=managedSender(peer);
    this.state.phase=managed ? "Checking the manager connection…" : "Connecting to your PC…";
    const reply=await this.ask(peer,"prepare");
    if (!valid() || reply?.action!=="key" || !reply.value || !/^[a-zA-Z0-9_-]{87}$/.test(reply.value)) return;
    const previous=this.state.plan?.senders.find(s=>s.peer===peer);
    let oldRegistration:ServiceWorkerRegistration|undefined;
    let old:PushSubscription|null=null;
    if (previous) {
      oldRegistration=await waitForPush(this.worker(previous.slot),workerTimeout);
      if (!oldRegistration?.pushManager) throw Error("Couldn’t check this sender.");
      old=await waitForPush(oldRegistration.pushManager.getSubscription(),subscriptionTimeout);
      if (!valid()) return;
      // Do not rotate working subscriptions or legacy ones with an opaque key.
      const key=old?.options?.applicationServerKey;
      if (old && (!key || btoa(String.fromCharCode(...new Uint8Array(key)))
          .replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")===reply.value)) {
        if (managed) {
          // The browser can retain a subscription after the home PC loses
          // its local association. Reconfirm the whole route on reconnect.
          const ack=await this.ask(peer,"subscribe",old.endpoint,reply.value);
          if (!valid() || ack?.action!=="enabled") return;
          this.state.confirmedManager=peer;
        }
        this.verify.delete(peer);
        return true;
      }
    }
    const slot=crypto.randomUUID();
    this.state.phase="Starting notifications…";
    const registration=await waitForPush(this.worker(slot),workerTimeout,{
      discard:reg=>void reg?.unregister().catch(()=>false)
    });
    let sub:PushSubscription|undefined;
    try {
      if (!valid()) return;
      if (!registration?.pushManager) throw Error("Web Push is unavailable.");
      this.state.phase="Registering with the push service…";
      // New Chrome profiles can take longer than worker startup to obtain
      // their first endpoint. The user can leave the guide during this wait.
      sub=await waitForPush(registration.pushManager.subscribe({
        userVisibleOnly:true,applicationServerKey:reply.value
      }),subscriptionTimeout,{ms:45_000,discard:late=>void late.unsubscribe().catch(()=>false)});
      if (!valid()) return;
      this.state.phase="Confirming with your PC…";
      const ack=await this.ask(peer,"subscribe",sub.endpoint,reply.value);
      if (!valid()) return;
      if (ack?.action!=="enabled") {
        if (previous) throw Error("Couldn’t reconnect this sender.");
        return;
      }
      const plan=this.state.plan;
      if (!plan || plan.fleet!==fleet) return;
      this.save({...plan,senders:[...plan.senders.filter(s=>s.peer!==peer),{peer,slot}]});
      if (managed) this.state.confirmedManager=peer;
      this.verify.delete(peer);
      // The new endpoint is committed. Retire only the old browser scope.
      // An unsubscribe message to the PC here would delete its new pairing.
      void old?.unsubscribe().catch(()=>false);
      if (previous?.slot) void oldRegistration?.unregister().catch(()=>false);
      return true;
    } finally {
      if (!this.state.plan?.senders.some(s=>s.slot===slot)) {
        // This failed attempt owns its unique scope. Cleanup cannot block a retry.
        void sub?.unsubscribe().catch(()=>false);
        void registration?.unregister().catch(()=>false);
      }
    }
  }

  private async retire(sender:Sender) {
    const registration=await waitForPush(this.worker(sender.slot),workerTimeout);
    if (!registration?.pushManager) throw Error("Couldn’t reach the browser’s push service.");
    const sub=await waitForPush(registration.pushManager.getSubscription(),subscriptionTimeout);
    if (sub && !await waitForPush(sub.unsubscribe(),subscriptionTimeout)) throw Error("Couldn’t stop notifications. Retry or revoke permission in site settings.");
    if (sender.slot) void registration.unregister().catch(()=>false);
    const route=managedSender(sender.peer);
    if (this.state.confirmedManager===sender.peer) this.state.confirmedManager="";
    if (this.state.plan?.fleet===this.fleet && this.online.has(route?.host ?? sender.peer)) {
      try { this.transmit(sender.peer,{type:"push",request:crypto.randomUUID(),action:"unsubscribe"}); }
      catch { /* The browser has already revoked the endpoint. */ }
    }
  }

  private async prune(keep:(s:Sender)=>boolean) {
    const plan=this.state.plan;
    if (!plan) return;
    const retired=plan.senders.filter(s=>!keep(s));
    if (!retired.length) return;
    const failed=new Set<string>();
    await Promise.all(retired.map(async sender=>{
      try { await this.retire(sender); }
      catch { failed.add(sender.slot); }
    }));
    this.save({...plan,senders:plan.senders.filter(s=>!retired.includes(s)||failed.has(s.slot))});
    if (failed.size) throw Error("Couldn’t disconnect every sender. Retry or revoke notifications in site settings.");
  }

  // Keep failed revocations for retry without retaining consent to pair.
  private async stop() {
    if (this.state.plan) {
      // Discard the subscriptions, but never broaden a user's choice on
      // re-enable or automatically grant a new fleet the previous one's access.
      const {fleet,only}=this.state.plan;
      localStorage.setItem(lastTarget,JSON.stringify({fleet,only}));
      this.save({...this.state.plan,removing:true});
    }
    await this.prune(()=>false);
    this.save();
  }

  remove() {
    this.cancel();
    return this.run(async()=>{
      this.state.error="";
      await this.stop();
    });
  }

  checkSubscription() {
    if (!this.state.plan && !stored()) return;
    return this.run(async()=>{
      const plan=this.state.plan;
      if (!plan) return;
      if (plan.removing || !this.allowed()) return this.stop();
      const missing=new Set<string>();
      for (const sender of plan.senders) {
        const registration=await waitForPush(this.worker(sender.slot),workerTimeout);
        if (!registration?.pushManager) throw Error("Couldn’t verify this browser’s push subscription.");
        if (!await waitForPush(registration.pushManager.getSubscription(),subscriptionTimeout)) {
          missing.add(sender.slot);
          this.tried.delete(sender.peer);
          if (sender.slot) void registration.unregister().catch(()=>false);
        }
      }
      if (missing.size) {
        this.save({...plan,senders:plan.senders.filter(s=>!missing.has(s.slot))});
        this.schedule();
      }
    });
  }

  // Run on enrollment and preference changes, never from a render or timer.
  // Recheck inside the lock in case another tab paired or opted out first.
  ensure() {
    if (!this.fleet || this.state.plan || !this.allowed()) return;
    const generation=this.generation;
    return this.run(async()=>{
      if (!this.fleet || generation!==this.generation || this.state.plan || !this.allowed()) return;
      const prior=JSON.parse(localStorage.getItem(lastTarget) ?? "null");
      if (prior && (prior.fleet!==this.fleet || typeof prior.only!=="string" ||
          (prior.only && !this.eligible(prior.only)))) return;
      this.state.error="";
      this.tried.clear();
      this.save({fleet:this.fleet,only:prior?.only ?? "",senders:[]});
      await this.reconcile();
    });
  }

  enable(only="") {
    const fleet=this.fleet;
    const generation=this.generation;
    return this.run(async()=>{
      if (!fleet || fleet!==this.fleet || generation!==this.generation || !this.allowed()) return;
      if (only && !this.eligible(only)) throw Error("Choose an available notification sender.");
      this.state.error="";
      this.tried.clear();
      const previous=this.state.plan;
      if (previous && (previous.removing || previous.fleet!==fleet)) await this.stop();
      if (generation!==this.generation) return;
      if (!this.state.plan) this.save({fleet,only,senders:[]});
      // When switching, keep working subscriptions until the replacement confirms.
      if (only && !this.state.plan!.senders.some(s=>s.peer===only)) {
        if (!await this.pair(fleet,only)) throw Error("Couldn’t reach this sender. Bring it online and retry.");
      }
      if (generation!==this.generation) return;
      this.save({...this.state.plan!,only});
      if (managedSender(only) && this.state.confirmedManager!==only) this.verify.add(only);
      await this.reconcile();
    });
  }

  private async reconcile() {
    const plan=this.state.plan;
    if (!plan) return;
    const generation=this.generation;
    if (plan.removing || plan.fleet!==this.fleet || (plan.only && !this.eligible(plan.only)) || !this.allowed())
      return this.stop();
    await this.prune(s=>this.eligible(s.peer) && (plan.only ? s.peer===plan.only : this.members.has(s.peer)));
    if (generation!==this.generation) return;
    const candidates=(plan.only ? [plan.only] : [...this.online]).filter(id=>this.reachable(id) &&
      !this.tried.has(id) && (this.verify.has(id) || !this.state.plan?.senders.some(s=>s.peer===id)));
    const results=await Promise.allSettled(candidates.map(id=>this.pair(plan.fleet,id)));
    const timeout=results.find(r=>r.status==="rejected" && r.reason instanceof PushTimeout);
    if (timeout?.status==="rejected") this.state.error=timeout.reason.message;
    else if (results.some(r=>r.status==="rejected")) this.state.error="This browser couldn’t register every sender. Retry in Notifications.";
    else if (this.state.plan?.senders.length) this.state.error="";
  }
}
