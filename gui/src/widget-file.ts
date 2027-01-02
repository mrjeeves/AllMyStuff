import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Installation } from "./fleet-apps";

export const widgetFolder = "Widget snapshots";
export const imagePrefix = "widget-image:";
export const jpegPrefix = "data:image/jpeg;base64,";
export const digest = (data: Uint8Array) => bytesToHex(sha256(data));
const hash = (s: string) => digest(new TextEncoder().encode(s));
export type ImageRef = { at: number; sha256: string; revision: string; pin: string };
const sha = /^[a-f0-9]{64}$/;

export function imageRef(value: unknown): ImageRef | undefined {
  const r = value as ImageRef;
  if (!r || !Number.isSafeInteger(r.at) || r.at < 1 || r.at > Date.now() + 300_000 ||
      typeof r.sha256 !== "string" || !sha.test(r.sha256) ||
      typeof r.revision !== "string" || !sha.test(r.revision) ||
      typeof r.pin !== "string" || !r.pin || r.pin.length > 128) return;
  return {at:r.at,sha256:r.sha256,revision:r.revision,pin:r.pin};
}

// No device ID in the slot. All copies in the same layout share a single
// replaceable file. A rename, resize or software update doesn't create debris.
export function widgetFile(fleet:string, layout:string, r:Installation) {
  const revision = hash(JSON.stringify([r.app.version,r.app.page?.bundle?.sha256,r.binding,r.app.client?.url]));
  const slot = hash(JSON.stringify([fleet, layout, r.app.id, r.instance, r.receivedFrom])).slice(0,32);
  const slug = r.app.id.toLowerCase().replace(/[^a-z0-9._-]/g,"-").slice(0,64);
  const name = "widget-"+slug+"-"+slot+".jpg";
  return {id:imagePrefix+slot, name, path:"Desktop/"+widgetFolder+"/"+name, revision};
}

// Check the same maximum dimensions as the native and canvas capture paths
// before handing a remote file to an image decoder. Never accept a URL.
export function validJPEG(data:Uint8Array, expected:string):boolean {
  if (data.byteLength > 120_000 || data[0]!==255 || data[1]!==216 ||
      data.at(-2)!==255 || data.at(-1)!==217 || digest(data)!==expected) return false;
  const word=(i:number)=>256*data[i]+data[i+1];
  for (let i=2;i+9<data.length;) {
    if(data[i++]!==255)return false;
    const marker=data[i++], n=word(i);
    if(n<2 || i+n>data.length || marker===218)return false;
    if(marker===192 || marker===194){
      const w=word(i+5),h=word(i+3);
      return n>=8 && w>0 && h>0 && Math.max(w,h)<=480;
    }
    i+=n;
  }
  return false;
}

export function decodeJPEG(image:string){
  if(image.length>160_000 || !image.startsWith(jpegPrefix))throw Error("Invalid widget image.");
  return Uint8Array.from(atob(image.slice(jpegPrefix.length)),c=>c.charCodeAt(0));
}

export function encodeJPEG(bytes:Uint8Array){
  let body="";
  for(let i=0;i<bytes.length;i+=8192)body+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return jpegPrefix+btoa(body);
}
