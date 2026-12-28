import type { ConnectionState, ConnectionSide } from "../tauri";
import type { Grant, OwnedRoster } from "../types";
import type { DeviceMesh } from "../tauri";
import type { ManagedPage } from "../managed-controls.svelte";
import type { RouteModule } from "./browser-route-transport";

type MeshSources = NonNullable<ConnectionState["meshSources"]>;
type Report = { type:"inventory"; id:string; grants:Grant[] }
  | { type:"mesh_inventory"; entries:MeshSources[string] };
type Read = { kind:string; gateway:string; route:string[]; task:{op:string;device?:string;destination?:string;key?:string;enabled?:boolean;edit?:import("../tauri").MeshEdit} };
type Pending = {
  gateway:string;
  home:boolean;
  meshes?:boolean;
  finish:(page?:ManagedPage|DeviceMesh[], error?:string)=>void;
};

// The caller only passes traffic from the authenticated private fleet session.
// Keep these reports out of the route grants, saved links and local storage.
export function browserFleetSharing(me:string, core:RouteModule,
  send:(peer:string, channel:string, payload:unknown)=>boolean, nonce:()=>string) {
  let scope = "", fleetId = "", members = "", privileged = false;
  let online = new Set<string>(), gateways = new Set<string>();
  const direct = new Map<string,Map<string,Grant[]>>();
  const mesh = new Map<string,MeshSources[string]>();
  const pending = new Map<string,Pending>();
  const channel = core.browser_management_channel();

  function reconcile(fleet:OwnedRoster | null, id:string | undefined, peers:Set<string>, computers:string[]) {
    const roles = new Map(fleet?.members.map(m=>[m.device,m.role]));
    const manager = (peer:string) => roles.get(peer)==="owner" || roles.get(peer)==="controller";
    const next = fleet?.network_id && roles.get(me) ? JSON.stringify([fleet.network_id,id]) : "";
    const reset = !next || next !== scope;
    scope = next;
    fleetId = id ?? "";
    const previousMembers = members;
    members = JSON.stringify([...roles.keys()].sort());
    privileged = !!scope && manager(me);
    online = new Set([...peers].filter(p=>scope && p!==me && roles.get(p)));
    gateways = new Set(computers.filter(p=>privileged && fleetId && online.has(p) && manager(p)));
    for (const [peer, reports] of direct) {
      if (reset || !online.has(peer) || !reports.size) direct.delete(peer);
    }
    for (const [peer, entries] of mesh) {
      if (reset || !privileged || !online.has(peer)) mesh.delete(peer);
      else if (members !== previousMembers) {
        // A previously external recipient may have just joined our fleet.
        // Re-filter the current view. Never revive an old report after they leave.
        if (!inventory(peer,{type:"mesh_inventory",entries})) mesh.delete(peer);
      }
    }
    for (const call of pending.values()) {
      if (reset || !gateways.has(call.gateway)) call.finish(undefined,"Fleet connection changed.");
    }
  }

  function inventory(peer:string, value:unknown) {
    if (!online.has(peer)) return false;
    const wire = core.browser_share_inventory(peer, JSON.stringify(value), members);
    if (!wire) return false;
    const report:Report = JSON.parse(wire);
    if (report.type==="mesh_inventory") {
      if (!privileged) return false;
      mesh.set(peer, report.entries);
    } else {
      // A sibling may send its inventory just before the anchor sends the
      // corresponding connection. Only expose it after link validation.
      const reports = direct.get(peer) ?? new Map<string,Grant[]>();
      if (reports.size >= 128 && !reports.has(report.id)) return false;
      reports.set(report.id,report.grants);
      direct.set(peer,reports);
    }
    return true;
  }

  function sources(id:string, local:ConnectionSide):Record<string,Grant[]> {
    const result:Record<string,Grant[]> = {};
    if (local.fleet) for (const {key} of local.devices) {
      const grants = direct.get(key)?.get(id);
      if (grants) result[key] = grants;
    }
    return result;
  }

  async function manage(input:unknown) {
    const req = input as Read;
    const meshes = req?.task?.op==="meshes" && typeof req.task.device==="string" &&
      typeof req.task.destination==="string" && (req.task.edit===undefined
        ? (req.task.key===undefined && req.task.enabled===undefined || typeof req.task.key==="string" && typeof req.task.enabled==="boolean")
        : (req.task.edit==="add" || req.task.edit==="delete") && typeof req.task.key==="string" && req.task.enabled===undefined);
    if (req?.kind!=="manage" || !gateways.has(req.gateway) || !Array.isArray(req.route) ||
        !(req.route.length===0 && req.task?.op==="browse" ||
          req.route.length===1 && (req.task?.op==="probe" || meshes) && typeof req.route[0]==="string")) {
      throw Error("Only direct fleet access can be reviewed from this browser.");
    }
    const ticket = nonce();
    const wire = core.browser_management_read(fleetId,ticket,req.route[0]);
    if (!wire) throw Error("Invalid fleet or destination.");
    return new Promise<ManagedPage|DeviceMesh[]>((resolve,reject)=>{
      const finish:Pending["finish"] = (page,error) => {
        clearTimeout(timer);
        pending.delete(ticket);
        if (page) resolve(page);
        else reject(Error(error || "Could not verify fleet access."));
      };
      const timer = setTimeout(()=>finish(undefined,"Fleet did not respond."), 20000);
      pending.set(ticket,{gateway:req.gateway,home:!req.route.length,meshes,finish});
      try {
        const message=JSON.parse(wire);
        if (meshes) {
          const {device,destination,key,enabled,edit}=req.task;
          message.body.task={op:"meshes",device,destination,key,...(edit ? {edit} : {enabled})};
        }
        if (!send(req.gateway,channel,message)) finish(undefined,"Fleet device is offline.");
      } catch { finish(undefined,"Fleet device is offline."); }
    });
  }

  function receive(peer:string, name:string, value:unknown) {
    if (name!==channel) return false;
    const msg = value as {kind?:string; nonce?:string};
    const call = msg?.kind==="reply" && msg.nonce && pending.get(msg.nonce);
    if (!call || call.gateway!==peer || !gateways.has(peer)) return true;
    if (call.meshes) {
      const result=(value as {result?:{Ok?:unknown;Err?:string}}).result;
      const rows=result?.Ok;
      if (Array.isArray(rows) && rows.every(r=>typeof r?.key==="string" && typeof r.label==="string" && typeof r.on==="boolean")) {
        call.finish(rows.map(({key,label,on,pending})=>({key,label,on,...(pending===true?{pending:true}:{})})));
      } else call.finish(undefined,result?.Err);
      return true;
    }
    const wire = core.browser_management_reply(JSON.stringify(value));
    if (!wire) call.finish();
    else {
      const {Ok:page,Err:error} = JSON.parse(wire).result;
      // browseFleet verifies the pinned destination signer for probes.
      if (page && call.home && (page.home.peer!==peer || page.home.fleet!==fleetId)) call.finish();
      else call.finish(page,error);
    }
    return true;
  }

  return {
    reconcile, inventory, sources, manage, receive,
    meshSources:():MeshSources=>Object.fromEntries(mesh),
    forget(id:string) { for (const reports of direct.values()) reports.delete(id); },
  };
}
