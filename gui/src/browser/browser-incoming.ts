import type { Grant, Share } from "../types";
import type { RouteModule } from "./browser-route-transport";

type Choice = { revision:number; writer:string; dismissed:boolean };
type Preferences = Record<string,Choice>;
type Sync = { type:"incoming"; request:boolean; changes:Preferences };
const valid = (id:string,c:Choice) => /^[0-9a-f]{64}$/.test(id) && c &&
  Number.isSafeInteger(c.revision) && c.revision>0 &&
  typeof c.writer==="string" && /^[a-z2-7]{52}$/.test(c.writer) && typeof c.dismissed==="boolean";

// Match node/src/incoming.rs. Restore is a newer value, never a delete.
// Ties use the writer key and then the boolean, in Rust's derived Ord order.
function newer(c:Choice,old?:Choice) {
  if (!old || c.revision!==old.revision) return !old || c.revision>old.revision;
  return c.writer!==old.writer ? c.writer>old.writer : c.dismissed && !old.dismissed;
}

export function incomingShares(core:RouteModule, me:string, send:(peer:string,msg:Sync)=>void,
  raw:()=>Record<string,Share>, changed:()=>void) {
  let store="", prefs:Preferences={}, siblings=new Set<string>();
  let view:Record<string,Share>={};
  const keys=new WeakMap<Grant,string>();
  function key(g:Grant) {
    let k=keys.get(g);
    if (!k) {
      k=core.browser_incoming_key(JSON.stringify(g));
      if (k) keys.set(g,k);
    }
    return k;
  }

  // Grants remain authoritative in the existing route cache. An old
  // preference never supplies a resource, including after a revoke.
  function project() {
    const next:Record<string,Share>={};
    for (const [source,row] of Object.entries(raw())) {
      const shown:Grant[]=[], hidden:Grant[]=[];
      for (const g of row.grants) {
        const id=key(g);
        (id && prefs[id]?.dismissed ? hidden : shown).push(g);
      }
      if (row.grants.length) next[source]={person:row.person,nodes:[source],
        grants:shown,in_grants:shown,out_grants:[],dismissed_grants:hidden};
    }
    view=next;
    changed();
  }
  function batch(peer:string,changes:Preferences,request:boolean) {
    const entries=Object.entries(changes);
    for(let i=0; i<entries.length || (i===0 && request); i+=64)
      send(peer,{type:"incoming",request:request && i===0,changes:Object.fromEntries(entries.slice(i,i+64))});
  }
  function merge(changes:Preferences,except?:string) {
    const delta:Preferences={};
    for (const [id,c] of Object.entries(changes)) {
      if(newer(c,prefs[id])) delta[id]={revision:c.revision,writer:c.writer,dismissed:c.dismissed};
    }
    if (!Object.keys(delta).length) return;
    const next={...prefs,...delta};
    localStorage.setItem(store,JSON.stringify(next));
    prefs=next;
    project();
    for(const peer of siblings) if (peer!==except) batch(peer,delta,false);
  }
  return {
    project,
    snapshot:()=>view,
    reconcile(space:string,online:Set<string>) {
      const next="ams.incoming."+space;
      const prior=siblings;
      siblings=online;
      if (next!==store) {
        store=next;
        prefs={};
        const stored=JSON.parse(localStorage.getItem(store)??"{}") as Preferences;
        for(const [id,c] of Object.entries(stored)) if(valid(id,c)) prefs[id]=c;
        project();
        for(const peer of siblings) batch(peer,prefs,true);
      } else {
        for(const peer of siblings) if(!prior.has(peer)) batch(peer,prefs,true);
      }
    },
    // Called only from the verified private fleet transport.
    receive(peer:string,value:unknown) {
      if(!siblings.has(peer)) return;
      const {changes,request}=value as Sync;
      if(typeof request!=="boolean" || !changes || typeof changes!=="object" || Array.isArray(changes)) return;
      const entries=Object.entries(changes);
      if (entries.length>64 || entries.some(([id,c])=>!valid(id,c))) return;
      merge(changes,peer);
      if(request) batch(peer,prefs,false);
      return request || undefined;
    },
    change(items:{source:string;id:string}[],dismissed:boolean) {
      const changes:Preferences={};
      for(const {source,id} of items) {
        const g=raw()[source.split("-")[0]]?.grants.find(item=>item.id===id);
        const k=g && key(g);
        if(!k) throw Error("The received items changed. Refresh Sharing and try again.");
        const revision=(prefs[k]?.revision??0)+1;
        if(!Number.isSafeInteger(revision)) throw Error("Invalid share revision.");
        changes[k]={revision,writer:me,dismissed};
      }
      if(!store || !items.length) throw Error("Choose received items.");
      merge(changes);
    }
  };
}
