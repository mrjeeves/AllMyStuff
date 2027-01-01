import test from "node:test";
import assert from "node:assert/strict";
import {packAssets, MiB} from "./app-bundle.ts";
import {windowReader} from "./bundle-window.ts";

test("Custom-scheme WebKit opens Contacts-sized pages without transferring the archive Blob",async t=>{
  let created=0,closed=0;
  const worker=class {
    constructor(){created++;}
    port={close(){closed++;},postMessage(_,ports){ports[0].postMessage({unreadable:true,error:"The I/O read operation failed."});ports[0].close();}};
  };
  for(const [key,value] of [["location",{protocol:"tauri:"}],["SharedWorker",worker]]){
    const before=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(before)Object.defineProperty(globalThis,key,before);else delete globalThis[key];});
  }
  const html="<main>"+("Hello".repeat(30110))+"</main>";
  const content=await packAssets([{path:"index.html",file:new Blob([html])}],MiB);
  const request={scope:"mac",content,limit:MiB,mode:"download"};
  const local=windowReader();
  assert.equal((await local.read(request)).html,html);
  assert.equal(created,0);
  local.close();

  location.protocol="https:";
  const fallback=windowReader();
  const pages=await Promise.all([fallback.read(request),fallback.read(request)]);
  assert.equal(created,1);assert.equal(closed,1);
  for(const page of pages)assert.equal(page.html,html);
  const corrupt=new Blob(["x",content.archive.slice(1)]);
  await assert.rejects(fallback.read({...request,content:{...content,archive:corrupt}}),/checksum/);
  fallback.close();
});
