// Shared-file route, using the same Fetch token and FileFrame as the node.
// Never offer a directory or accept a pathname on this channel.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { SecureChat } from "./browser-chat-keys";
import type { ChatBook } from "./browser-chat";
import { browserMedia } from "./preview-cache";
import { videoMime } from "../chat-video";
import { archive } from "./browser-chat-db";
import type { ChatLine } from "../chat";

const control="allmystuff/control/v1",media="allmystuff/media/v1";
type Frame={t?:string;kind?:string;route?:string|{id:string;from:string;to:string;media:string};
  route_id?:string;req?:number;reason?:string;token?:string;data?:string;eof?:boolean;total?:number};
type Send=(peer:string,name:string,data:unknown)=>boolean;
type Read={peer:string;accept:(frame:Frame)=>void};
type Offer={peer:string;timer:ReturnType<typeof setTimeout>;busy?:boolean};
export async function digest(file:Blob | ArrayBuffer) {
  if(file instanceof ArrayBuffer)return bytesToHex(sha256(new Uint8Array(file)));
  const hash=sha256.create();
  for(let offset=0;offset<file.size;offset+=1048576)
    hash.update(new Uint8Array(await file.slice(offset,offset+1048576).arrayBuffer()));
  return bytesToHex(hash.digest());
}
type Request={cachedOnly?:boolean;preview?:boolean;id:string;peer:string;signal:AbortSignal;progress:(n:number)=>void};
function save(file:Blob,name:string) {
  const a=document.createElement("a");
  a.href=URL.createObjectURL(file);
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

// Mirror node/src/chat_stream.rs. The signed Fetch binds the key to one
// route and request. Each chunk authenticates its own position and EOF.
function chunkKey(key:Uint8Array<ArrayBuffer>){
  return crypto.subtle.importKey("raw",key,"AES-GCM",false,["encrypt","decrypt"]);
}
function params(iv:Uint8Array<ArrayBuffer>,index:number,total:number,eof:boolean){
  const aad=new DataView(new ArrayBuffer(17));
  aad.setBigUint64(0,BigInt(index));
  aad.setBigUint64(8,BigInt(total));
  aad.setUint8(16,Number(eof));
  return {name:"AES-GCM",iv,additionalData:aad};
}
export function attachmentTransfers(current:()=>ChatBook,secure:(book:ChatBook)=>SecureChat,send:Send){
  const requests=new Map<string,Read>();
  const offers=new Map<string,Offer>();
  function finish(id:string){
    clearTimeout(offers.get(id)?.timer);
    offers.delete(id);
  }
  function permitted(s:ChatBook,peer:string,line:ChatLine){
    const r=s.peers[peer];
    if(!r?.online || line.author!==s.me || !line.attachment || line.removed)return false;
    return line.group ? line.group.members.includes(s.me) && line.group.members.includes(peer)
      : r.thread==="own" || r.thread===line.thread;
  }
  async function serve(peer:string,route:string,offer:Offer,f:Frame){
    const scope=current();
    const req=f.req;
    let seq=0;
    const reply=(event:object)=>offers.get(route)===offer &&
      send(peer,media,{t:"file",route,req,seq:++seq,...event});
    try{
      const token=f.token;
      if(f.kind!=="fetch" || !Number.isSafeInteger(req) || typeof token!=="string" || !token.startsWith("chat:") || token.length>10005)throw Error();
      const {id,key,type}=secure(scope).open(peer,"attachment/"+route+"/"+req,JSON.parse(token.slice(5)));
      if(type!=="fetch" || !/^[0-9a-f]{32}$/.test(id) || !Array.isArray(key) || key.length!==32 ||
        key.some(n=>!Number.isInteger(n)||n<0||n>255))throw Error();
      const secret=await chunkKey(Uint8Array.from(key));
      const {file,line}=await archive(scope.space,"readonly",async db=>{
        const line=await db.get(id);
        if(!line || line.deleted || !permitted(scope,peer,line) || !await db.active(peer,scope.me,line,false))throw Error();
        return {line,file:await db.body(id)};
      });
      if(!file || file.size!==line.attachment?.size)throw Error();
      let offset=0,index=0;
      do {
        const bytes=new Uint8Array(await file.slice(offset,offset+12288).arrayBuffer());
        const now=current();
        if(scope.space!==now.space || !permitted(now,peer,line))throw Error();
        offset+=bytes.length;
        const iv=crypto.getRandomValues(new Uint8Array(12)),eof=offset===file.size;
        const ciphertext=await crypto.subtle.encrypt(params(iv,index++,file.size,eof),secret,bytes);
        const data=btoa(String.fromCharCode(...new Uint8Array(ciphertext),...iv));
        if(!reply({kind:"chunk",data,total:file.size,eof}))break;
      }while(offset<file.size);
    }catch{
      reply({kind:"err",reason:"Attachment removed or unavailable."});
    }finally{finish(route);}
  }
  function receive(peer:string,name:string,payload:unknown){
    if((name!==control && name!==media)||!payload||typeof payload!=="object")return false;
    const f=payload as Frame, s=current();
    if(!s?.peers[peer])return false;
    if(name===control && f.t==="route" && f.kind==="offer" && typeof f.route==="object" && f.route){
      const r=f.route;
      if(r.media!=="generic" || typeof r.from!=="string" || !r.from.endsWith(":shared") || typeof r.to!=="string")return false;
      if(!/^[^:]+:shared$/.test(r.from) || r.from.split(":")[0].split("-")[0]!==s.me || r.to.split(":")[0].split("-")[0]!==peer ||
        !/^[^:]+:shared-view:[^:]{1,128}$/.test(r.to) || r.id!=="route:"+r.from+"→"+r.to ||
        offers.has(r.id)||offers.size>=64 || !s.peers[peer].online)return true;
      offers.set(r.id,{peer,timer:setTimeout(()=>finish(r.id),30000)});
      send(peer,control,{t:"route",kind:"accept",route_id:r.id});
      return true;
    }
    const id=name===control && f.t==="route"?f.route_id:name===media && f.t==="file" && typeof f.route==="string"?f.route:undefined;
    if(!id)return false;
    const request=requests.get(id);
    if(request?.peer===peer){request.accept(f);return true;}
    const offer=offers.get(id);
    if(!offer || offer.peer!==peer)return false;
    if(f.kind==="teardown"){finish(id);return true;}
    if(!offer.busy && name===media){
      offer.busy=true;clearTimeout(offer.timer);
      void serve(peer,id,offer,f);
    }
    return true;
  }
  async function fetch(peer:string,line:ChatLine,signal:AbortSignal,progress:(n:number)=>void) {
    const s=current(), file=line.attachment!;
    const from=peer+":shared",to=s.me+":shared-view:"+crypto.randomUUID();
    const route="route:"+from+"→"+to;
    const key=crypto.getRandomValues(new Uint8Array(32));
    const secret=await chunkKey(key);
    const token="chat:"+JSON.stringify(secure(s).seal(peer,"attachment/"+route+"/1",{type:"fetch",id:line.id,key:Array.from(key)}));
    key.fill(0);
    let chain=Promise.resolve(),index=0;
    return new Promise<Blob>((resolve,reject)=>{
      let accepted=false,size=0;
      const chunks:BlobPart[]=[];
      function cleanup(){
        clearTimeout(timer);requests.delete(route);signal.removeEventListener("abort",abort);
        send(peer,control,{t:"route",kind:"teardown",route_id:route});
      }
      function fail(reason:string){cleanup();reject(Error(reason));}
      function abort(){fail("Download cancelled.");}
      const timeout=()=>setTimeout(()=>fail("Attachment timed out. Try again when the sender is online."),30000);
      let timer=timeout();
      if(signal.aborted)return abort();
      signal.addEventListener("abort",abort);
      requests.set(route,{peer,accept(f){
        if(f.kind==="accept" && !accepted){
          accepted=true;
          if(!send(peer,media,{t:"file",route,seq:1,kind:"fetch",req:1,token}))fail("Sender disconnected.");
        }else if(f.kind==="teardown"||f.kind==="reject"||f.kind==="err"){
          fail(f.reason || "The sender closed the route.");
        }else if(accepted && f.req===1 && f.kind==="chunk"){
          chain=chain.then(async()=>{
            if(!requests.has(route))return;
            if(current().space!==s.space || f.total!==file.size || typeof f.data!=="string")throw Error();
            const data=Uint8Array.from(atob(f.data),x=>x.charCodeAt(0));
            if(data.length<28)throw Error();
            const bytes=new Uint8Array(await crypto.subtle.decrypt(params(data.slice(-12),index++,file.size,!!f.eof),secret,data.subarray(0,-12)));
            if(!requests.has(route))return;
            size+=bytes.length;
            if(size>file.size||(!bytes.length&&!f.eof))throw Error();
            chunks.push(bytes);progress(size);clearTimeout(timer);timer=timeout();
            if(f.eof){cleanup();resolve(new Blob(chunks));}
          }).catch(()=>fail("Invalid attachment data."));
        }
      }});
      if(!send(peer,control,{t:"route",kind:"offer",route:{id:route,from,to,media:"generic"},video:[],audio:[]}))fail("The sender is offline.");
    });
  }
  async function download({id,peer:host,signal,progress,preview,cachedOnly}:Request) {
    const scope=current();
    const line=await archive(scope.space,"readonly",db=>db.get(id));
    if(!line?.attachment || line.removed)throw Error("Attachment unavailable.");
    const peer=host.split("-")[0];
    let body:Blob|undefined;
    if(line.author===scope.me)body=await archive(scope.space,"readonly",db=>db.body(id));
    const video = videoMime(line.attachment.name);
    const cacheKey = line.author!==scope.me && (video || (line.attachment.preview && line.attachment.size<=64*1024*1024))
      ? JSON.stringify([scope.space,scope.me,id,line.attachment.sha256]) : undefined;
    if(cacheKey) {
      body = await browserMedia(cacheKey);
      if(body && (body.size!==line.attachment.size || await digest(body)!==line.attachment.sha256)) body=undefined;
    }
    const cached = !!cacheKey && !!body;
    if(cachedOnly && !body)return;
    if(line.author!==scope.me && !body) {
      signal.throwIfAborted();
      const author=scope.peers[line.author];
      if(!scope.peers[peer]?.online || (peer!==line.author &&
          (line.group || !author || author.thread!==scope.peers[peer].thread)))throw Error("The sender is offline.");
      body=await fetch(peer,line,signal,progress);
    }
    if(!body || body.size!==line.attachment.size || (!cached && await digest(body)!==line.attachment.sha256))throw Error("The attachment failed verification.");
    signal.throwIfAborted();
    if ((preview || video) && !cached && cacheKey) await browserMedia(cacheKey, body);
    const latest = await archive(scope.space,"readonly",db=>db.get(id));
    if (scope.space!==current().space || scope.me!==current().me || !latest || latest.removed ||
        latest.attachment?.sha256 !== line.attachment.sha256) throw Error("Attachment unavailable.");
    signal.throwIfAborted();
    if (!preview) save(body,line.attachment.name);
    // The download and the inline player share the same verified bytes.
    return preview || video ? body : undefined;
  }
  return {receive,download};
}
