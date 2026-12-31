import { hashBlob, MiB } from "./app-bundle";
import { publicationBlocks } from "./bundle-blocks";
import { canonicalIcon, pngPrefix, maxIconBytes } from "./app-icon-format";
import { packageLimit, code, encoder, signPage, verifyPage, validatePage, validRef, libraryURL, type Category, type DomainItem, type DomainPage, type ObjectRef } from "./domain-format";

export type Recipe = {
  url:string; id:string; title:string; revision:number; expires:string;
  icon?:string;
  apps?:string[];
  categories?:(Omit<Recipe,"url"|"expires"|"revision"|"icon"> & {cover?:string;accent?:Category["accent"]})[];
};
export async function newPublisher() {
  const pair=await crypto.subtle.generateKey("Ed25519",true,["sign","verify"]) as CryptoKeyPair;
  return crypto.subtle.exportKey("jwk",pair.privateKey);
}
async function binaryArchive(file:Blob) {
  const header=new Uint8Array(await file.slice(0,128*1024+10).arrayBuffer());
  if(!new TextDecoder().decode(header.subarray(0,8)).startsWith("AMSAPP2\n"))return;
  const end=header.indexOf(10,8);
  if(end<0)throw Error("Missing app header.");
  return file.slice(end+1);
}
export async function packageItem(file:Blob) {
  const prefix=await file.slice(0,256*1024).text();
  const binary=prefix.startsWith("AMSAPP2\n");
  if(!binary && file.size>2.25*MiB)throw Error("Choose a compressed .amsapp file.");
  const line=binary?prefix.split("\n",3)[1]:await file.text();
  const a=JSON.parse(line);
  if(a.format!=="ams.app/v1" || a.visibility!=="public" || a.binding || a.folder || a.attachments ||
     a.setup?.apps?.length || !!a.page?.bundle!==binary)throw Error("Choose a Public standalone package without bundled companion apps or connections.");
  if(binary){
    const blob=file.slice(9+encoder.encode(line).length);
    if(blob.size!==a.page.bundle.bytes || await hashBlob(blob)!==a.page.bundle.sha256)
      throw Error("The package archive is damaged.");
  }
  return {id:a.id,name:a.name,version:a.version,tags:a.tags??[],icon:a.icon,description:a.description||undefined,visibility:"public" as const};
}

// Paths passed to read are selected by the publisher, never taken from a remote catalog.
export async function publish(recipe:Recipe, jwk:JsonWebKey, read:(name:string)=>Promise<Blob>) {
  if(!jwk.x || !jwk.d)throw Error("Choose the publisher’s private signing key.");
  const key=await crypto.subtle.importKey("jwk",jwk,"Ed25519",false,["sign"]);
  const files=new Map<string,Blob>(), ids=new Map<string,string>(), pages=new Set<string>();
  const {url,id,title,revision,expires}=recipe;
  const add=async (blob:Blob, suffix:string, limit?:number):Promise<ObjectRef>=>{
    if(blob.size>(limit??packageLimit))throw Error("This file exceeds the library size limit.");
    const sha256=await hashBlob(blob);
    const name=sha256+suffix;
    const ref={href:"./"+name,bytes:blob.size,sha256};
    validRef(ref,url,limit);
    files.set(name,blob);
    return ref;
  };
  async function page(node:Pick<Recipe,"title"|"categories"|"apps">, name:string, depth:number):Promise<Blob>{
    if(depth>4 || pages.size>=32 || pages.has(name) || !code.test(name))throw Error("Use distinct page IDs and at most four category levels.");
    pages.add(name);
    const apps:DomainItem[]=[], categories:Category[]=[];
    for(const path of node.apps??[]){
      const blob=await read(path), app=await packageItem(blob);
      let suffix=".amsapp";
      if (blob.size>=MiB) {
        const data=await binaryArchive(blob);
        if (data) {
          // Bind the optional transfer map by its hash in the signed filename.
          // Older AMS clients still see a normal v1 package link.
          const map=new Blob([JSON.stringify(await publicationBlocks(blob,data))]);
          const index=await add(map,".blocks.json",16*MiB);
          suffix="."+index.sha256+suffix;
        }
      }
      const ref=await add(blob,suffix);
      if(ids.has(app.id) && ids.get(app.id)!==ref.sha256)throw Error("Two releases have the same app ID.");
      ids.set(app.id,ref.sha256);
      apps.push({...app,package:ref});
    }
    for(const row of node.categories??[]){
      const c:Category={id:row.id,title:row.title,...await add(await page(row,row.id,depth+1),".amslib")};
      if(row.accent)c.accent=row.accent;
      if(row.cover){
        if(!/\.(png|webp|jpe?g)$/i.test(row.cover))throw Error("Choose PNG, JPEG or WebP art.");
        c.art=await add(await read(row.cover),row.cover.slice(row.cover.lastIndexOf(".")).toLowerCase(),524288);
      }
      categories.push(c);
    }
    const body:DomainPage={url,id,title:node.title,revision,expires,page:name,apps,categories};
    if(depth===0 && recipe.icon!==undefined){
      let icon=recipe.icon;
      if(typeof icon==="string" && /\.png$/i.test(icon)){
        const file=await read(icon);
        if(file.size>maxIconBytes)throw Error("Choose a library PNG up to 32 KiB.");
        const data=pngPrefix+btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
        const normalized=canonicalIcon(data,true);
        if(!normalized)throw Error("Choose a square RGB or RGBA PNG up to 192 px.");
        icon=normalized;
      }
      body.icon=icon;
    }
    validatePage(body);
    return new Blob([await signPage(body,key,jwk.x!)]);
  }
  if(libraryURL(url)!==url || !title)throw Error("Choose the exact HTTPS URL.");
  const root=await page(recipe,"root",0);
  files.set(new URL(url).pathname.split("/").pop()!,root);
  const preview=await verifyPage(new Uint8Array(await root.arrayBuffer()),url);
  return {files,preview};
}

// Portable authoring UI. Each asset is content-addressed and the root goes last.
export function releaseLinks(url:string,path:string[]=[],id?:string) {
  const fields=new URLSearchParams({url:libraryURL(url)});
  if(path.length)fields.set("path",path.join("/"));
  if(id)fields.set("app",id);
  return {web:"https://allmystuff.works/app/#library?"+fields,desktop:"ams://library/add?"+fields};
}
