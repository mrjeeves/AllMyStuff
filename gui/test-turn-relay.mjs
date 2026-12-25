// Four separate browser profiles. Only the route between neighbors is a
// fixture. Chat keys, WASM policy, encrypted messages and IndexedDB are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { gamesInChat, moveText, turnId } from "./src/game-turns.ts";

for (const mesh of [true,false]) test("phones take turns through both PCs over "+(mesh?"mesh Chat":"an established fleet link"),async t=>{
  const server=await createServer({root:fileURLToPath(new URL(".",import.meta.url)),
    server:{host:"127.0.0.1",port:0,hmr:false,watch:null},cacheDir:"node_modules/.vite-turns",optimizeDeps:{entries:["index.html"]}});
  await server.listen();
  t.after(()=>server.close());
  const browser=await chromium.launch({channel:process.env.AMS_TEST_BROWSER||"chrome"});
  t.after(()=>browser.close());
  let thread;
  const ids=["a","b","c","d"].map(c=>c.repeat(51)+"a");
  const pages=await Promise.all(ids.map(()=>browser.newPage()));
  const errors=[];
  let link=[];
  for (const [i,page] of pages.entries()) {
    page.on("pageerror",e=>errors.push(String(e)));
    await page.route("**/relay.html",route=>route.fulfill({contentType:"text/html",body:"<!doctype html><title>Test</title>"}));
    await page.route(/\/ams-(browser-core|chat-v2)(_bg\.wasm|\.js)(\?.*)?$/,route=>{
      const file=new URL(route.request().url()).pathname.split("/").at(-1);
      return route.fulfill({path:fileURLToPath(new URL("./dist-browser/app/runtime/"+file,import.meta.url)),
        contentType:file.endsWith(".js")?"text/javascript":"application/wasm"});
    });
    await page.exposeFunction("transfer",async(peer,route,packet)=>{
      const dest=ids.indexOf(peer);
      if (!link.includes(i) || !link.includes(dest)) return;
      if (JSON.stringify(packet).includes("Last Light")) errors.push("Unsealed message");
      await pages[dest].evaluate(args=>window.chat.receive(...args),[ids[i],route,packet,"test"]);
    });
    await page.goto(new URL("relay.html",server.resolvedUrls.local[0]).href);
    thread=await page.evaluate(async({ids,i,mesh})=>{
      const core=await import("/ams-browser-core.js");
      await core.default({module_or_path:new URL("/ams-browser-core_bg.wasm",location.href)});
      const {createChat}=await import("/src/browser/browser-chat.ts");
      const key=i<2?"home":"away";
      const proof=(id,key)=>JSON.parse(core.browser_chat_proof(id,key)).key;
      const thread=mesh?"fleet:mesh:"+[proof(ids[1],"home"),proof(ids[2],"away")].sort().join("."):"fleet:table";
      window.failures=[];
      window.chat=createChat(core,(peer,route,_channel,data)=>{
        void window.transfer(peer,route,typeof data==="function"?data("test"):data);
        return true;
      },e=>window.failures.push(String(e)),(_,signature)=>core.browser_chat_relay(key,ids[i],signature));
      window.connect=link=>{
        const peers={};
        ids.forEach((id,n)=>{
          // In mesh Chat the only visible device of the other fleet is its PC.
          if (mesh && n!==(i^1) && n!==(i<2?2:1)) return;
          if(n!==i) peers[id]={name:id[0],thread:(n^1)===i?"own":thread,online:link.includes(n)&&link.includes(i)};
        });
        window.chat.reconcile({space:"test",me:ids[i],name:ids[i][0],owner:true,device:"test",inFleet:true,peers,
          mesh_id:mesh?proof(ids[i],key):undefined});
      };
      window.connect([]);
      window.historyLines=async()=>(await window.chat.action({action:"history",thread})).lines;
      return thread;
    },{ids,i,mesh});
  }
  async function connect(a,b) {
    link=[a,b];
    await Promise.all(pages.map(p=>p.evaluate(l=>window.connect(l),link)));
  }
  const read=p=>p.evaluate(()=>window.historyLines());
  if (!mesh) {
    // Direct links require prior introductions for known authors. Exchange keys
    // before starting a game, then never connect the phones during play.
    link=[0,1,2,3];
    await Promise.all(pages.map(p=>p.evaluate(l=>window.connect(l),link)));
    const start=Date.now();
    for (const p of pages) while ((await p.evaluate(async()=>(await window.chat.action({action:"list"})).securePeers.length))!==3) {
      if (Date.now()-start>9000) throw Error("Chat keys did not settle");
      await new Promise(resolve=>setTimeout(resolve,50));
    }
  }
  const game=turnId();
  const move={game,id:game,previous:"",app:"ams.examples.last-light",version:"1.0.0",
    name:"Last Light",done:false,data:[2],number:1};
  async function play(order,m) {
    const text=moveText(m);
    await connect(...order.slice(0,2));
    await pages[order[0]].evaluate(input=>window.chat.action(input),{action:"send",thread,text});
    for (let n=1;n<order.length;n++) {
      const p=pages[order[n]];
      if(n>1)await connect(order[n-1],order[n]);
      const deadline=Date.now()+9000;
      while (!(await read(p)).some(l=>l.text===text)) {
        if (Date.now()>deadline) throw Error("Hop "+order[n-1]+" to "+order[n]+" failed. "+JSON.stringify(await Promise.all(
          pages.map(p=>p.evaluate(()=>window.failures)))));
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      assert.deepEqual(await p.evaluate(()=>window.failures),[]);
      if (n===2)assert.ok(!(await read(pages[order[3]])).some(l=>l.text===text));
    }
    const phone=pages[order[3]];
    const lines=await read(phone);
    const hits=await phone.evaluate(input=>window.chat.action(input),{action:"search",query:game,thread});
    assert.equal(hits.length,m.number);
    assert.equal(lines.length,m.number);
    const result=gamesInChat(lines,new Set(order.slice(2).map(n=>ids[n])),true);
    assert.equal(result.cards.size,1);
    const [head]=result.cards.values();
    assert.equal(head.conflict,false);
    assert.equal(head.mine,false);
    assert.deepEqual(head.move,m);
    assert.equal(head.line.author,ids[order[0]]);
  }
  await play([0,1,2,3],move);
  await play([3,2,1,0],{...move,number:2,previous:game,id:turnId(),data:[2,1]});
  assert.deepEqual(errors,[]);
});
