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
type Offer={peer:string;timer:ReturnType<typeof setTimeout>;busy?:boolean;upstream?:AbortController};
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
// Match node/src/chat_attachments.rs. The hop is local archive metadata,
// never an address supplied by the person sending a message.
function sources(s:ChatBook,line:ChatLine,via?:string) {
  const pair=!line.group && line.thread!=="own";
  const rank=(peer:string)=>{
    const r=s.peers[peer];
    if(peer===line.author && (line.group || r.thread==="own" || r.thread===line.thread))return 0;
    if(pair && peer===via && (r.thread==="own" || r.thread===line.thread))return 1;
    if(pair && r.thread===line.thread)return 2;
    return 4;
  };
  return Object.keys(s.peers).filter(p=>s.peers[p].online && rank(p)<4).sort((a,b)=>rank(a)-rank(b));
}

function upstream(s:ChatBook,peer:string,line:ChatLine,via?:string,origin?:string) {
  const requester=s.peers[peer];
  if(!requester?.online || !line.signature || !line.attachment || line.removed || line.deleted ||
      line.group || line.thread==="own" || line.author===s.me ||
      (origin!==undefined && origin!==line.author))return;
  const author=s.peers[line.author];
  // A sender's sibling may ask only the original author. A recipient's
  // sibling may cross only the exact conversation's verified fleet link.
  if(author?.thread==="own")return requester.thread===line.thread && author.online ? line.author : undefined;
  if(requester.thread==="own" && origin===undefined)
    return sources(s,line,via).find(p=>s.peers[p].thread===line.thread);
  return undefined;
}

export function attachmentTransfers(current:()=>ChatBook,secure:(book:ChatBook)=>SecureChat,send:Send){
  const requests=new Map<string,Read>();
  const offers=new Map<string,Offer>();
  function finish(id:string){
    const offer=offers.get(id);
    clearTimeout(offer?.timer);
    offers.delete(id);
    offer?.upstream?.abort();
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
      const {id,key,type,origin}=secure(scope).open(peer,"attachment/"+route+"/"+req,JSON.parse(token.slice(5)));
      if(type!=="fetch" || !/^[0-9a-f]{32}$/.test(id) || !Array.isArray(key) || key.length!==32 ||
        key.some(n=>!Number.isInteger(n)||n<0||n>255))throw Error();
      const secret=await chunkKey(Uint8Array.from(key));
      const {file,line,via}=await archive(scope.space,"readonly",async db=>{
        const line=await db.get(id);
        if(!line?.attachment || line.deleted || line.removed || (origin!==undefined && origin!==line.author)
          || await db.blocked(line.thread) || !await db.active(peer,scope.me,line,false))throw Error();
        return {line,file:line.author===scope.me ? await db.body(id) : undefined,via:await db.attachmentVia(id)};
      });
      const source=upstream(scope,peer,line,via,origin);
      const total=line.attachment!.size;
      let index=0,checked=Date.now();
      async function write(bytes:Uint8Array<ArrayBuffer>,eof:boolean) {
        const now=current();
        if(scope.space!==now.space || scope.me!==now.me || offers.get(route)!==offer ||
            !(source ? upstream(now,peer,line,via,origin)===source : permitted(now,peer,line)))throw Error();
        if(eof || Date.now()-checked>=2000){
          await archive(scope.space,"readonly",async db=>{
            const latest=await db.get(id);
            if(!latest || latest.removed || latest.deleted || latest.attachment?.sha256!==line.attachment?.sha256 ||
              await db.blocked(line.thread) || !await db.active(peer,scope.me,line,false))throw Error();
          });
          checked=Date.now();
        }
        // A desktop chunk can be larger than a browser data channel frame.
        for(let start=0;start<bytes.length || start===0;start+=12288){
          const part=bytes.subarray(start,start+12288),last=eof && start+part.length===bytes.length;
          const iv=crypto.getRandomValues(new Uint8Array(12));
          const ciphertext=await crypto.subtle.encrypt(params(iv,index++,total,last),secret,part);
          const data=btoa(String.fromCharCode(...new Uint8Array(ciphertext),...iv));
          if(!reply({kind:"chunk",data,total,eof:last}))throw Error();
        }
      }
      if(source){
        if(offers.get(route)!==offer || current().space!==scope.space)throw Error();
        offer.upstream=new AbortController();
        await fetch(source,line,offer.upstream.signal,()=>{},write);
      }else{
        if(!file || file.size!==total || !permitted(scope,peer,line))throw Error();
        for(let offset=0;offset<total || offset===0;offset+=12288){
          const part=new Uint8Array(await file.slice(offset,offset+12288).arrayBuffer());
          await write(part,offset+part.length===total);
        }
      }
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
  async function fetch(peer:string,line:ChatLine,signal:AbortSignal,progress:(n:number)=>void,
    forward?:(chunk:Uint8Array<ArrayBuffer>,eof:boolean)=>Promise<void>) {
    const s=current(), file=line.attachment!;
    const from=peer+":shared",to=s.me+":shared-view:"+crypto.randomUUID();
    const route="route:"+from+"→"+to;
    const key=crypto.getRandomValues(new Uint8Array(32));
    const secret=await chunkKey(key);
    const token="chat:"+JSON.stringify(secure(s).seal(peer,"attachment/"+route+"/1",{
      type:"fetch",id:line.id,key:Array.from(key),...(forward ? {origin:line.author} : {})
    }));
    key.fill(0);
    let chain=Promise.resolve(),index=0,queued=0;
    const hash=forward ? sha256.create() : undefined;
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
          if(forward && ++queued>128)return fail("Attachment relay is busy.");
          chain=chain.then(async()=>{
            if(!requests.has(route))return;
            if(current().space!==s.space || f.total!==file.size || typeof f.data!=="string")throw Error();
            const data=Uint8Array.from(atob(f.data),x=>x.charCodeAt(0));
            if(data.length<28)throw Error();
            const bytes=new Uint8Array(await crypto.subtle.decrypt(params(data.slice(-12),index++,file.size,!!f.eof),secret,data.subarray(0,-12)));
            if(!requests.has(route))return;
            size+=bytes.length;
            if(size>file.size||(!bytes.length&&!f.eof))throw Error();
            if(forward && hash){
              hash.update(bytes);
              if(f.eof && (size!==file.size || bytesToHex(hash.digest())!==file.sha256))throw Error();
              await forward(bytes,!!f.eof);
              queued--;
              if(!requests.has(route))return;
            }else chunks.push(bytes);
            progress(size);clearTimeout(timer);timer=timeout();
            if(f.eof){cleanup();resolve(new Blob(chunks));}
          }).catch(()=>fail("Invalid attachment data."));
        }
      }});
      if(!send(peer,control,{t:"route",kind:"offer",route:{id:route,from,to,media:"generic"},video:[],audio:[]}))fail("The sender is offline.");
    });
  }
  async function download({id,signal,progress,preview,cachedOnly}:Request) {
    const scope=current();
    const {line,via}=await archive(scope.space,"readonly",async db=>{
      const line=await db.get(id);
      if(!line?.attachment || line.removed || line.deleted || await db.blocked(line.thread))throw Error("Attachment unavailable.");
      // Older archives have delivery receipts but no separate ingress record.
      const via=await db.attachmentVia(id) ?? line.receipts.find(p=>scope.peers[p]?.thread==="own" && scope.peers[p].online);
      return {line,via};
    });
    if(!line.attachment)throw Error("Attachment unavailable.");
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
      const peer=sources(scope,line,via).find(p=>secure(scope).pins.has(p));
      if(!peer)throw Error("The sender and routing device are unavailable.");
      body=await fetch(peer,line,signal,progress);
    }
    if(!body || body.size!==line.attachment.size || (!cached && await digest(body)!==line.attachment.sha256))throw Error("The attachment failed verification.");
    signal.throwIfAborted();
    if ((preview || video) && !cached && cacheKey) await browserMedia(cacheKey, body);
    const latest = await archive(scope.space,"readonly",db=>db.get(id));
    if (scope.space!==current().space || scope.me!==current().me || !latest || latest.removed || latest.deleted ||
        latest.attachment?.sha256 !== line.attachment.sha256) throw Error("Attachment unavailable.");
    signal.throwIfAborted();
    if (!preview) save(body,line.attachment.name);
    // The download and the inline player share the same verified bytes.
    return preview || video ? body : undefined;
  }
  return {receive,download};
}
