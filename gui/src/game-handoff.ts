import type {RoomSeat} from "./app-rendezvous";

// Direct, authenticated own-fleet Chat only. A probe has no side effects.
// Every operation is bound to the install, both windows and a fresh request.
export type Checkpoint={save?:string; files?:string; seat?:RoomSeat};
type Op="find"|"offer"|"take"|"saved"|"ready"|"go"|"done"|"cancel";
type Packet={scope:string; op:Op; id:string; source?:string; checkpoint?:Checkpoint; key?:string; reason?:string; multiplayer?:boolean};
export type Offer={device:string; source:string; id:string; multiplayer:boolean};
type Host={
  scope:string;
  peers:()=>string[];
  send:(device:string,data:string)=>Promise<boolean>;
  available:()=>boolean;
  multiplayer:()=>boolean;
  save:(signal:AbortSignal)=>Promise<Checkpoint>;
  stage:(snapshot:Checkpoint,signal:AbortSignal)=>Promise<string|undefined>;
  authorize:(key:string|undefined,snapshot:Checkpoint)=>Promise<void>;
  release:()=>void;
  activate:()=>void;
  finish:()=>void;
  rollback:(outgoing:boolean,reason:string)=>void;
  status:(text:string,committing?:boolean)=>void;
};
const token=(s:unknown):s is string=>typeof s==="string" && /^[a-f\d-]{36}$/.test(s);
const digest=(s:unknown)=>typeof s==="string" && /^[a-f\d]{64}$/.test(s);
const reason=(e:unknown)=>e instanceof Error?e.message:"Transfer interrupted.";
const missed="Couldn’t confirm the transfer. Check the other device before trying again.";
export function gameHandoff(host:Host){
  const source=crypto.randomUUID();
  const offered=new Map<string,{id:string;until:number}>();
  const found=new Map<string,Offer>();
  let query="",closed=false;
  let wake:(()=>void)|undefined;
  type Move={offer:Offer;out:boolean;stage:Op;abort:AbortController;until:number;
    last?:Packet;checkpoint?:Checkpoint};
  let move:Move|undefined;
  let receipt:Offer|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  const send=(device:string,packet:Packet)=>{
    if(closed || !host.peers().includes(device))return;
    void host.send(device,JSON.stringify(packet)).catch(()=>false);
  };
  const message=(o:Offer,op:Op,more:Partial<Packet>={}):Packet=>({
    scope:host.scope,source:o.source,id:o.id,op,...more
  });
  function step(op:Op,more?:Partial<Packet>){
    if(!move)return;
    move.stage=op;
    move.last=message(move.offer,op,more);
    send(move.offer.device,move.last);
  }
  function stop(){
    const active=move;
    move=undefined;
    clearInterval(timer);
    active?.abort.abort();
  }
  function cancel(why=missed,remote=false){
    const job=move;
    if(!job)return;
    stop();
    if(job.stage==="go"){host.finish();return;}
    if(!remote)send(job.offer.device,message(job.offer,"cancel",{reason:why.replace(/[^ -~]/g,"'").slice(0,160)}));
    host.rollback(job.out,why);
  }
  function begin(offer:Offer,out:boolean):Move{
    const job:Move={offer,out,abort:new AbortController(),stage:out?"take":"saved",until:Date.now()+45000};
    move=job;
    timer=setInterval(()=>{
      if(move!==job)return;
      if(Date.now()>job.until || !host.peers().includes(offer.device))return cancel();
      if(move.last)send(offer.device,move.last);
    },900);
    return job;
  }
  async function handle(device:string,raw:string){
    if(closed || typeof raw!=="string" || raw.length>4096 || !host.peers().includes(device))return;
    let p:Packet;
    try{p=JSON.parse(raw);}catch{return;}
    if(!p || p.scope!==host.scope || !token(p.id))return;
    if(p.op==="find"){
      if(!move && host.available()){
        offered.set(device,{id:p.id,until:Date.now()+90000});
        send(device,{scope:host.scope,source,id:p.id,op:"offer",multiplayer:host.multiplayer()});
      }
      return;
    }
    if(!token(p.source))return;
    if(p.op==="offer" && query===p.id){
      const first=!found.size;
      found.set(device,{device,id:p.id,source:p.source,multiplayer:p.multiplayer===true});
      if(first)wake?.();
      return;
    }
    if(p.op==="go" && receipt?.device===device && p.id===receipt.id && p.source===receipt.source){
      send(device,message(receipt,"done"));return;
    }
    if(!move && p.op==="take" && p.source===source){
      const recent=offered.get(device);
      if(!recent || p.id!==recent.id || Date.now()>recent.until || !host.available()){
        send(device,{scope:host.scope,op:"cancel",id:p.id,source,reason:"Check again for a running game."});
        return;
      }
      offered.clear();
      const job=begin({device,source,id:p.id,multiplayer:host.multiplayer()},true);
      host.status("Saving game…");
      try{
        const checkpoint=await host.save(job.abort.signal);
        if(job.abort.signal.aborted)return;
        job.checkpoint=checkpoint;
        host.status("Waiting for the other device…");
        step("saved",{checkpoint});
      }catch(e){if(move===job)cancel(reason(e));}
      return;
    }
    const job=move;
    if(!job || job.offer.device!==device || job.offer.id!==p.id || job.offer.source!==p.source)return;
    if(p.op==="cancel"){
      cancel(typeof p.reason==="string"?p.reason.slice(0,160):missed,true);return;
    }
    try{
      if(!job.out && job.stage==="take" && p.op==="saved"){
        const c=p.checkpoint;
        if(!c || (!digest(c.save) && !digest(c.files)) || (c.files!==undefined && !digest(c.files)) ||
            (c.save!==undefined && !digest(c.save)))throw Error("Invalid checkpoint.");
        job.stage="saved";job.last=undefined;
        host.status("Checking saved progress…");
        const key=await host.stage(c,job.abort.signal);
        if(move!==job)return;
        host.status(c.seat?"Reconnecting players…":"Opening game…",true);
        step("ready",{key});
      }else if(job.out && job.stage==="saved" && p.op==="ready"){
        job.stage="ready";job.last=undefined;
        host.status("Moving game…",true);
        await host.authorize(p.key,job.checkpoint!);
        if(move!==job)return;
        host.release();
        job.until=Date.now()+10000;
        step("go");
      }else if(!job.out && job.stage==="ready" && p.op==="go"){
        host.activate();
        receipt=job.offer;
        send(device,message(job.offer,"done"));
        stop();
      }else if(job.out && job.stage==="go" && p.op==="done"){
        stop();host.finish();
      }
    }catch(e){if(move===job)cancel(reason(e));}
  }
  function stopFinding(){
    query="";
    wake?.();
  }
  async function find(extended=true){
    if(closed || move)return [];
    stopFinding();
    found.clear();
    const id=query=crypto.randomUUID();
    const wait=(ms:number)=>new Promise<void>(resolve=>{
      const timer=setTimeout(finish,ms);
      function finish(){clearTimeout(timer);wake=undefined;resolve();}
      wake=finish;
    });
    // Roster, transport and authenticated Chat can each come up after the
    // game window. Keep the same request ID so delayed replies still count.
    // Three seconds for games/synced saves, 650 ms for ordinary pages.
    const delays=extended ? [225,425,500,750,700,400] : [325,325];
    for(const ms of delays){
      const response=wait(ms);
      for(const device of host.peers())send(device,{scope:host.scope,id,op:"find"});
      await response;
      if(query!==id)return [];
      if(found.size){
        // Allow simultaneous players to answer without waiting on offline peers.
        if(host.peers().some(device=>!found.has(device)))await wait(125);
        if(query!==id)return [];
        break;
      }
    }
    query="";
    const current=host.peers();
    for(const device of found.keys())if(!current.includes(device))found.delete(device);
    return [...found.values()];
  }
  function take(o:Offer){
    if(move || closed || query || found.get(o.device)!==o)return;
    if(!host.peers().includes(o.device)){
      host.rollback(false,"Device unavailable. Check again.");
      return;
    }
    begin(o,false);found.clear();
    host.status("Requesting game…");
    step("take");
  }
  return {handle,find,stopFinding,take,cancel,close(){stopFinding();cancel();closed=true;}};
}
