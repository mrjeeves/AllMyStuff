import { appIdPattern, appTags, compareVersions, customIcon, iconStyle, type Definition, type Installation } from "./fleet-apps";

// A listing is deliberately smaller than a manifest. Never advertise paths,
// destinations, service references, a setup plan or the page itself.
export type Listing = {
  id:string; name:string; version:string; visibility:"requestable"|"public";
  tags:string[]; icon?:string; description?:string;
};
export function listing(def:Definition):Listing|undefined {
  const {id,name,version,visibility,tags,icon,description}=def;
  if (visibility!=="public" && visibility!=="requestable") return;
  return {id,name,version,visibility,tags:tags??[],icon,description:description||undefined};
}
export function published(record:Installation) {
  return record.source==="own" ? listing(record.app) : undefined;
}

export function readListing(raw:unknown):Listing {
  if (!raw || typeof raw!=="object") throw Error("Invalid app listing.");
  const {id,name,version,visibility,icon,description,tags}=raw as Listing;
  const text=(v:unknown,n:number)=>typeof v==="string" && v.trim() && v.length<=n && !/[\p{Cc}\p{Cf}]/u.test(v);
  if (!text(id,80) || !appIdPattern.test(id) || !text(name,48) || !text(version,40) ||
      !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version) ||
      (description!==undefined && !text(description,180)) ||
      (icon!==undefined && (typeof icon!=="string" || !(iconStyle(icon) || customIcon(icon)))) ||
      (visibility!=="public" && visibility!=="requestable"))
    throw Error("Invalid app listing.");
  return {id,name,version,visibility,tags:appTags(tags),icon,description};
}

export type Route = {thread:string; device:string};
export type Offer = Route & {item:Listing};
export type Storefront = {thread:string; title:string; apps:Offer[]};
export function combineListings(pages:(Route & {title:string;items:Listing[]})[]) {
  const fleets=new Map<string, Storefront>();
  for (const {thread,device,title,items} of pages) {
    if (!items.length) continue;
    const fleet=fleets.get(thread) ?? {thread,title,apps:[] as Offer[]};
    for (const item of items) {
      const i=fleet.apps.findIndex(a=>a.item.id===item.id);
      const old=fleet.apps[i];
      if (old && (compareVersions(item.version,old.item.version)<0 ||
          (item.version===old.item.version && device>=old.device))) continue;
      if (old) fleet.apps[i]={thread,device,item};
      else fleet.apps.push({thread,device,item});
    }
    fleet.apps.sort((a,b)=>a.item.name.localeCompare(b.item.name));
    fleets.set(thread,fleet);
  }
  return [...fleets.values()].sort((a,b)=>a.title.localeCompare(b.title));
}

export function categories<T>(items:T[], tags:(t:T)=>string[]|undefined) {
  const groups=new Map<string,{label:string;items:T[]}>();
  for (const item of items) for (const label of tags(item)??[]) {
    const key=label.toLowerCase();
    const group=groups.get(key)??{label,items:[] as T[]};
    group.items.push(item);
    groups.set(key,group);
  }
  return [...groups.values()].sort((a,b)=>b.items.length-a.items.length || a.label.localeCompare(b.label));
}

// Show each app once, under the most shared of its tags. All of its
// other tags remain searchable and selectable.
export function shelves<T>(items:T[], tags:(t:T)=>string[]|undefined) {
  const left=new Set(items);
  const result=categories(items,tags).map(({label,items})=>({
    label,tagged:true,items:items.filter(item=>left.delete(item))
  })).filter(s=>s.items.length);
  if (left.size) result.push({label:result.length?"Other apps":"Apps",tagged:false,items:[...left]});
  return result;
}
