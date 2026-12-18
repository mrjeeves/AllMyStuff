import type {ChatBook} from "./browser-chat";
import {archive} from "./browser-chat-db";
import type {ChatLine} from "../chat";
import { loadBinding } from "./browser-updates";

interface Device {
  hello(reply:boolean):string;
  authenticate(peer:string,raw:string):string;
  pin(peer:string,raw:string):void;
  seal(peer:string,network:string,body:string):string;
  open(peer:string,network:string,packet:string):string;
  line(operation:string,book:string,data:string):string;
}
type Bindings = {default(options:{module_or_path:URL}):Promise<void>; ChatDevice:new(me:string,secret:Uint8Array)=>Device};
let loading:Promise<Bindings>|undefined;
function load() {
  const url = new URL(/* @vite-ignore */ "./ams-chat-v2.js", import.meta.url);
  return loading??=loadBinding<Bindings>(url)
    .catch(e=>{loading=undefined;throw e});
}

// Use one key per device across all its spaces. Keep route pins scoped to
// the same archive as the authenticated peer. The read/write transaction
// chooses the winner when two tabs first open together. No WebCrypto work
// may suspend an IndexedDB transaction.
async function identity(me:string) {
  const scope="device:"+me;
  const aad=new TextEncoder().encode(scope);
  let record=await archive(scope,"readonly",db=>db.chatKey());
  if(!record) {
    const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const seed=crypto.getRandomValues(new Uint8Array(64));
    try{
      const wrapped=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad},key,seed);
      record=await archive(scope,"readwrite",async db=>(await db.chatKey())??db.saveKey({key,iv,wrapped}));
    }finally{seed.fill(0)}
  }
  const {key,iv,wrapped}=record;
  return new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:aad},key,wrapped));
}

export type SecureChat=Awaited<ReturnType<typeof openChatKeys>>;
export async function openChatKeys({me,space}:ChatBook){
  const wasm=await load();
  const seed=await identity(me);
  const device=(()=>{try{return new wasm.ChatDevice(me,seed)}finally{seed.fill(0)}})();
  const pins=new Map<string,string>(await archive(space,"readonly",db=>db.pins()));
  for(const [peer,key] of pins) device.pin(peer,key);
  let introduction:object|undefined;
  return {
    space,pins,
    hello(reply=false){
      introduction??=JSON.parse(device.hello(false));
      return {...introduction,reply};
    },
    async pin(peer:string,packet:unknown) {
      const raw=device.authenticate(peer,JSON.stringify(packet));
      if(pins.has(peer))return false;
      await archive(space,"readwrite",db=>db.pin(peer,raw));
      device.pin(peer,raw);
      pins.set(peer,raw);
      return true;
    },
    seal(peer:string,network:string,wire:unknown){
      return JSON.parse(device.seal(peer,network,JSON.stringify(wire)));
    },
    open(peer:string,network:string,packet:unknown){
      return JSON.parse(device.open(peer,network,JSON.stringify(packet)));
    },
    compare(book:ChatBook,deviceId:string){
      return JSON.parse(device.line("compare_keys",JSON.stringify(book),JSON.stringify({device:deviceId})));
    },
    manage(book:ChatBook,args:unknown):ChatLine {
      return JSON.parse(device.line("group",JSON.stringify(book),JSON.stringify(args)));
    },
    sign(book:ChatBook,line:ChatLine,context="",issue=false,known?:ChatLine["group"]):ChatLine {
      return JSON.parse(device.line("sign",JSON.stringify(book),JSON.stringify({line,context,issue,known})));
    },
    verify(book:ChatBook,peer:string,line:ChatLine,known?:ChatLine["group"],context="") {
      return device.line("verify",JSON.stringify(book),JSON.stringify({peer,line,known,context}))==="true";
    }
  };
}
