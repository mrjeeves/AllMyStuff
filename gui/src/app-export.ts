import type {webFleetFiles} from "./browser/browser-fleetfiles";
import {sha256 as sha} from "@noble/hashes/sha2.js";
import {bytesToHex} from "@noble/hashes/utils.js";

// Apps supply a suggestion, never a destination. Use the same portable
// component rules for the native picker and the browser Fleetfiles ledger.
const reserved = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/iu;
const unsafe = /[<>:"/\\|?*\p{Cc}\p{Cf}]/gu;

export function exportLeaf(value:string, fallback="Document") {
  const clean=value.replace(unsafe,"-").replace(/^[.\s]+|[.\s]+$/gu,"");
  const ext=clean.match(/\.[a-z0-9]{1,12}$/i)?.[0]??"";
  const stem=clean.slice(0,clean.length-ext.length);
  let result="",length=0;
  const utf8=new TextEncoder();
  for(const c of stem){
    length+=utf8.encode(c).length;
    if(length>220)break;
    result+=c;
  }
  result=(result.replace(/[.\s]+$/gu,"")+ext)||fallback;
  return reserved.test(result)?"_"+result:result;
}

export function exportName(path:string){
  return exportLeaf(path.split("/").pop()!.replace(/-\d{13}(?=\.[a-z0-9]+$)/i,""));
}

export async function saveToFleet(web:ReturnType<typeof webFleetFiles>,folder:string,name:string,blob:Blob,valid:()=>boolean){
  if(exportLeaf(folder)!==folder || exportLeaf(name)!==name)throw Error("Choose a valid name.");
  const directory="Desktop/"+folder;
  await web.refresh();
  if(!valid())throw Error("Save expired.");
  const existing=web.index.get(directory);
  if(!existing)await web.publish(directory,"directory");
  else if(existing.kind!=="directory")throw Error("A file already uses this folder name.");
  if(!valid())throw Error("Save expired.");
  await web.publish(directory+"/"+name,new File([blob],name));
}

export async function saveOnDesktop(folder:string,name:string,blob:Blob,valid:()=>boolean){
  const {invoke}=await import("@tauri-apps/api/core");
  if(!valid())return null;
  const token=await invoke<string|null>("choose_app_export",{folder,name,bytes:blob.size});
  if(!token)return null;
  return streamFile(token,blob,valid);
}

async function streamFile(token:string,blob:Blob,valid:()=>boolean){
  const {invoke}=await import("@tauri-apps/api/core");
  let finished=false;
  try{
    const block=512*1024;
    for(let i=0;i<blob.size;i+=block){
      if(!valid())return null;
      const bytes=new Uint8Array(await blob.slice(i,i+block).arrayBuffer());
      await invoke("append_app_export",bytes,{headers:{"x-ams-export":token}});
    }
    if(!valid())return null;
    const path=await invoke<string>("finish_app_export",{token,commit:true});
    finished=true;
    return path;
  }finally{
    if(!finished)await invoke("finish_app_export",{token,commit:false}).catch(()=>{});
  }
}

export type Receipt={name:string;sha256:string};
type Output={folders:string[];name:string;blob:Blob;expected?:string};
const invalid="Choose another file name.";
const conflict="This file changed in Fleetfiles. Use Save As to keep both copies.";
const maxBatch=128*1024*1024;
const hex=async(data:BufferSource)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",data)),
  v=>v.toString(16).padStart(2,"0")).join("");

export async function documentFile(folder:string,scope:string,key:string,name:string,blob:Blob,prior?:Receipt):Promise<Output>{
  if(typeof key!=="string" || !/^[a-z0-9_.:-]{1,128}$/i.test(key) || !(blob instanceof Blob) ||
      typeof name!=="string" || name.length>1024)throw Error(invalid);
  if(blob.size>256*1024*1024)throw Error("Choose a file under 256 MiB.");
  // The suffix belongs to the installed app and the logical document, not
  // its title, a device or a session. Only that namespace accepts updates.
  const suffix=" · "+(await hex(new TextEncoder().encode(JSON.stringify([scope,key])))).slice(0,12);
  const ext=name.match(/\.(txt|md|csv|tsv|json|css|docx|pdf|wav|jpg|jpeg|png|webp|vcf|ics|zip|mp3|m4a|aac|webm|ogg|mp4|flac|mov|gif|odt|odp|pptx|xlsx)$/i)?.[0].toLowerCase();
  if(!ext)throw Error("Use Save As for this file type.");
  const stem=exportLeaf([...name.slice(0,-ext.length)].slice(0,48).join(""));
  const fresh=stem+suffix+ext;
  if(prior && (typeof prior.name!=="string" || prior.name.length>240 || exportLeaf(prior.name)!==prior.name ||
     !prior.name.endsWith(suffix+ext) || typeof prior.sha256!=="string" || !/^[a-f0-9]{64}$/.test(prior.sha256)))throw Error(invalid);
  return {folders:[folder],name:prior?.name??fresh,blob,expected:prior?.sha256};
}

export function batchFiles(folder:string,group:string,files:{path:string;data:Blob}[]):Output[]{
  if(typeof group!=="string" || group.length>240 || !Array.isArray(files) || !files.length || files.length>128)
    throw Error("Choose 1 to 128 files.");
  let size=0;
  const seen=new Set<string>();
  return files.map(f=>{
    if(typeof f?.path!=="string" || f.path.length>900 || !(f.data instanceof Blob) ||
       (size+=f.data.size)>maxBatch)throw Error("Choose a smaller batch.");
    const parts=f.path.split("/");
    const id=f.path.normalize().toLowerCase();
    if(parts.length>15 || parts.some(p=>!p || exportLeaf(p)!==p) || seen.has(id))throw Error(invalid);
    seen.add(id);
    const name=parts.pop()!;
    return {folders:[folder,exportLeaf(group,"Export"),...parts],name,blob:f.data};
  });
}

// Trusted AMS code owns both the folder and the write. The app gets a
// portable receipt, never a native path, a directory listing or a file handle.
export async function publishFile(web:ReturnType<typeof webFleetFiles>|undefined,
  output:Output,valid:()=>boolean):Promise<Receipt>{
  const {folders,name,blob,expected}=output;
  if([...folders,name].some(s=>!s || exportLeaf(s)!==s))throw Error(invalid);
  const check=()=>{if(!valid())throw Error("Save paused.")};
  const hash=sha.create();
  for(let i=0;i<blob.size;i+=1024*1024){
    check();
    hash.update(new Uint8Array(await blob.slice(i,i+1024*1024).arrayBuffer()));
  }
  const sha256=bytesToHex(hash.digest());
  check();
  if(!web){
    const {invoke}=await import("@tauri-apps/api/core");
    check();
    try{
      const token=await invoke<string>("begin_fleet_export",{folders,name,bytes:blob.size,expected,digest:sha256});
      if(!await streamFile(token,blob,valid))throw Error("Save paused.");
    }catch(e){throw Error(e==="FILE_CHANGED"?conflict:"Couldn’t write to Fleetfiles.")}
  }else{
    let path="Desktop";
    for(const part of folders){
      path+="/"+part;
      check();
      const parent=web.index.get(path);
      if(!parent)await web.publish(path,"directory");
      else if(parent.kind!=="directory")throw Error(invalid);
    }
    check();
    path+="/"+name;
    const current=web.index.get(path);
    if(current && (current.kind!=="file" || !web.listed(path)))throw Error(conflict);
    if(!current || current.sha256!==sha256){
      if(current && (!expected || current.sha256!==expected))throw Error(conflict);
      await web.publish(path,new File([blob],name),expected);
    }
  }
  return {name,sha256};
}
