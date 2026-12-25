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
        const packet=typeof data==="function"?data("test"):data;
        if (window.capture) window.capture.push({peer,packet});
        else void window.transfer(peer,route,packet);
        return true;
      },e=>window.failures.push(String(e)),(_,signature)=>core.browser_chat_relay(key,ids[i],signature));
      window.connect=link=>{
        const peers={};
        ids.forEach((id,n)=>{
          // In mesh Chat the only visible device of the other fleet is its PC.
          if (mesh && n!==(i^1) && n!==(i<2?2:1)) return;
          if(n!==i) peers[id]={name:id[0],thread:(n^1)===i?"own":thread,online:link.includes(n)&&link.includes(i)};
        });
        window.book={space:"test",me:ids[i],name:ids[i][0],owner:true,device:"test",inFleet:true,peers,
          mesh_id:mesh?proof(ids[i],key):undefined};
        window.chat.reconcile(window.book);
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
  if (!mesh) {
    // Only the phone and a previously known external gateway are available.
    // Route selection is covered by fleet-push.test. Use the real pins and
    // signing keys here for both encrypted layers and the original author.
    link=[];
    const bridge="ams-mgr-"+"e".repeat(32);
    const inner=await pages[1].evaluate(async({ids,bridge})=>{
      const {openChatKeys}=await import("/src/browser/browser-chat-keys.ts");
      const keys=await openChatKeys(window.book);
      const line=keys.sign(window.book,{thread:"own",id:"5".repeat(32),at:Date.now(),
        name:"Home PC",author:ids[1],text:"Private handoff"});
      return keys.seal(ids[0],"ams.delivery/v1/"+bridge,{type:"lines",lines:[line]});
    },{ids,bridge});
    assert.ok(!JSON.stringify(inner).includes("Private handoff"));
    const wrap=(outgoing)=>pages[2].evaluate(async({ids,bridge,inner,outgoing})=>{
      const {openChatKeys}=await import("/src/browser/browser-chat-keys.ts");
      const keys=await openChatKeys(window.book);
      const pulls=outgoing.filter(o=>o.peer===ids[2]).map(o=>keys.open(ids[0],"test",o.packet));
      const request=pulls.findLast(r=>r.type==="push" && r.action==="pull")?.request;
      if(outgoing.length && !request)throw Error("Phone did not request a delivery");
      return keys.seal(ids[0],"test",{type:"push",action:"envelope",request:request??"0".repeat(32),key:"1".repeat(32),
        manager:ids[1],bridge,value:JSON.stringify(inner)});
    },{ids,bridge,inner,outgoing});
    const requested=await pages[0].evaluate(async({ids,bridge,outer,thread})=>{
      const {browserPush}=await import("/src/browser/browser-push.svelte.ts");
      const read=async()=>(await window.chat.action({action:"history",thread:"own"})).lines;
      window.capture=[];
      window.connect([0,2]);
      await window.chat.receive(ids[2],thread,outer,"test");
      if ((await read()).length) throw Error("Accepted an unselected provider");
      browserPush.mailbox=peer=>peer===ids[2]?{host:ids[1],manager:peer,bridge}:undefined;
      window.chat.resume();
      return window.capture;
    },{ids,bridge,outer:await wrap([]),thread});
    const captured=await pages[0].evaluate(async({ids,outer,thread})=>{
      await window.chat.receive(ids[2],thread,outer,"test");
      await window.chat.receive(ids[2],thread,outer,"test");
      const read=async()=>(await window.chat.action({action:"history",thread:"own"})).lines;
      return {outgoing:window.capture,lines:await read(),errors:window.failures};
    },{ids,outer:await wrap(requested),thread});
    assert.deepEqual(captured.errors,[]);
    assert.deepEqual(captured.lines.map(l=>l.text),["Private handoff"]);
    const replies=await pages[2].evaluate(async({ids,outgoing})=>{
      const {openChatKeys}=await import("/src/browser/browser-chat-keys.ts");
      const keys=await openChatKeys(window.book);
      return outgoing.filter(o=>o.peer===ids[2]).map(o=>keys.open(ids[0],"test",o.packet));
    },{ids,outgoing:captured.outgoing});
    assert.ok(replies.some(r=>r.type==="push" && r.action==="pull" && r.value==="1".repeat(32)));
    assert.ok(!replies.some(r=>r.type==="saved" || JSON.stringify(r).includes("Private handoff")));
  }
  assert.deepEqual(errors,[]);
});
