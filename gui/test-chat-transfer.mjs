import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

// Use the actual browser transfer code, IndexedDB and Chat WASM. Only the
// transport is simulated. Each endpoint sees just its two adjacent peers.
export async function checkAttachmentRelays(browser, runtime = new URL("./dist-browser/app/runtime/", import.meta.url)) {
  const server = await createServer({
    root: fileURLToPath(new URL(".", import.meta.url)),
    cacheDir: "node_modules/.vite-chat-transfer",
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
    optimizeDeps: { entries: [], include: ["@noble/hashes/sha2.js", "@noble/hashes/utils.js"] },
  });
  const page = await browser.newPage();
  try {
    await server.listen();
    await page.route("**/ams-chat-v2*", route => {
      const name = new URL(route.request().url()).pathname.split("/").pop();
      return route.fulfill({ path: fileURLToPath(new URL(name, runtime)) });
    });
    await page.route("**/test.html", route => route.fulfill({contentType:"text/html",body:"<!doctype html>"}));
    await page.goto(server.resolvedUrls.local[0]+"test.html");
    const result = await page.evaluate(async () => {
      const { attachmentTransfers, digest } = await import("/src/browser/chat-transfer.ts");
      const { openChatKeys } = await import("/src/browser/browser-chat-keys.ts");
      const { archive } = await import("/src/browser/browser-chat-db.ts");
      const thread = "fleet:mesh:one.two";
      const books = {}, keys = {}, transport = {}, hops = [];
      for (const me of ["sender", "desk", "bridge", "phone", "outsider"]) {
        const book = books[me] = {me,space:"test:"+me,peers:{},inFleet:true};
        keys[me] = await openChatKeys(book);
        transport[me] = attachmentTransfers(()=>book,()=>keys[me],(peer,name,payload)=>{
          if(!book.peers[peer]?.online) return false;
          if(payload.kind==="fetch") hops.push(me+"→"+peer);
          queueMicrotask(()=>transport[peer].receive(me,name,payload));
          return true;
        });
      }
      async function pair(a,b,thread) {
        for(const [p,q] of [[a,b],[b,a]]){
          books[p].peers[q]={thread,online:true};
          await keys[p].pin(q,keys[q].hello());
        }
      }
      await pair("sender","desk","own");
      await pair("desk","bridge",thread);
      await pair("bridge","phone","own");
      await pair("bridge","outsider","fleet:unrelated");
      const bytes = new Uint8Array(131077);
      for(let i=0;i<bytes.length;i++) bytes[i]=(i*37)%251;
      const file = new Blob([bytes]), hash=await digest(file);
      const line=keys.sender.sign(books.sender,{id:"a".repeat(32),thread,at:100,name:"Sender",text:"",
        author:"sender",attachment:{name:"movie.bin",size:file.size,sha256:hash}});
      const save=(me,from,item)=>archive(books[me].space,"readwrite",async db=>{
        if(me===item.author && item.attachment) await db.saveBody(item.id,file);
        await db.add(item,[],from);
      });
      for(const [me,from] of [["sender","sender"],["desk","sender"],["bridge","desk"],["phone","bridge"]])
        await save(me,from,line);
      const get=async(me,id=line.id)=>{
        hops.length=0;
        const body=await transport[me].download({id,peer:"sender",preview:true,
          signal:AbortSignal.timeout(8000),progress:()=>{}});
        if(body.size!==file.size || await digest(body)!==hash) throw Error("Wrong file");
        return hops.slice();
      };
      const incoming=await get("phone");
      const outgoing=await get("bridge");
      const direct=await get("desk");
      const fromDesktop=keys.desk.sign(books.desk,{...line,id:"c".repeat(32),author:"desk"});
      for(const [me,from] of [["desk","desk"],["bridge","desk"],["phone","bridge"]])
        await save(me,from,fromDesktop);
      const viaRecipient=await get("phone",fromDesktop.id);
      const stored=await archive(books.bridge.space,"readonly",db=>db.body(line.id));
      const denied=async(me,id)=>{
        try { await get(me,id); return false; } catch(e) { return e.message.includes("unavailable"); }
      };
      // Knowing a valid ID cannot turn another fleet's bridge into a file host.
      await save("outsider","bridge",{...line,thread:"fleet:unrelated"});
      const unrelated=await denied("outsider",line.id);
      const withdrawal={...line,id:"b".repeat(32),attachment:undefined,withdrawn:line.id};
      await save("bridge","desk",withdrawal);
      const removed=await denied("phone",line.id);
      return {incoming,outgoing,direct,viaRecipient,stored:!!stored,unrelated,removed};
    });
    assert.deepEqual(result,{
      incoming:["phone→bridge","bridge→desk","desk→sender"],
      viaRecipient:["phone→bridge","bridge→desk"],
      outgoing:["bridge→desk","desk→sender"],direct:["desk→sender"],
      stored:false,unrelated:true,removed:true,
    });
  } finally {
    await page.close();
    await server.close();
  }
}
