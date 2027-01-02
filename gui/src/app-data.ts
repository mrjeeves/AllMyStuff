import {MiB, checkPath, hashBlob} from "./app-bundle";
import {checkFleetCopies,fetchAppBlock} from "./bundle-cache";
import {hash, writer, validRevision, merge, covers, savePrefix, type Revision, type SaveHost} from "./page-saves";
import type {CanvasMutation} from "./tauri";
import type {Installation} from "./fleet-apps";

// Files and database images are content-addressed inside one installation.
// Only the small block index rides with Home. Bytes never go into preferences.
type Entry = Revision & {path:string; bytes:number; removed:boolean; blocks:string[]; device:string; dirty?:boolean};
type Volume = {version:number; enabled:boolean; limit?:number; files:Map<string,Entry>};
type Header = Omit<Entry,"blocks"|"device"> & {count:number};
const block=MiB, batch=96;
const utf8=new TextEncoder();
const digest=(f:Pick<Entry,"bytes"|"removed"|"blocks">)=>hash(JSON.stringify([f.bytes,f.removed,f.blocks]));
const revision=(f?:Entry)=>f ? hash(JSON.stringify([f.path,f.digest,Object.entries(f.clock).sort()])) : "";
const checked=(path:string)=>{
  checkPath(path);
  if(utf8.encode(path).length>768)throw Error("File name too long.");
  return path;
};
export const dataArea=(r:Installation)=>hash(JSON.stringify([r.app.id,r.instance]));
const local=(fleet:string,device:string,area:string)=>JSON.stringify([fleet,device,area]);
const used=(state:Volume)=>Array.from(state.files.values()).reduce((n,f)=>n+f.bytes,0);
function cachedSize(f:Entry,keys:Set<string>){
  let bytes=0;
  for(const [i,id] of f.blocks.entries())if(keys.has(id))bytes+=Math.min(block,f.bytes-i*block);
  return bytes;
}
const limit=(s:Volume)=>s.limit===undefined ? Infinity : s.limit*MiB;

let connection:Promise<IDBDatabase>|undefined;
function db() {
  return connection??=new Promise<IDBDatabase>((resolve,reject)=>{
    const r=indexedDB.open("ams.private-app-data",1);
    r.onupgradeneeded=()=>{
      r.result.createObjectStore("volumes");
      r.result.createObjectStore("blocks");
    };
    r.onerror=()=>{connection=undefined;reject(r.error);};
    r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();connection=undefined;};resolve(r.result);};
  });
}
async function transaction<T>(write:boolean,work:(tx:IDBTransaction,done:(v:T)=>void)=>void) {
  const database=await db();
  return new Promise<T>((resolve,reject)=>{
    const tx=database.transaction(["volumes","blocks"],write?"readwrite":"readonly");
    let result:T;
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(tx.error??Error("The save changed in another window. Reopen it."));
    work(tx,value=>result=value);
  });
}
export async function discardVolume(fleet:string, device:string, record:Installation) {
  const key=local(fleet,device,dataArea(record));
  await transaction<void>(true,tx=>{
    tx.objectStore("volumes").delete(key);
    tx.objectStore("blocks").delete(IDBKeyRange.bound([key,""],[key,"\uffff"]));
  });
}
function loadVolume(key:string, defaultEnabled:boolean){
  return transaction<Volume>(false,(tx,done)=>{
    const r=tx.objectStore("volumes").get(key);
    // Older volumes persist the actual switch value. Never override a stored off.
    r.onsuccess=()=>done(r.result??{version:0,enabled:defaultEnabled,files:new Map()});
  });
}
function cached(key:string,id:string) {
  return transaction<Blob|undefined>(false,(tx,done)=>{
    const r=tx.objectStore("blocks").get([key,id]);
    r.onsuccess=()=>done(r.result);
  });
}
function stage(key:string,id:string,data:Blob) {
  return transaction<void>(true,(tx)=>{tx.objectStore("blocks").put(data,[key,id]);});
}
function keep(state:Volume) {return new Set(Array.from(state.files.values()).flatMap(f=>f.blocks));}
function commit(key:string,state:Volume,current:()=>boolean,clean=false) {
  return transaction<void>(true,tx=>{
    const volumes=tx.objectStore("volumes"),blocks=tx.objectStore("blocks"),read=volumes.get(key);
    read.onsuccess=()=>{
      const old:Volume|undefined=read.result;
      if(!current() || (old?.version??0)!==state.version){tx.abort();return;}
      const live=keep(state);
      if(old)for(const id of keep(old))if(!live.has(id))blocks.delete([key,id]);
      if(clean){
        const cursor=blocks.openKeyCursor(IDBKeyRange.bound([key,""],[key,"\uffff"]));
        cursor.onsuccess=()=>{
          const row=cursor.result;
          if(row){if(!live.has((row.key as string[])[1]))blocks.delete(row.key);row.continue();}
        };
      }
      state.version++;
      volumes.put(state,key);
    };
  });
}

// Never answer requests for unpublished local bytes, superseded versions,
// an opted-out device or a different installation, even for a known hash.
export async function sharedBlock(fleet:string,device:string,area:string,id:string) {
  const key=local(fleet,device,area);
  return transaction<Blob|undefined>(false,(tx,done)=>{
    const r=tx.objectStore("volumes").get(key);
    r.onsuccess=()=>{
      const state:Volume|undefined=r.result;
      if(!state?.enabled || !Array.from(state.files.values()).some(f=>!f.dirty && f.blocks.includes(id)))return done(undefined);
      const chunk=tx.objectStore("blocks").get([key,id]);
      chunk.onsuccess=()=>done(chunk.result);
    };
  });
}

// One version per writer per path. An incomplete index can never replace
// a valid version, even if the header and its pages arrive out of order.
function remote(prefix:string,host:SaveHost){
  const rows=new Map(host.records().filter(r=>!r.deleted && r.kind==="preference" && r.id.startsWith(prefix)).map(r=>[r.id,r]));
  const found:Entry[]=[];
  for(const [id,r] of rows){
    const h=r.value as Header;
    if(!h || typeof h.path!=="string" || typeof h.removed!=="boolean" || !Number.isSafeInteger(h.bytes) ||
       h.bytes<0 || (h.removed && h.bytes!==0) || !Number.isInteger(h.count) || h.count<0 || h.count>510 ||
       h.count!==Math.ceil(h.bytes/(block*batch)) || !validRevision(h))continue;
    const device=r.stamp.actor,actor=writer(device);
    if(id!==prefix+actor+"/"+hash(h.path) || !h.clock[actor])continue;
    try{checked(h.path);}catch{continue;}
    const blocks:string[]=[];
    for(let i=0;i<h.count;i++){
      const part=rows.get(id+"/"+i);
      const values=(part?.value as {blocks?:unknown})?.blocks;
      if(!part || part.stamp.actor!==device || !Array.isArray(values) || values.length>batch ||
          !values.every(d=>typeof d==="string" && /^[a-f0-9]{64}$/.test(d)))break;
      blocks.push(...values);
    }
    if(blocks.length===Math.ceil(h.bytes/block) && digest({bytes:h.bytes,removed:h.removed,blocks})===h.digest)
      found.push({path:h.path,device,clock:h.clock,at:h.at,bytes:h.bytes,blocks,removed:h.removed,digest:h.digest});
  }
  return found;
}
function changes(prefix:string,f:Entry,host:SaveHost) {
  const id=prefix+writer(host.actor)+"/"+hash(f.path);
  const out:CanvasMutation[]=[];
  const header:Header={path:f.path,at:f.at,clock:f.clock,bytes:f.bytes,digest:f.digest,
    removed:f.removed,count:Math.ceil(f.blocks.length/batch)};
  if(header.count>510 || utf8.encode(JSON.stringify(header)).length>8192)throw Error("File index exceeds the fleet record limit. Split this file into regions.");
  const rows=new Map(host.records().filter(r=>r.id.startsWith(id+"/") && !r.deleted).map(r=>[r.id,r]));
  for(let i=0;i<header.count;i++){
    const key=id+"/"+i;
    const value={blocks:f.blocks.slice(i*batch,(i+1)*batch)};
    const old=rows.get(key);
    rows.delete(key);
    if(old?.stamp.actor===host.actor && JSON.stringify(old.value)===JSON.stringify(value))continue;
    out.push({id:key,kind:"preference",value,deleted:false});
  }
  for(const key of rows.keys())out.push({id:key,kind:"preference",value:null,deleted:true});
  out.push({id,kind:"preference",value:header,deleted:false});
  return out;
}
function groups(state:Volume,peers:Entry[]){
  const files=new Map<string,Entry[]>();
  for(const f of [...state.files.values(),...peers]){
    const list=files.get(f.path)??[];
    if(list.some(p=>covers(p.clock,f.clock) && (!covers(f.clock,p.clock)||p.digest===f.digest)))continue;
    files.set(f.path,[...list.filter(p=>!covers(f.clock,p.clock)||covers(p.clock,f.clock)),f]);
  }
  return files;
}
function choices(files:Entry[]){
  const review=files.map(revision).sort();
  return files.map(f=>({id:hash(JSON.stringify([f.path,review,revision(f)])),path:f.path,device:f.device,
    at:f.at,removed:f.removed,bytes:f.bytes}));
}
const dbRoot="__ams_db__/";
export function dataName(path:string) {
  if(!path.startsWith(dbRoot))return path;
  const hex=path.slice(dbRoot.length,-1);
  if(!/^(?:[a-f0-9]{2})*$/.test(hex))return path;
  const name=new TextDecoder().decode(Uint8Array.from(hex.match(/../g)??[],v=>parseInt(v,16)));
  return name ? "Database · "+name : "Unnamed database";
}
export type DataRequest={action:string;path?:string;offset?:number;length?:number;data?:Blob;expected?:string};
export function appData(record:Installation,fleet:string,device:string,host:SaveHost,current:()=>boolean){
  const area=dataArea(record),key=local(fleet,device,area),actor=writer(host.actor);
  // A CLI or settings window can turn file sync off while an editor is open.
  // Notify only this device's windows. No document or fleet identifier is sent.
  const pauseEvent="ams.file-sync-off/"+hash(key);
  function onSyncOff(pause:()=>void){
    const channel=typeof BroadcastChannel==="function" ? new BroadcastChannel(pauseEvent) : null;
    if(channel)channel.onmessage=pause;
    window.addEventListener(pauseEvent,pause);
    return ()=>{
      window.removeEventListener(pauseEvent,pause);
      channel?.close();
    };
  }
  const prefix=savePrefix+record.app.id+"/"+record.instance+"/data/";
  const check=()=>{if(!current())throw Error("This app or fleet changed. Reopen the app.");};
  const syncable=!!(fleet && device && record.instance && record.app.page);
  const load=()=>loadVolume(key,syncable);
  const peers=()=>syncable ? remote(prefix,host) : [];
  const guard=async<T>(work:()=>Promise<T>)=>{
    const run=async()=>{check();return work();};
    return await (navigator.locks ? navigator.locks.request("ams.data/"+hash(key),run) : run());
  };
  const stamp=(clock:Revision["clock"])=>({...clock,[actor]:(clock[actor]??0)+1});
  async function publish(s:Volume){
    if(!s.enabled || !syncable)return;
    for(const f of s.files.values())if(f.dirty){
      check();
      await host.commit(changes(prefix,f,host));
      check();
      f.dirty=false;
      await commit(key,s,current);
    }
  }
  function cachedBlocks(){
    return transaction<Set<string>>(false,(tx,done)=>{
      const r=tx.objectStore("blocks").getAllKeys(IDBKeyRange.bound([key,""],[key,"\uffff"]));
      r.onsuccess=()=>done(new Set(r.result.map(k=>(k as string[])[1])));
    });
  }
  // A collapsed storage row only needs the local index and block keys. Don't
  // scan the fleet save history, read file contents or verify replicas here.
  async function usage(){
    check();
    const s=await load();
    if(!s.files.size)return {used:0,cached:0};
    const keys=await cachedBlocks();
    check();
    let cached=0;
    for(const f of s.files.values())if(!f.removed)cached+=cachedSize(f,keys);
    return {used:used(s),cached};
  }
  async function status(verify=false){
    check();
    const s=await load();
    const live=Array.from(groups(s,peers()).values());
    const conflicts=live.filter(rows=>rows.length>1).map(choices);
    const keys=await cachedBlocks();
    let cachedBytes=0;
    const files=Array.from(s.files.values()).filter(f=>!f.removed).map(f=>{
      const bytes=cachedSize(f,keys);
      cachedBytes+=bytes;
      return {path:f.path,bytes:f.bytes,at:f.at,cached:bytes,revision:revision(f),database:f.path.startsWith(dbRoot)};
    });
    check();
    const pending=s.enabled && Array.from(s.files.values()).some(f=>f.dirty);
    const fleetCopies=verify && s.enabled && syncable && !pending
      ? await checkFleetCopies(fleet,area,new Set(live.flatMap(rows=>rows.flatMap(f=>f.blocks)))) : undefined;
    check();
    return {enabled:s.enabled,available:syncable,limitMiB:s.limit??null,used:used(s),cached:cachedBytes,files,conflicts,
      pending,...(fleetCopies?{fleetCopies}:{})};
  }
  function sync(enabled?:boolean,use?:string){
    return guard(async()=>{
      const s=await load();
      if(enabled===false){
        s.enabled=false;
        await commit(key,s,current);
        if(typeof window!=="undefined"){
          window.dispatchEvent(new Event(pauseEvent));
          if(typeof BroadcastChannel==="function"){
            const channel=new BroadcastChannel(pauseEvent);
            channel.postMessage(null);
            channel.close();
          }
        }
        return;
      }
      if(enabled===undefined && !s.enabled)return;
      if(!syncable)throw Error("Join a fleet to sync app files.");
      const incoming=groups(s,peers());
      if(enabled===undefined && !incoming.size)return;
      let selected:Entry|undefined;
      s.enabled=true;
      for(const [path,list] of incoming){
        if(list.length===1){s.files.set(path,list[0]);continue;}
        const pick=use ? choices(list).findIndex(c=>c.id===use) : -1;
        if(pick<0)continue;
        selected=list[pick];
        s.files.set(path,{...list[pick],clock:stamp(merge(list.map(f=>f.clock))),
          at:Date.now(),device:host.actor,dirty:true});
      }
      const stale="File versions changed. Review the conflict again.";
      if(use && !selected)throw Error(stale);
      if(used(s)>limit(s))throw Error("Increase this app’s data limit before syncing.");
      // A choice retires the other copies. Keep the old file intact until
      // this device has every verified block of the version it will publish.
      if(selected){
        try{
          for(let i=0;i<selected.blocks.length;i++)await get(selected,i,true);
          const original=await load();
          const latest=groups(original,peers()).get(selected.path)??[];
          if(original.version!==s.version || !choices(latest).some(c=>c.id===use))throw Error(stale);
        }catch(error){
          if(current())await commit(key,await load(),current,true).catch(()=>{});
          throw error;
        }
      }
      await commit(key,s,current,true);
      await publish(s);
    });
  }
  async function get(f:Entry,index:number,optingIn=false){
    const id=f.blocks[index];
    const data=await cached(key,id);
    if(data && await hashBlob(data)===id)return data;
    check();
    if(!optingIn && !(await load()).enabled)throw Error("File not cached. Turn on file sync to retrieve it.");
    const blob=await fetchAppBlock(fleet,area,id,Math.min(block,f.bytes-index*block));
    check();
    await stage(key,id,blob);
    return blob;
  }
  function cache(path?:string,signal?:AbortSignal){
    return guard(async()=>{
      const s=await load();
      if(path && (!s.files.has(path)||s.files.get(path)?.removed))throw Error("File not found.");
      for(const f of s.files.values())if(!path || f.path===path){
        for(let i=0;i<f.blocks.length;i++){signal?.throwIfAborted();check();await get(f,i);}
      }
    });
  }
  function quota(mib:number|null){
    return guard(async()=>{
      const s=await load();
      if(mib!==null && (!Number.isSafeInteger(mib*MiB)||!Number.isInteger(mib)||mib<1||mib*MiB<used(s)))
        throw Error("Choose whole MiB at least as large as the current data.");
      s.limit=mib??undefined;
      await commit(key,s,current,true);
    });
  }
  // Keep opened versions stable. A stale iframe cannot silently write over a
  // different device's save, a resolved conflict, or a second open window.
  let opened:Map<string,string>|undefined;
  async function pin(){
    const s=await load();
    opened=new Map(Array.from(s.files,([path,f])=>[path,revision(f)]));
    return s.enabled ? Array.from(groups(s,peers()).values()).filter(rows=>rows.length>1).map(choices) : [];
  }
  function request(input:DataRequest,source?:{size:number;part:(pos:number)=>Promise<Blob>}){
    return guard(async()=>{
      const {action,path="",offset,length,data}=input;
      const s=await load();
      const info=(f:Entry)=>({path:f.path,bytes:f.bytes,at:f.at,revision:revision(f)});
      if(action==="list"){
        const keys=await cachedBlocks();
        check();
        return [...s.files.values()].filter(f=>!f.removed).map(f=>({
          ...info(f),cached:f.blocks.every(id=>keys.has(id))
        }));
      }
      if(action==="estimate"){
        const available=await navigator.storage?.estimate?.();
        const remaining=available?.quota ? Math.max(0,available.quota-(available.usage??0)) : Infinity;
        return {used:used(s),limitMiB:s.limit??null,available:Math.min(limit(s)-used(s),remaining)};
      }
      checked(path);
      const old=s.files.get(path);
      if((opened && (opened.get(path)??"")!==revision(old)) ||
          (input.expected!==undefined && input.expected!==revision(old)))
        throw Error("This file changed. Reopen the app before saving.");
      const f=old?.removed ? undefined : old;
      if(action==="stat")return f ? info(f) : null;
      for(const n of [offset,length])if(n!==undefined && (!Number.isSafeInteger(n)||n<0))throw Error("Invalid byte range.");
      const begin=offset??0;
      if(action==="read"){
        if(!f)throw Error("File not found.");
        const end=Math.min(f.bytes,begin+(length??f.bytes));
        const pieces:Blob[]=[];
        for(let i=Math.floor(begin/block);i*block<end;i++){
          check();
          const piece=await get(f,i);
          pieces.push(piece.slice(Math.max(0,begin-i*block),end-i*block));
        }
        check();
        return new Blob(pieces);
      }
      const removed=action==="remove";
      if(removed && !f)return false;
      if(!removed && (action!=="write" || (!source && !(data instanceof Blob))))throw Error("Invalid file operation.");
      const before=f?.bytes??0;
      if(begin>before)throw Error("Write offset is beyond the file.");
      const end=begin+(source?.size??data?.size??0);
      const bytes=removed ? 0 : offset===undefined ? end : Math.max(before,end);
      if(!Number.isSafeInteger(bytes)||used(s)-before+bytes>limit(s))throw Error("App data quota exceeded. Increase the limit in Settings.");
      const blocks:string[]=[];
      try{
        for(let i=0;i*block<bytes;i++){
          check();
          const start=i*block,stop=Math.min(bytes,start+block);
          if(f && (stop<=begin || start>=end)){blocks.push(f.blocks[i]);continue;}
          const left=Math.max(start,begin),right=Math.min(stop,end);
          const prior=f && (left>start || right<stop) ? await get(f,i) : undefined;
          const parts:Blob[]=[];
          if(prior && left>start)parts.push(prior.slice(0,left-start));
          parts.push(source ? await source.part(left) : data!.slice(left-begin,right-begin));
          if(prior && right<stop)parts.push(prior.slice(right-start,stop-start));
          const blob=new Blob(parts);
          if(blob.size!==stop-start)throw Error("Incomplete input file.");
          const id=await hashBlob(blob);
          if(!(await cached(key,id)))await stage(key,id,blob);
          blocks.push(id);
        }
        const row:Entry={path,bytes,blocks,removed,device:host.actor,at:Date.now(),clock:stamp(old?.clock??{}),
          digest:digest({bytes,removed,blocks}),dirty:true};
        if(row.digest===old?.digest)return info(old);
        s.files.set(path,row);
        check();
        await commit(key,s,current);
        opened?.set(path,revision(row));
        return removed ? true : info(row);
      }catch(error){
        if(current())await commit(key,await load(),current,true).catch(()=>{});
        throw error;
      }
    });
  }
  // Include deleted paths so a delayed deletion cannot revive a world.
  const checkpoint=()=>guard(async()=>{
    const s=await load();
    if(!s.enabled)return;
    if(Array.from(s.files.values()).some(f=>f.dirty) ||
       Array.from(groups(s,peers()).values()).some(rows=>rows.length!==1 || revision(rows[0])!==revision(s.files.get(rows[0].path))))
      throw Error("Check the synced files before moving this game.");
    if(!s.files.size)return;
    return hash(JSON.stringify(Array.from(s.files.values(),revision).sort()));
  });
  return {usage,status,sync,cache,quota,request,pin,checkpoint,onSyncOff,flush:()=>guard(async()=>publish(await load()))};
}
