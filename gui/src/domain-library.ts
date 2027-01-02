import {sha256} from "@noble/hashes/sha2.js";
import {bytesToHex} from "@noble/hashes/utils.js";
import {startActivity} from "./app-activity";
import { readListing } from "./app-catalog";
import {copyArchive, hashBlob, MiB, splitBundle} from "./app-bundle";
import {parsePackage, compareVersions, sameInvitation, type Installation} from "./fleet-apps";
import { checkPin, checkReceipt, continuity, encoder, libraryURL, pageLimit, verifyPage, validRef, code,
  type Verified, type Receipt, type Pin, type ObjectRef, type DomainItem, type Category } from "./domain-format";
import type {AppLibrary} from "./app-library.svelte";
import type {CanvasRecord} from "./files-canvas";

export type Release=Omit<Receipt,"instance">;
export type Offer={page:Verified; item:DomainItem};
export const pinKey=(url:string)=>bytesToHex(sha256(encoder.encode(url)));
export const sitePrefix="domain-site:";
export const receiptPrefix="domain-copy:";
export const host=(url:string)=>new URL(url).hostname;
export function readSources(records:CanvasRecord[]) {
  const sites:Pin[]=[], receipts=new Map<string,Receipt>();
  for(const r of records){
    if(r.deleted || r.kind!=="preference")continue;
    try{
      if(r.id.startsWith(sitePrefix)){
        const p=checkPin(r.value as Pin);
        if(r.id===sitePrefix+pinKey(p.url))sites.push(p);
      }else if(r.id.startsWith(receiptPrefix)){
        const receipt=checkReceipt(r.value as Receipt);
        receipts.set(r.id.slice(receiptPrefix.length),receipt);
      }
    }catch{ /* A bad row never establishes authority. */ }
  }
  return {sites:sites.sort((a,b)=>a.title.localeCompare(b.title)),receipts};
}
export function sourceOf(library:AppLibrary, record:Installation){
  const r=library.domains.receipts.get(record.app.id);
  return record.source==="copy" && !record.receivedFrom && r && record.instance===r.instance &&
    r.version===(record.customizedFrom??record.app.version)?r:undefined;
}
function savedRevision(key:string){
  try{return checkPin(JSON.parse(localStorage.getItem("ams-library-pin:"+key)??"null"));}catch{return undefined;}
}
export function trust(library:AppLibrary,pin:Pin){
  const last=savedRevision(pinKey(JSON.stringify([library.securityScope,pin.url,pin.key])));
  if(last)continuity(last,pin);
  for(const p of [...library.domains.sites,...Array.from(library.domains.receipts.values(),r=>r.pin)])
    if(p.url===pin.url)continuity(p,pin);
}
export const onlineLibraryURL="https://allmystuff.works/libraries/featured.amslib";
export function intent(value:string){
  if(!value||value.length>2048)throw Error("Check the library link.");
  const online=/^https:\/\/allmystuff\.works\/library(?:\/(?:([a-z][a-z0-9_.-]{0,79})\/?|#app-([a-z][a-z0-9_.-]{0,79}))?)?$/.exec(value);
  if(online)return {url:onlineLibraryURL,path:[] as string[],id:online[1]??online[2]??""};
  const u=new URL(value);
  let query:URLSearchParams;
  if(value.startsWith("ams://library/add?") && !u.hash)query=u.searchParams;
  else if(value.startsWith("https://allmystuff.works/app/#library?"))query=new URLSearchParams(u.hash.slice(9));
  else query=new URLSearchParams({url:value});
  const url=libraryURL(query.get("url")??"");
  const path=query.get("path")?.split("/")??[],id=query.get("app")??"";
  if(!url.endsWith(".amslib") || path.length>4 || path.some(v=>!code.test(v)) ||
      (query.has("app") && !/^[a-z][a-z0-9_.-]{0,79}$/.test(id)) ||
      [...query.keys()].some(k=>!["url","app","path"].includes(k) || query.getAll(k).length!==1))
    throw Error("Check the library link.");
  return {url,path,id};
}
export async function download(url:string,limit:number,progress?:(percent:number)=>void,abort?:AbortSignal){
  const controller=new AbortController(),cancel=()=>controller.abort();
  const timeout=setTimeout(cancel,limit>pageLimit?120000:18000);
  abort?.addEventListener("abort",cancel,{once:true});
  try{
    if(abort?.aborted)throw Error("Canceled.");
    const response=await fetch(libraryURL(url),{signal:controller.signal,mode:"cors",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-cache"});
    if(!response.ok || !response.body || Number(response.headers.get("content-length"))>limit)
      throw Error("Check the public file, size and cross-origin access.");
    const reader=response.body.getReader(), parts:Uint8Array<ArrayBuffer>[]=[];
    let size=0;
    try{
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        size+=value.length;
        if(size>limit)throw Error("The file exceeds its advertised size.");
        parts.push(new Uint8Array(value));progress?.(Math.floor(100*size/limit));
      }
    }finally{await reader.cancel().catch(()=>{});}
    return new Blob(parts);
  }finally{clearTimeout(timeout);abort?.removeEventListener("abort",cancel);}
}
// Optional, display-only site content. Never feed the gallery into the package
// cache, app metadata, or install decisions. Old signed catalogs work unchanged.
export async function listingScreens(pin:Pin,file:ObjectRef,signal:AbortSignal):Promise<Blob[]> {
  const index=await download(libraryURL("./screens/index.json",pin.url),pageLimit,undefined,signal);
  const refs:ObjectRef[]=JSON.parse(await index.text())?.[file.sha256];
  if(!Array.isArray(refs)||refs.length>6)return [];
  let total=0;
  for(const ref of refs){
    validRef(ref,pin.url,2*MiB);
    if(!/\.(png|jpe?g|webp)$/i.test(ref.href) || (total+=ref.bytes)>8*MiB)return [];
  }
  const shots=await Promise.allSettled(refs.map(async ref=>{
    const image=await download(libraryURL(ref.href,pin.url),ref.bytes,undefined,signal);
    if(image.size!==ref.bytes || await hashBlob(image)!==ref.sha256)throw Error("Screenshot changed.");
    const sig=bytesToHex(new Uint8Array(await image.slice(0,12).arrayBuffer()));
    const type=sig.startsWith("89504e470d0a1a0a")?"image/png":sig.startsWith("ffd8ff")?"image/jpeg":
      /^52494646.{8}57454250$/.test(sig)?"image/webp":"";
    if(!type)throw Error("Unsupported screenshot.");
    return image.slice(0,image.size,type);
  }));
  return shots.flatMap(s=>s.status==="fulfilled"?[s.value]:[]);
}

// A host that ignores Range may return the entire object on the first
// request. Consume that response once. Never append a 200 to a saved prefix.
async function downloadPackage(url:string, f:ObjectRef, progress?: (percent:number)=>void, signal?:AbortSignal) {
  const {checkSpace,transferScope}=await import("./bundle-cache");
  const {assemble,checkpoint,checkedBlocks}=await import("./bundle-transfer");
  const {prefix,check}=transferScope();
  const current=()=>{
    check();
    if(signal?.aborted)throw Error("Canceled.");
  };
  await checkSpace(f.bytes,f.sha256);
  let plan;
  const index=/\/([0-9a-f]{64})\.([0-9a-f]{64})\.amsapp$/.exec(url);
  if(index && index[1]===f.sha256) {
    try {
      const map=await download(libraryURL(index[2]+".blocks.json",url),16*MiB,undefined,signal);
      if(await hashBlob(map)===index[2])plan=checkedBlocks(JSON.parse(await map.text()),f.bytes);
    } catch { current(); } // A missing optimization cannot break the signed download.
  }
  let full:Blob|undefined, reported=0;
  const report=(done:number)=>{
    const percent=Math.floor(100*done/f.bytes);
    if(percent>reported){reported=percent;progress?.(percent);}
  };
  const read=async(start:number,length:number)=>{
    if(full)return copyArchive(full.slice(start,start+length));
    const controller=new AbortController(),cancel=()=>controller.abort();
    signal?.addEventListener("abort",cancel,{once:true});
    let timer=setTimeout(cancel,30000);
    try {
      current();
      const end=start+length-1;
      const response=await fetch(url,{signal:controller.signal,headers:{Range:"bytes="+start+"-"+end},
        mode:"cors",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store"});
      const whole=response.status===200, expected=whole?f.bytes:length;
      const range=response.headers.get("content-range");
      if(!response.body || (!whole && (response.status!==206 || (range && range!=="bytes "+start+"-"+end+"/"+f.bytes))) ||
        Number(response.headers.get("content-length"))>expected) {
        controller.abort();
        throw Error("Invalid library download range.");
      }
      let seen=0;
      const body=await new Response(response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
        transform(chunk,out){
          current();
          clearTimeout(timer);
          timer=setTimeout(cancel,30000);
          if((seen+=chunk.length)>expected)throw Error("Download exceeds advertised size.");
          if(whole)report(seen);
          out.enqueue(chunk);
        }
      }))).blob();
      if(seen!==expected)throw Error("Download interrupted. Retry to resume.");
      if(!whole)return body;
      full=body;
      return copyArchive(body.slice(start,start+length));
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort",cancel);
    }
  };
  const file=await assemble(prefix,f.sha256,f.bytes,current,read,report,plan);
  await checkpoint(prefix,f.sha256,f.bytes,check).clear();
  current();
  return file;
}
export async function verifiedFile(pin:Pin,f:ObjectRef,progress?:(p:number)=>void,signal?:AbortSignal) {
  const url=libraryURL(f.href,pin.url);
  if(f.bytes>=MiB)return downloadPackage(url,f,progress,signal);
  const file=await download(url,f.bytes,progress,signal);
  if(file.size!==f.bytes || await hashBlob(file)!==f.sha256)throw Error("This file did not match the signed library.");
  return file;
}
// Only saved sites and followed releases get local browsing history. Cache
// signed bytes, revalidate on every read, and never install from a stale page.
async function pageBytes(key:string|undefined, fetcher:()=>Promise<Blob>, offline=false) {
  let cache:Cache|undefined;
  if(key && typeof caches!=="undefined"){
    try{cache=await caches.open("ams-domain-pages-v1");}catch{/* storage disabled */}
  }
  const path="https://allmystuff.works/.cache/domain/"+key;
  try{
    if(offline)throw Error("This page is unavailable offline.");
    const blob=await fetcher();
    return {bytes:new Uint8Array(await blob.arrayBuffer()),async remember(){
      if(!cache)return;
      try{
        await cache.put(path,new Response(blob,{headers:{"ams-checked":String(Date.now())}}));
        const stored=await cache.keys();
        for(const item of stored.slice(0,Math.max(0,stored.length-48)))await cache.delete(item);
      }catch{/* Optional, bounded cache. */}
    }};
  }catch(e){
    // A bad signature, size error or HTTP rejection must remain visible.
    if(!offline && !(e instanceof TypeError) && !(e instanceof DOMException))throw e;
    const cached=await cache?.match(path);
    if(!cached)throw e;
    return {bytes:new Uint8Array(await cached.arrayBuffer()),cachedAt:Number(cached.headers.get("ams-checked"))||1};
  }
}
export async function fetchRoot(library:AppLibrary,url:string,expected?:Pin,cacheOnly=false){
  const address=libraryURL(url);
  if(!address.endsWith(".amslib"))throw Error("Choose a .amslib file.");
  const saved=library.domains.sites.find(p=>p.url===address)??
    Array.from(library.domains.receipts.values()).find(r=>r.pin.url===address && r.follow)?.pin;
  const key=saved?pinKey(JSON.stringify([library.securityScope,address,saved.key])):undefined;
  const file=await pageBytes(key,()=>download(address,pageLimit),cacheOnly);
  const page=await verifyPage(file.bytes,address);
  page.body.apps?.forEach(readListing);
  if(expected)continuity(expected,page.pin);
  trust(library,page.pin);
  if(key){
    const name="ams-library-pin:"+key;
    if(!file.cachedAt)try{localStorage.setItem(name,JSON.stringify(page.pin));}catch{/* pinned fleet receipt still applies */}
  }
  await file.remember?.();
  return {...page,cacheKey:key,cachedAt:file.cachedAt};
}
export async function childPage(parent:Verified,card:Category){
  const key=parent.cacheKey && pinKey(parent.cacheKey+card.sha256);
  const file=await pageBytes(key,()=>verifiedFile(parent.pin,card),!!parent.cachedAt);
  const page=await verifyPage(file.bytes,parent.pin.url,parent,card);
  page.body.apps?.forEach(readListing);
  await file.remember?.();
  return {...page,cacheKey:parent.cacheKey,cachedAt:parent.cachedAt??file.cachedAt};
}
// The saved pin stays small. Read only signed catalog pages, never packages,
// covers or a site's favicon. Old libraries can have every app inside a category.
export async function libraryIcons(library:AppLibrary,pin:Pin,current:()=>boolean,refresh=false) {
  const scope=library.securityScope;
  const active=()=>current() && library.ready && scope===library.securityScope &&
    library.domains.sites.some(site=>site.url===pin.url && site.digest===pin.digest && site.key===pin.key);
  async function collect(cacheOnly:boolean) {
    const root=await fetchRoot(library,pin.url,pin,cacheOnly);
    if(root.body.icon)return [root.body.icon];
    const seen=new Set<string>(), icons=new Map<string,string>();
    async function walk(page:Verified){
      if(!active() || seen.has(page.body.page) || seen.size>=32)return;
      seen.add(page.body.page);
      for(const app of page.body.apps??[]){
        if(!icons.has(app.id))icons.set(app.id,app.icon??"code:lagoon");
        if(icons.size===4)return;
      }
      for(const card of page.body.categories??[]){
        if(!active() || icons.size===4 || seen.size>=32)return;
        if(!seen.has(card.id))await walk(await childPage(page,card));
      }
    }
    await walk(root);
    return [...icons.values()];
  }
  if(!refresh && active()){
    try{return await collect(true);}catch{ /* No complete verified local listing yet. */ }
  }
  return active()?collect(false):[];
}

export async function descend(root:Verified,path:string[]){
  const pages=[root];
  for(const id of path){
    const page=pages.at(-1)!;
    const card=page.body.categories?.find(c=>c.id===id);
    if(!card)throw Error("This collection moved. Browse the library again.");
    pages.push(await childPage(page,card));
  }
  return pages;
}
// A public page keeps its URL even when an app moves to another category.
// Look up a pathless ID in the signed tree, never in the website's HTML.
export async function listingPath(root:Verified,path:string[],id:string,current=()=>true){
  const has=(p:Verified)=>p.body.apps?.some(a=>a.id===id);
  if(path.length || !id || has(root))return descend(root,path);
  const seen=new Set<string>();
  async function search(page:Verified):Promise<Verified[]|undefined>{
    if(has(page))return [page];
    if(!current() || seen.has(page.body.page))return;
    if(seen.size>=32)throw Error("Too many categories. Open the library and browse by category.");
    seen.add(page.body.page);
    for(const card of page.body.categories??[]){
      if(!current())return;
      const match=await search(await childPage(page,card));
      if(match)return [page,...match];
    }
    return undefined;
  }
  const pages=await search(root);
  if(!pages)throw Error("This app is no longer listed.");
  return pages;
}
export function available(library:AppLibrary,{item,page}:Offer) {
  const current=library.installed.find(r=>r.app.id===item.id);
  if(!current)return "Get";
  const saved=sourceOf(library,current);
  if(!saved)return current.source==="copy" && !current.receivedFrom && !current.customizedFrom &&
    current.app.version===item.version?"Link":"Conflict";
  if(saved.pin.url!==page.pin.url)return "Conflict";
  try{continuity(saved.pin,page.pin);}catch{return "Conflict";}
  const order=compareVersions(item.version,saved.version);
  if(!order && saved.file.sha256!==item.package.sha256)return "Conflict";
  return order>0?"Update":"Open";
}
export function release({item,page}:Offer):Release{
  return {pin:page.pin,path:page.path,version:item.version,file:item.package,follow:true};
}
export async function fetchEntry(offer:Offer,progress?:(percent:number)=>void,signal?:AbortSignal) {
  const {page,item}=offer;
  if(page.cachedAt)throw Error("Reconnect and refresh before installing.");
  if(Date.parse(page.body.expires)<=Date.now())throw Error("Refresh this expired listing.");
  const listing=readListing(item);
  const file=await verifiedFile(page.pin,item.package,progress,signal);
  const {importPackage}=await import("./bundle-cache");
  const body=await importPackage(file,parsePackage);
  const record=parsePackage(body),a=record.app;
  if(JSON.parse(body).format!=="ams.app/v1" || record.source!=="copy" || a.visibility!=="public" ||
     a.setup?.apps?.length || a.id!==listing.id || a.version!==listing.version || a.name!==listing.name ||
     (listing.icon!==undefined && a.icon!==listing.icon) || (a.description||"")!==(listing.description||"") || JSON.stringify(a.tags??[])!==JSON.stringify(listing.tags))
    throw Error("The app does not match the signed listing.");
  return record;
}
export function mayLink(current:Installation,entry:Installation){
  if(current.source!=="copy" || current.receivedFrom || current.customizedFrom || !sameInvitation(current,entry) ||
    JSON.stringify(current.app)!==JSON.stringify(entry.app))throw Error("Choose the exact unmodified release to link this copy.");
}
export async function recoverArchive(record:Installation,receipt:Receipt,progress?:(percent:number)=>void){
  const file=await verifiedFile(receipt.pin,receipt.file,progress);
  const data=await splitBundle(file);
  if(!data || parsePackage(data.body).app.page?.bundle?.sha256!==record.app.page?.bundle?.sha256)
    throw Error("The site no longer has the installed version.");
  return data.archive;
}
// Keep background checks visible in the library without covering the Home icon.
export const domainCheckKey=(id:string)=>"domain-check:"+id;
export async function updates(library:AppLibrary){
  const offers:Offer[]=[], failures:string[]=[];
  const roots=new Map<string,Promise<Verified>>(),pages=new Map<string,Promise<Verified>>();
  for(const record of library.installed){
    const r=sourceOf(library,record);
    if(!r?.follow)continue;
    const check=startActivity(domainCheckKey(record.app.id),"Checking");
    try{
      if(!roots.has(r.pin.url))roots.set(r.pin.url,fetchRoot(library,r.pin.url,r.pin));
      const root=await roots.get(r.pin.url)!;
      const key=JSON.stringify([r.pin.url,r.path]);
      if(!pages.has(key))pages.set(key,descend(root,r.path).then(p=>p.at(-1)!));
      const page=await pages.get(key)!;
      const item=page.body.apps?.find(a=>a.id===record.app.id);
      if(page.cachedAt)throw Error("Offline. Last checked "+new Date(page.cachedAt).toLocaleString());
      if(item && available(library,{page,item})==="Update")offers.push({page,item});
    }catch(e){failures.push(record.app.name+" · "+String(e));}
    finally{check.end();}
  }
  return {offers,failures};
}
