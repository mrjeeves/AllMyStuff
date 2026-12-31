// Embedded in the CLI with the same TypeScript reader and builder as the PWA.
import fs from "node:fs/promises";
import {openAsBlob} from "node:fs";
import {createHash} from "node:crypto";
const MiB=1024*1024;
async function hashBlob(blob){
  const hash=createHash("sha256");
  for await(const part of blob.stream())hash.update(part);
  return hash.digest("hex");
}
import path from "node:path";
import {homedir} from "node:os";
import {lookup} from "node:dns";
import {get} from "node:https";
import {BlockList} from "node:net";

// Resolve once per HTTPS connection. Check the very address the socket will
// use, without replacing the hostname used for TLS verification or SNI.
const restricted = new BlockList();
for(const cidr of ["0.0.0.0/8","10.0.0.0/8","100.64.0.0/10","127.0.0.0/8",
  "169.254.0.0/16","172.16.0.0/12","192.0.0.0/24","192.0.2.0/24","192.88.99.0/24",
  "192.168.0.0/16","198.18.0.0/15","198.51.100.0/24","203.0.113.0/24","224.0.0.0/3",
  "2001::/23","2001:db8::/32","2002::/16","3fff::/20"]){
  const [address,bits]=cidr.split("/");
  restricted.addSubnet(address,Number(bits),address.includes(":")?"ipv6":"ipv4");
}
function publicLookup(host,options,callback){
  lookup(host,{all:true},(err,results)=>{
    if(err)return callback(err);
    const rows=results.filter(({address,family})=>
      (family===4 || /^[23][a-f0-9]{3}:/i.test(address)) &&
      !restricted.check(address,family===4?"ipv4":"ipv6"));
    if(!rows.length)return callback(Error("A public HTTPS host is required."));
    if(options.all)callback(null,rows);
    else callback(null,rows[0].address,rows[0].family);
  });
}
function publicFile(url){
  return new Promise((resolve,reject)=>{
    get(url,{agent:false,lookup:publicLookup,signal:AbortSignal.timeout(45000)},res=>{
      if(res.statusCode!==200||res.headers["access-control-allow-origin"]!=="*"){
        res.destroy();
        reject(Error("Serve this file directly with HTTP 200 and public CORS reads."));
      }else resolve(res);
    }).once("error",reject);
  });
}
async function run() {
  const [verb,...args]=process.argv.slice(2);
  const options=new Map();
  let input="";
  for(let i=0;i<args.length;i++){
    const a=args[i];
    if(a==="--json")continue;
    if(!a.startsWith("--") && !input){input=a;continue;}
    if(!/^--(out|url|key-ref|dry-run|yes|release|file)$/.test(a)||options.has(a))throw Error("Invalid publisher arguments.");
    const value=["--yes","--dry-run"].includes(a)?true:args[++i];
    if(!value || String(value).startsWith("--"))throw Error("Missing option value.");
    options.set(a,value);
  }
  const flag=k=>options.get("--"+k), preview=flag("dry-run");
  if(preview&&flag("yes"))throw Error("Choose --yes or --dry-run.");
  const output=flag("out");
  const read=async name=>{
    const stat=await fs.stat(name);
    if(!stat.isFile()||stat.size>packageLimit)throw Error("Choose a regular file within the package limit.");
    return openAsBlob(name);
  };
  if(verb==="init"){
    const url=libraryURL(flag("url"));
    const host=new URL(url).hostname;
    const recipe={url,id:"featured",title:host.length<=64?host:"Apps",revision:1,
      expires:new Date(Date.now()+90*86400000).toISOString(),apps:[]};
    if(output&&!preview)await fs.writeFile(output,JSON.stringify(recipe,null,2)+"\n",{flag:"wx"});
    return recipe;
  }
  if(verb==="check"||verb==="preview"){
    const live=input.startsWith("https:");
    const base=live?libraryURL(input):path.dirname(path.resolve(input));
    async function file(name,limit){
      if(!live){
        const blob=await read(name);
        if(blob.size>limit)throw Error("File exceeds declared size.");
        return blob;
      }
      const response=await publicFile(name);
      const parts=[];let total=0;
      for await(const part of response){total+=part.length;if(total>limit)throw Error("File exceeds declared size.");parts.push(new Blob([part]))}
      return new Blob(parts);
    }
    const asPage=async blob=>new Uint8Array(await blob.arrayBuffer());
    const root=await verifyPage(await asPage(await file(input,pageLimit)),live?base:undefined);
    const listings=[],pages=new Set(),apps=new Map();
    async function ref(f){
      const url=libraryURL(f.href,root.pin.url);
      const dir=new URL(".",root.pin.url).href;
      if(!live && !url.startsWith(dir))throw Error("Local checks require a portable folder.");
      const bytes=await file(live?url:path.join(base,url.slice(dir.length)),f.bytes);
      if(bytes.size!==f.bytes || await hashBlob(bytes)!==f.sha256)throw Error("Mismatched file "+f.href);
      return bytes;
    }
    async function visit(v){
      if(pages.size>=32||pages.has(v.body.page))throw Error("Too many or repeated pages.");
      pages.add(v.body.page);
      for(const a of v.body.apps??[]){
        if(apps.has(a.id)&&apps.get(a.id)!==a.package.sha256)throw Error("Conflicting releases.");
        apps.set(a.id,a.package.sha256);
        const parsed=await packageItem(await ref(a.package));
        const index=/\/([a-f0-9]{64})\.([a-f0-9]{64})\.amsapp$/.exec(a.package.href);
        if(index && index[1]===a.package.sha256){
          const name=index[2]+".blocks.json";
          const data=await file(live?libraryURL(name,libraryURL(a.package.href,root.pin.url)):path.join(base,name),16*MiB);
          if(await hashBlob(data)!==index[2])throw Error("Mismatched block map "+name);
        }
        for(const k of ["id","version","name","tags","description",...(a.icon===undefined?[]:["icon"])])
          if(JSON.stringify(parsed[k])!==JSON.stringify(a[k]))throw Error("Listing does not match the package.");
        listings.push({...a,path:v.path,...releaseLinks(root.pin.url,v.path,a.id)});
      }
      for(const c of v.body.categories??[]){
        if(c.art)await ref(c.art);
        await visit(await verifyPage(await asPage(await ref(c)),root.pin.url,v,c));
      }
    }
    await visit(root);
    return {pin:root.pin,icon:root.body.icon,pages:pages.size,listings,...releaseLinks(root.pin.url)};
  }
  if(verb!=="build"||!input)throw Error("Use domain init, build, preview or check.");
  const recipe=JSON.parse(await fs.readFile(input,"utf8"));
  const key=flag("key-ref")??recipe.id;
  if(typeof key!=="string")throw Error("Choose a publisher key name.");
  if(!code.test(key))throw Error("Use a short publisher key name.");
  if(!!flag("release")!==!!flag("file"))throw Error("Provide --file and --release together.");
  if(flag("release")){
    const m=JSON.parse(await fs.readFile(flag("release"),"utf8")),pkg=await read(flag("file"));
    const a=await packageItem(pkg);
    if(a.version!==m.version || a.id!==m.id || a.name!==m.name || pkg.size!==m.bytes ||
      await hashBlob(pkg)!==m.sha256)throw Error("The release metadata and selected package differ.");
  }
  if(!preview&&(!output||!flag("yes")))throw Error("Preview with --dry-run. To sign, choose --out DIR and --yes.");
  const dir=path.join(homedir(),".allmystuff-publish");
  const keyFile=path.join(dir,key+".jwk");
  let jwk,created=false;
  try{jwk=JSON.parse(process.env.AMS_PUBLISHER_JWK??await fs.readFile(keyFile,"utf8"));}
  catch(e){if(e.code!=="ENOENT")throw Error("Could not load the publisher key.");
    if(recipe.revision!==1)throw Error("Restore the signing key used for the first revision.");
    jwk=await newPublisher();created=true;
  }
  const {preview:view,files}=await publish(recipe,jwk,name=>read(name==="$release"?flag("file"):path.resolve(path.dirname(input),name)));
  if(!preview){
    if(created){
      await fs.mkdir(dir,{recursive:true,mode:0o700});
      await fs.writeFile(keyFile,JSON.stringify(jwk),{flag:"wx",mode:0o600});
    }
    await fs.mkdir(output,{recursive:true});
    for(const [name,blob]of files){
      const dest=path.join(output,name);
      try{await fs.writeFile(dest,blob.stream(),{flag:"wx"})}
      catch(e){if(e.code!=="EEXIST" || await hashBlob(await openAsBlob(dest))!==await hashBlob(blob))
        throw Error("Build into a fresh staging directory. Existing files are never replaced.");}
    }
  }
  return {pin:view.pin,icon:view.body.icon,files:[...files.keys()],preview:!!preview,keyRef:key,newKey:created,...releaseLinks(recipe.url)};
}
try{console.log(JSON.stringify({ok:true,result:await run()}))}
catch(e){console.log(JSON.stringify({ok:false,error:e.message}));process.exitCode=1}
