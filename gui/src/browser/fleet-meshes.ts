import type { DeviceMesh } from "../tauri";
import type { NetworkConfigFull, OwnedRoster } from "../types";

export const meshChannel = "allmystuff/meshes/v1";
type Config = Pick<NetworkConfigFull,"network_id"|"label"|"signaling"|"stun_servers"|"turn_servers">;
type Change = {rev:number; actor:string; config:Config|null};
type Stamp = [number, boolean, string];
export type Catalog = Record<string, Change>;
interface Backend {
  send(peer:string, name:string, payload:unknown):boolean;
  read(scope:string):Promise<Catalog>;
  write(scope:string, records:Catalog):Promise<void>;
  rows():DeviceMesh[];
  apply(key:string, config:Config|null):Promise<void>;
  toggle(key:string, enabled:boolean):Promise<void>;
  report(error:unknown):void;
}
type Wire = {type:string; versions?:Record<string, Stamp>; key?:string; entry?:Change;
  enabled?:boolean; request?:string; rows?:DeviceMesh[]; error?:string; appliance?:string};

export function optionalMesh(key:string, scope:string) {
  return typeof key==="string" && !!key.trim() && key!==scope && key.length<=256 &&
    key!=="allmystuff-local-claim-v1" && !/^(amsclaim-|ams-direct-|ams-mgr-|ams-use-|cecsupport-(asking|clients)$|cec-\d{9}$)/.test(key);
}
function stamp(entry:Change):Stamp { return [entry.rev, !entry.config, entry.actor]; }
function newer(entry:Change, prior?:Stamp) {
  if (!prior) return true;
  const [rev,deleted,actor] = stamp(entry);
  return rev!==prior[0] ? rev>prior[0] : deleted!==prior[1] ? deleted : actor>prior[2];
}
function portable(key:string, config:Config|null) {
  if (config===null) return null;
  if (config?.network_id!==key) throw Error("Invalid fleet mesh.");
  const { network_id, label, signaling, stun_servers, turn_servers }=config;
  const result={network_id,label,signaling,stun_servers,turn_servers};
  if (new TextEncoder().encode(JSON.stringify(result)).length>32768) throw Error("Mesh settings exceed 32 KiB.");
  return result;
}

export function createFleetMeshes(me:string, backend:Backend) {
  let scope="", peers=new Set<string>(), managers=new Set<string>(), computers:string[]=[];
  let queue=Promise.resolve();
  const pending=new Map<string,{peer:string; finish:(response?:Wire)=>void}>();
  function enqueue(operation:()=>Promise<void>) {
    const next=queue.then(operation);
    queue=next.catch(backend.report);
    return next;
  }
  function send(peer:string, data:Wire) {
    return peers.has(peer) && backend.send(peer,meshChannel,data);
  }
  async function probe(targets:Iterable<string>=peers) {
    const home=scope;
    if (!home || !peers.size) return;
    const catalog=await backend.read(home);
    if (scope!==home) return;
    const versions=Object.fromEntries(Object.entries(catalog).map(([k,v])=>[k,stamp(v)]));
    for (const peer of targets) send(peer,{type:"probe",versions});
  }
  function reconcile(fleet:OwnedRoster|null, online:string[], native:string[]) {
    const roles=new Map(fleet?.members.map(m=>[m.device,m.role]));
    const home=roles.has(me) ? fleet?.network_id ?? "" : "";
    const next=new Set(online.filter(p=>home && p!==me && roles.has(p)));
    const added=[...next].filter(p=>home!==scope || !peers.has(p));
    managers=new Set([...roles].filter(([,r])=>r==="owner"||r==="controller").map(([p])=>p));
    for (const call of pending.values()) if (home!==scope || !next.has(call.peer) || !managers.has(me)) call.finish();
    peers=next;
    scope=home;
    computers=native.filter(p=>peers.has(p)&&managers.has(p));
    if (added.length) void probe(added).catch(backend.report);
  }
  function change(key:string, config:Config|null, operation:()=>Promise<void>) {
    const home=scope;
    return enqueue(async()=>{
      if (scope!==home || !optionalMesh(key,home)) throw Error("Fleet changed or protected mesh.");
      const settings=portable(key,config);
      await operation();
      if (!home || scope!==home) return;
      const catalog=await backend.read(home);
      const rev=Object.hasOwn(catalog,key) ? catalog[key].rev+1 : 1;
      const entry={rev,actor:me,config:settings};
      await backend.write(home,{...catalog,[key]:entry});
      if (scope===home) for (const peer of peers) send(peer,{type:"change",key,entry});
    });
  }
  const rows=()=>backend.rows().filter(row=>optionalMesh(row.key,scope));
  async function local(key?:string,enabled?:boolean) {
    if (key!=null || enabled!=null) {
      if (typeof enabled!=="boolean" || !rows().some(r=>r.key===key)) throw Error("Unknown or protected mesh.");
      await backend.toggle(key!,enabled);
    }
    return rows();
  }
  function request(device:string,key?:string,enabled?:boolean,appliance=false):Promise<DeviceMesh[]> {
    if (device===me) return local(key,enabled);
    const peer=appliance ? computers[0] : device;
    if (!managers.has(me) || !peer || !peers.has(peer)) throw Error(appliance ?
      "Connect a fleet owner or manager computer to manage this KVM." : "No management connection to this device.");
    const request=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      const finish=(wire?:Wire)=>{
        clearTimeout(timer);
        pending.delete(request);
        if (Array.isArray(wire?.rows) && wire.rows.every(r=>typeof r?.key==="string" && typeof r.label==="string" && typeof r.on==="boolean")) resolve(wire.rows);
        else reject(Error(wire?.error || "No response. Check that the device is online and running updated AMS."));
      };
      const timer=setTimeout(finish,10000);
      pending.set(request,{peer,finish});
      if (!send(peer,{type:"request",key,enabled,request,appliance:appliance?device:undefined})) finish();
    });
  }
  function receive(peer:string,name:string,payload:unknown) {
    if (name!==meshChannel) return false;
    if (!peers.has(peer) || !scope || !payload) return true;
    const home=scope;
    const msg=payload as Wire;
    const {type,request,key,enabled,entry}=msg;
    if (type==="result" && request) {
      const call=pending.get(request);
      if (call?.peer===peer && managers.has(me)) call.finish(msg);
      return true;
    }
    void enqueue(async()=>{
      const live=()=>scope===home && peers.has(peer);
      if (!live()) return;
      if (type==="request" && typeof request==="string" && request.length<=64 && managers.has(peer) && !msg.appliance) {
        try {
          const result=await local(key,enabled);
          if (live() && managers.has(peer)) send(peer,{type:"result",request,rows:result});
        } catch (error) { if (live()) send(peer,{type:"result",request,error:String(error)}); }
        return;
      }
      const records=await backend.read(home);
      if (!live()) return;
      if (type==="probe" && msg.versions) {
        for (const [k,v] of Object.entries(records)) {
          if (newer(v,Object.hasOwn(msg.versions,k)?msg.versions[k]:undefined)) send(peer,{type:"change",key:k,entry:v});
        }
      } else if (type==="change" && key && optionalMesh(key,home) && entry &&
        Number.isSafeInteger(entry.rev) && entry.rev>0 && entry.rev<=9007199254740000 &&
        typeof entry.actor==="string" && entry.actor.length>0 && entry.actor.length<=256 &&
        newer(entry,Object.hasOwn(records,key)?stamp(records[key]):undefined)) {
        const config=portable(key,entry.config);
        const exists=rows().some(r=>r.key===key);
        const replace=exists && !!config && entry.rev>(Object.hasOwn(records,key)?records[key].rev:1);
        if (replace) await backend.apply(key,null);
        if (replace || exists!==!!config) await backend.apply(key,config);
        await backend.write(home,{...records,[key]:{rev:entry.rev,actor:entry.actor,config}});
      }
    });
    return true;
  }
  return { change, reconcile, request, receive, probe, settled:()=>queue };
}
