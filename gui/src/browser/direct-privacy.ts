import type { ConnectionSide } from "../tauri";

// Match node/src/direct_privacy.rs. Only the endpoint projection and opaque
// commitments cross the boundary. The ticket is scoped to one signed member.
export type Side = ConnectionSide & { key: string; revision: number };
type Privacy = {
  active: boolean;
  padding?: string;
  issued?: Record<string,string>;
  ticket?: string | null;
  eligible?: string[];
  revealed?: Record<string,string>;
  revision?: number;
};
export type Link = { id: string; local: Side; remote: Side; dial: boolean; privacy?: Privacy };
export const endpoint = (s: Side): Side => ({ ...s, devices: s.devices.slice(0,1) });
export const token = (id: unknown): id is string => typeof id === "string" && /^[\da-f]{32}$/i.test(id);
const limit = 128;

export function directPrivacy(me: string, hash: (value:string)=>string, nonce: ()=>string) {
  const proof = (id:string, peer:string, ticket:string) =>
    hash(`ams-reach/prove/${id}/${peer}/${ticket}`).slice(0,32);

  function prepare(link:Link):Link {
    const p=link.privacy;
    if (link.local.anchor!==me) {
      // Legacy fleet copies have no ticket. Never reopen their old routes.
      return { ...link, remote:endpoint(link.remote), privacy:token(p?.ticket)
        ? { active:p.active===true, ticket:p.ticket } : { active:false } };
    }
    const current=p && token(p.padding) ? p : undefined;
    const issued=Object.fromEntries(link.local.devices.slice(1).map(({key})=>[key, current?.issued?.[key] ?? nonce()]));
    return { ...link, remote:current ? link.remote : endpoint(link.remote),
      privacy:{ ...current, active:true, issued, padding:current?.padding ?? nonce() } };
  }

  function forMember(link:Link, peer:string):Link|undefined {
    const ticket=link.privacy?.issued?.[peer];
    if (link.local.anchor!==me || !ticket) return;
    return { ...link, remote:endpoint(link.remote), privacy:{ active:false, ticket } };
  }

  function roster(link:Link, peer:string) {
    const p=link.privacy;
    const eligible:string[]=[];
    if (link.local.anchor===me && link.local.fleet && peer===link.remote.anchor && p?.padding) {
      for (const [key,ticket] of Object.entries(p.issued ?? {})) eligible.push(proof(link.id,key,ticket));
      for (let i=eligible.length;i<limit;i++)
        eligible.push(hash(`ams-reach/pad/${p.padding}/${link.id}/${i}`).slice(0,32));
      eligible.sort();
    }
    return {type:"roster",side:endpoint(link.local),eligible};
  }

  function receive(link:Link, side:Side, eligible:string[]=[]):Link|undefined {
    const p=link.privacy;
    if (!p || me!==link.local.anchor || side.anchor!==link.remote.anchor || side.key!==link.remote.key ||
      side.fleet!==link.remote.fleet || side.revision<=(p.revision ?? 0) || (!p.revision && side.revision<link.remote.revision) ||
      !Array.isArray(eligible) || eligible.length!==(side.fleet ? limit : 0) || !eligible.every(token)) return;
    const revealed=Object.fromEntries(Object.entries(p.revealed ?? {}).filter(([,v])=>eligible.includes(v)));
    const remote=endpoint(side);
    remote.devices.push(...link.remote.devices.slice(1).filter(d=>revealed[d.key]));
    remote.revision=link.remote.revision+1;
    return {...link,remote,privacy:{...p,eligible,revealed,revision:side.revision}};
  }

  function introduce(link:Link, peer:string, ticket:string, label:string):Link|undefined {
    const p=link.privacy;
    if (link.local.anchor!==me || !link.remote.fleet || !token(ticket) ||
        link.remote.devices.length>=limit || [...link.local.devices,...link.remote.devices].some(d=>d.key===peer)) return;
    const commitment=proof(link.id,peer,ticket);
    if (!p?.eligible?.includes(commitment)) return;
    return {...link,
      remote:{...link.remote,revision:link.remote.revision+1,devices:[...link.remote.devices,{key:peer,label}]},
      privacy:{...p,revealed:{...p.revealed,[peer]:commitment}}};
  }
  return {prepare,forMember,roster,receive,introduce};
}
