import { customIcon, iconStyle } from "./app-icon-format.ts";
// Shared by the desktop, PWA and offline publisher. No platform imports.
// Sign bytes, not a reconstructed object. The header is deliberately outside
// the signed JSON; the version is included in the signed prefix.
export const format = "ams.library/v1";
export const pageLimit = 256 * 1024;
export const packageLimit = 8 * 1024 * 1024 * 1024;
export const encoder = new TextEncoder();
export const decoder = new TextDecoder("utf-8", { fatal: true });
export type ObjectRef = { href: string; bytes: number; sha256: string };
export type Category = ObjectRef & {
  id: string; title: string; art?: ObjectRef; accent?: "lagoon" | "violet" | "rose";
};
export type DomainItem = {
  id: string; name: string; description?: string; icon?: string; tags: string[];
  version: string; visibility: "public"; package: ObjectRef;
};
export type DomainPage = {
  id: string; title: string; url: string; revision: number; page: string;
  expires: string; icon?: string; apps?: DomainItem[]; categories?: Category[];
};
export type Pin = {url:string; id:string; key:string; revision:number; digest:string; title:string};
export type Receipt = {pin:Pin; path:string[]; instance:string; version:string; file:ObjectRef; follow:boolean};
export type Verified = {pin:Pin; body:DomainPage; path:string[]; cachedAt?:number; cacheKey?:string};
export const code = /^[a-z0-9][a-z0-9_-]{0,47}$/;
export const hashPattern = /^[0-9a-f]{64}$/;
const versionPattern = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i;
const label = (s:unknown, max=64) => typeof s==="string" && s.trim() && s.length<=max && !/[\p{Cc}\p{Cf}]/u.test(s);
function keys(x:unknown, allowed:string) {
  if (!x || typeof x!=="object" || Array.isArray(x) ||
      Object.keys(x).some(k=>!allowed.split(" ").includes(k))) throw Error("Invalid library fields.");
}
export function libraryURL(s:string, base?:string) {
  if (!s || typeof s!=="string" || s.length>1500 || /[\s\\?#%]/.test(s) ||
      /(?:^|\/)\.\.(?:\/|$)/.test(s)) throw Error("Use a public HTTPS library address.");
  const u = new URL(s,base);
  if (u.protocol!=="https:" || u.username || u.password || u.port ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(u.hostname) ||
      /\.(local|localhost|internal|lan|home|onion|test|invalid|arpa)$/.test(u.hostname) ||
      !/^\/[a-zA-Z0-9._~/-]+$/.test(u.pathname) ||
      (base && u.origin!==new URL(base).origin)) throw Error("Use public HTTPS files on the library’s own site.");
  return u.href;
}
export function b64(bytes:Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
}
export function decodeKey(key:string) {
  if(typeof key!=="string" || !/^[a-zA-Z0-9_-]{43}$/.test(key)) throw Error("Invalid library key.");
  const raw=Uint8Array.from(atob(key.replaceAll("-","+").replaceAll("_","/")), c=>c.charCodeAt(0));
  if(b64(raw)!==key)throw Error("Invalid library key.");
  return raw;
}
export async function digest(bytes:Uint8Array<ArrayBuffer>) {
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}
export function validRef(f:ObjectRef, url:string, limit=packageLimit) {
  if(!f || !Number.isSafeInteger(f.bytes) || f.bytes<1 || f.bytes>limit ||
      typeof f.sha256!=="string" || !hashPattern.test(f.sha256) || !libraryURL(f.href,url))throw Error("Invalid library file.");
}
export function checkPin(p:Pin) {
  keys(p,"url key id title revision digest");
  if(libraryURL(p.url)!==p.url || !p.url.endsWith(".amslib") || !label(p.id,48) || !code.test(p.id) ||
     !label(p.title) || !Number.isSafeInteger(p.revision) || p.revision<1 ||
     typeof p.digest!=="string" || !hashPattern.test(p.digest))throw Error("Invalid saved library.");
  decodeKey(p.key);
  return p;
}
export function checkReceipt(r:Receipt) {
  keys(r,"pin path instance version file follow");
  checkPin(r.pin);
  keys(r.file,"href bytes sha256");
  validRef(r.file,r.pin.url);
  if(!Array.isArray(r.path) || r.path.length>4 || !r.path.every(v=>typeof v==="string" && code.test(v)) ||
     !label(r.instance,80) || typeof r.follow!=="boolean" || !label(r.version,40) ||
     !versionPattern.test(r.version))throw Error("Invalid release receipt.");
  return r;
}
export function continuity(old:Pin, pin:Pin) {
  if(pin.url!==old.url || pin.id!==old.id || pin.key!==old.key)
    throw Error("The library address or signing key changed. Updates are paused.");
  if(pin.revision<old.revision || (pin.revision===old.revision && pin.digest!==old.digest))
    throw Error("The publisher offered an older or conflicting catalog.");
}
export function validatePage(d:DomainPage) {
  keys(d,"id url title page revision expires icon apps categories");
  if(d.icon!==undefined && (d.page!=="root" || typeof d.icon!=="string" || d.icon.length>65536 ||
      !(iconStyle(d.icon) || customIcon(d.icon))))throw Error("Choose an AMS symbol or a square library PNG up to 192 px and 32 KiB.");
  checkPin({url:d.url,id:d.id,title:d.title,revision:d.revision,digest:"0".repeat(64),key:"A".repeat(43)});
  if(!label(d.page,48) || !code.test(d.page) || !label(d.expires,32) ||
     !(Date.parse(d.expires)>Date.now())) throw Error("This library has expired or is invalid.");
  const items=d.apps??[], cards=d.categories??[];
  if(!Array.isArray(items)||!Array.isArray(cards)||items.length+cards.length>200)
    throw Error("Use up to 200 entries on each library page.");
  const seen=new Set<string>();
  for(const a of items){
    keys(a,"id name description icon version visibility tags package");
    keys(a.package,"href bytes sha256");
    validRef(a.package,d.url);
    if(!label(a.id,80) || !/^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/.test(a.id) || seen.has(a.id) ||
       a.visibility!=="public" || !label(a.name,48) || !label(a.version,40) || !versionPattern.test(a.version) ||
       (a.icon!==undefined && !label(a.icon,65536)) ||
       (a.description!==undefined && !label(a.description,180)) || !Array.isArray(a.tags) ||
       a.tags.length>12 || a.tags.some(t=>!label(t,32)))throw Error("Invalid or duplicate public app.");
    seen.add(a.id);
  }
  for(const c of cards){
    keys(c,"id title href bytes sha256 accent art");
    validRef(c,d.url,pageLimit);
    if(!label(c.id,48) || !code.test(c.id) || !label(c.title) || seen.has(c.id) || c.id==="root" ||
       !c.href.endsWith(".amslib") || (c.accent!==undefined && !["lagoon","violet","rose"].includes(c.accent)))
      throw Error("Invalid or duplicate category.");
    if(c.art){keys(c.art,"href bytes sha256");validRef(c.art,d.url,512*1024);}
    seen.add(c.id);
  }
}
function parse<T>(line:string):T {
  const obj=JSON.parse(line);
  if(JSON.stringify(obj)!==line)throw Error("Use the compact AMS library format without duplicate fields.");
  return obj;
}
export async function verifyPage(bytes:Uint8Array<ArrayBuffer>, url?:string, parent?:Verified, card?:Category):Promise<Verified>{
  const cut=bytes.indexOf(10);
  if(bytes.length>pageLimit || cut<1 || cut>512)throw Error("Choose a signed .amslib file under 256 KiB.");
  const h=parse<{format:string; key:string; signature:string}>(decoder.decode(bytes.slice(0,cut)));
  keys(h,"format key signature");
  if(h.format!==format || typeof h.signature!=="string" || !/^[\w-]{86}$/.test(h.signature))
    throw Error("Invalid library signature.");
  const raw=bytes.slice(cut+1);
  const key=await crypto.subtle.importKey("raw",decodeKey(h.key),"Ed25519",false,["verify"]);
  const signature=Uint8Array.from(atob(h.signature.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
  if(b64(signature)!==h.signature || !await crypto.subtle.verify("Ed25519",key,signature,
    new Uint8Array([...encoder.encode(format+"\n"),...raw])))throw Error("The library signature failed.");
  const body=parse<DomainPage>(decoder.decode(raw));
  validatePage(body);
  const path=parent && card?[...parent.path,card.id]:[];
  const sha=await digest(bytes);
  if(body.page!==(card?.id??"root") || (url && body.url!==url) ||
     (parent && (body.id!==parent.pin.id || h.key!==parent.pin.key || body.url!==parent.pin.url ||
     parent.path.includes(body.page) || path.length>4 || body.revision>parent.pin.revision ||
     sha!==card?.sha256 || bytes.length!==card.bytes)))throw Error("The library page did not match its parent.");
  return {body,path,pin:parent?.pin??{id:body.id,url:body.url,title:body.title,revision:body.revision,key:h.key,digest:sha}};
}
export async function signPage(body:DomainPage, privateKey:CryptoKey, key:string) {
  validatePage(body);
  const json=JSON.stringify(body);
  const signature=b64(new Uint8Array(await crypto.subtle.sign("Ed25519",privateKey,encoder.encode(format+"\n"+json))));
  const bytes=encoder.encode(JSON.stringify({format,key,signature})+"\n"+json);
  if(bytes.length>pageLimit)throw Error("Split the library into smaller categories.");
  return bytes;
}
