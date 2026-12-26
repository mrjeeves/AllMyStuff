// Separate browser profiles. Only the route between neighbors is a
// fixture. Chat keys, WASM policy, encrypted messages and IndexedDB are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { gamesInChat, groupSeats, readMove, moveText, turnId } from "./src/game-turns.ts";

for (const mesh of [true,false]) test("phones take turns through both PCs over "+(mesh?"mesh Chat":"an established fleet link"),async t=>{
  const server=await createServer({root:fileURLToPath(new URL(".",import.meta.url)),
    server:{host:"127.0.0.1",port:0,hmr:false,watch:null},cacheDir:"node_modules/.vite-turns",
    optimizeDeps:{entries:["index.html","src/browser/browser-chat.ts"]}});
  await server.listen();
  t.after(()=>server.close());
  const browser=await chromium.launch({channel:process.env.AMS_TEST_BROWSER||"chrome"});
  t.after(()=>browser.close());
  let thread;
  const ids=(mesh?["a","b","c","d"]:["a","b","c","d","e"]).map(c=>c.repeat(51)+"a");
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
          if(n!==i) peers[id]={name:id[0],thread:i===4 || n===4?"fleet:helper":
            window.groupTest && (n>=2 || i>=2)?"fleet:guest"+Math.max(n,i):(n^1)===i?"own":thread,online:link.includes(n)&&link.includes(i)};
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
    link=[0,1,2,3,4];
    await Promise.all(pages.map(p=>p.evaluate(l=>window.connect(l),link)));
    const start=Date.now();
    for (const p of pages) while ((await p.evaluate(async()=>(await window.chat.action({action:"list"})).securePeers.length))!==4) {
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
      browserPush.mailboxes=peer=>peer===ids[2]?[{host:ids[1],manager:peer,bridge}]:[];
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

    // A fifth device manages the first fleet. Discover it while the phone
    // and its friend are online. Turn browser notifications off throughout.
    const ticket="7".repeat(32);
    await pages[0].evaluate(()=>{window.capture=undefined;});
    await connect(0,3);
    await pages[0].evaluate(async({ids,bridge,ticket})=>{
      const {browserPush}=await import("/src/browser/browser-push.svelte.ts");
      delete browserPush.mailboxes;
      const host=ids[1];
      browserPush.connect({network_id:"home",members:[{device:host,role:"owner"},{device:ids[0],role:"member"}]},
        [host],window.chat.channel,(peer,name,msg)=>{
          queueMicrotask(()=>browserPush.receive(peer,name,{type:"push",request:msg.request,action:"providers",
            value:JSON.stringify([{peer:ids[4],bridge,ticket,name:"Manager"}])}));
          return true;
        });
      await browserPush.discover(host);
      browserPush.connect({network_id:"home",members:[{device:host,role:"owner"},{device:ids[0],role:"member"}]},
        [],window.chat.channel,()=>false);
      if(browserPush.state.plan)throw Error("Chat required Web Push");
    },{ids,bridge,ticket});
    await pages[3].waitForFunction(peer=>localStorage.getItem("ams.chat.offers/v1/test")?.includes(peer),ids[4]);
    // The two PCs and receiving phone are now offline. Only the sender and
    // receiving phone's manager can communicate. Capture the encrypted hop.
    await connect(3,4);
    const other=turnId();
    const fresh={...move,game:other,id:other};
    const outgoingMove=moveText(fresh);
    await pages[3].evaluate(async(input)=>{
      window.capture=[];
      await window.chat.action(input);
    },{action:"send",thread,text:outgoingMove});
    await pages[3].waitForFunction(id=>window.capture.some(m=>m.peer===id && m.packet.type==="sealed_v2"),ids[4]);
    const outgoing=await pages[3].evaluate(()=>window.capture);
    const drop=await pages[4].evaluate(async({outgoing,ids})=>{
      const {openChatKeys}=await import("/src/browser/browser-chat-keys.ts");
      const keys=await openChatKeys(window.book);
      return outgoing.filter(m=>m.peer===ids[4] && m.packet.type==="sealed_v2")
        .map(m=>keys.open(ids[3],"test",m.packet)).find(m=>m.action==="drop");
    },{outgoing,ids});
    assert.equal(drop?.manager,ids[0]);
    assert.ok(!JSON.stringify(drop).includes(ticket));
    const [expiry,tag]=drop.key.split(".");
    const {createHmac}=await import("node:crypto");
    assert.equal(createHmac("sha256",ticket).update("ams.drop/v1/"+ids[3]+"/"+expiry).digest("base64url"),tag);
    assert.ok(!JSON.stringify(drop).includes(other));
    await pages[0].evaluate(()=>{window.capture=[];});
    await connect(0,4);
    const pulls=await pages[0].evaluate(()=>window.capture);
    const delivery=await pages[4].evaluate(async({ids,bridge,pulls,drop})=>{
      const {openChatKeys}=await import("/src/browser/browser-chat-keys.ts");
      const keys=await openChatKeys(window.book);
      const req=pulls.filter(m=>m.peer===ids[4] && m.packet.type==="sealed_v2")
        .map(m=>keys.open(ids[0],"test",m.packet)).findLast(r=>r.action==="pull");
      return keys.seal(ids[0],"test",{type:"push",action:"envelope",request:req.request,key:"9".repeat(32),
        manager:ids[1],bridge,value:JSON.stringify({origin:ids[3],packet:JSON.parse(drop.value)})});
    },{ids,bridge,pulls,drop});
    for(let i=0;i<2;i++)await pages[0].evaluate(args=>window.chat.receive(...args),[ids[4],"fleet:helper",delivery,"test"]);
    const received=(await read(pages[0])).filter(l=>l.text===outgoingMove);
    assert.equal(received.length,1);
    assert.equal(received[0].author,ids[3]);
    const resumed=gamesInChat(received,new Set(ids.slice(0,2)),true);
    assert.equal(resumed.cards.size,1);
    assert.deepEqual([...resumed.cards.values()][0].move,fresh);
    assert.equal((await read(pages[4])).length,0);

    await t.test("three seats and a host laptop, then relay-only turns between guests",async()=>{
      link=[0,1,2,3];
      await Promise.all(pages.map(p=>p.evaluate(l=>{
        window.capture=undefined;window.groupTest=true;window.connect(l);
      },link)));
      const group=await pages[0].evaluate(()=>window.chat.action({action:"send",title:"Game night",
        fleets:["fleet:guest2","fleet:guest3"],text:"Ready?"}));
      const readGroup=i=>pages[i].evaluate(async thread=>(await window.chat.action({action:"history",thread})).lines,group);
      async function wait(i,n){
        const start=Date.now();
        while((await readGroup(i)).length<n){
          if(Date.now()-start>6000)throw Error("Missing move "+(n-1)+" at "+i+" "+JSON.stringify(await Promise.all(pages.map(p=>p.evaluate(()=>window.failures)))));
          await new Promise(resolve=>setTimeout(resolve,40));
        }
        return readGroup(i);
      }
      for(const i of link)await wait(i,1);
      const roster=(await readGroup(0))[0].group;
      assert.deepEqual(roster.members,ids.slice(0,4));
      const seats=groupSeats(roster,new Set(ids.slice(0,2)),[[ids[2]],[ids[3]]]);
      const first=turnId();
      const send=(i,m)=>pages[i].evaluate(input=>window.chat.action(input),{action:"send",thread:group,text:moveText(m)});
      // Only the host's PC receives the opening move directly.
      await connect(0,1);
      await send(0,{...move,id:first,game:first,seats});
      await wait(1,2);
      await connect(1,2);
      const received=await wait(2,2);
      const opening=received.map(row=>readMove(row.text)).find(Boolean);
      assert.ok(opening?.table,JSON.stringify(received.map(row=>row.text)));
      assert.equal(opening.table.owner,ids[0]);
      assert.ok(!JSON.stringify(opening).includes(ticket));
      assert.deepEqual(opening.seats.order,[1,1,2,3]);
      await connect(1,3);
      await wait(3,2);
      const head=async (i,gap=false)=>{
        const result=gamesInChat(await readGroup(i),new Set(i<2?ids.slice(0,2):[ids[i]]),true);
        assert.equal(result.cards.size,1);
        const h=[...result.cards.values()][0];
        assert.equal(h.conflict,gap);
        return h;
      };
      assert.equal((await head(2)).yourTurn,true);
      assert.equal((await head(3)).yourTurn,false);
      // Neither guest has a personal relay. Capture a sealed drop for a
      // native manager and rewrap it, without seeing or joining the game.
      async function dropMove(author,m){
        await connect(author,4);
        await pages[author].evaluate(()=>{window.capture=[];});
        await send(author,m);
        const outgoing=await pages[author].evaluate(()=>window.capture);
        return async to=>{
          const grant=await pages[4].evaluate(async({outgoing,ids,author,to})=>{
            const {openChatKeys}=await import("/src/browser/browser-chat-keys.ts");
            const keys=await openChatKeys(window.book);
            return outgoing.filter(m=>m.peer===ids[4] && m.packet.type==="sealed_v2")
              .map(m=>keys.open(ids[author],"test",m.packet)).find(m=>m.action==="turn-drop" && m.manager===ids[to]);
          },{outgoing,ids,author,to});
          assert.ok(grant);
          assert.ok(!JSON.stringify(grant).includes("Last Light"));
          const {members,game,packet}=JSON.parse(grant.value);
          const [exp,tag]=grant.key.split(".");
          assert.deepEqual(members,ids.slice(0,4));
          assert.equal(createHmac("sha256",ticket).update("ams.drop/v1/turn/"+first+"/"+members.join(",")+"/"+exp).digest("base64url"),tag);
          assert.equal(game,first);
          await connect(to,4);
          const mail=await pages[4].evaluate(async({ids,author,to,game,packet})=>{
            const {openChatKeys}=await import("/src/browser/browser-chat-keys.ts");
            const keys=await openChatKeys(window.book);
            return keys.seal(ids[to],"test",{type:"push",action:"turn-mail",request:game,key:"3".repeat(32),
              value:JSON.stringify({origin:ids[author],packet})});
          },{ids,author,to,game,packet});
          for(let i=0;i<2;i++)await pages[to].evaluate(args=>window.chat.receive(...args),[ids[4],"fleet:helper",mail,"test"]);
        };
      }
      const second={...opening,id:turnId(),number:2,previous:first,data:[2,1]};
      const deliverSecond=await dropMove(2,second);
      await deliverSecond(3);
      assert.equal((await wait(3,3)).length,3);
      assert.equal((await head(3)).yourTurn,true);
      const third={...second,id:turnId(),number:3,previous:second.id,data:[2,1,2]};
      const deliverThird=await dropMove(3,third);
      assert.equal((await readGroup(0)).length,2);
      await deliverThird(0);
      assert.equal((await head(0,true)).conflict,true); // missing the second move
      await deliverSecond(0);
      await wait(0,4);
      assert.equal((await head(0)).yourTurn,true);
      assert.deepEqual((await head(0)).move.data,[2,1,2]);
      assert.equal((await readGroup(4)).length,0);
      await pages[3].evaluate(()=>{window.capture=undefined;});
      await connect(3,0);
      await pages[3].evaluate(thread=>window.chat.action({action:"group",operation:"leave",thread}),group);
      await wait(0,5);
      await assert.rejects(send(0,{...third,id:turnId(),number:4,previous:third.id,data:[2,1,2,1]}),/player left/);
    });
  }
  assert.deepEqual(errors,[]);
});
