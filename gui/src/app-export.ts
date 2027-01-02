import type {webFleetFiles} from "./browser/browser-fleetfiles";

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
