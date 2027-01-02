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

// Use the outgoing listing rules for the local preview too. No bindings,
// package contents or received copies belong in this view.
export function publishedListings(installed: Installation[]) {
  return installed.flatMap(record => published(record) ?? []);
}

export function previewListings(installed: Installation[]) {
  return publishedListings(installed).sort((a,b) => a.name.localeCompare(b.name));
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
type Availability =
  | {state:"available"|"installed"|"newer"|"conflict"}
  | {state:"update";from:string;replacesEdits:boolean};
export type Offer = Route & {item:Listing; availability:Availability};
export type Storefront = {thread:string; title:string; apps:Offer[]};

// This is informational only. A newer original is never an update to my app.
export function newerOriginal(record:Installation, installed:Installation[], fleets:Storefront[]) {
  const base=record.app.basedOn;
  if (!base || record.source!=="own") return;
  const sender=record.originalSender;
  const local=installed.find(r=>r.app.id===base.id &&
    (sender ? r.receivedFrom===sender && r.source==="copy" : r.source==="own"));
  let version=local?.customizedFrom??local?.app.version??base.version;
  if (sender) for (const fleet of fleets) {
    const offer=fleet.apps.find(a=>a.device===sender && a.item.id===base.id);
    if (offer && compareVersions(offer.item.version,version)>0) version=offer.item.version;
  }
  return compareVersions(version,base.version)>0 ? version : undefined;
}

// A catalog never proves ownership of an installed ID. Use the authenticated
// sender saved at install, including for independent copies received by Chat.
function availability(current:Installation|undefined, device:string, item:Listing):Availability {
  if (!current) return {state:"available"};
  if (current.source!=="copy" || current.receivedFrom!==device) return {state:"conflict"};
  const order=compareVersions(item.version,current.customizedFrom??current.app.version);
  if (order>0) return {state:"update",from:current.app.version,replacesEdits:!!current.customizedFrom};
  return {state:order===0?"installed":"newer"};
}

export function combineListings(pages:(Route & {title:string;items:Listing[]})[], installed:Installation[]) {
  const fleets=new Map<string, Storefront>();
  const local=new Map(installed.map(r=>[r.app.id,r]));
  for (const {thread,device,title,items} of pages) {
    if (!items.length) continue;
    const fleet=fleets.get(thread) ?? {thread,title,apps:[] as Offer[]};
    for (const item of items) {
      const i=fleet.apps.findIndex(a=>a.item.id===item.id);
      const old=fleet.apps[i];
      const current=local.get(item.id);
      if (old) {
        // Don't let another replica mask the sender that can actually update us.
        const pinned=current?.receivedFrom;
        const preference=Number(device===pinned)-Number(old.device===pinned);
        const order=preference || compareVersions(item.version,old.item.version);
        if (order<0 || (!order && device>=old.device)) continue;
      }
      const offer={thread,device,item,availability:availability(current,device,item)};
      if (old) fleet.apps[i]=offer;
      else fleet.apps.push(offer);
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

// An app's category must not change as other apps are added or filtered.
// Co-Editing describes launch behavior across categories. Keep it in the
// original tags for search, filtering and the runtime.
export function shelves<T>(items:T[], tags:(t:T)=>string[]|undefined) {
  const other:T[]=[];
  const result=categories(items,item=>{
    const label=tags(item)?.find(tag=>tag.toLowerCase()!=="co-editing");
    if (label) return [label];
    other.push(item);
    return [];
  }).map(group=>({...group,tagged:true}));
  if (other.length) result.push({label:result.length?"Other apps":"Apps",tagged:false,items:other});
  return result;
}
