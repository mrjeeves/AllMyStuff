// Use the same AppLibrary, handlers and room transport as an unlocked Home.
// Only the folder picker, local executable and demo PostgreSQL service are fixtures.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { serve } from "./examples/app-rooms/server.mjs";
import { relay, syntheticGameAudio } from "./test-web-fixture.mjs";
import { localForm } from "./examples/co-editing/ui.js";

const example = file=>readFile(new URL("./examples/ecosystem/"+file,import.meta.url),"utf8");
// Playwright can treat the promise returned by an async predicate as truthy.
// Wait for the resolved value and keep the snapshot that passed the check.
async function pollUntil(read, ready, description) {
  const deadline=Date.now()+8500;
  for (;;) {
    const value=await read();
    if (ready(value)) return value;
    if (Date.now()>=deadline) assert.fail("Timed out waiting for "+description);
    await delay(50);
  }
}
test("Apps CLI and Home run both Davinci roles and a two-player packaged app",async t=>{
  const signal=serve(0);
  await once(signal,"listening");
  t.after(()=>signal.close());
  const server=await createServer({
    root:fileURLToPath(new URL(".",import.meta.url)),
    server:{host:"127.0.0.1",port:5498,strictPort:false,open:false,hmr:false,watch:null},
    cacheDir:"node_modules/.vite-ecosystem",
    // The guest opens browser Chat lazily. Prebundle its dependencies
    // before the first page so Vite never reloads a live invitation.
    optimizeDeps:{entries:["index.html","src/browser/browser-chat.ts"]},
  });
  await server.listen();
  t.after(()=>server.close());
  const browser=await chromium.launch({channel:process.env.AMS_TEST_BROWSER||"chrome"});
  t.after(()=>browser.close());
  const errors=[];
  const phoneOptions={viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:"Android Mobile"};
  async function device(phone=false,context) {
    const p=context?await context.newPage():await browser.newPage(phone?phoneOptions:{});
    await p.route("**/src/app-library.svelte.ts*",async route=>{
      const response=await route.fetch();
      const body=await response.text();
      await route.fulfill({response,body:body+"\nconst testConnect=AppLibrary.prototype.connect;AppLibrary.prototype.connect=function(...args){window.testLibrary=this;if(args[0]==='progress'){args[1]=true;args[2]={id:args[3],name:()=>args[3],belongs:()=>true};}return testConnect.apply(this,args);};"});
    });
    p.on("pageerror",e=>{errors.push(e.message);console.error(e.message);});
    // CI builds the native fixture while Vite transforms its first page.
    // Wait for library readiness rather than every unrelated load event.
    await p.goto(server.resolvedUrls.local[0],{waitUntil:"commit"});
    await p.waitForFunction(()=>window.testLibrary?.ready,null,{timeout:90000}).catch(async e=>{
      console.error((await p.locator("body").innerText()).slice(-480)); throw e;
    });
    p.setDefaultTimeout(8500);
    await p.evaluate(async()=>{
      const {appCommand}=await import("/src/app-commands.ts");
      const {app}=await import("/src/store.svelte.ts");
      if(app.backendConnected) throw Error("Requires a demo session");
      window.run=(op,options={})=>appCommand(window.testLibrary,{op,...options});
      window.demo=app;
    });
    return p;
  }
  const run=(p,op,options={})=>p.evaluate(([op,args])=>window.run(op,args),[op,options]);
  const dry={"dry-run":true};
  await t.test("Agents drive a live game in its own window, including normal refresh",async t=>{
    const profile=await browser.newContext();
    t.after(()=>profile.close());
    const home=await device(false,profile), peer=await device(true);
    t.after(()=>peer.close());
    const game=JSON.parse(await example("high-tide.json"));
    game.page.html=await example("high-tide.html");
    game.page.html+='<script>ams.agent.register({view:()=>({ready:true})})</script>';
    game.signal="ws://127.0.0.1:"+signal.address().port;
    const {id}=game;
    for(const p of [home,peer])await run(p,"create",{package:JSON.stringify(game)});
    const popup=await device(false,profile);
    await popup.evaluate(()=>{
      window.demo.appWindow="userApp";
      window.demo.backendConnected=true;
    });
    // Stand in for the OS window manager and private native channel only.
    // Home and the mounted game have independent JS heaps and room registries.
    let launches=0,stale=false;
    const label="ams-app-userApp-test";
    await home.exposeFunction("desktopInvoke",async(name,args)=>{
      if(name==="desktop_windows" && args.action==="list")
        return [{label:"main",app:"home"},...(launches?[{label,app:id}]:[])];
      if(name==="launch_app_view"){
        assert.equal(args.selected,id);
        assert.equal(args.page,"userApp");
        launches++;
        await popup.evaluate(id=>window.demo.showTask({page:"userApp",selected:id}),id);
        return;
      }
      if(name==="route_window_command"){
        assert.equal(args.label,label);
        return popup.evaluate(async message=>{
          const {runWindowRequest}=await import("/src/app-commands.ts");
          try{return {ok:true,result:await runWindowRequest(window.testLibrary,message)};}
          catch(e){return {ok:false,error:e.message};}
        },stale?{...args.request,scope:"another game"}:args.request);
      }
      throw Error("Unexpected desktop action "+name);
    });
    await home.evaluate(()=>{window.__TAURI_INTERNALS__={invoke:window.desktopInvoke};});
    const cmd=(p,action,options={})=>run(p,"room",{id,action,...options});
    const state=(p,field)=>pollUntil(()=>cmd(p,"status"),s=>!!s[field],field);
    await cmd(home,"host",dry);
    assert.equal(launches,0);
    await cmd(home,"show");
    assert.equal((await cmd(home,"status")).panelOpen,true);
    await cmd(home,"host");
    const hosted=await state(home,"code");
    await cmd(peer,"join",{code:hosted.code});
    for(const p of [home,peer]){
      const {request}=await state(p,"request");
      await cmd(p,"accept",{request});
    }
    for(const p of [home,peer])await state(p,"connected");
    assert.equal(await home.locator('iframe[title="High Tide"]').count(),0);
    assert.equal(launches,1);
    stale=true;
    await assert.rejects(cmd(home,"leave"),/changed/);
    stale=false;
    assert.equal((await cmd(home,"status")).connected,1);
    const frame=popup.locator('iframe[title="High Tide"]');
    const initial=await frame.elementHandle();
    const discovered=await pollUntil(()=>run(home,"live"),rows=>rows.some(row=>row.id===id&&row.actions.length),"popout live actions");
    assert.deepEqual(discovered.find(row=>row.id===id).actions,["view"]);
    assert.equal((await run(home,"live",{id})).state,"off");
    await popup.evaluate(async()=>{
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      registerBrowserBackend({network_reconnect:()=>window.reconnected=true});
      window.demo.browserWorkspace={refreshDevice(){},refreshStorage(){},refreshCatalog(){},
        updates:{current:"fixture",check:()=>({id:"fixture"})}};
    });
    await run(home,"window",{id,action:"refresh"});
    await initial.waitForElementState("hidden");
    await frame.waitFor();
    assert.equal(await popup.evaluate(()=>window.reconnected),true);
    assert.equal((await state(home,"ready")).connected,1);
    await cmd(home,"leave");
    assert.equal((await cmd(home,"status")).connected,0);
    assert.equal(launches,1);
  });
  await t.test("A recent room stays a decision until an agent chooses rejoin or solo",async t=>{
    const p=await device();
    t.after(()=>p.close());
    const game=JSON.parse(await example("high-tide.json"));
    game.page={html:await example("high-tide.html"),multiplayer:true,dropIn:true};
    const id=game.id;
    await run(p,"create",{package:JSON.stringify(game)});
    await p.evaluate(()=>{
      // This isolated device has no fleet checkpoint. Substitute only the
      // remembered-room lookup and leave real admission to the room tests.
      const progress=window.testLibrary.progress.bind(window.testLibrary);
      window.testLibrary.progress=(...args)=>({
        ...progress(...args),returnRoom:()=>({code:"012345678",session:"fixture"})
      });
    });
    const room=(action,extra={})=>run(p,"room",{id,action,...extra});
    for(const action of ["solo","rejoin"]){
      await run(p,"window",{id,action:"open"});
      await p.getByRole("button",{name:"Rejoin room"}).waitFor();
      assert.equal((await room("status")).decision,"recent-room");
      await assert.rejects(room("host"),/rejoin or solo/);
      assert.equal((await room(action,dry)).requested,false);
      assert.equal((await room("status")).decision,"recent-room");
      assert.equal((await room(action)).requested,true);
      await p.locator('iframe[title="High Tide"]').waitFor();
      assert.equal((await room("status")).decision,undefined);
      await run(p,"window",{id,action:"close",yes:true});
      await p.locator('iframe[title="High Tide"]').waitFor({state:"detached"});
      assert.equal((await run(p,"window",{id})).open,false);
    }
  });
  await t.test("Local agents default to Allow and respect Ask, Deny, Stop and AMS Unlock",async()=>{
    const context=await browser.newContext(phoneOptions);
    const p=await device(true,context), id="test.live";
    await p.evaluate(async id=>{
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const html=`<style>body{margin:0}header{height:64px}</style><header>Scoreboard</header><output>0</output><script>
        let points=0;
        ams.agent.register({view:()=>points,score:({by})=>{
          points+=by;document.querySelector('output').value=points;return points;
        }},{
          score:{description:"Add points",mutates:true,inputSchema:{
            type:"object",properties:{by:{type:"integer",minimum:1,maximum:3}},required:["by"]
          }}
        });
      </script>`;
      const app={format:"ams.app/v1",id,version:"1.0.0",name:"Live test",visibility:"private",
        view:"page",desktop:"main-if-open",page:{html,multiplayer:true}};
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
    },id);
    await run(p,"launch",{id});
    const frame=p.frameLocator('iframe[title="Live test"]');
    await frame.locator("output").waitFor();
    const left=p.locator(".page-app .edge");
    await pollUntil(()=>left.evaluate(el=>el.style.getPropertyValue("--tab-offset")),v=>v==="72px","header clearance");
    const live=(action,session,data)=>run(p,"live",{id,action,session,data});
    const preview=()=>run(p,"live",{id,action:"connect",...dry});
    const catalog=await run(p,"live");
    assert.deepEqual(catalog.find(x=>x.id===id)?.actions,["view","score"]);
    const status=await live("status");
    assert.equal(status.state,"off");
    assert.equal(status.tools[0].name,"score");
    assert.equal(status.tools[0].inputSchema.properties.by.maximum,3);
    assert.equal(await frame.locator("output").innerText(),"0");
    await assert.rejects(run(p,"live",{action:"connect"}),/app ID/);
    assert.equal(status.permission,"allow");
    assert.equal((await preview()).requiresApproval,false);
    const first=await live("connect");
    assert.equal(first.state,"active");
    const allow=p.getByRole("button",{name:"Allow",exact:true});
    const deny=p.getByRole("button",{name:"Deny",exact:true});
    assert.equal(await p.getByRole("dialog",{name:/Allow agents/}).count(),0);
    await assert.rejects(live("view","wrong"),/expired/);
    assert.equal(await live("score",first.session,'{"by":2}'),2);
    assert.equal(await live("view",first.session),2);
    const bar=p.getByRole("complementary",{name:"Live agent"});
    const frameBox=await p.locator('iframe[title="Live test"]').boundingBox();
    const overlay=await bar.boundingBox();
    if(process.env.AMS_AGENT_SHOT) await p.screenshot({path:process.env.AMS_AGENT_SHOT+"-stop.png"});
    assert.ok(overlay.y > frameBox.y && overlay.y + overlay.height <= frameBox.y + frameBox.height);
    await bar.getByRole("button",{name:"Stop"}).click();
    await assert.rejects(live("score",first.session,'{"by":2}'),/expired/);
    assert.equal((await preview()).requiresApproval,false);
    const second=await live("connect");
    assert.notEqual(second.session,first.session);
    assert.equal(second.state,"active");
    await frame.locator("output").evaluate(el=>{
      window.ams.unlock({require:"owner"}).then(ok=>el.dataset.unlocked=String(ok));
    });
    const dialog=p.getByRole("dialog",{name:"Unlock Live test"});
    await dialog.waitFor();
    assert.match(await dialog.innerText(),/Owner PIN/);
    await p.keyboard.press("Escape");
    await frame.locator('output[data-unlocked="false"]').waitFor();
    await assert.rejects(live("view",second.session),/expired/);
    assert.equal(await frame.locator("output").innerText(),"2");
    const third=await live("connect");
    assert.equal(third.state,"active");
    const settings=async()=>{
      await p.evaluate(id=>window.demo.openAppSettings("app:"+id),id);
      await p.getByText("Agent access",{exact:true}).waitFor();
    };
    const closeSettings=async()=>{
      await p.evaluate(()=>window.demo.settingsOpen=false);
      await run(p,"launch",{id});
      await frame.locator("output").waitFor();
    };
    const mode=page=>page.getByRole("combobox",{name:"Agent access"});
    // The desktop usually has Settings in its own window. Exercise the
    // browser's real storage event while the original app stays mounted.
    const other=await device(false,p.context());
    await other.evaluate(id=>window.demo.openAppSettings("app:"+id),id);
    await mode(other).scrollIntoViewIfNeeded();
    assert.equal(await mode(other).inputValue(),"allow");
    assert.deepEqual(await mode(other).locator("option").allTextContents(),["Allow","Ask every time","Deny"]);
    if(process.env.AMS_AGENT_SHOT) await other.screenshot({path:process.env.AMS_AGENT_SHOT+"-settings.png"});
    await mode(other).selectOption("deny");
    await bar.waitFor({state:"hidden"});
    await other.close();
    await p.bringToFront();
    await assert.rejects(live("view",third.session),/expired/);
    assert.equal((await preview()).permission,"deny");
    await assert.rejects(live("connect"),/denied/);
    await settings();
    assert.equal(await mode(p).inputValue(),"deny");
    await mode(p).selectOption("ask");
    await closeSettings();
    assert.equal((await preview()).requiresApproval,true);
    const once=await live("connect");
    assert.equal(once.state,"pending");
    await assert.rejects(live("view",once.session),/approval/);
    await allow.waitFor();
    if(process.env.AMS_AGENT_SHOT) await p.screenshot({path:process.env.AMS_AGENT_SHOT+"-prompt.png"});
    await allow.click();
    assert.equal((await live("status")).state,"active");
    await live("stop",once.session);
    assert.equal((await live("connect")).state,"pending");
    await deny.click();
    assert.equal((await live("connect")).state,"pending");
    await p.keyboard.press("Escape");
    await settings();
    assert.equal(await mode(p).inputValue(),"ask");
    await mode(p).selectOption("allow");
    await closeSettings();
    assert.equal((await live("connect")).state,"active");
    await bar.getByRole("button",{name:"Stop"}).click();
    assert.equal((await live("connect")).state,"active");
    await settings();
    await mode(p).selectOption("ask");
    await closeSettings();
    assert.equal((await live("connect")).state,"pending");
    await p.keyboard.press("Escape");
    // A general prompt can use a configured Fleet PIN with idle locking off.
    // Verify through the real guard in this disposable demo profile.
    await p.evaluate(async()=>{
      const {createPin, initialOptions}=await import("/src/security.ts");
      const {deviceLock}=await import("/src/device-lock.svelte.ts");
      const {policy}=await createPin("0842",{...initialOptions,screenLock:false});
      window.testLibrary.policy=policy;
      deviceLock.watch(window.testLibrary,policy);
      window.beforeSession=deviceLock.state.session;
    });
    await p.waitForTimeout(1600);
    await frame.locator("output").evaluate(el=>{
      window.ams.unlock().then(ok=>el.dataset.unlocked=String(ok));
    });
    await dialog.getByLabel("Fleet PIN").fill("0842");
    await dialog.getByRole("button",{name:"Unlock", exact:true}).click();
    await frame.locator('output[data-unlocked="true"]').waitFor();
    assert.ok(await p.evaluate(async()=>{
      const {deviceLock}=await import("/src/device-lock.svelte.ts");
      return deviceLock.state.session===window.beforeSession;
    }));
    await p.context().close();
  });

  // Optional cross-repository check using locally packed, unpublished Home Apps.
  const packages=process.env.AMS_HOME_APPS_DIST;
  if(packages)for(const [folder,id,title] of [["docs","home.docs","Docs"],["tasks","home.tasks","Tasks"],["sheets","home.sheets","Sheets"]])await t.test("CLI route, discovery and actions for real "+title,async()=>{
    const p=await device(true);
    const file=await readFile((await readFile(packages+"/"+folder+"/package.txt","utf8")).trim());
    p.setDefaultTimeout(15000);
    await p.evaluate(async data=>{
      const {importPackage}=await import("/src/bundle-cache.ts");
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const pkg=new Blob([Uint8Array.from(atob(data),x=>x.charCodeAt(0))]);
      const text=await importPackage(pkg,parsePackage);
      await window.testLibrary.install({...parsePackage(text),source:"own"},[]);
    },file.toString('base64'));
    await run(p,"launch",{id});
    const frame=p.frameLocator('iframe[title="'+title+'"]');
    await frame.locator("#content > :first-child").waitFor({state:'attached'});
    const live=(action,session,data)=>run(p,"live",{id,action,session,data:JSON.stringify(data)});
    const rows=await run(p,"live");
    assert.ok(rows.find(row=>row.id===id).actions.includes("create"));
    const catalog=await live("status");
    assert.equal(catalog.tools.length,catalog.actions.length);
    const {session,state}=await live("connect");
    assert.equal(state,"active");
    const send=(action,data)=>live(action,session,data);
    const entry=await send("create",{title:"Agent test"});
    assert.ok(entry.id);
    const list=await send("list");
    assert.ok(list.items.some(x=>x.title==="Agent test"));
    if(folder==="docs"){
      const {revision}=await send("body",{id:entry.id});
      await send("append",{id:entry.id,expected:revision,text:"Edited in place"});
      assert.equal((await send("body",{id:entry.id})).text,"Edited in place");
      assert.equal(await frame.locator(".ProseMirror").innerText(),"Edited in place");
    }else if(folder==="sheets"){
      const args={id:entry.id,cell:"C3",value:"=7+8",expected:""};
      assert.equal((await send("setcell",args)).display,"15");
      assert.ok((await send("setcell",args)).error);
    }else assert.equal((await send("complete",{id:entry.id,expected:entry.revision,done:true})).done,true);
    await send("stop");
    await assert.rejects(send("list"),/expired/);
    await p.close();
  });

  await t.test("App edge controls follow offsets until dragged on this device",async()=>{
    const p=await device(true), id="test.offsets";
    const install=async key=>p.evaluate(async key=>{
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const html=`<button>Ready</button><script>
        ams.controls.suggestOffsets({left:90,right:110});
        ams.controls.suggestOffsets({left:0,right:144});
      </script>`;
      const app={format:"ams.app/v1",id:key,version:"1.0.0",name:"Offset test",visibility:"private",
        view:"page",desktop:"main-if-open",page:{html,multiplayer:true}};
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
    },key);
    const left=p.locator(".page-app .edge"),right=p.locator(".page-app .room-tray");
    const offsets=async(l,r)=>pollUntil(async()=>Promise.all([left,right].map(tab=>
      tab.evaluate(el=>el.offsetTop-parseFloat(getComputedStyle(el.parentElement).paddingTop)))),
      ([x,y])=>x===l&&y===r,"edge offsets "+[l,r]);
    const suggest=values=>p.frameLocator('iframe[title="Offset test"]').locator("body")
      .evaluate((_,v)=>window.ams.controls.suggestOffsets(v),values);
    const drag=async(button,dy)=>{
      const {x,y}=await button.boundingBox();
      await p.mouse.move(x+10,y+14);
      await p.mouse.down();
      await p.mouse.move(x+10,y+14+dy,{steps:6});
      await p.mouse.up();
    };
    await install(id);
    await run(p,"launch",{id});
    await offsets(0,144);
    await suggest({});
    await offsets(82,82);
    await suggest({left:0,right:144});
    await offsets(0,144);
    await p.locator(".page-app").evaluate(el=>el.style.setProperty("--safe-top","24px"));
    await offsets(0,144);
    await drag(left.locator(".reload"),75);
    await offsets(75,144);
    await suggest({left:5,right:90});
    await offsets(75,90);
    await drag(right.locator(".room"),140);
    await offsets(75,230);
    await p.evaluate(async id=>{
      const {appOptions,controlScope}=await import("/src/app-options.svelte.ts");
      const record=window.testLibrary.installed.find(r=>r.app.id===id);
      const scope=controlScope(record,window.demo.localId,window.demo.fleetNetworkId);
      if(appOptions.offset(scope,"left")!==75 || appOptions.offset(scope,"right")!==230)
        throw Error("Offsets must be relative to the safe area");
      if(appOptions.offset(controlScope(record,"other-device",window.demo.fleetNetworkId),"left")!==undefined)
        throw Error("Another device inherited the offset");
    },id);
    assert.equal(await p.locator("#game-room:popover-open").count(),0);
    await p.setViewportSize({width:844,height:240});
    await offsets(75,172);
    await p.setViewportSize({width:390,height:844});
    await suggest({left:40,right:15});
    await offsets(75,230);
    await left.locator(".back").click();
    await left.waitFor({state:"detached"});
    await run(p,"launch",{id});
    await offsets(75,230);
    await left.locator(".back").click();
    await left.waitFor({state:"detached"});
    await p.evaluate(id=>window.demo.openAppSettings("app:"+id),id);
    await p.getByRole("button",{name:"Reset position of Back and Refresh"}).click();
    await run(p,"launch",{id});
    await offsets(0,230);
    await suggest({left:99999,right:0});
    await offsets(await p.locator(".page-app").evaluate(el=>el.clientHeight-88),230);
    await left.locator(".back").click();
    await left.waitFor({state:"detached"});
    await install("test.other");
    await run(p,"launch",{id:"test.other"});
    await offsets(0,144);
    await p.close();
  });

  await t.test("Save As keeps filenames, paths and cancellations under host control",async()=>{
    const p=await device(true),id="test.save-as";
    const html=`<button>Export</button><output></output><script>
      document.querySelector("button").onclick=async()=>{
        const out=document.querySelector("output");
        out.textContent="pending";
        const result=await ams.storage.saveAs("../Exports/Report.docx","editable");
        out.textContent=typeof result+":"+result;
      };
    </script>`;
    await p.evaluate(async({id,html})=>{
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const app={format:"ams.app/v1",id,version:"1.0.0",name:"Reports",visibility:"private",
        view:"page",desktop:"main-if-open",page:{html,multiplayer:false}};
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
      window.written=[];
      window.showSaveFilePicker=async({suggestedName})=>({
        createWritable:async()=>({
          write:async b=>window.written.push([suggestedName,new TextDecoder().decode(b)]),
          close:async()=>{}
        })
      });
    },{id,html});
    await run(p,"launch",{id});
    const frame=p.frameLocator('iframe[title="Reports"]');
    const dialog=p.getByRole("dialog",{name:"Save As"});
    await frame.locator("button").click();
    assert.doesNotMatch(await dialog.locator("input").inputValue(),/[\\/]/);
    await dialog.getByText("Cancel",{exact:true}).click();
    await frame.getByText("boolean:false").waitFor();
    assert.deepEqual(await p.evaluate(()=>window.written),[]);
    await frame.locator("button").click();
    await dialog.locator("input").fill("../escape");
    await dialog.getByText("Save to device").click();
    await dialog.getByRole("alert").waitFor();
    await dialog.locator("input").fill("Sample.docx");
    await dialog.getByText("Save to device").click();
    await frame.getByText("boolean:true").waitFor();
    assert.deepEqual(await p.evaluate(()=>window.written),[["Sample.docx","editable"]]);
    const auto=()=>frame.locator("body").evaluate(async()=>{
      try{return await ams.storage.saveDocument("note","Report.txt","body")}
      catch(e){return String(e)}
    });
    const denied=auto();
    const review=p.getByRole("dialog",{name:"Save to Fleetfiles"});
    await review.getByText("Use Fleetfiles for this app?").waitFor();
    await review.getByRole("button",{name:"Block"}).click();
    assert.match(await denied,/blocked/);
    assert.match(await auto(),/blocked/);
    const link=()=>frame.locator("body").evaluate(async()=>{
      try{return await ams.storage.importFile("Project.txt",new Blob(["original"]))}
      catch(e){return String(e)}
    });
    assert.match(await link(),/blocked/);
    const reset=()=>p.evaluate(()=>{
      const k=Object.keys(localStorage).find(s=>s.startsWith("ams.app-documents.v1/"));
      localStorage.removeItem(k);
    });
    await reset();
    const consent=auto();
    await review.getByRole("button",{name:"Allow"}).click();
    // No fleet computer in this fixture. Check that the write waits,
    // remembers consent and never falls through to a local download.
    assert.match(await consent,/Waiting for a fleet computer/);
    assert.match(await auto(),/Waiting for a fleet computer/);
    assert.deepEqual(await p.evaluate(()=>window.written),[["Sample.docx","editable"]]);
    const batch=frame.locator("body").evaluate(()=>ams.storage.saveFiles("Trip",[
      {path:"A.txt",data:"hello"},{path:"Notes/B.txt",data:"world"}]));
    await review.getByText("Trip/Notes/B.txt").waitFor();
    await review.getByRole("button",{name:"Cancel"}).click();
    assert.equal(await batch,false);
    assert.deepEqual(await frame.locator("body").evaluate(()=>ams.storage.list()),[]);
    // The real web ledger client creates the app folder on first use,
    // reuses it on later saves and refuses to overwrite a previous copy.
    const writes=await p.evaluate(async()=>{
      const {saveToFleet,documentFile,publishFile}=await import("/src/app-export.ts");
      const {webFleetFiles}=await import("/src/browser/browser-fleetfiles.ts");
      const entries=[],writes=[];
      const ledger={
        index:async()=>entries,
        write:async(peer,actor,path,counter,file)=>{
          const dir=file==="directory";
          writes.push([path,dir?"dir":await file.text()]);
          entries.push({operation:String(counter),path,version:{actor,counter},kind:dir?"directory":"file",
            size:dir?0:file.size,tombstone:false,sha256:dir?null:Array.from(new Uint8Array(
              await crypto.subtle.digest("SHA-256",await file.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join("")});
        }
      };
      const web=webFleetFiles(ledger,"phone","test-export",()=>["computer"],()=>{},()=>{},()=>{});
      const save=name=>saveToFleet(web,"Docs",name,new Blob(["sample"]),()=>true);
      try{
        await save("First.docx");await save("Second.docx");
        try{await save("First.docx");throw Error("Accepted duplicate");}
        catch(e){if(!e.message.includes("already in use"))throw e;}
        const draft=async(body,old)=>publishFile(web,await documentFile("Docs","test","sample",
          "Book.docx",new Blob([body]),old),()=>true);
        const initial=await draft("first");
        await draft("second",initial);
        try{await draft("third",initial);throw Error("Overwrote changed file");}
        catch(e){if(!e.message.includes("changed"))throw e;}
        return writes;
      }finally{web.close()}
    });
    assert.deepEqual(writes.slice(0,3),[["Desktop/Docs","dir"],["Desktop/Docs/First.docx","sample"],["Desktop/Docs/Second.docx","sample"]]);
    assert.equal(writes.length,5);
    assert.equal(writes[3][0],writes[4][0]);
    assert.deepEqual(writes.slice(3).map(x=>x[1]),["first","second"]);
    // The sandbox may import bytes and ask the user to pick an existing file,
    // but the host alone owns the filename binding and Fleetfiles paths.
    const addPeer=async (ledger=[])=>{
      const {digest}=await import("/src/widget-file.ts");
      const app=window.demo,lookup=app.machineByAnyId.bind(app);
      app.browserWorkspace={};
      app.machineByAnyId=id=>id==="files-peer"?{id,online:true}:lookup(id);
      app.webFleetPeers=["files-peer"];
      window.sources=ledger;
      app.webLedger={
        index:async()=>window.sources,
        read:async()=>new Blob(["original"]),
        write:async(peer,actor,path,counter,file)=>{
          const dir=file==="directory";
          window.sources.push({operation:"src-"+counter,version:{actor,counter},path,
            kind:dir?"directory":"file",size:dir?0:file.size,tombstone:false,
            sha256:dir?null:digest(new Uint8Array(await file.arrayBuffer()))});
        }
      };
    };
    await p.evaluate(addPeer);
    const ref=await link();
    assert.match(ref,/^ff1-[a-f0-9]{32}$/);
    const read=key=>frame.locator("body").evaluate(async (_,key)=>{
      try{return await (await ams.storage.readFile(key)).text()}catch(e){return String(e)}
    },key);
    assert.equal(await read(ref),"original");
    assert.match(await read("Desktop/Reports/Project.txt"),/reference/);
    const choose=()=>frame.locator("body").evaluate(async()=>{
      const file=await ams.storage.chooseFile();
      return file && [file.name,await file.text(),await ams.storage.importFile(file.name,file)];
    });
    const picker=p.getByRole("dialog",{name:"Open from Fleetfiles"});
    const cancelled=choose();
    await picker.getByRole("button",{name:"Cancel"}).click();
    assert.equal(await cancelled,null);
    const selected=choose();
    await picker.getByRole("button",{name:/Reports/}).click();
    await picker.getByRole("button",{name:/Project.txt/}).click();
    const [filename,body,second]=await selected;
    assert.deepEqual([filename,body],["Project.txt","original"]);
    assert.notEqual(ref,second);
    await frame.locator("body").evaluate((_,ref)=>ams.storage.forgetFile(ref),ref);
    assert.match(await read(ref),/unavailable/);
    assert.equal(await read(second),"original");
    assert.deepEqual(await p.evaluate(()=>window.sources.map(s=>s.path)),["Desktop/Reports","Desktop/Reports/Project.txt"]);
    await frame.locator("body").evaluate((_,key)=>ams.storage.showInFiles(key),second);
    const workspace=p.getByRole("dialog",{name:"Fleetfiles",exact:true});
    await workspace.getByText("Project.txt",{exact:true}).first().waitFor();
    await workspace.getByRole("button",{name:"Back to app"}).click();
    assert.deepEqual(await frame.locator("body").evaluate(()=>ams.storage.list()),[]);
    // A second device gets just the library records and its own connection
    // to the same files. It still has to approve access on this device.
    const phone=await device(true);
    const snapshot=await p.evaluate(()=>({records:window.testLibrary.preview(),ledger:window.sources}));
    await phone.evaluate(records=>{
      localStorage.setItem("ams.apps.preview.v1",JSON.stringify(records));
      window.dispatchEvent(new StorageEvent("storage",{key:"ams.apps.preview.v1"}));
    },snapshot.records);
    await phone.waitForFunction(id=>window.testLibrary.installed.some(r=>r.app.id===id),id);
    await phone.evaluate(addPeer,snapshot.ledger);
    await run(phone,"launch",{id});
    const other=phone.frameLocator('iframe[title="Reports"]').locator("body");
    const remoteRead=other.evaluate(async(_,key)=>(await ams.storage.readFile(key)).text(),second);
    await phone.getByRole("dialog",{name:"Save to Fleetfiles"}).getByRole("button",{name:"Allow"}).click();
    assert.equal(await remoteRead,"original");
    assert.deepEqual(await other.evaluate(()=>ams.storage.list()),[]);
    const working=await other.evaluate(async()=>{
      const receipt=await ams.storage.saveDocument("note","Daily.txt","abc");
      await ams.storage.showInFiles(undefined,{key:"note",...receipt});
      return receipt.name;
    });
    await phone.getByRole("dialog",{name:"Fleetfiles",exact:true}).getByText(working,{exact:true}).first().waitFor();
    await phone.close();
    await p.close();
  });
  await t.test("The host approves a named data feed once and keeps the page offline",async()=>{
    const p=await device(true),id="test.feed";
    let calls=0;
    await p.route("https://api.open-meteo.com/**",async route=>{
      calls++;
      const list=(n,value)=>Array(n).fill(value);
      await route.fulfill({headers:{"access-control-allow-origin":"*"},json:{
        latitude:47.61,longitude:-122.33,utc_offset_seconds:0,
        current_units:{temperature_2m:"°C",wind_speed_10m:"km/h"},
        current:{time:"2026-10-14T12:15",temperature_2m:13,weather_code:0,wind_speed_10m:4,
          relative_humidity_2m:35,apparent_temperature:12,is_day:1},
        hourly:{time:list(24,"2026-10-14T12:00"),temperature_2m:list(24,13),weather_code:list(24,0),precipitation_probability:list(24,0)},
        daily:{time:list(7,"2026-10-14"),weather_code:list(7,0),temperature_2m_max:list(7,15),
          temperature_2m_min:list(7,12),precipitation_probability_max:list(7,null)}
      }});
    });
    const html=`<button>Forecast</button><output></output><script>
      let count=0;
      document.querySelector("button").onclick=async()=>{
        const out=document.querySelector("output");
        try{
          const v=await ams.feeds.read("weather",{latitude:47.61,longitude:-122.33},{prompt:true});
          out.textContent=(++count)+" / "+v.current.temperature_2m;
        }catch(e){out.textContent=e.message;}
      };
    </script>`;
    await p.evaluate(async({id,html})=>{
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const app={format:"ams.app/v1",id,version:"1.0.0",name:"Forecast",visibility:"private",
        view:"page",desktop:"main-if-open",page:{html,multiplayer:false}};
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
    },{id,html});
    await run(p,"launch",{id});
    const frame=p.frameLocator('iframe[title="Forecast"]');
    await frame.locator("button").click();
    const prompt=p.getByRole("dialog",{name:/Allow Forecast/});
    await prompt.waitFor();
    assert.equal(calls,0);
    assert.equal(await frame.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content").then(s=>s.includes("connect-src 'none'")),true);
    await prompt.getByRole("button",{name:"Allow feed"}).click();
    await frame.getByText("1 / 13",{exact:true}).waitFor();
    await frame.locator("button").click();
    await frame.getByText("2 / 13",{exact:true}).waitFor();
    assert.equal(calls,1);
    await p.close();
  });
  for (const phone of [false,true]) await t.test("App input stays device-local and foreground-only on "+(phone?"phone":"desktop"),async()=>{
    const p=await device(phone), id="test.inputs";
    await syntheticGameAudio(p);
    await p.evaluate(()=>{
      const mic=navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia=async options=>{
        if(options.audio) return mic();
        const canvas=document.createElement("canvas"), ctx=canvas.getContext("2d");
        const stream=canvas.captureStream(12), track=stream.getVideoTracks()[0];
        const timer=setInterval(()=>{
          if(track.readyState==="ended")clearInterval(timer);
          else ctx.fillRect(0,0,120,80);
        },70);
        window.captures.push(track);
        return stream;
      };
    });
    const html=`<style>body{padding-top:9rem}button{display:block;margin:.5rem}</style>
      <button>Live microphone</button><button>Live camera</button>
      <button>File microphone</button><button>File camera</button><output></output><script>
      if(${phone})ams.privacy.hideFromWidgets().then(()=>document.body.dataset.privacy="ready");
      const out=document.querySelector("output");
      async function run(action) {
        const [mode,input]=action.split(" ");
        out.textContent="Waiting";
        try{
          if(mode==="File")out.textContent=(await ams.media.capture(input)).type;
          else await ams.media.open(input,{
            onFrame:f=>out.textContent=f.jpeg ? "Video" : "PCM "+f.rate,
            onStop:()=>out.textContent="Ended"
          });
        }catch(e){out.textContent=e.message;}
      }
      for(const b of document.querySelectorAll("button"))b.onclick=()=>run(b.textContent);
    </script>`;
    await p.evaluate(async({id,html})=>{
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const app={format:"ams.app/v1",id,version:"1.0.0",name:"Memo",visibility:"private",
        view:"page",desktop:"main-if-open",page:{html,multiplayer:false}};
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
    },{id,html});
    await run(p,"widget",{id,size:"large"});
    await run(p,"launch",{id});
    const frame=p.frameLocator('iframe[title="Memo"]');
    const click=async name=>{
      const button=frame.getByText(name,{exact:true});
      if(phone)await button.tap();
      else await button.press("Enter");
    };
    const output=text=>frame.locator("output").filter({hasText:text}).waitFor();
    const press=name=>p.getByRole("button",{name,exact:true}).click();
    const ended=()=>p.waitForFunction(()=>window.captures.every(t=>t.readyState==="ended"));
    await frame.locator("button").first().waitFor();
    if(phone)await frame.locator('body[data-privacy="ready"]').waitFor();
    assert.match(await p.locator('iframe[title="Memo"]').getAttribute("allow"),/camera 'none'; microphone 'none'/);
    await frame.locator("button").first().evaluate(b=>b.click());
    await output("Tap a button");
    await click("Live microphone");
    await p.getByRole("dialog",{name:/Allow Memo/}).waitFor();
    assert.equal(await p.evaluate(()=>window.captures.length),0);
    const excludedAt = await p.evaluate(()=>Date.now());
    await press("Always allow on this device");
    await output("PCM 24000");
    await press("Stop microphone");
    await output("Ended");await ended();
    await click("Live microphone");
    await output("PCM 24000");
    await p.evaluate(()=>window.dispatchEvent(new Event("pagehide")));
    await output("Ended");await ended();
    await click("Live camera");
    await press("Block on this device");
    await click("Live camera");
    await output("blocked in App Settings");
    assert.equal(await p.evaluate(()=>window.captures.length),2);
    await click("File camera");
    await press("Allow once");
    await press("Take photo");
    await ended();await output("Waiting");
    await press("Use photo");await output("image/jpeg");
    await click("File microphone");
    await press("Allow once");
    await press("Stop recording");
    await ended();await output("Waiting");
    await press("Use recording");await output("audio/wav");
    await click("File microphone");
    await press("Cancel");
    await p.evaluate(id=>window.demo.openAppSettings("app:"+id),id);
    await p.getByText("Microphone & camera",{exact:false}).first().click();
    const choices=p.locator("details.permissions select");
    assert.deepEqual(await choices.evaluateAll(rows=>rows.map(r=>r.value)),["allow","ask","block","ask"]);
    await choices.nth(2).selectOption("ask");
    await p.evaluate(()=>window.demo.settingsOpen=false);
    await run(p,"launch",{id});
    await click("Live camera");
    await press("Allow once");
    await output("Video");
    await click("Live microphone");
    await p.getByRole("button",{name:"Stop microphone"}).waitFor();
    await p.waitForFunction(()=>window.captures.at(-1).kind==="audio");
    // A change from a different settings window must stop only the affected stream.
    await p.evaluate(()=>{
      const key=Object.keys(localStorage).find(k=>k.endsWith("/microphone/live"));
      localStorage.setItem(key,"block");
      window.dispatchEvent(new StorageEvent("storage",{key,newValue:"block"}));
    });
    await p.getByRole("button",{name:"Stop microphone"}).waitFor({state:"hidden"});
    await p.waitForFunction(()=>window.captures.at(-1).readyState==="ended");
    assert.equal(await p.evaluate(()=>window.captures.at(-2).readyState),"live");
    await press("Stop camera");
    await ended();
    // Closing the app while the system picker is still up must stop a late track.
    await p.evaluate(()=>{
      const fake=navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia=options=>new Promise(resolve=>{
        window.finishPicker=()=>resolve(fake(options));
      });
    });
    await click("Live camera");
    await press("Allow once");
    await p.waitForFunction(()=>!!window.finishPicker);
    await p.evaluate(()=>{window.dispatchEvent(new Event("pagehide"));window.finishPicker();});
    await ended();
    // Desktop stopped snapshots automatically on media input. The phone
    // requested suppression before displaying any app content.
    const capturedAt=await p.evaluate(async id=>{
      const {readSnapshot}=await import("/src/widget-snapshot.ts");
      return (await readSnapshot(window.testLibrary.installed.find(r=>r.app.id===id),window.testLibrary.activeLayout))?.at;
    },id);
    assert.ok(!capturedAt || capturedAt < excludedAt);
    await p.close();
  });
  await t.test("Sharing opens the recipient in Chat, including a separate Chat window",async()=>{
    const sender=await device(), chat=await device();
    for(const page of [sender,chat])await page.evaluate(async()=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      window.box=inbox;
      const side=(key,name)=>({key,name,anchor:key,devices:[{key,label:name}],fleet:true});
      window.demo.direct={...window.demo.direct,links:["Alex","Taylor"].map(name=>({
        id:name,local:side(inbox.me,"Studio"),remote:side(name.toLowerCase(),name)
      }))};
      await inbox.refresh();
    });
    await chat.evaluate(()=>{
      window.demo.appWindow="rooms";
      window.demo.showTask({page:"rooms",selected:"fleet:Alex"});
      window.box.supportsChanges=true;
    });
    const heading=(page,name)=>page.locator(".chat section header h2").filter({hasText:name});
    await heading(chat,"Alex").waitFor();
    await chat.locator(".chat .filters").getByText("Unread",{exact:true}).click();
    await sender.locator(".pages").getByRole("button",{name:"Devices",exact:true}).first().click({button:"right"});
    await sender.getByRole("menuitem",{name:"Share shortcut",exact:true}).click();
    const dialog=sender.getByRole("dialog",{name:"Share app",exact:true});
    await dialog.getByLabel("Choose a chat").selectOption("fleet:Taylor");
    await dialog.getByRole("button",{name:"Send to Chat",exact:true}).click();
    await heading(sender,"Taylor").waitFor();
    const line=await sender.evaluate(()=>window.box.demo.at(-1));
    assert.equal(line.thread,"fleet:Taylor");
    // Separate renderers can receive navigation before the Chat update event.
    await chat.evaluate(line=>{
      window.box.demo.push(line);
      window.demo.showTask({page:"rooms",selected:line.thread});
    },line);
    await heading(chat,"Taylor").waitFor();
    await chat.locator('.person[aria-pressed="true"]').filter({hasText:"Taylor"}).waitFor();
    await chat.getByRole("log").getByRole("button",{name:"Open Devices"}).waitFor();
    // Reopening the same conversation should show the new message, even
    // when the window has not received its background update yet.
    await chat.evaluate(line=>{
      window.box.demo.push({...line,id:"again",seq:2,text:"Shared again"});
      window.demo.showTask({page:"rooms",selected:line.thread});
    },line);
    await chat.getByRole("log").getByText("Shared again").waitFor();
    // A newly created group isn't in the popout's cached directory.
    await chat.setViewportSize({width:390,height:844});
    await chat.getByRole("button",{name:"Back to conversations"}).click();
    await chat.evaluate(line=>{
      const thread="group:friends";
      window.box.demo.push({...line,thread,id:"group-share",seq:3,
        group:{title:"Friends",members:[window.box.me,"alex","taylor"],host:window.box.me}});
      window.demo.showTask({page:"rooms",selected:thread});
    },line);
    await heading(chat,"Friends").waitFor();
    await chat.getByRole("log").getByRole("button",{name:"Open Devices"}).waitFor();
    // If the directory is visible before the account initializes, keep the
    // explicit navigation through the first refresh that clears local state.
    await chat.evaluate(async()=>{
      window.box.account="";
      window.demo.showTask({page:"rooms",selected:"fleet:Alex"});
      await new Promise(requestAnimationFrame);
      await window.box.refresh();
    });
    await heading(chat,"Alex").waitFor();
    // Never leave the previous recipient's composer live while waiting.
    await chat.evaluate(()=>window.demo.showTask({page:"rooms",selected:"fleet:missing"}));
    await chat.getByText("Opening conversation…").waitFor();
    assert.equal(await chat.getByLabel("Message",{exact:true}).count(),0);
    await chat.getByRole("button",{name:"Back to conversations"}).click();
    await chat.locator(".person").filter({hasText:"Taylor"}).click();
    await heading(chat,"Taylor").waitFor();
    await sender.evaluate(()=>window.box.supportsChanges=true);
    await sender.getByRole("button",{name:"Message options",exact:true}).first().click();
    await sender.getByRole("button",{name:"Forward",exact:true}).click();
    await sender.getByRole("dialog",{name:"Message options"}).getByRole("button",{name:/^Alex/}).click();
    await heading(sender,"Alex").waitFor();
    await sender.getByRole("log").getByRole("button",{name:"Open Devices"}).waitFor();
    await sender.close();
    await chat.close();
  });
  await t.test("Game chat, private messages, team and proximity voice across three live devices",async t=>{
    const pages=await Promise.all([device(),device(true),device()]);
    t.after(()=>Promise.all(pages.map(p=>p.close())));
    const [host,phone,other]=pages;
    const id="test.social";
    const game={format:"ams.app/v1",id,name:"Game comms",visibility:"public",version:"1.0.0",view:"page",
      desktop:"main-if-open",signal:"ws://127.0.0.1:"+signal.address().port,
      page:{multiplayer:true,players:3,html:`<h1>Game room</h1><script>
        window.chats=[];
        ams.on("social",value=>window.room=value);
        ams.on("chat",msg=>chats.push(msg));
        ams.on("message",msg=>window.move=msg.data);
      </script>`}};
    const room=(p,action="status",args={})=>run(p,"room",{id,action,...args});
    const frame=p=>p.frameLocator('iframe[title="Game comms"]').locator("body");
    const wait=(p,ok)=>pollUntil(()=>room(p),ok,"social room status "+ok);
    const messages=async p=>(await room(p,"messages")).messages.map(m=>m.text);
    const voice=(p,mode)=>room(p,"voice",{mode,yes:true});
    const button=(p,name)=>p.getByRole("button",{name,exact:true});
    for(const p of pages){
      await run(p,"create",{package:JSON.stringify(game)});
      await run(p,"launch",{id});
      await frame(p).waitFor();
      await syntheticGameAudio(p);
    }
    await room(host,"host");
    const {code}=await wait(host,s=>s.code);
    for(const p of [phone,other]){
      await room(p,"join",{code});
      for(const peer of [host,p]) {
        const {request}=await wait(peer,s=>s.request);
        await room(peer,"accept",{request});
      }
      await wait(p,s=>s.connected);
    }
    const states=await Promise.all(pages.map(p=>wait(p,s=>s.connected===2 && s.social?.players.every(q=>q.ready))));
    const [me,friend,far]=states.map(s=>s.social.me);
    await assert.rejects(room(host,"chat",{data:"Unconfirmed"}));
    await room(host,"chat",{data:"Preview",...dry});
    await room(host,"chat",{data:"Secret",request:friend,yes:true});
    await button(phone,"Game chat").click();
    const panel=phone.locator("#game-social");
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth));
    await phone.getByText("Secret",{exact:true}).waitFor();
    assert.deepEqual(await messages(other),[]);
    assert.deepEqual(await frame(phone).evaluate(()=>window.chats),[]);
    await phone.getByLabel("Game message",{exact:true}).fill("Hello everyone");
    await button(phone,"Send game message").click();
    await pollUntil(()=>messages(other),v=>v.includes("Hello everyone"),"broadcast");
    await frame(host).evaluate((_,id)=>ams.social.send("Bubble",id),friend);
    await pollUntil(()=>frame(phone).evaluate(()=>window.chats),v=>v[0]?.from===me && v[0]?.text==="Bubble","custom chat");
    assert.deepEqual(await frame(other).evaluate(()=>window.chats),[]);
    await frame(phone).evaluate(()=>ams.send({type:"chat",text:"ordinary game data"}));
    await pollUntil(()=>frame(host).evaluate(()=>window.move),v=>v?.type==="chat","game data");
    assert.deepEqual(await messages(host),["Secret","Hello everyone","Bubble"]);
    await room(host,"player",{request:friend,mode:"block",yes:true});
    await assert.rejects(room(host,"chat",{data:"Oops",request:friend,yes:true}));
    await room(phone,"chat",{data:"Blocked",request:me,yes:true});
    await pollUntil(()=>messages(phone),v=>v.includes("Blocked"),"sender echo");
    await delay(150);
    assert.ok(!(await messages(host)).includes("Blocked"));
    await room(host,"player",{request:friend,mode:"unblock",yes:true});

    for(const p of pages) {
      if(p!==phone)await button(p,"Game chat").click();
      await button(p,"Join voice").click();
      await wait(p,s=>s.social.joined && !s.social.live);
      assert.equal(await p.evaluate(()=>window.captures.length),0);
    }
    await wait(host,s=>s.social.players.every(p=>p.voice));
    const scene={position:[0,0,0],radius:10,team:"red",players:[
      {id:friend,position:[1,1,0],team:"red"},{id:far,position:[14,0,0],team:"blue"}]};
    await frame(host).evaluate((_,s)=>ams.social.setScene(s),scene);
    await wait(host,s=>s.social.nearby);
    await room(host,"chat",{request:"team",data:"Go red",yes:true});
    await pollUntil(()=>messages(phone),v=>v.includes("Go red"),"team text");
    assert.ok(!(await messages(other)).includes("Go red"));
    await voice(host,"nearby");
    await room(host,"voice",{mode:"unmute",...dry});
    await assert.rejects(room(host,"voice",{mode:"unmute"}));
    assert.equal(await host.evaluate(()=>window.captures.length),0);
    await voice(host,"unmute");
    await wait(phone,s=>s.social.players.some(p=>p.id===me && p.speaking));
    assert.ok(await phone.evaluate(()=>window.packets>0));
    assert.equal(await other.evaluate(()=>window.packets),0);
    await voice(host,"team");
    assert.equal((await room(host)).social.live,false);
    await voice(host,"unmute");
    const count=await phone.evaluate(()=>window.packets);
    await pollUntil(()=>phone.evaluate(()=>window.packets),n=>n>count+3,"team voice");
    assert.equal(await other.evaluate(()=>window.packets),0);
    await room(phone,"player",{request:me,mode:"mute",yes:true});
    const paused=await phone.evaluate(()=>window.packets);
    await delay(220);
    assert.equal(await phone.evaluate(()=>window.packets),paused);
    await wait(host,s=>!s.social.team && !s.social.nearby);
    await assert.rejects(room(host,"chat",{request:"team",data:"No fallback",yes:true}));
    await room(host,"scene",{data:null,yes:true});
    assert.ok(!(await room(host)).social.players.some(p=>p.audible));
    await voice(host,"room");
    await button(host,"Hold to talk").focus();
    await host.keyboard.down("Space");
    await pollUntil(()=>other.evaluate(()=>window.packets),n=>n>1,"push to talk");
    await host.keyboard.up("Space");
    await wait(host,s=>!s.social.live && !s.social.opening);
    await room(host,"voice",{mode:"talk",data:1,yes:true});
    await wait(host,s=>!s.social.live && !s.social.opening);
    assert.ok(await host.evaluate(()=>window.captures.every(t=>t.readyState==="ended")));
    // A permission dialog can outlive push-to-talk. A late track must
    // stop immediately and must not reopen the mic.
    await host.evaluate(()=>{
      const capture=navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{
        window.finishPicker=()=>{navigator.mediaDevices.getUserMedia=capture;resolve(capture());};
      });
    });
    const pending=voice(host,"unmute");
    await wait(host,s=>s.social.opening);
    await voice(host,"mute");
    await host.evaluate(()=>window.finishPicker());
    await pending;
    assert.ok(await host.evaluate(()=>window.captures.every(t=>t.readyState==="ended")));
    await voice(host,"unmute");
    await room(host,"leave");
    assert.ok(await host.evaluate(()=>window.captures.every(t=>t.readyState==="ended")));
    assert.equal((await room(host)).social,undefined);
  });
  await t.test("Fleet App Library browses verified peers, transfers public copies and gates requestable packages",async()=>{
    const pages=await Promise.all([device(),device(true),device()]);
    const ids=["a".repeat(52),"b".repeat(51)+"a","c".repeat(51)+"a"];
    const names=["Cloud Harbor","Sky Club","North Studio"];
    const [host,guest,studio]=pages;
    const thread=(a,b)=>"fleet:pair-"+[a,b].sort().join("-");
    for (const [i,p] of pages.entries()) {
      await p.route(/\/ams-(browser-core|chat-v2)(_bg\.wasm|\.js)(\?.*)?$/,route=>{
        const file=new URL(route.request().url()).pathname.split("/").at(-1);
        return route.fulfill({path:fileURLToPath(new URL("./dist-browser/app/runtime/"+file,import.meta.url)),
          contentType:file.endsWith(".js")?"text/javascript":"application/wasm"});
      });
      await p.exposeFunction("deliver",async (peer,packet,route)=>{
        assert.ok(!JSON.stringify(packet).includes("app_catalog"));
        const to=ids.indexOf(peer);
        if(!pages[to].isClosed()) await pages[to].evaluate(({from,packet,thread})=>window.pair.receive(from,thread,packet,"test"),
          {from:ids[i],thread:route,packet});
      });
      await p.evaluate(async({ids,i,names})=>{
        const {inbox}=await import("/src/chat.svelte.ts");
        const {loadBrowserCore}=await import("/src/browser/browser-presence.ts");
        const {createChat}=await import("/src/browser/browser-chat.ts");
        const {fleetLibrary}=await import("/src/fleet-library.svelte.ts");
        const {notifications}=await import("/src/notifications.svelte.ts");
        await notifications.useDevice("test-"+ids[i]);
        window.alerts=notifications;
        window.store=fleetLibrary;
        window.peerInbox=inbox;
        const side=(key,name)=>({key,name,anchor:key,devices:[{key,label:name}],fleet:true});
        const others=ids.map((key,j)=>({key,j,id:"pair-"+[i,j].sort().join("-")})).filter(p=>p.j!==i);
        const lookup=window.demo.machineByAnyId.bind(window.demo);
        window.demo.machineByAnyId=id=>ids.includes(id)?{id,app:true,online:true,label:names[ids.indexOf(id)]}:lookup(id);
        window.demo.direct={...window.demo.direct,links:others.map(({key,j,id})=>({
          id,local:side(window.demo.localId,names[i]),remote:side(key,names[j])
        }))};
        await inbox.refresh();
        window.pair=createChat(await loadBrowserCore(),(peer,route,_channel,data)=>{
          void window.deliver(peer,typeof data==="function"?data("test"):data,route);return true;
        },e=>window.fail=String(e),()=>undefined);
        window.introduce=()=>window.pair.reconcile({me:ids[i],space:"test",name:"Test",device:"Test",inFleet:true,
          peers:Object.fromEntries(others.map(({key,id,j})=>[key,{thread:"fleet:"+id,online:true,name:names[j]}]))});
        window.traffic=[];
        inbox.catalog=(thread,device,value)=>{
          window.traffic.push(JSON.parse(value));
          return window.pair.action({action:"app_catalog",thread,device,value});
        };
      },{ids,i,names});
    }
    await Promise.all(pages.map(p=>p.evaluate(()=>window.introduce())));
    for (const p of pages) await pollUntil(()=>p.evaluate(()=>window.pair.action({action:"list"})),
      s=>s.securePeers.length===2,"encrypted fleet routes");
    const add=(p,id,name,visibility,tags,icon="game:lagoon")=>run(p,"create",{package:JSON.stringify({
      id,name,visibility,tags,icon,publisher:"Aviator",format:"ams.app/v1",version:"1.0.0",view:"page",
      page:{multiplayer:false,html:"<h1>Test flight</h1>"+"z".repeat(160000)}
    })});
    await add(host,"example.flight","Daybreak","public",["Games","Flying","games"]);
    await add(host,"example.crew","Crew Planner",undefined,["Planning","Flying"],"calendar:indigo");
    await add(host,"example.private","Secret notebook","private",["Secret"]);
    await studio.evaluate(async()=>{
      const {prepareFolder}=await import("/src/bundle-cache.ts");
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const bundle=await prepareFolder([{path:"index.html",file:new Blob(["<h1>Storyboard</h1>"])},
        {path:"scene.bin",file:new Blob(Array.from({length:18},()=>crypto.getRandomValues(new Uint8Array(60000))))}]);
      const app={format:"ams.app/v1",id:"example.board",name:"Storyboard",visibility:"public",tags:["Creative"],
        icon:"book:sunset",view:"page",page:{html:"",bundle,multiplayer:false}};
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
    });
    const catalog=(p,action,extra={})=>run(p,"catalog",{action,...extra});
    const alerts=p=>catalog(p,"alerts");
    const alertFor=async(p,event)=>pollUntil(async()=>(await alerts(p)).items.find(a=>a.event===event),Boolean,event+" alert");
    const cleared=(p,event)=>pollUntil(()=>alerts(p),s=>!s.items.some(a=>a.event===event),event+" cleared");
    assert.equal((await catalog(guest,"alerts",{mode:"off",...dry})).enabled,false);
    assert.equal((await alerts(guest)).enabled,true);
    const first=await catalog(guest,"browse");
    assert.deepEqual(first.map(f=>f.title),["Cloud Harbor","North Studio"]);
    assert.deepEqual(first[0].apps.map(a=>a.name),["Crew Planner","Daybreak"]);
    assert.deepEqual(first[0].apps[1].tags,["Games","Flying"]);
    assert.ok(!JSON.stringify(first).includes("Test flight"));
    const ownPreview=await catalog(host,"preview");
    assert.equal(ownPreview.own,true);
    assert.deepEqual(ownPreview.apps,first[0].apps.map(({availability,...item})=>item));
    assert.deepEqual(ownPreview.apps.map(a=>a.visibility),["requestable","public"]);
    assert.deepEqual((await catalog(guest,"preview")).apps,[]);
    await guest.evaluate(({thread,host})=>window.peerInbox.catalog(thread,host,JSON.stringify({
      type:"get",nonce:crypto.randomUUID(),id:"example.private",visibility:"public",version:"1.0.0"
    })),{thread:thread(0,1),host:ids[0]});
    await pollUntil(()=>host.evaluate(()=>traffic.some(m=>m.type==="unavailable")),Boolean,"an unavailable reply");
    assert.ok(!await host.evaluate(()=>traffic.some(m=>m.type==="offer"||m.type==="chunk"||JSON.stringify(m).includes("Secret"))));
    const open=p=>p.evaluate(()=>window.demo.showTask({page:"library"}));
    await open(host);
    const hostLibrary=host.getByRole("region",{name:"App Library"});
    const yours=hostLibrary.getByRole("button",{name:/Yours/}).filter({hasText:"1 public"});
    await yours.waitFor();
    if (process.env.AMS_FLEET_SHOT) await host.screenshot({path:process.env.AMS_FLEET_SHOT+"-own-card.png"});
    await yours.click();
    const ownPanel=hostLibrary.getByRole("region",{name:"Fleet apps"});
    await ownPanel.getByText("Yours",{exact:true}).waitFor();
    // The shared secondary tag Flying remains a filter, not a catch-all shelf.
    assert.deepEqual(await ownPanel.locator("h3, article strong").allTextContents(),["Games","Daybreak","Planning","Crew Planner"]);
    assert.equal(await ownPanel.getByText("Secret notebook").count(),0);
    for (const label of ["Request","Get"]) {
      await ownPanel.getByText(label,{exact:true}).waitFor();
      assert.equal(await ownPanel.getByRole("button",{name:label,exact:true}).count(),0);
    }
    if (process.env.AMS_FLEET_SHOT) await host.screenshot({path:process.env.AMS_FLEET_SHOT+"-own-preview.png"});
    await ownPanel.getByRole("button",{name:/Planning 1/}).click();
    assert.equal(await ownPanel.locator("article").count(),1);
    await ownPanel.getByRole("button",{name:/All fleets/}).click();
    await host.getByRole("button",{name:"Back",exact:true}).click();
    await open(guest);
    const panel=guest.getByRole("region",{name:"App Library"});
    const fleetCard=panel.getByRole("button",{name:/Cloud Harbor/});
    const back=guest.getByRole("button",{name:"Back",exact:true});
    const search=panel.getByRole("searchbox",{name:"Search App Library"});
    await fleetCard.waitFor();
    await panel.getByRole("button",{name:/Yours/}).filter({hasText:"No published apps"}).click();
    await panel.getByText(/Nothing listed yet/).waitFor();
    await back.click();
    if (process.env.AMS_FLEET_SHOT) await guest.screenshot({path:process.env.AMS_FLEET_SHOT+"-phone.png"});
    await search.fill("Flying");
    await fleetCard.click();
    await panel.getByRole("button",{name:/Flying 2/}).click();
    await panel.locator("article .identity").first().click();
    await panel.getByRole("region",{name:"App details"}).waitFor();
    await back.click();
    await panel.getByRole("button",{name:/Flying 2/}).waitFor();
    await back.click();
    await fleetCard.waitFor();
    assert.equal(await search.inputValue(),"Flying");
    await fleetCard.click();
    await guest.goBack();
    await fleetCard.waitFor();
    assert.equal(await search.inputValue(),"Flying");
    await back.click();
    await panel.waitFor({state:"hidden"});
    await open(guest);
    await fleetCard.click();
    await panel.getByRole("button",{name:/Flying 2/}).click();
    assert.equal(await panel.locator("article").count(),2);
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if (process.env.AMS_FLEET_SHOT) await guest.screenshot({path:process.env.AMS_FLEET_SHOT+"-detail.png"});
    await panel.getByRole("button",{name:"Request",exact:true}).click();
    const {requests:[request]}=await pollUntil(()=>catalog(host,"status"),s=>s.requests.length===1,"one approval");
    assert.equal(request.id,"example.crew");
    assert.ok(!await host.evaluate(()=>traffic.some(m=>m.type==="offer"||m.type==="chunk")));
    const prompt=await alertFor(host,"request");
    assert.equal(prompt.request,request.request);
    assert.match(prompt.body,/Sky Club wants Crew Planner/);
    assert.equal(await host.evaluate(token=>JSON.stringify(alerts.log).includes(token),prompt.request),false);
    await catalog(host,"read",{request:prompt.alert,...dry});
    assert.equal((await alertFor(host,"request")).read,false);
    await catalog(host,"read",{request:prompt.alert,yes:true});
    assert.equal((await alertFor(host,"request")).read,true);
    await host.getByRole("button",{name:/^Notifications/}).first().click();
    const bell=host.getByRole("region",{name:"Recent notifications"});
    await bell.getByRole("button",{name:"Decline"}).waitFor();
    if (process.env.AMS_FLEET_SHOT) await host.screenshot({path:process.env.AMS_FLEET_SHOT+"-bell.png"});
    await guest.bringToFront();
    await guest.evaluate(()=>Object.defineProperty(document,"hasFocus",{configurable:true,value:()=>true}));
    await bell.getByRole("button",{name:"Approve",exact:true}).click();
    await cleared(host,"request");
    await host.keyboard.press("Escape");
    const ready=async id=>pollUntil(async()=>(await catalog(guest,"status")).downloads.find(j=>j.id===id),
      job=>{
        assert.notEqual(job?.state,"Failed",job?.error);
        return job?.state==="Ready";
      },"verified "+id);
    const approved=await ready("example.crew");
    await guest.getByRole("region",{name:"App downloads"}).getByText(/Ready/).waitFor();
    assert.equal((await alerts(guest)).items.length,0,"no duplicate for a visible ready row");
    await assert.rejects(catalog(host,"approve",{request:request.request,yes:true}));
    const preview=await catalog(guest,"install",{request:approved.request,...dry});
    assert.equal(preview.record.source,"copy");
    assert.equal(preview.record.app.visibility,"requestable");
    assert.equal((await run(guest,"list")).length,0);
    await catalog(guest,"install",{request:approved.request,yes:true});
    await panel.getByRole("button",{name:"Get",exact:true}).click();
    await ready("example.flight");
    await panel.getByRole("region",{name:"App downloads"}).getByRole("button",{name:"Review",exact:true}).first().click();
    const reviewInstall=guest.getByRole("dialog",{name:"Install app",exact:true});
    const installButton=reviewInstall.getByRole("button",{name:"Install",exact:true});
    // Fail the first attempt, then hold the retry to check the button without a timing race.
    await guest.evaluate(()=>{
      const library=window.testLibrary, install=library.install;
      let retry=false;
      library.install=async function(...args) {
        if(!retry) {
          retry=true;
          throw Error("Test write interrupted");
        }
        this.install=install;
        await new Promise(resolve=>window.resumeInstall=resolve);
        return install.apply(this,args);
      };
    });
    await installButton.click();
    await reviewInstall.getByText(/Test write interrupted/).waitFor();
    assert.equal(await reviewInstall.getByRole("button",{name:"Open",exact:true}).count(),0);
    const primary=await installButton.elementHandle();
    await installButton.click();
    const busyInstall=reviewInstall.getByRole("button",{name:"Installing…"});
    await busyInstall.waitFor();
    assert.ok(await busyInstall.isDisabled());
    assert.ok(await busyInstall.locator('[data-activity="Installing"]').isVisible());
    const installingBox=await primary.boundingBox();
    if(process.env.AMS_INSTALL_SHOT) await guest.screenshot({path:process.env.AMS_INSTALL_SHOT+"-pending.png"});
    await guest.evaluate(()=>window.resumeInstall());
    await reviewInstall.getByRole("button",{name:"Open",exact:true}).waitFor();
    assert.equal((await primary.innerText()).trim(),"Open");
    const openBox=await primary.boundingBox();
    for(const axis of ["x","y"])
      assert.ok(Math.abs(installingBox[axis]-openBox[axis])<4, "Open should stay in place on "+axis);
    assert.equal(await guest.locator('iframe[title="Daybreak"]').count(),0);
    if(process.env.AMS_INSTALL_SHOT) await guest.screenshot({path:process.env.AMS_INSTALL_SHOT+"-ready.png"});
    await reviewInstall.getByRole("button",{name:"Done",exact:true}).click();
    const installedFlight=panel.locator("article").filter({hasText:"Daybreak"});
    await installedFlight.getByRole("button",{name:"Open",exact:true}).click();
    const flight=guest.frameLocator('iframe[title="Daybreak"]').locator("h1");
    await flight.evaluate(()=>localStorage.setItem("checkpoint","harbor"));
    await guest.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith("ams.page/v1:") &&
      localStorage[k].includes("checkpoint")));
    const before=(await run(guest,"inspect",{id:"example.flight"})).record;
    assert.equal((await catalog(studio,"browse")).some(f=>f.title==="Sky Club"),false);
    const ask={id:"example.crew",fleet:thread(0,2)};
    await host.evaluate(()=>window.alerts.set("previews",false));
    await catalog(studio,"request",{...ask,yes:true});
    const incoming=(await pollUntil(()=>catalog(host,"status"),s=>s.requests.length===1,"second request")).requests[0];
    const hidden=await alertFor(host,"request");
    assert.doesNotMatch(hidden.body,/North Studio|Crew Planner/);
    await host.getByRole("button",{name:/^Notifications/}).first().click();
    await bell.getByRole("button",{name:"Review",exact:true}).waitFor();
    assert.equal(await bell.getByRole("button",{name:"Approve"}).count(),0);
    await bell.getByRole("button",{name:"Review",exact:true}).click();
    await host.locator('[id^="library-alert-"]:focus').getByText(/North Studio wants Crew Planner/).waitFor();
    await host.getByRole("button",{name:/North Studio/}).waitFor();
    if (process.env.AMS_FLEET_SHOT) await host.screenshot({path:process.env.AMS_FLEET_SHOT+"-approval.png"});
    await catalog(host,"decline",{request:incoming.request,yes:true});
    await cleared(host,"request");
    await host.evaluate(()=>window.alerts.set("previews",true));
    await pollUntil(()=>catalog(studio,"status"),s=>s.downloads[0]?.state==="Declined","decline");
    const declined=await alertFor(studio,"declined");
    await catalog(studio,"dismiss",{request:declined.request,yes:true});
    await cleared(studio,"declined");
    const get={id:"example.board",fleet:thread(1,2)};
    await assert.rejects(catalog(guest,"request",{...get,yes:true}));
    await guest.evaluate(()=>{
      const send=peerInbox.catalog;
      peerInbox.catalog=(...args)=>{
        if (JSON.parse(args[2]).type!=="get") return send(...args);
        peerInbox.catalog=send;
        return false;
      };
    });
    const broken=await catalog(guest,"get",{...get,yes:true});
    assert.equal((await alertFor(guest,"failed")).request,broken.request);
    assert.equal((await catalog(guest,"retry",{request:broken.request,...dry})).state,"Failed");
    const again=await catalog(guest,"retry",{request:broken.request,yes:true});
    assert.notEqual(again.request,broken.request);
    await cleared(guest,"failed");
    const folder=await ready("example.board");
    const installAlert=await alertFor(guest,"ready");
    assert.equal(installAlert.request,folder.request);
    // Service worker activation routes by history ID and cannot perform an install.
    await guest.evaluate(id=>window.alerts.openById(Number(id)),installAlert.alert);
    await guest.locator('[id^="library-alert-"]:focus').getByText("Storyboard").waitFor();
    assert.equal((await run(guest,"list")).length,2);
    // Home owns the real encrypted download. Give the library its own JS heap
    // and storage, and substitute only the native window event transport.
    const popup=await device();
    const label="ams-app-library-"+"d".repeat(32);
    const parts=[];
    let damage=true;
    for(const [page,from,dest,to] of [[guest,"main",label,popup],[popup,label,"main",guest]]){
      await page.exposeFunction("sendLibraryEvent",async(target,event,payload)=>{
        assert.equal(target,dest);
        if(payload.action?.type==="review-part")parts.push(payload.action.offset);
        if(damage && typeof payload.value==="string") {
          damage=false;
          payload.value=(payload.value.startsWith("A")?"B":"A")+payload.value.slice(1);
        }
        if(payload.view)assert.doesNotMatch(JSON.stringify(payload.view),/"parts"|"archive"/);
        await to.evaluate(([event,payload])=>{void window.listeners[event]?.({payload});},[event,payload]);
      });
      await page.evaluate(async label=>{
        const {bindLibraryWindow}=await import("/src/library-window.svelte.ts");
        if(label!=="main")window.demo.appWindow="library";
        window.listeners={};
        window.stopLibrary=await bindLibraryWindow(window.testLibrary,{
          label,listen:async(event,fn)=>{
            window.listeners[event]=fn;
            return ()=>delete window.listeners[event];
          }
        },window.sendLibraryEvent);
      },from);
    }
    await open(popup);
    const review=popup.getByRole("region",{name:"App downloads"}).getByRole("button",{name:"Review",exact:true}).first();
    await review.click();
    await popup.getByRole("alert").filter({hasText:"checksum mismatch"}).waitFor();
    assert.equal((await run(popup,"storage")).used,0);
    parts.length=0;
    await review.click();
    const modal=popup.getByRole("dialog",{name:"Install app",exact:true});
    await modal.waitFor();
    assert.equal((await run(popup,"storage")).used,0);
    assert.ok(parts.length>1);
    await modal.getByRole("button",{name:"Close",exact:true}).click();
    assert.equal((await run(popup,"storage")).used,0);
    await review.click();
    await modal.waitFor();
    await modal.getByRole("button",{name:"Install",exact:true}).click();
    await modal.getByRole("button",{name:"Open",exact:true}).waitFor();
    const installed=await popup.evaluate(async id=>{
      const {openBundle}=await import("/src/bundle-cache.ts");
      const record=window.testLibrary.installed.find(r=>r.app.id===id);
      const content=await openBundle(record.app.page.bundle);
      return {version:record.app.version,hash:record.app.page.bundle.sha256,size:content.html.length};
    },get.id);
    assert.equal(installed.hash,(await run(studio,"inspect",{id:get.id})).record.app.page.bundle.sha256);
    assert.ok(installed.size>0);
    await cleared(guest,"ready"); // Installing in the popout dismisses the Home download.
    await popup.evaluate(()=>window.stopLibrary());
    await guest.evaluate(()=>window.stopLibrary());
    await popup.close();
    // The test profiles have separate stores. Download again for the CLI
    // install, and evict the draft before reviewing it on Home.
    const cooldown=()=>pollUntil(()=>studio.evaluate(()=>window.store.requested.size),
      size=>size===0,"publisher request cooldown");
    await cooldown();
    await catalog(guest,"get",{...get,yes:true});
    const evicted=await ready(get.id);
    await guest.evaluate(async()=>{
      const {prepareFolder}=await import("/src/bundle-cache.ts");
      for(let i=0;i<3;i++)
        await prepareFolder([{path:"index.html",file:new Blob(["<p>Draft "+i+"</p>"])}]);
    });
    await assert.rejects(catalog(guest,"install",{request:evicted.request,yes:true}),/downloaded package expired/);
    await cooldown();
    await catalog(guest,"retry",{request:evicted.request,yes:true});
    const redownload=await ready(get.id);
    assert.notEqual(redownload.request,evicted.request);
    await catalog(guest,"install",{request:redownload.request,yes:true});
    await cleared(guest,"ready");
    await run(guest,"launch",{id:"example.flight"});
    await catalog(guest,"alerts",{mode:"off",yes:true});
    assert.equal((await alerts(guest)).enabled,false);
    await catalog(guest,"alerts",{mode:"on",yes:true});
    assert.ok((await run(guest,"storage")).used>=60000);
    assert.equal((await catalog(host,"browse")).some(f=>f.title==="Sky Club"),false);
    // Publish directly to the original archive. No new invitations are sent.
    const revise=async (p,id,version,html)=>{
      const {record}=await run(p,"inspect",{id});
      await run(p,"edit",{id,package:JSON.stringify({...record.app,version,page:{...record.app.page,html}})});
    };
    await revise(host,"example.flight","1.10.0","<h1>New flight</h1>");
    await revise(host,"example.crew","1.1.0","<h1>New plan</h1>");
    await add(studio,"example.flight","Another Daybreak","public",["Flying"]);
    await revise(studio,"example.flight","9.0.0","<h1>Wrong publisher</h1>");
    await guest.evaluate(()=>{window.store.checkAfter=0;});
    const grouped=await alertFor(guest,"updates");
    assert.equal(grouped.title,"2 app updates available");
    assert.equal((await alerts(guest)).updates,2);
    const changes=await catalog(guest,"updates");
    assert.equal((await alertFor(guest,"updates")).alert,grouped.alert);
    assert.deepEqual(changes.map(f=>f.title),["Cloud Harbor"]);
    // A second replica in the same fleet must not mask a pinned sender.
    // Compare local edits against the last publisher version, even if an
    // editor has given the local copy a much higher version number.
    const selection=await guest.evaluate(async()=>{
      const {combineListings}=await import("/src/app-catalog.ts");
      const copy=window.testLibrary.installed.find(r=>r.app.id==="example.flight");
      const edited={...copy,customizedFrom:copy.app.version,app:{...copy.app,version:"8.0.0"}};
      const results=window.store.fleets.map(f=>f.apps.find(a=>a.item.id===copy.app.id))
        .map(a=>({thread:"one",title:"One",device:a.device,items:[a.item]}));
      const choose=r=>combineListings(results,[r])[0].apps[0].availability;
      const forward=choose(edited);
      results.reverse();
      return [forward,choose(edited),choose({...copy,receivedFrom:undefined}),choose({...copy,source:"own"})];
    });
    const edit={state:"update",from:"8.0.0",replacesEdits:true};
    assert.deepEqual(selection,[edit,edit,{state:"conflict"},{state:"conflict"}]);
    assert.deepEqual(changes[0].apps.map(a=>[a.name,a.availability.from,a.version]),[
      ["Crew Planner","1.0.0","1.1.0"],["Daybreak","1.0.0","1.10.0"]]);
    await assert.rejects(catalog(guest,"get",{id:"example.flight",fleet:thread(1,2),yes:true}),/No compatible update/);
    await guest.evaluate(id=>window.alerts.openById(Number(id)),grouped.alert);
    const updates=panel.getByRole("region",{name:"Available updates"});
    await guest.locator("#library-alert-updates:focus").waitFor();
    await updates.getByRole("button",{name:"Request update"}).waitFor();
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if (process.env.AMS_FLEET_SHOT) {
      await guest.waitForFunction(()=>window.demo.toasts.length===0);
      await guest.screenshot({path:process.env.AMS_FLEET_SHOT+"-updates.png"});
    }
    await updates.getByRole("button",{name:"Update",exact:true}).click();
    const revised=await ready("example.flight");
    await updates.getByRole("button",{name:"Review"}).waitFor();
    assert.equal(await panel.getByRole("button",{name:"Review",exact:true}).count(),1);
    const plan=await catalog(guest,"install",{request:revised.request,...dry});
    assert.deepEqual(plan.update,{from:"1.0.0",to:"1.10.0",replacesEdits:false,senderVerified:true});
    assert.equal((await run(guest,"inspect",{id:"example.flight"})).record.app.version,"1.0.0");
    await updates.getByRole("button",{name:"Review"}).click();
    const reviewUpdate=guest.getByRole("dialog",{name:"Update app",exact:true});
    await reviewUpdate.getByRole("button",{name:"Update",exact:true}).click();
    await reviewUpdate.getByText(/Updated · v1.10.0/).waitFor();
    assert.equal(await guest.locator('iframe[title="Daybreak"]').count(),0);
    if(process.env.AMS_INSTALL_SHOT) await guest.screenshot({path:process.env.AMS_INSTALL_SHOT+"-update.png"});
    await reviewUpdate.getByRole("button",{name:"Open",exact:true}).click();
    await guest.frameLocator('iframe[title="Daybreak"]').getByText("New flight").waitFor();
    assert.equal(await flight.evaluate(()=>localStorage.getItem("checkpoint")),"harbor");
    const after=(await run(guest,"inspect",{id:"example.flight"})).record;
    assert.equal(after.instance,before.instance);
    assert.equal(after.app.version,"1.10.0");
    const remaining=await alertFor(guest,"updates");
    assert.equal(remaining.alert,grouped.alert);
    assert.equal(remaining.read,true);
    assert.equal(remaining.title,"App update available");
    await open(guest);
    await updates.getByRole("button",{name:"Request update"}).click();
    const pending=(await pollUntil(()=>catalog(host,"status"),s=>s.requests.length===1,"new approval")).requests[0];
    assert.equal(pending.version,"1.1.0");
    await catalog(host,"approve",{request:pending.request,yes:true});
    const upgrade=await ready("example.crew");
    await catalog(guest,"install",{request:upgrade.request,yes:true});
    assert.deepEqual(await catalog(guest,"updates"),[]);
    await cleared(guest,"updates");
    assert.equal((await alerts(guest)).updates,0);
    await updates.waitFor({state:"detached"});
    assert.equal((await run(guest,"list")).length,3);
    await assert.rejects(run(guest,"make-mine",{id:"example.crew",visibility:"public",yes:true}),/public, independent/);
    await panel.getByRole("button",{name:"Manage Daybreak",exact:true}).click();
    await panel.getByRole("button",{name:"Make my own"}).click();
    const make=guest.getByRole("dialog",{name:"Make my own"});
    assert.equal(await make.getByLabel("Requestable",{exact:true}).isChecked(),true);
    const mainWindow=make.getByRole("checkbox",{name:/Use the main window/});
    assert.equal(await mainWindow.isChecked(),false);
    await mainWindow.check();
    await make.getByLabel("App name").fill("Night Flight");
    await make.getByLabel("Created by").fill("Sky Club");
    await make.getByLabel("Tags",{exact:true}).fill("Flight, Night");
    await make.getByLabel("Public",{exact:true}).check();
    await make.getByRole("button",{name:"Choose app icon"}).click();
    await make.getByRole("button",{name:"Color indigo"}).click();
    await make.getByRole("button",{name:"Done",exact:true}).click();
    assert.ok(await make.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if (process.env.AMS_FLEET_SHOT) await guest.screenshot({path:process.env.AMS_FLEET_SHOT+"-mine.png"});
    await make.getByRole("button",{name:"Create my app"}).click();
    await make.waitFor({state:"detached"});
    const mineId=(await run(guest,"list")).find(r=>r.name==="Night Flight").id;
    const mine=(await run(guest,"inspect",{id:mineId})).record;
    assert.equal(mine.source,"own");
    assert.equal(mine.receivedFrom,undefined);
    assert.notEqual(mine.app.id,after.app.id);
    assert.notEqual(mine.instance,after.instance);
    assert.equal(mine.app.version,"1.0.0");
    assert.equal(mine.app.publisher,"Sky Club");
    assert.equal(mine.app.desktop,"main-if-open");
    assert.equal(mine.app.icon,"game:indigo");
    assert.deepEqual(mine.app.tags,["Flight","Night"]);
    assert.deepEqual(mine.app.basedOn,{id:"example.flight",name:"Daybreak",publisher:"Aviator",version:"1.10.0"});
    assert.ok(!JSON.stringify(await run(guest,"export",{id:mineId})).includes(ids[0]));
    await run(guest,"launch",{id:mineId});
    const night=guest.frameLocator('iframe[title="Night Flight"]').locator("h1");
    assert.equal(await night.evaluate(()=>localStorage.getItem("checkpoint")),null);
    await open(guest);
    await run(guest,"launch",{id:"example.flight"});
    assert.equal(await flight.evaluate(()=>localStorage.getItem("checkpoint")),"harbor");
    await open(guest);
    const personal={id:"example.board",name:"My boards",tags:"Art,Scenes",icon:"game:lagoon"};
    assert.equal((await run(guest,"make-mine",{...personal,...dry})).record.app.visibility,"requestable");
    personal.visibility="private";
    assert.equal((await run(guest,"make-mine",{...personal,...dry})).installed,false);
    assert.equal((await run(guest,"list")).length,4);
    const boards=(await run(guest,"make-mine",{...personal,yes:true})).record;
    assert.equal(boards.app.visibility,"private");
    assert.equal(boards.app.desktop,"window");
    assert.equal(boards.app.page.bundle.sha256,(await run(guest,"inspect",{id:"example.board"})).record.app.page.bundle.sha256);
    assert.equal((await run(guest,"cache",{id:boards.app.id})).cached,true);
    const published=(await catalog(host,"browse")).find(f=>f.title==="Sky Club");
    assert.deepEqual(published.apps.map(a=>a.id),[mineId]);
    assert.deepEqual((await catalog(guest,"preview")).apps.map(a=>a.id),[mineId]);
    async function takeVersion(version) {
      const download=await catalog(host,"get",{fleet:published.fleet,id:mineId,yes:true});
      await pollUntil(()=>catalog(host,"status"),s=>s.downloads.some(j=>j.request===download.request && j.state==="Ready"),"new app "+version);
      const received=(await catalog(host,"install",{request:download.request,yes:true})).record;
      assert.equal(received.app.version,version);
      assert.equal(received.receivedFrom,ids[1]);
      assert.equal(received.originalSender,undefined);
      return received;
    }
    const installedMine=await takeVersion("1.0.0");
    await revise(host,"example.flight","1.11.0","<h1>Another sunrise</h1>");
    const incomingChanges=await catalog(guest,"updates");
    assert.deepEqual(incomingChanges.flatMap(f=>f.apps.map(a=>a.id)),["example.flight"]);
    const independent=await run(guest,"inspect",{id:mineId});
    assert.equal(independent.newerOriginal,"1.11.0");
    assert.equal(independent.record.app.version,"1.0.0");
    await panel.getByText("Daybreak v1.11.0 is available separately").waitFor();
    await panel.getByRole("button",{name:"Manage Night Flight",exact:true}).click();
    await panel.getByRole("button",{name:"Edit app",exact:true}).click();
    const editor=guest.getByRole("dialog",{name:"Edit app"});
    assert.equal(await editor.getByLabel("New version").inputValue(),"1.0.1");
    await editor.getByRole("button",{name:"Next",exact:true}).click();
    await editor.getByLabel("Page source").fill("<h1>Night sky</h1>");
    await editor.getByRole("button",{name:"Go to Review"}).click();
    await editor.getByRole("button",{name:"Save changes",exact:true}).click();
    await editor.waitFor({state:"hidden"});
    assert.equal((await run(guest,"inspect",{id:mineId})).newerOriginal,"1.11.0");
    assert.deepEqual((await catalog(host,"updates")).flatMap(f=>f.apps.map(a=>a.id)),[mineId]);
    const newNight=await takeVersion("1.0.1");
    assert.equal(newNight.instance,installedMine.instance);
    assert.equal(newNight.app.page.html,"<h1>Night sky</h1>");
    assert.deepEqual(newNight.app.basedOn,mine.app.basedOn);
    assert.equal((await run(host,"inspect",{id:"example.flight"})).record.app.version,"1.11.0");
    // A matching ID from another fleet is neither an automatic update nor a dead end.
    // Try both storage choices, including going back to an older, different source.
    await guest.bringToFront();
    const changeSource = guest.getByRole("dialog",{name:"Switch app source"});
    const currentFlight = () => guest.evaluate(async()=>{
      const lib=window.testLibrary;
      const record=lib.installed.find(r=>r.app.id==="example.flight");
      const device=window.demo.localId;
      const storage=lib.progress(record,lib.securityScope,device);
      const files=await lib.data(record,lib.securityScope,device).request({action:"list"});
      return {instance:record.instance,source:record.receivedFrom,save:storage.read(),files:files.map(f=>f.path)};
    });
    await guest.evaluate(async()=>{
      const lib=window.testLibrary, device=window.demo.localId;
      const record=lib.installed.find(r=>r.app.id==="example.flight");
      lib.progress(record,lib.securityScope,device).write(JSON.stringify([["checkpoint","island"]]));
      await lib.data(record,lib.securityScope,device).request({action:"write",path:"world.txt",data:new Blob(["island"])});
    });
    const initialFlight=await currentFlight();
    assert.equal(initialFlight.save,'[["checkpoint","island"]]');
    assert.deepEqual(initialFlight.files,["world.txt"]);
    await panel.getByRole("button",{name:/North Studio/}).click();
    const otherFlight=panel.locator("article").filter({hasText:"Another Daybreak"});
    await otherFlight.getByRole("button",{name:"Switch",exact:true}).waitFor();
    await guest.evaluate(device=>{
      const send=window.peerInbox.catalog;
      window.peerInbox.catalog=(thread,peer,value)=>{
        if(peer!==device || JSON.parse(value).type!=="list")return send(thread,peer,value);
        return new Promise(resolve=>window.resumeScan=()=>{
          window.peerInbox.catalog=send;
          resolve(send(thread,peer,value));
        });
      };
      window.store.scan();
    },ids[2]);
    await otherFlight.getByText("Checking…",{exact:true}).waitFor();
    await guest.evaluate(()=>window.resumeScan());
    await otherFlight.getByRole("button",{name:"Switch",exact:true}).waitFor();
    await guest.evaluate(async()=>{
      const {startActivity}=await import("/src/app-activity.ts");
      const {memberKey}=await import("/src/app-layout.ts");
      window.installing=startActivity(memberKey(window.testLibrary.installed.find(r=>r.app.id==="example.flight")),"Updating");
    });
    await otherFlight.locator('[data-activity="Updating"]').waitFor();
    if(process.env.AMS_FLEET_SHOT) await guest.screenshot({path:process.env.AMS_FLEET_SHOT+"-busy.png"});
    assert.equal(await otherFlight.getByRole("button",{name:"Switch"}).count(),0);
    await guest.evaluate(()=>window.installing.end());
    await otherFlight.getByRole("button",{name:"Switch",exact:true}).click();
    await changeSource.getByText(/North Studio · v9.0.0/).waitFor();
    await changeSource.getByText(/Cloud Harbor · v1.10.0/).waitFor();
    assert.ok(await changeSource.getByRole("radio",{name:/Keep data/}).isChecked());
    assert.ok(await changeSource.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.AMS_FLEET_SHOT) await guest.screenshot({path:process.env.AMS_FLEET_SHOT+"-switch.png"});
    await changeSource.getByRole("button",{name:"Cancel",exact:true}).click();
    assert.deepEqual(await currentFlight(),initialFlight);
    const pendingSwitch=(await catalog(guest,"status")).downloads.find(j=>j.id==="example.flight" && j.state==="Ready");
    await assert.rejects(catalog(guest,"install",{request:pendingSwitch.request,yes:true}),/Keep data or Clear data/);
    await otherFlight.getByRole("button",{name:"Review",exact:true}).click();
    await changeSource.getByRole("button",{name:"Switch & keep"}).click();
    await changeSource.getByRole("button",{name:"Done"}).click();
    assert.deepEqual(await currentFlight(),{...initialFlight,source:ids[2]});
    await otherFlight.getByRole("button",{name:"Open",exact:true}).waitFor();
    await panel.getByRole("button",{name:/All fleets/}).click();
    await fleetCard.click();
    await installedFlight.getByRole("button",{name:"Switch",exact:true}).click();
    await changeSource.getByRole("radio",{name:/Clear data/}).check();
    await changeSource.getByRole("button",{name:"Clear & switch"}).click();
    await changeSource.getByRole("button",{name:"Done"}).click();
    const fresh=await currentFlight();
    assert.notEqual(fresh.instance,initialFlight.instance);
    assert.deepEqual(fresh,{instance:fresh.instance,source:ids[0],save:"[]",files:[]});
    await installedFlight.getByRole("button",{name:"Open",exact:true}).waitFor();
    await guest.evaluate(()=>{window.demo.direct={...window.demo.direct,links:[]};});
    assert.equal(await guest.evaluate(()=>window.store.fleets.length),0);
    // Only the host remembers the old solo connection. Both devices now
    // advertise their own signed fleet identities on the same mesh.
    const routes=await Promise.all([host,guest].map((p,i)=>p.evaluate(async({ids,names,i})=>{
      const {loadBrowserCore}=await import("/src/browser/browser-presence.ts");
      const {meshChat}=await import("/src/browser/browser-visible.ts");
      const core=await loadBrowserCore();
      const me=ids[i],peer=ids[1-i];
      const proof=id=>JSON.parse(core.browser_chat_proof(id,"fleet-"+id));
      const book={me,space:"test",name:"Test",device:"Test",inFleet:true,mesh_id:proof(me).key,
        peers:i===0?{[peer]:{thread:"fleet:pair-0-1",online:false,name:"Old solo link"}}:{}};
      meshChat(core).update(book,[{config:{mesh:"test"},session:{},peers:[
        {id:peer,name:names[1-i],presence:{node:peer,chat_fleet:proof(peer)}}
      ]}]);
      window.pair.reconcile(book);
      return book.peers[peer].thread;
    },{ids,names,i})));
    assert.match(routes[0],/^fleet:mesh:/);
    assert.equal(routes[0],routes[1]);
    for(const p of [host,guest]){
      const snapshot=await pollUntil(()=>p.evaluate(()=>window.pair.action({action:"list"})),
        s=>s.visible.length===1,"verified mesh route");
      await p.evaluate(visible=>{window.peerInbox.visible=visible;},snapshot.visible);
    }
    const recovered=(await catalog(guest,"browse")).find(f=>f.fleet===routes[0]);
    assert.deepEqual(recovered.apps.map(a=>a.id),["example.crew","example.flight"]);
    assert.deepEqual((await catalog(host,"browse")).find(f=>f.fleet===routes[0]).apps.map(a=>a.id),[mineId]);
    assert.deepEqual(await host.evaluate(async key=>{
      const {privateAudience}=await import("/src/app-sharing.ts");
      return privateAudience(window.peerInbox.threads.find(t=>t.key===key));
    },routes[0]),{from:await host.evaluate(()=>window.peerInbox.me),to:ids[1]});
    // Blocking the saved contact must also suppress the alternate route.
    for(const value of ["1","0"]) {
      await host.evaluate(({thread,value})=>window.pair.action({action:"change",kind:"block",thread,value}),
        {thread:thread(0,1),value});
      await pollUntil(()=>host.evaluate(()=>window.pair.action({action:"list"})),
        s=>s.visible.length===(value==="1"?0:1),"honor saved contact block");
    }
    await Promise.all(pages.map(p=>p.close()));
  });
  const a=await device();
  await t.test("Home follows real installs, updates, failures and popout activity without saving temporary icons",async()=>{
    const p=await device();
    await p.setViewportSize({width:1280,height:900});
    const id="test.home-progress";
    const game={format:"ams.app/v1",id,name:"Card Table",icon:"game:lagoon",version:"1.0.0",
      visibility:"public",view:"page",desktop:"main-if-open",page:{html:"<p>Deal</p>",multiplayer:false}};
    const tile=p.locator('.pages button[aria-label="Card Table"]');
    // Stop only the write. Exercise the real command validation, plan, UI, and cleanup.
    const hold=(op,args)=>p.evaluate(([op,args])=>{
      const library=window.testLibrary, commit=library.commit;
      library.commit=async function(...edits) {
        library.commit=commit;
        if (!await new Promise(resolve=>window.releaseWrite=resolve)) throw Error("Test cancelled");
        return commit.apply(this,edits);
      };
      window.result=window.run(op,args).then(()=>"ok",e=>e.message);
    },[op,args]);
    const finish=ok=>p.evaluate(ok=>{window.releaseWrite(ok);return window.result;},ok);
    const file={package:JSON.stringify(game)};
    await run(p,"create",{...file,...dry});
    assert.equal(await tile.count(),0);
    await hold("create",file);
    await tile.locator('[data-activity="Installing"]').waitFor();
    assert.ok(await tile.isDisabled());
    assert.equal(await tile.getAttribute("data-app"),null);
    assert.equal(await finish(false),"Test cancelled");
    await tile.waitFor({state:"detached"});
    await hold("create",file);
    await tile.locator('[data-activity="Installing"]').waitFor();
    assert.equal(await finish(true),"ok");
    await tile.locator("[data-activity]").waitFor({state:"detached"});
    assert.ok(await tile.isEnabled());
    const key=await tile.getAttribute("data-app");
    const [popout]=await Promise.all([p.waitForEvent("popup"),p.evaluate(()=>{window.open(location.href);})]);
    await popout.locator('.pages button[aria-label="Card Table"]').waitFor();
    await popout.evaluate(async key=>{
      const {startActivity}=await import("/src/app-activity.ts");
      window.download=startActivity(key,"Downloading");
      window.download.update("Downloading",5,8);
    },key);
    const partial='[data-activity="Downloading"][data-percent="62"]';
    await tile.locator(partial).waitFor();
    await p.setViewportSize({width:390,height:844});
    await tile.getByText("62%",{exact:true}).waitFor();
    await p.setViewportSize({width:1280,height:900});
    await tile.getByText("Card Table",{exact:true}).waitFor();
    await hold("edit",{id,package:JSON.stringify({...game,version:"1.1.0"})});
    await tile.locator('[data-activity="Updating"]').waitFor();
    assert.equal(await finish(false),"Test cancelled");
    await tile.locator(partial).waitFor();
    assert.equal(await tile.getAttribute("data-app"),key);
    await p.evaluate(key=>window.testLibrary.saveGroup(undefined,"Games",[key,"devices"]),key);
    const folder=p.locator('.pages button[aria-label="Games group"]');
    await folder.locator(".group-progress").locator(partial).waitFor();
    await folder.locator(".mini-art").locator(partial).waitFor();
    await folder.click();
    const member=p.locator(".inside .tile").filter({hasText:"Card Table"});
    await member.locator(partial).waitFor();
    await member.getByText("Downloading 62%",{exact:true}).waitFor();
    assert.equal(await p.locator(".inside .tile").filter({hasText:"Devices"}).locator("[data-activity]").count(),0);
    await popout.evaluate(()=>window.download.update("Downloading",7,8));
    await member.locator('[data-activity="Downloading"][data-percent="87"]').waitFor();
    await popout.evaluate(()=>window.download.update("Downloading",5,8));
    await member.locator(partial).waitFor();
    await p.keyboard.press("Escape");
    await p.evaluate(key=>window.testLibrary.pin(0,key),key);
    await p.locator(".dock").locator(partial).waitFor();
    assert.equal(await p.locator(".pages [data-activity]").count(),0);
    await popout.close();
    await p.locator(".dock [data-activity]").waitFor({state:"detached"});
    await hold("remove",{id,yes:true});
    await p.locator('.dock [data-activity="Removing"]').waitFor();
    assert.equal(await finish(true),"ok");
    await p.locator("[data-activity]").waitFor({state:"detached"});
    await p.close();
  });
  async function pairedHomes(pc,phone,onPacket=()=>{}) {
    // Real app transports and separate IndexedDBs. Only replace the peer link.
    for (const [name,peer,p,target] of [["desk","phone",pc,phone],["phone","desk",phone,pc]]) {
      await p.exposeFunction("relay",async(channel,message)=>{
        onPacket(message);
        if (!target.isClosed()) await target.evaluate(([from,channel,message])=>
          window.transport.receive(from,channel,message),[name,channel,message]);
      });
      await p.evaluate(async([name,peer])=>{
        const {createBrowserApps}=await import("/src/browser/browser-apps.ts");
        const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
        window.transport=createBrowserApps(name,(target,channel,message)=>{
          if (target!==peer) throw Error("Unexpected peer");
          void window.relay(channel,message);
          return true;
        });
        window.transport.reconcile("progress",[]);
        registerBrowserBackend(window.transport.commands);
        window.demo.localId=name;
        window.demo.ownedFleet={...window.demo.ownedFleet,network_id:"progress"};
        window.progress=()=>window.testLibrary.progress(window.testLibrary.installed[0],"progress",name).status();
      },[name,peer]);
      await p.waitForFunction(()=>window.testLibrary.securityScope==="progress" && window.testLibrary.ready);
    }
    await pc.evaluate(()=>window.transport.reconcile("progress",["phone"]));
    await phone.evaluate(()=>window.transport.reconcile("progress",["desk"]));
  }
  await t.test("Fleet permission answers close the app prompt, bell and App Library on separate profiles",async()=>{
    const pc=await device(),phone=await device(true),packets=[];
    await pairedHomes(pc,phone,msg=>{if(msg.packet?.appPermission===1)packets.push(msg.packet)});
    for (const page of [pc,phone]) await page.evaluate(async()=>{
      const {notifications}=await import("/src/notifications.svelte.ts");
      const {appPermissions}=await import("/src/app-permissions.svelte.ts");
      await notifications.useDevice("test-"+window.demo.localId);
      window.alerts=notifications;
      window.permissionsDesk=appPermissions;
      const lookup=window.demo.machineByAnyId.bind(window.demo);
      window.demo.machineByAnyId=id=>["desk","phone"].includes(id)?{id,online:true}:lookup(id);
      window.demo.ownedFleet={...window.demo.ownedFleet,members:[
        {device:"desk",label:"Studio PC",role:"owner"},{device:"phone",label:"Phone",role:"member"}]};
    });
    // Hold the OS delivery promise across the actual answer. No system
    // notifications or permissions are used by this fixture.
    await phone.evaluate(()=>{
      Object.defineProperty(window,"Notification",{value:class {static permission="granted"}});
      navigator.serviceWorker.register=async()=>({
        active:true,
        showNotification:async(title,options)=>{
          await new Promise(resolve=>window.finishBanner=resolve);
          window.banner={...options,title,close:()=>{window.bannerClosed=true;}};
        },
        getNotifications:async()=>window.banner?[window.banner]:[],
      });
      window.alerts.prefs.enabled=true;
    });
    const id="test.fleetpermission";
    await pc.evaluate(async id=>{
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const html=`<button>Check</button><button id="listen">Listen</button><output></output><script>
        ams.agent.register({view:()=>true});
        document.querySelector("#listen").onclick=()=>ams.media.open("microphone",{
          onFrame:()=>document.querySelector("output").textContent="Receiving audio"
        });
        document.querySelector("button").onclick=async()=>{
          try {await ams.feeds.read("weather",{latitude:47.61,longitude:-122.33},{prompt:true});}
          catch(e){document.querySelector("output").textContent=e.message;}
        };
      </script>`;
      const app={format:"ams.app/v1",id,version:"1.0.0",name:"Forecast",visibility:"requestable",
        view:"page",desktop:"main-if-open",page:{html,multiplayer:false}};
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
    },id);
    await run(pc,"launch",{id});
    const frame=pc.frameLocator('iframe[title="Forecast"]');
    await frame.getByText("Check",{exact:true}).click();
    const prompt=pc.getByRole("dialog",{name:/Allow Forecast/});
    await prompt.waitFor();
    const pending=()=>phone.waitForFunction(()=>window.alerts.log.recent.some(r=>r.appEvent==="permission"));
    const cleared=()=>phone.waitForFunction(()=>!window.permissionsDesk.requests.length &&
      !window.alerts.log.recent.some(r=>r.appEvent==="permission") && !window.alerts.log.unread);
    await pending();
    await phone.waitForFunction(()=>window.finishBanner);
    await phone.getByRole("button",{name:/^Notifications/}).first().click();
    const card=phone.getByRole("article",{name:"Permission for Forecast on Studio PC"});
    await card.waitFor();
    assert.ok(await card.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.AMS_PERMISSION_SHOT)await phone.screenshot({path:process.env.AMS_PERMISSION_SHOT});
    await card.getByRole("button",{name:"Keep off"}).click();
    await prompt.waitFor({state:"detached"});
    await frame.getByText(/Feed off/).waitFor();
    await cleared();
    await phone.evaluate(()=>{window.alerts.prefs.enabled=false;window.finishBanner()});
    await phone.waitForFunction(()=>window.bannerClosed);
    assert.equal(await card.count(),0);
    assert.equal(await phone.evaluate(()=>Object.keys(localStorage).some(k=>k.startsWith("ams.feeds.v1/"))),false);
    assert.ok(packets.some(p=>p.type==="answer" && p.choice==="block"));
    assert.doesNotMatch(JSON.stringify(packets),/latitude|longitude|47\.61|122\.33/);
    await phone.keyboard.press("Escape");
    await pc.evaluate(()=>{
      for (const key of Object.keys(localStorage)) if (key.startsWith("ams.feeds.v1/")) localStorage.removeItem(key);
    });
    await frame.getByText("Check",{exact:true}).click();
    await prompt.waitFor();
    await pending();
    await phone.evaluate(()=>window.alerts.openById(window.alerts.log.recent.find(r=>r.appEvent==="permission").id));
    await card.waitFor();
    await prompt.getByRole("button",{name:"Keep off"}).click();
    await cleared();
    await card.waitFor({state:"detached"});
    // The same cards resolve the original capability on the requesting PC.
    const save=frame.locator("body").evaluate(async()=>{
      try{return await ams.storage.saveDocument("note","Private report.txt","hidden contents");}
      catch(e){return String(e);}
    });
    await pc.getByRole("dialog",{name:"Save to Fleetfiles"}).waitFor();
    await card.getByRole("button",{name:"Block"}).click();
    assert.match(await save,/blocked/);
    await cleared();
    assert.doesNotMatch(JSON.stringify(packets),/Private report|hidden contents/);

    await syntheticGameAudio(pc);
    await frame.getByText("Listen",{exact:true}).press("Enter");
    await card.getByText("Allow live microphone access?").waitFor();
    assert.equal(await pc.evaluate(()=>window.captures.length),0);
    await card.getByRole("button",{name:"Allow once"}).click();
    await frame.getByText("Receiving audio",{exact:true}).waitFor();
    await pc.getByRole("button",{name:"Stop microphone"}).click();
    await cleared();
    await pc.evaluate(async id=>{
      const {agentScope}=await import("/src/app-media.ts");
      const {saveAgentAccess}=await import("/src/app-session.ts");
      const record=window.testLibrary.installed.find(r=>r.app.id===id);
      saveAgentAccess(agentScope(record,"progress","desk"),{mode:"ask"});
    },id);
    const live=(action,session)=>run(pc,"live",{id,action,session});
    const pendingAgent=await live("connect");
    assert.equal(pendingAgent.state,"pending");
    await card.getByRole("button",{name:"Allow connection"}).click();
    await pc.getByRole("complementary",{name:"Live agent"}).waitFor();
    assert.equal((await live("status")).state,"active");
    await cleared();
    await live("stop",pendingAgent.session);
    assert.equal((await live("connect")).state,"pending");
    await card.getByRole("button",{name:"Deny"}).click();
    await cleared();
    assert.equal((await live("status")).state,"off");
    assert.equal(await phone.evaluate(()=>Object.keys(localStorage).some(key=>/^ams\.app-(agent|media|documents)\./.test(key))),false);
    const role=role=>phone.evaluate(role=>{
      const roster=window.demo.ownedFleet;
      window.demo.ownedFleet={...roster,members:roster.members.map(m=>m.device==="phone"?{...m,role}:m)};
    },role);
    assert.equal((await live("connect")).state,"pending");
    await card.waitFor();
    await role("limited");
    await card.waitFor({state:"detached"});
    await cleared();
    assert.equal((await live("status")).state,"pending");
    await role("controller");
    await card.waitFor();
    // A settings change revokes this invitation even with the remote card open.
    await pc.evaluate(async id=>{
      const {agentScope}=await import("/src/app-media.ts");
      const {saveAgentAccess}=await import("/src/app-session.ts");
      const record=window.testLibrary.installed.find(r=>r.app.id===id);
      saveAgentAccess(agentScope(record,"progress","desk"),{mode:"deny"});
    },id);
    await cleared();
    await card.waitFor({state:"detached"});
    assert.equal((await live("status")).state,"off");
    // A copy request from another fleet must still go out over the original
    // computer's authenticated Chat route. Only that computer has its nonce.
    await pc.evaluate(async id=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      const {visibleRoutes}=await import("/src/fleet-library.svelte.ts");
      const key="b".repeat(51)+"a";
      const side=(key,name)=>({key,name,anchor:key,devices:[{key,label:name}],fleet:true});
      const lookup=window.demo.machineByAnyId.bind(window.demo);
      window.demo.machineByAnyId=id=>id===key?{id,online:true,label:"Neighbor"}:lookup(id);
      window.demo.direct={...window.demo.direct,links:[{id:"demo-link",
        local:side(window.demo.localId,"Studio"),remote:side(key,"Neighbor")}]};
      await inbox.refresh();
      const route=visibleRoutes().find(r=>r.device===key);
      if(!route)throw Error("Test fleet unavailable");
      window.responses=[];
      inbox.catalog=async(thread,device,packet)=>{
        if(device!==key || thread!==route.thread)throw Error("Wrong route");
        window.responses.push(JSON.parse(packet).type);
        return true;
      };
      const data=JSON.stringify({type:"get",nonce:crypto.randomUUID(),id,version:"1.0.0",visibility:"requestable"});
      window.dispatchEvent(new CustomEvent("allmystuff://chat-library",{detail:{...route,data}}));
    },id);
    await pc.waitForFunction(()=>window.alerts.log.recent.some(r=>r.appEvent==="request"));
    await card.getByRole("button",{name:"Approve copy"}).click();
    await pc.waitForFunction(()=>window.responses.includes("offer") && !window.alerts.log.recent.some(r=>r.appEvent==="request"));
    assert.deepEqual(await pc.evaluate(()=>window.responses),["pending","offer"]);
    assert.doesNotMatch(JSON.stringify(packets),/nonce|demo-link/);
    await cleared();
    await card.waitFor({state:"detached"});
    await pc.close();await phone.close();
  });
  await t.test("An app folder travels before its package, and open copies can co-edit",async()=>{
    const pc=await device(),phone=await device(true);
    const id="test.coedit";
    const html=`<style>body{text-align:center}</style><output id="status"></output><p id="incoming"></p>
      <form><input aria-label="Edit" required minlength="2" value="Edit"><button>Send</button></form><script>
      ams.on("checkpoint",()=>ams.storage.write("checkpoint.txt","saved"));
      ams.on("coedit",e=>{
        const status=document.querySelector("output");
        if(e.writer){
          status.textContent=e.enabled?"Ready":"Off";
          if(e.view)document.querySelector("p").textContent=e.view.local;
          ams.coedit.saveView({follow:false,local:"Bookmark"});
        }else if(e.enabled===false) status.textContent="Off";
        else if(e.data==="")status.textContent="Live";
        else document.querySelector("p").textContent=atob(e.data);
      });
      (${localForm})(document.querySelector("form"),()=>ams.coedit.send(btoa(document.querySelector("input").value)));
      ams.coedit.start();
    </script>`;
    const app={format:"ams.app/v1",id,version:"1.0.0",name:"Pad",visibility:"private",view:"page",tags:["Co-Editing"],
      desktop:"main-if-open",page:{html:"",multiplayer:true,players:8,dropIn:true}};
    let packages=0,gameRequests=0;
    await pairedHomes(pc,phone,msg=>{
      // Alerts also travel in the bundle envelope. Only count file requests and responses.
      if(msg.kind==="bundle" && Number.isInteger(msg.packet?.index)) packages++;
    });
    for(const [name,peer,p,target] of [["desk","phone",pc,phone],["phone","desk",phone,pc]]){
      await p.exposeFunction("liveRelay",async data=>{
        if(!data.startsWith("co1/"))gameRequests++;
        if(!target.isClosed())await target.evaluate(([device,data])=>
          window.dispatchEvent(new CustomEvent("allmystuff://game-handoff",{detail:{device,data,thread:"own"}})),[name,data]);
        return true;
      });
      await p.evaluate(async([name,peer])=>{
        window.demo.ownedFleet={...window.demo.ownedFleet,members:[{device:name,role:"owner"},{device:peer,role:"owner"}]};
        const {inbox}=await import("/src/chat.svelte.ts");
        inbox.handoff=(id,data)=>id===peer ? window.liveRelay(data) : Promise.resolve(false);
      },[name,peer]);
    }
    await pc.evaluate(async({app,html})=>{
      const {prepareFolder}=await import("/src/bundle-cache.ts");
      const {parsePackage}=await import("/src/fleet-apps.ts");
      const {memberKey}=await import("/src/app-layout.ts");
      app.page.bundle=await prepareFolder([{path:"index.html",file:new Blob([html])}]);
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
      await window.testLibrary.saveGroup(undefined,"Essentials",[memberKey(window.testLibrary.installed[0])]);
    },{app,html});
    const cached=()=>phone.evaluate(async()=>{
      const {cachedBundle}=await import("/src/bundle-cache.ts");
      return cachedBundle(window.testLibrary.installed[0].app.page.bundle);
    });
    const group=phone.getByRole("button",{name:"Essentials group"});
    await group.click();
    const badge=phone.locator('.inside [aria-label="Download on open"]');
    await badge.waitFor();
    assert.equal(await cached(),false);
    assert.equal(packages,0);
    const frame=p=>p.frameLocator('iframe[title="Pad"]');
    await run(pc,"launch",{id});
    await frame(pc).getByText("Ready",{exact:true}).waitFor();
    await run(phone,"launch",{id});
    for(const p of [pc,phone])await frame(p).getByText("Live",{exact:true}).waitFor();
    assert.equal(gameRequests,0,"simultaneous apps must never ask to take over an open app");
    assert.equal(await cached(),true);
    assert.ok(packages>0);
    await pc.locator(".page-app").getByRole("button",{name:"Co-Editing",exact:true}).click();
    await pc.getByRole("button",{name:"Create a private room"}).waitFor();
    assert.equal(await pc.getByRole("button",{name:"Find a match"}).count(),0);
    await pc.getByRole("button",{name:"Close Co-Editing"}).click();
    // Change one roster at a time. In either direction no live packet should
    // leave or reach the app while the other device is Limited.
    const setRole=(p,device,role)=>p.evaluate(([id,role])=>{
      const fleet=window.demo.ownedFleet;
      window.demo.ownedFleet={...fleet,members:fleet.members.map(m=>m.device===id?{...m,role}:m)};
    },[device,role]);
    for(const restricted of [pc,phone]){
      await setRole(restricted,"phone","limited");
      await frame(pc).getByRole("button",{name:"Send"}).click();
      await frame(phone).getByRole("button",{name:"Send"}).click();
      await delay(150);
      for(const p of [pc,phone])assert.equal(await frame(p).locator("p").textContent(),"");
      await setRole(restricted,"phone","member");
    }
    await frame(pc).getByRole("button",{name:"Send"}).click();
    await frame(phone).getByText("Edit",{exact:true}).waitFor();
    // Native submissions are blocked in the app sandbox. Keep the keyboard
    // path and input validation working without allowing form navigation.
    const field=frame(pc).getByRole("textbox",{name:"Edit"});
    await field.fill("X");
    await field.press("Enter");
    await delay(150);
    assert.equal(await frame(phone).locator("p").textContent(),"Edit");
    await field.fill("Keyboard");
    await field.press("Enter");
    await frame(phone).getByText("Keyboard",{exact:true}).waitFor();
    await run(phone,"data",{id,action:"sync",mode:"off",yes:true});
    await frame(phone).getByText("Off",{exact:true}).waitFor();
    await frame(phone).getByRole("button",{name:"Send"}).click();
    await delay(150);
    assert.equal(await frame(pc).locator("p").textContent(),"");
    await phone.locator(".page-app").getByRole("button",{name:"Back",exact:true}).click();
    await phone.locator('iframe[title="Pad"]').waitFor({state:"detached"});
    const status=await run(phone,"data",{id});
    assert.ok(status.files.some(f=>f.path==="checkpoint.txt" && f.bytes===5));
    if(!await phone.locator(".inside").isVisible()) await group.click();
    await phone.locator('.inside button[aria-label="Pad"]').waitFor();
    assert.equal(await badge.count(),0);
    await run(phone,"launch",{id});
    await frame(phone).getByText("Bookmark",{exact:true}).waitFor();
    await frame(phone).getByText("Off",{exact:true}).waitFor();
    assert.equal(gameRequests,0,"disabling file sync must not switch editors to game takeover");
    await phone.close();
    await pc.close();
  });
  await t.test("Sync an app by default, resume on a phone and bring a move back",async()=>{
    const pc=await device(),phone=await device(true);
    const id="test.progress";
    const html=process.env.AMS_TEST_SAVE_HTML ? await readFile(process.env.AMS_TEST_SAVE_HTML,"utf8") :
      `<button id="deal">Deal</button><script>
        let moves=Number(localStorage.getItem("moves") || 0);
        deal.onclick=()=>{localStorage.setItem("moves",String(++moves));localStorage.setItem("spider-table-v1","cards "+moves);};
      </script>`;
    const game={format:"ams.app/v1",id,version:"1.0.0",name:"Spider Solitaire",icon:"game:lagoon",visibility:"public",view:"page",
      desktop:"main-if-open",page:{html,multiplayer:false}};
    await pairedHomes(pc,phone);
    await run(pc,"create",{package:JSON.stringify(game)});
    await phone.waitForFunction(id=>window.testLibrary.installed.some(i=>i.app.id===id),id);
    const frame=p=>p.frameLocator('iframe[title="Spider Solitaire"]');
    const table=p=>frame(p).locator("#deal").evaluate(()=>localStorage.getItem("spider-table-v1"));
    const leave=async p=>{
      await p.locator(".page-app").getByRole("button",{name:"Back",exact:true}).click();
      await p.locator(".page-app").waitFor({state:"detached"});
    };
    await run(pc,"launch",{id});
    await frame(pc).locator("#deal").click();
    await pc.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith("ams.page/v1:")&&localStorage[k].includes("spider-table-v1")));
    const original=await table(pc);
    await leave(pc);
    assert.equal((await run(pc,"sync",{id,mode:"off",...dry})).enabled,true);
    await assert.rejects(run(pc,"sync",{id,mode:"off"}),/confirm/);
    await pc.evaluate(id=>window.demo.openAppSettings("app:"+id),id);
    for(const name of ["Sync progress with my fleet","Sync files and databases"])
      assert.equal(await pc.getByRole("switch",{name}).isChecked(),true);
    await phone.waitForFunction(()=>window.progress().offer);
    assert.equal((await run(phone,"sync",{id})).enabled,true);
    await run(phone,"launch",{id});
    assert.equal(await table(phone),original);
    if (process.env.AMS_RESUME_SHOT) await phone.screenshot({path:process.env.AMS_RESUME_SHOT});
    assert.equal((await run(phone,"sync",{id})).enabled,true);
    await run(pc,"launch",{id});
    assert.equal(await table(pc),original);
    await frame(phone).locator("#deal").click();
    await phone.waitForFunction(previous=>Object.keys(localStorage).some(k=>k.startsWith("ams.page/v1:") &&
      new Map(JSON.parse(localStorage[k])).get("spider-table-v1")!==previous),original);
    const continued=await table(phone);
    assert.notEqual(continued,original);
    await leave(phone);
    await pc.waitForFunction(()=>window.progress().choices.some(c=>c.device==="phone"));
    assert.equal(await table(pc),original,"an incoming save must not replace a running table");
    await leave(pc);
    await run(pc,"launch",{id});
    assert.equal(await table(pc),continued);
    // Make divergent offline edits, then reconnect and choose from the same
    // branches through Home and the authenticated desktop command handler.
    await run(phone,"launch",{id});
    assert.equal(await table(phone),continued);
    for (const [p,name] of [[pc,"desk"],[phone,"phone"]]) {
      await p.evaluate(()=>window.transport.reconcile("progress",[]));
      await frame(p).locator("#deal").evaluate((_,value)=>localStorage.setItem("offline",value),name);
      await p.waitForFunction(value=>Object.keys(localStorage).some(k=>k.startsWith("ams.page/v1:") &&
        new Map(JSON.parse(localStorage[k])).get("offline")===value),name);
      await leave(p);
      await p.waitForFunction(()=>!window.progress().pending);
    }
    await pc.evaluate(()=>window.transport.reconcile("progress",["phone"]));
    await phone.evaluate(()=>window.transport.reconcile("progress",["desk"]));
    for (const p of [pc,phone]) await p.waitForFunction(()=>window.progress().conflict);
    await run(phone,"launch",{id});
    await phone.getByRole("heading",{name:"Which save do you want to keep?"}).waitFor();
    if (process.env.AMS_CONFLICT_SHOT) await phone.screenshot({path:process.env.AMS_CONFLICT_SHOT});
    await leave(phone);
    const conflict=await run(pc,"sync",{id});
    const pick={id,mode:"on",use:conflict.choices.find(c=>c.device==="phone").id};
    assert.equal((await run(pc,"sync",{...pick,...dry})).conflict,true);
    assert.equal((await run(pc,"sync",{...pick,yes:true})).conflict,false);
    await phone.waitForFunction(()=>!window.progress().conflict);
    for (const p of [pc,phone]) {
      await run(p,"launch",{id});
      assert.equal(await frame(p).locator("#deal").evaluate(()=>localStorage.getItem("offline")),"phone");
      await leave(p);
    }
    assert.equal((await run(pc,"sync",{id,mode:"off",yes:true})).enabled,false);
    const exported=await run(pc,"export",{id});
    assert.equal(exported.page.html,html);
    assert.equal(exported.page.sync,undefined);
    // File bytes and structured databases have an independent switch. These
    // requests exercise the actual opaque frame on both rendering paths.
    const data=(p,action="status",options={})=>run(p,"data",{id,action,...options});
    const files=(p,fn,...args)=>frame(p).locator("body").evaluate(fn,args);
    const active=async p=>{await run(p,"launch",{id});await frame(p).locator("body").waitFor();};
    const enable=(p,mode="on")=>data(p,"sync",{mode,yes:true});
    await active(pc);
    assert.equal((await data(pc)).enabled,true);
    assert.equal((await data(phone)).enabled,true);
    assert.equal((await run(pc,"sync",{id})).enabled,false);
    assert.equal((await data(pc,"quota",{"limit-mib":"1",...dry})).limitMiB,null);
    await data(pc,"quota",{"limit-mib":"1",yes:true});
    await files(pc,async()=>{
      await ams.storage.write("world/region",new Uint8Array([42]));
      try{await ams.storage.write("world/region",new Uint8Array(1048577));throw Error("Quota not enforced");}
      catch(e){if(!String(e).includes("quota exceeded"))throw e;}
      if((await ams.storage.read("world/region"))[0]!==42)throw Error("Lost old save");
    });
    await assert.rejects(files(pc,()=>ams.storage.write("../other","bad")),/relative/);
    await data(pc,"quota",{"limit-mib":"auto",yes:true});
    if(process.env.AMS_LARGE_SAVE){
      // Repeated terrain exercises a 1 GiB logical file without asking
      // a developer machine to allocate a gigabyte of unique disk data.
      const gib=1024**3;
      const started=Date.now();
      await files(pc,async()=>{
        const cell=new Blob([new Uint8Array(1048576).fill(19)]);
        await ams.storage.write("benchmark",new Blob(Array(1024).fill(cell)));
        await ams.storage.write("benchmark",new Uint8Array([73]),1024**3-1);
      });
      await leave(pc);
      await active(pc);
      assert.equal(await files(pc,async()=>(await ams.storage.stat("benchmark")).bytes),gib);
      assert.deepEqual(await files(pc,async()=>Array.from(await ams.storage.read("benchmark",1024**3-2,2))),[19,73]);
      assert.equal(await files(pc,()=>ams.storage.remove("benchmark")),true);
      console.log("1 GiB file, end patch, reopen, read and remove passed in",Date.now()-started,"ms");
    }
    await files(pc,async()=>{
      const bytes=new Uint8Array(3*1048576+9);
      bytes[1048576]=8;bytes[2097152]=9;bytes[3145728]=10;
      await ams.storage.write("world/region",bytes);
      await ams.storage.write("world/region",new Uint8Array([3,4]),1048575);
      await ams.storage.write("world/name","Home");
      await new Promise((resolve,reject)=>{
        const req=indexedDB.open("scores",1);
        req.onupgradeneeded=()=>{
          const store=req.result.createObjectStore("wins",{keyPath:"id",autoIncrement:true});
          store.createIndex("title","name");
        };
        req.onerror=()=>reject(req.error);
        req.onsuccess=()=>{
          const tx=req.result.transaction("wins","readwrite");
          tx.objectStore("wins").add({name:"Sapphire",payload:new Uint16Array([3,500]),made:new Date(50)});
          tx.oncomplete=()=>{req.result.close();resolve();};
          tx.onabort=()=>reject(tx.error);
        };
      });
    });
    const database=p=>files(p,()=>new Promise((resolve,reject)=>{
      const req=indexedDB.open("scores",1);
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const result=req.result.transaction("wins").objectStore("wins").index("title").get("Sapphire");
        result.onsuccess=()=>{const row=result.result;resolve([row.id,row.payload[1],row.made.getTime()]);req.result.close();};
      };
    }));
    await leave(pc);
    await active(pc);
    assert.deepEqual(await database(pc),[1,500,50]);
    assert.equal((await data(phone)).files.length,0);
    await phone.waitForFunction(()=>window.testLibrary.saves.filter(r=>r.id.includes("/data/")).length>=6);
    assert.equal((await data(phone)).cached,0);
    await active(phone);
    assert.deepEqual(await files(phone,async()=>Array.from(await ams.storage.read("world/region",1048575,2))),[3,4]);
    assert.equal((await data(phone)).cached,2*1048576);
    assert.deepEqual(await database(phone),[1,500,50]);
    await data(phone,"cache",{yes:true});
    const cached=await data(phone);
    assert.equal(cached.cached,cached.used);
    await files(pc,()=>ams.storage.write("world/region",new Uint8Array([61]),1048577));
    await leave(pc);
    await phone.waitForFunction(()=>window.testLibrary.saves.some(r=>r.value?.path==="world/region" && Object.values(r.value.clock)[0]>=4));
    await leave(phone);
    await active(phone);
    const delta=await data(phone);
    assert.equal(delta.used-delta.cached,1048576);
    assert.equal(await files(phone,async()=>(await ams.storage.read("world/region",1048577,1))[0]),61);
    for(const p of [pc,phone])await p.evaluate(()=>window.transport.reconcile("progress",[]));
    assert.equal(await files(phone,()=>ams.storage.readText("world/name")),"Home");
    await active(pc);
    for(const [p,text] of [[pc,"North"],[phone,"South"]]){
      await files(p,(_body,[name])=>ams.storage.write("world/name",name),text);
      await leave(p);
      await pollUntil(()=>data(p),state=>!state.pending,"the offline write to finish on "+text);
    }
    await pc.evaluate(()=>window.transport.reconcile("progress",["phone"]));
    await phone.evaluate(()=>window.transport.reconcile("progress",["desk"]));
    const {conflicts:[options]}=await pollUntil(()=>data(pc),
      state=>state.conflicts.length===1,"the two world/name versions to reach the desktop");
    assert.equal(options.length,2);
    await run(pc,"launch",{id});
    await pc.getByRole("heading",{name:"Which version do you want to keep?"}).waitFor();
    assert.equal(await pc.locator(".page-app iframe").count(),0);
    await leave(pc);
    const choose={mode:"on",use:options.find(v=>v.device==="phone").id,yes:true};
    await data(pc,"sync",choose);
    assert.equal((await data(pc)).files.find(f=>f.path==="world/name").cached,5);
    for(const p of [pc,phone])await p.evaluate(()=>window.transport.reconcile("progress",[]));
    await assert.rejects(data(pc,"sync",choose),/Review/);
    await active(pc);
    assert.equal(await files(pc,()=>ams.storage.readText("world/name")),"South");
    await leave(pc);
    await enable(pc,"off");
    await pc.evaluate(id=>window.demo.openAppSettings("app:"+id),id);
    const toggle=pc.getByRole("switch",{name:"Sync files and databases"});
    await toggle.waitFor();
    assert.equal(await toggle.isChecked(),false);
    await pc.locator(".box summary").filter({hasText:"App data"}).click();
    await pc.getByText(/Database · scores/).waitFor();
    if(process.env.AMS_DATA_SHOT){
      await pc.locator(".box .file").last().scrollIntoViewIfNeeded();
      await pc.screenshot({path:process.env.AMS_DATA_SHOT});
    }
    const path="world/offline.bin";
    await assert.rejects(data(pc,"import",{path,bytes:2}),/confirm/);
    await pc.evaluate(()=>{
      // Mock the system file picker boundary only. Keep the real CLI
      // renderer, file index and native binary transfer chunk sizes.
      window.savedChunks=[];
      window.__TAURI_INTERNALS__={invoke:async (cmd,args)=>{
        if(cmd==="app_package_read"){
          if(args.path!=="test-staging"||args.offset<8)throw Error("Wrong source");
          const bytes=new Uint8Array(Math.min(1048576,args.size-args.offset));
          bytes.fill(args.offset===8?31:127);
          return bytes.buffer;
        }
        if(cmd==="app_package_stage"){
          if(args.data)window.savedChunks.push(atob(args.data));
          return {token:"test-token"};
        }
        throw Error("Unexpected native operation "+cmd);
      }};
    });
    await data(pc,"import",{path,bytes:1048589,inputPath:"test-staging",yes:true});
    assert.equal((await data(pc,"export",{path,yes:true,withFile:true})).__stage,"test-token");
    assert.deepEqual(await pc.evaluate(()=>{
      delete window.__TAURI_INTERNALS__;
      const saved=window.savedChunks.join("");
      return [saved.length,saved.charCodeAt(0),saved.charCodeAt(saved.length-1)];
    }),[1048589,31,127]);
    await data(pc,"remove",{path,yes:true});
    assert.equal((await data(pc)).files.some(f=>f.path===path),false);
    await phone.close(); await pc.close();
  });
  await t.test("Fetch only on demand from an online fleet replica and reuse offline",async()=>{
    const owner=await device(),client=await device(true);
    let chunks=0;
    for(const [name,peer,p,target] of [["desktop","phone",owner,client],["phone","desktop",client,owner]]){
      await p.exposeFunction("relay",async(channel,message)=>{
        if(message.kind!=="bundle")return;
        if(message.packet.index>=0 && message.packet.data)chunks++;
        await target.evaluate(([from,channel,message])=>window.transport.receive(from,channel,message),[name,channel,message]);
      });
      await p.evaluate(async([name,peer])=>{
        const {createBrowserApps}=await import("/src/browser/browser-apps.ts");
        const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
        const cache=await import("/src/bundle-cache.ts");
        window.transport=createBrowserApps(name,(target,channel,message)=>{
          if(target!==peer)throw Error("Unexpected peer");
          if(message.kind==="bundle")void window.relay(channel,message);
          return true;
        });
        window.transport.reconcile("our-fleet",[peer]);
        registerBrowserBackend(window.transport.commands);
        window.records=[];
        window.disconnect=cache.connectBundles("our-fleet",name,()=>window.records);
        window.cache=cache;
      },[name,peer]);
    }
    const ref=await owner.evaluate(async()=>{
      const file=new Blob(Array.from({length:6},()=>crypto.getRandomValues(new Uint8Array(65000))));
      const ref=await window.cache.prepareFolder([{path:"index.html",file:new Blob(["<h1>Ready</h1>"])},{path:"data.bin",file}]);
      await window.cache.saveBundle(ref);
      // Simulate an old phone cache. The Blob reports its real length and
      // streams correctly, but slicing it again starts at the outer Chat
      // envelope's byte zero. No part of that header should reach the peer.
      const {envelope}=await import("/src/app-bundle.ts");
      const request=indexedDB.open("ams.app-packages.v1");
      await new Promise((resolve,reject)=>{
        request.onsuccess=()=>{
          const db=request.result,tx=db.transaction("packages","readwrite");
          const store=tx.objectStore("packages"),first=store.get(JSON.stringify(["desktop","our-fleet"])+"/"+ref.sha256);
          first.onsuccess=()=>{
            const {key,bytes,archive}=first.result;
            const wire=envelope(" ".repeat(40533),archive);
            store.put({key,bytes,archive:wire.slice(40542)});
          };
          tx.oncomplete=()=>{db.close();resolve();};
          tx.onabort=()=>reject(tx.error);
        };
        request.onerror=()=>reject(request.error);
      });
      const get=IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get=function(key){
        const req=get.call(this,key);
        if(this.name==="packages")req.addEventListener("success",()=>{
          const row=req.result;
          if(row?.archive && !row.standalone){
            const wire=envelope(" ".repeat(40533),row.archive);
            row.archive.slice=wire.slice.bind(wire);
          }
        });
        return req;
      };
      window.records.push({app:{page:{bundle:ref}}});
      return ref;
    });
    await client.evaluate(ref=>window.records.push({app:{id:"cards",page:{bundle:ref}},instance:"phone"}),ref);
    await owner.evaluate(ref=>{
      window.transport.receive("outside","allmystuff/apps/v1",{kind:"bundle",packet:{index:0,hash:ref.sha256,id:"request"}});
    },ref);
    assert.equal(chunks,0);
    const loaded=await client.evaluate(async ref=>{
      const {activities}=await import("/src/app-activity.ts");
      const samples=[];
      const watch=done=>{
        const job=activities.get("user:cards:phone");
        samples.push(done ? job?.phase==="Downloading" && job.percent===Math.floor(done*100/ref.bytes)
          : job?.phase==="Finding copy" && job.percent===undefined);
      };
      const [result,second]=await Promise.all([window.cache.openBundle(ref,watch),window.cache.openBundle(ref,watch)]);
      if (second.html!==result.html || second.assets===result.assets) throw Error("Invalid concurrent launch");
      if (samples.length<8 || samples.includes(false) || activities.size) throw Error("Incorrect package progress");
      window.transport.reconcile("our-fleet",[]);
      const cached=await window.cache.openBundle(ref,()=>{throw Error("Unexpected download");});
      return [result.assets.get("data.bin").size,cached.html];
    },ref);
    assert.deepEqual(loaded,[390000,"<h1>Ready</h1>"]);
    assert.equal(chunks,Math.ceil(ref.bytes/32768),"concurrent opens only fetch a single archive");
    await owner.close();await client.close();
  });
  await t.test("A browser can retrieve an app save from Fleetfiles after the writer sleeps",async()=>{
    const phone=await device();
    try {
      const result=await phone.evaluate(async()=>{
        const {connectBundles,checkFleetCopies,fetchAppBlock}=await import("/src/bundle-cache.ts");
        const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
        const {hash}=await import("/src/page-saves.ts");
        const area=hash("calendar"), body="meeting", digest=hash(body);
        const scope="our-fleet";
        let chunks=0;
        registerBrowserBackend({app_bundle_send:({packet,peer})=>{
          const reply=(from,p)=>queueMicrotask(()=>window.dispatchEvent(new CustomEvent(
            "ams-app-bundle",{detail:{scope,peer:from,packet:{...packet,...p}}})));
          if(packet.checkStorage){
            reply("device",{data:"ready"});
            reply("wrong app",{data:"storage",area:hash("notes"),verified:packet.checkStorage});
            reply("storage",{data:"storage",verified:[digest,digest,hash("unlisted")]});
          }else if(packet.index===-1)reply("storage",{data:"ready",stored:true});
          else if(peer==="storage" && packet.hash===digest && packet.area===area){
            chunks++;
            reply("storage",{data:btoa(body)});
          }
        }});
        const close=connectBundles(scope,"phone",()=>[],false);
        await new Promise(resolve=>setTimeout(resolve,10));
        const status=await checkFleetCopies(scope,area,new Set([digest,hash("pending")]));
        if(chunks)throw Error("A status probe downloaded private data");
        const restored=await (await fetchAppBlock(scope,area,digest,body.length)).text();
        close();
        return {status,restored,chunks};
      });
      assert.deepEqual(result,{status:{confirmed:1,total:2,checked:2},restored:"meeting",chunks:1});
    } finally {await phone.close();}
  });
  await t.test("One launch survives a cold fleet and a silent first package source",async()=>{
    const p=await device();
    const results=await p.evaluate(async()=>{
      const {packAssets,MiB}=await import("/src/app-bundle.ts");
      const {connectBundles,openBundle}=await import("/src/bundle-cache.ts");
      const {activities}=await import("/src/app-activity.ts");
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      const results=[];
      for(const large of [false,true]){
        const file=new Blob(Array.from({length:large?20:2},()=>crypto.getRandomValues(new Uint8Array(64000))));
        const {archive,ref}=await packAssets([{path:"index.html",file:new Blob(["Ready"])},
          {path:"test.bin",file}],2*MiB);
        const records=[{app:{id:"test.retry",page:{bundle:ref}},instance:"copy"}];
        // The first subscription can fail while a desktop window starts.
        const listen=window.addEventListener;
        window.addEventListener=function(type,...args){
          if(type==="ams-app-bundle"){
            window.addEventListener=listen;
            throw Error("Event bridge starting");
          }
          return listen.call(this,type,...args);
        };
        const stop=connectBundles("fleet","client",()=>records,false);
        let probes=0, misses=0, earlyProgress=false, cold=false, lostChunk=false;
        registerBrowserBackend({app_bundle_send:async({scope,peer,packet})=>{
          const respond=(from,data)=>window.dispatchEvent(new CustomEvent("ams-app-bundle",
            {detail:{scope,peer:from,packet:{...packet,data}}}));
          if(!peer){
            probes++;
            if(probes===1)throw Error("Fleet unavailable");
            if(probes===2)return; // No peers yet.
            respond(probes===3?"asleep":"desktop","ready");
          } else if(peer==="asleep")misses++;
          else {
            if(packet.index===0 && !lostChunk){lostChunk=true;throw Error("Route changed");}
            const offset=packet.index*32768;
            const body=await archive.slice(offset,offset+32768).arrayBuffer();
            respond(peer,btoa(String.fromCharCode(...new Uint8Array(body))));
          }
        }});
        try {
          const files=await openBundle(ref,done=>{
            const job=activities.get("user:test.retry:copy");
            if(!done && !probes)cold=job?.phase==="Finding copy" && job.percent===undefined;
            if(done>0 && done<Math.min(ref.bytes,MiB) && job?.phase==="Downloading")earlyProgress=true;
          });
          results.push([files.html,ref.bytes>=MiB,cold,earlyProgress,misses>0,lostChunk,activities.size]);
        } finally {stop();}
      }
      return results;
    });
    assert.deepEqual(results,[["Ready",false,true,true,true,true,0],["Ready",true,true,true,true,true,0]]);
    await p.close();
  });
  await t.test("Retry a short chunk and fail over from a broken replica without mixing packages",async()=>{
    const frank=await device();
    const result=await frank.evaluate(async()=>{
      const {packAssets,MiB}=await import("/src/app-bundle.ts");
      const {connectBundles,openBundle,cachedBundle}=await import("/src/bundle-cache.ts");
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      const {ref,archive}=await packAssets([
        {path:"index.html",file:new Blob(["Play"])},
        {path:"art.bin",file:new Blob([crypto.getRandomValues(new Uint8Array(50000))])}
      ],MiB);
      const parts=await Promise.all([0,1].map(async i=>btoa(String.fromCharCode(
        ...new Uint8Array(await archive.slice(i*32768,(i+1)*32768).arrayBuffer())))));
      const requests={old:[0,0],bad:[0,0],phone:[0,0]};
      let corrupt=false;
      registerBrowserBackend({app_bundle_send:({scope,peer,packet})=>{
        const reply=(from,data)=>queueMicrotask(()=>window.dispatchEvent(new CustomEvent(
          "ams-app-bundle",{detail:{scope,peer:from,packet:{...packet,data}}})));
        const i=packet.index;
        if(i===-1){
          if(!corrupt){
            reply("old","ready");
            reply("bad","ready");
          }
          reply("phone","ready");
        }else if(corrupt){
          reply(peer,btoa("x".repeat(atob(parts[i]).length)));
        }else{
          const attempt=++requests[peer][i];
          if(peer==="old")reply(peer,btoa("AMSAPP2\n".padEnd(32768)));
          else if(peer==="bad")reply(peer,i===0 ? btoa("y".repeat(32768)) : "!!!");
          else {
            reply("bad","!!!"); // A late response from the abandoned replica.
            reply(peer,i===0 && attempt===1 ? "AA==" : parts[i]);
          }
        }
      }});
      const records=[{app:{id:"demo",page:{bundle:ref}},instance:"installed"}];
      const connect=id=>connectBundles("our-fleet",id,()=>records,false);
      const disconnect=connect("desktop");
      const files=await openBundle(ref);
      const saved=await cachedBundle(ref);
      disconnect();
      corrupt=true;
      const stop=connect("other-device");
      const error=await openBundle(ref).then(()=>"accepted",e=>e.message);
      const damaged=await cachedBundle(ref);
      stop();
      return {html:files.html,requests,saved,error,damaged};
    });
    assert.deepEqual(result,{html:"Play",requests:{old:[1,1],bad:[1,2],phone:[2,1]},saved:true,
      error:"App package checksum mismatch.",damaged:false});
    await frank.close();
  });
  await t.test("Two windows recover a missing standalone package once and reopen it offline",async()=>{
    const context=await browser.newContext();
    try {
      let requests=0;
      await context.exposeFunction("countRecovery",()=>{requests++;});
      async function openWindow(){
        const tab=await context.newPage();
        await tab.route("**/test-window",route=>route.fulfill({contentType:"text/html",body:"<!doctype html>"}));
        await tab.goto(server.resolvedUrls.local[0]+"test-window");
        await tab.evaluate(async()=>{
          const {packAssets,MiB}=await import("/src/app-bundle.ts");
          const {connectBundles,openBundle}=await import("/src/bundle-cache.ts");
          const {ref,archive}=await packAssets([{path:"index.html",file:new Blob(["Hi"])}],MiB);
          const record={app:{id:"local.cards",page:{bundle:ref}},instance:"test"};
          connectBundles("","desktop",()=>[record],false,undefined,async()=>{
            await window.countRecovery();
            await new Promise(resolve=>setTimeout(resolve,150));
            return archive;
          });
          window.launch=async()=> (await openBundle(ref)).html;
        });
        return tab;
      }
      const tabs=await Promise.all([openWindow(),openWindow()]);
      assert.deepEqual(await Promise.all(tabs.map(tab=>tab.evaluate(()=>window.launch()))),["Hi","Hi"]);
      assert.equal(requests,1);
      await Promise.all(tabs.map(tab=>tab.close()));
      const cold=await openWindow();
      assert.equal(await cold.evaluate(()=>window.launch()),"Hi");
      assert.equal(requests,1);
    } finally { await context.close(); }
  });
  await t.test("Folder package, app widget, encrypted Chat attachment and offline phone launch",async()=>{
    const owner=await device(),phone=await device(true),id="test.bundle";
    const ref=await owner.evaluate(async id=>{
      const {prepareFolder}=await import("/src/bundle-cache.ts");
      const bundle=await prepareFolder([
        ["index.html",`<link rel="stylesheet" href="css/game.css">
          <script>const steps=["head"]</script>
          <script>steps.push("art")</script>
          <button id="deal"></button>
          <script src="game.js"></script>
          <script>document.querySelector("#deal").dataset.steps=steps.join(",")</script>`],
        ["css/game.css","#deal{color:rgb(3, 7, 11);background-image:url('../star.svg')}"],
        ["star.svg",'<svg xmlns="http://www.w3.org/2000/svg"/>'],
        ["game.js",'steps.push("game");fetch("cards.json").then(r=>r.json()).then(cards=>{document.querySelector("#deal").textContent=cards[0];localStorage.setItem("cards","saved")})'],
        ["cards.json",'["Deal"]'],["cards.bin",new Uint8Array(2200000)]
      ].map(([path,data])=>({path,file:new Blob([data])})));
      const app={format:"ams.app/v1",id,name:"Packaged Cards",desktop:"main-if-open",visibility:"public",
        version:"1.0.0",view:"page",page:{html:"",bundle,multiplayer:false}};
      const {parsePackage}=await import("/src/fleet-apps.ts");
      await window.testLibrary.install({...parsePackage(JSON.stringify(app)),source:"own"},[]);
      return bundle;
    },id);
    assert.ok(ref.unpacked>2*1024*1024);
    assert.ok((await run(owner,"storage")).used>=ref.bytes);
    const tile=owner.locator(".pages").getByRole("button",{name:"Packaged Cards",exact:true}).first();
    await tile.click({button:"right"});
    await owner.getByText("Make Widget",{exact:true}).first().click();
    await owner.getByRole("group",{name:"Widget size"}).waitFor();
    assert.ok(await owner.getByRole("switch",{name:/Automatically update snapshot/}).isChecked());
    await owner.keyboard.press("Escape");
    assert.equal((await run(owner,"widget",{id,...dry})).pin.key,"app:"+id);
    const widgets = async ()=>(await run(owner,"library")).find(item=>item.id===id).widgets;
    assert.deepEqual(await widgets(),[]);
    const widget=await run(owner,"widget",{id,size:"large"});
    assert.equal((await widgets())[0].size,"large");
    assert.equal((await run(owner,"widget",{id,size:"small"})).id,widget.id);
    assert.equal((await widgets()).length,1);
    const delivery=await owner.evaluate(async id=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      const {hashBlob}=await import("/src/app-bundle.ts");
      inbox.threads=[{key:"friend",kind:"fleet",title:"Studio",peers:[]}];
      let result;
      inbox.send=async(params,text,file)=>{
        const bytes=await file.blob.arrayBuffer();
        result={body:Array.from(new Uint8Array(bytes)),line:{thread:params.thread,author:"creator",seq:88,id:"binary",text,
          attachment:{name:file.name,size:bytes.byteLength,sha256:await hashBlob(file.blob)}}};
      };
      await window.run("share",{id,fleet:"friend",mode:"run-their-own",yes:true});
      return result;
    },id);
    assert.ok(delivery.line.text.length<1024);
    await phone.evaluate(async({body,line})=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      window.demo.browserWorkspace={};
      inbox.threads=[{key:"friend",kind:"fleet",title:"Studio",peers:[]}];
      inbox.supportsChanges=true;
      inbox.search=async()=>[line];
      inbox.originalMessage=async()=>line;
      registerBrowserBackend({chat_attachment:async()=>new Blob([new Uint8Array(body)])});
    },delivery);
    const card=(await run(phone,"inbox")).items[0];
    await run(phone,"receive",{id:card.key,...dry});
    assert.equal((await run(phone,"storage")).used,0);
    await run(phone,"storage",{"limit-mib":"1",yes:true});
    await assert.rejects(run(phone,"receive",{id:card.key,yes:true}),/storage|limit/i);
    await run(phone,"storage",{"limit-mib":"20",yes:true});
    const installed=(await run(phone,"receive",{id:card.key,yes:true})).record;
    assert.deepEqual(installed.app.page.bundle,ref);
    // Recreate a second device that has the fleet record but no local archive.
    // A preview stays in this window. Confirming the identical card must make
    // the bytes available to a cold app window without replacing the instance.
    await phone.evaluate(()=>new Promise((resolve,reject)=>{
      const request=indexedDB.open("ams.app-packages.v1");
      request.onsuccess=()=>{
        const db=request.result,tx=db.transaction("packages","readwrite");
        tx.objectStore("packages").clear();
        tx.oncomplete=()=>{db.close();resolve();};
        tx.onabort=()=>reject(tx.error);
      };
      request.onerror=()=>reject(request.error);
    }));
    assert.equal((await run(phone,"receive",{id:card.key,...dry})).installed,true);
    assert.equal((await run(phone,"cache",{id,...dry})).cached,false);
    const repaired=await run(phone,"receive",{id:card.key,yes:true});
    assert.equal(repaired.installed,true);
    assert.deepEqual(repaired.record,installed);
    await phone.context().route("**/test-window",route=>route.fulfill({contentType:"text/html",body:"<!doctype html>"}));
    const popup=phone.waitForEvent("popup");
    await phone.evaluate(()=>{window.open("/test-window","_blank");});
    const cold=await popup;
    await cold.waitForLoadState();
    const identity=await phone.evaluate(()=>[window.testLibrary.scope,window.testLibrary.localDevice]);
    assert.equal(await cold.evaluate(async ([scope,device,record])=>{
      const cache=await import("/src/bundle-cache.ts");
      cache.connectBundles(scope,device,()=>[record],false);
      const files=await cache.openBundle(record.app.page.bundle);
      return files.assets.get("cards.bin").size;
    },[...identity,installed]),2200000);
    await cold.close();
    await phone.evaluate(()=>window.demo.browserWorkspace=undefined);
    assert.equal((await run(phone,"cache",{id,...dry})).cached,true);
    assert.equal((await run(phone,"cache",{id,...dry})).ready,true);
    assert.equal((await run(phone,"cache",{id})).cached,true);
    await run(phone,"launch",{id});
    const deal=phone.frameLocator('iframe[title="Packaged Cards"]').getByText("Deal",{exact:true});
    await deal.waitFor();
    assert.equal(await deal.getAttribute("data-steps"),"head,art,game");
    assert.equal(await deal.evaluate(el=>getComputedStyle(el).color),"rgb(3, 7, 11)");
    assert.match(await deal.evaluate(el=>getComputedStyle(el).backgroundImage),/blob:/);
    await phone.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith("ams.page/v1:")&&localStorage[k].includes("cards")));
    // A headerless, packaged phone app uses the same refresh flow. Only
    // connection and update services are stand-ins in this offline fixture.
    await phone.evaluate(async () => {
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      registerBrowserBackend({network_reconnect:()=>window.reconnected=true});
      window.demo.browserWorkspace={
        refreshDevice(){}, refreshStorage(){}, refreshCatalog(){},
        updates:{current:"fixture",check:()=>({id:"fixture"})},
      };
    });
    const previousFrame = await phone.locator('iframe[title="Packaged Cards"]').elementHandle();
    await phone.getByRole("button",{name:"Refresh",exact:true}).tap();
    await previousFrame.waitForElementState("hidden");
    await deal.waitFor();
    await phone.locator(".refresh-panel .check.done").getByText("This window",{exact:true}).waitFor();
    assert.equal(await phone.evaluate(()=>window.reconnected),true);
    assert.match(await deal.evaluate(el=>getComputedStyle(el).backgroundImage),/blob:/);
    await phone.evaluate(()=>window.demo.browserWorkspace=undefined);
    assert.equal((await run(phone,"storage",{clean:true,yes:true})).used,ref.bytes);
    const current=(await run(owner,"inspect",{id})).record;
    const revised={...current.app,name:"Card Table",version:"1.0.1"};
    const metadata={id,package:JSON.stringify(revised)};
    await assert.rejects(run(owner,"create",{...metadata,...dry}),/complete .amsapp/);
    await assert.rejects(run(owner,"install",{...metadata,...dry}),/complete .amsapp/);
    for(const change of [{bytes:ref.bytes+1},{sha256:"f".repeat(64)},{files:1},{unpacked:7}]){
      const page={...revised.page,bundle:{...ref,...change}};
      await assert.rejects(run(owner,"edit",{id,package:JSON.stringify({...revised,page}),...dry}),/complete .amsapp/);
    }
    assert.equal((await run(owner,"edit",{...metadata,...dry})).saved,false);
    assert.equal((await run(owner,"inspect",{id})).record.app.version,current.app.version);
    const renamed=(await run(owner,"edit",metadata)).record;
    assert.equal(renamed.app.name,"Card Table");
    assert.equal(renamed.instance,current.instance);
    assert.deepEqual(renamed.app.page.bundle,ref);
    assert.equal((await run(owner,"storage")).used,ref.bytes);
    const update=await owner.evaluate(async id=>{
      const library=window.testLibrary;
      const prior=library.installed.find(r=>r.app.id===id);
      const {replaceDefinition}=await import("/src/fleet-apps.ts");
      const {prepareFolder,storageReport}=await import("/src/bundle-cache.ts");
      const old=prior.app.page.bundle;
      const change=bundle=>replaceDefinition(prior,{...prior.app,version:"1.1.0",page:{...prior.app.page,bundle}});
      let rejected=false;
      try{await library.install(change({...old,sha256:"a".repeat(64)}),[],prior);}catch{rejected=true;}
      if(!rejected || library.installed.find(r=>r.app.id===id)!==prior)throw Error("Missing data replaced a working app");
      const fresh=await prepareFolder([{path:"index.html",file:new Blob(["<h1>New version</h1>"])}]);
      await library.install(change(fresh),[],prior);
      const next=library.installed.find(r=>r.app.id===id);
      return [next.instance===prior.instance,next.app.version,(await storageReport()).reclaimable,(await storageReport(true)).used===fresh.bytes];
    },id);
    assert.deepEqual(update,[true,"1.1.0",ref.bytes,true]);
    await owner.close();await phone.close();
  });
  await t.test("Install once above the memory budget, resume across windows and patch only changed assets",async()=>{
    const owner=await device(), client=await device(true);
    let cut=true;
    const reads=[];
    for (const [p,target,name,peer] of [[owner,client,"desktop","phone"],[client,owner,"phone","desktop"]]) {
      await p.exposeFunction("wire",async packet=>{
        if (name==="phone" && packet.index>=0) {
          reads.push(packet.index);
          if (cut && packet.index>=40) throw Error("Simulated interruption");
        }
        await target.evaluate(([packet,peer])=>window.dispatchEvent(new CustomEvent("ams-app-bundle",
          {detail:{packet,peer,scope:"test-fleet"}})),[packet,name]);
      });
      await p.evaluate(async ([name,peer])=>{
        const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
        const cache=window.cache=await import("/src/bundle-cache.ts");
        registerBrowserBackend({app_bundle_send:({packet,peer:to})=>{
          if(to && to!==peer)throw Error("Wrong recipient");
          return window.wire(packet);
        }});
        window.records=[];
        window.record=ref=>({app:{id:"games.fixture",page:{bundle:ref}},instance:"fixture"});
        window.stopBundles=cache.connectBundles("test-fleet",name,()=>window.records);
      },[name,peer]);
    }
    const [first,next]=await owner.evaluate(async()=>{
      const bytes=new Uint8Array(3*1048576);
      for(let i=0;i<bytes.length;i+=65536)crypto.getRandomValues(bytes.subarray(i,i+65536));
      const assets=[{path:"level.bin",file:new Blob([bytes])},
        {path:"large.bin",file:new Blob([new Uint8Array(33*1048576)])}];
      const refs=[];
      for(const text of ["v1","v2 with a different length"]){
        const ref=await window.cache.prepareFolder([{path:"index.html",file:new Blob([text])},...assets]);
        await window.cache.saveBundle(ref);
        window.records.push(window.record(ref));
        refs.push(ref);
      }
      return refs;
    });
    await client.evaluate(ref=>window.records.push(window.record(ref)),first);
    await assert.rejects(client.evaluate(ref=>window.cache.openBundle(ref),first),/Simulated interruption|interrupt|unavailable|failed/i);
    const partial=await client.evaluate(()=>window.cache.storageReport());
    assert.equal(partial.used,0);
    assert.ok(partial.partial>=1048576);
    // Lose JS state between attempts. Neither a second profile nor a
    // different fleet can pick up the abandoned prefix.
    await client.evaluate(async ref=>{
      const c=window.cache;
      window.stopBundles();
      const other=c.connectBundles("unrelated","phone",()=>window.records,false);
      if((await c.bundleStatus(ref)).partialBytes)throw Error("Cross-fleet partial");
      other();
      window.stopBundles=c.connectBundles("test-fleet","phone",()=>window.records);
      if(!(await c.bundleStatus(ref)).partialBytes)throw Error("Missing saved prefix");
    },first);
    cut=false;
    reads.length=0;
    assert.equal(await client.evaluate(async ref=>(await window.cache.openBundle(ref)).html,first),"v1");
    assert.ok(reads.length && Math.min(...reads)>=32,"previously saved prefix was downloaded again");
    reads.length=0;
    const update=await client.evaluate(async ref=>{
      const c=window.cache;
      window.records.push(window.record(ref));
      let inflations=0;
      const Real=window.DecompressionStream;
      window.DecompressionStream=class extends Real { constructor(format){super(format);inflations++;} };
      try {
        const files=await c.openBundle(ref);
        const report=await c.storageReport();
        window.records.shift();
        const clean=await c.storageReport(true);
        return {html:files.html,inflations,report,clean};
      } finally { window.DecompressionStream=Real; }
    },next);
    assert.equal(update.html,"v2 with a different length");
    assert.equal(update.inflations,1);
    assert.equal(update.report.partial,0);
    assert.ok(update.report.expanded<first.unpacked+1024);
    assert.equal(update.clean.used,next.bytes);
    assert.equal(update.clean.expanded,next.unpacked);
    assert.ok(reads.length && reads.length<=5,"unchanged level should not cross the network");
    await owner.close();
    await client.evaluate(()=>window.stopBundles());
    const cold=client;
    await cold.route("**/offline-window",route=>route.fulfill({contentType:"text/html",body:"<!doctype html>"}));
    await cold.goto(server.resolvedUrls.local[0]+"offline-window");
    await cold.evaluate(async ref=>{
      const cache=window.cache=await import("/src/bundle-cache.ts");
      cache.connectBundles("test-fleet","phone",()=>[{app:{page:{bundle:ref}}}],false);
      window.DecompressionStream=class { constructor(){throw Error("Unexpected extraction");} };
    },next);
    await client.context().setOffline(true);
    const local=await cold.evaluate(async ref=>{
      const files=await window.cache.openBundle(ref,()=>{throw Error("Unexpected network request");});
      return [files.html,files.assets.get("large.bin").size,files.assets.get("level.bin").size];
    },next);
    assert.deepEqual(local,[update.html,33*1048576,3*1048576]);
    await cold.close();
  });
  // Opt in locally. Uses a disposable browser profile and several GiB of
  // disk space. Crosses 2^31 for both archive offsets and installed files.
  if(process.env.AMS_TEST_LARGE_APPS==="1")await t.test("Cold offline launch above 2 GiB",async()=>{
    // Incognito Blob storage is RAM-only. Use an isolated disk-backed
    // profile, as an installed PWA does. Playwright deletes it at close.
    const context=await chromium.launchPersistentContext("",{channel:process.env.AMS_TEST_BROWSER||"chrome"});
    t.after(()=>context.close());
    const p=await context.newPage();
    await p.route("**/cold-launch",route=>route.fulfill({contentType:"text/html",body:"<!doctype html>"}));
    await p.goto(server.resolvedUrls.local[0]+"cold-launch");
    const ref=await p.evaluate(async()=>{
      const {MiB}=await import("/src/app-bundle.ts");
      const c=await import("/src/bundle-cache.ts");
      const records=[];
      c.connectBundles("large","test",()=>records,false);
      const input=new Uint8Array(16*MiB);
      for(let i=0;i<input.length;i+=65536)crypto.getRandomValues(input.subarray(i,i+65536));
      const parts=[{path:"index.html",file:new Blob(["ready"])}];
      // Immutable views over one source, unique tail in each real gzip stream.
      const source=new Blob([input]);
      for(let i=0;i<128;i++)parts.push({path:"levels/"+i,file:new Blob([source,new Uint8Array([i])])});
      const ref=await c.prepareFolder(parts);
      await c.saveBundle(ref);
      records.push({app:{page:{bundle:ref}}});
      return ref;
    });
    assert.ok(ref.bytes>2**31 && ref.unpacked>2**31);
    await p.goto(server.resolvedUrls.local[0]+"cold-launch");
    await p.evaluate(async ref=>{
      const c=window.c=await import("/src/bundle-cache.ts");
      c.connectBundles("large","test",()=>[{app:{page:{bundle:ref}}}],false);
      window.DecompressionStream=class {constructor(){throw Error("Unpacked twice");}};
    },ref);
    await p.context().setOffline(true);
    const result=await p.evaluate(async ref=>{
      const start=performance.now();
      const {assets,html}=await window.c.openBundle(ref,()=>{throw Error("Transferred twice");});
      const last=await assets.get("levels/127").slice(-1).arrayBuffer();
      return {ms:Math.round(performance.now()-start),html,files:assets.size,last:new Uint8Array(last)[0]};
    },ref);
    console.log("Offline package",ref.bytes,"bytes in",result.ms,"ms");
    assert.deepEqual([result.html,result.files,result.last],["ready",128,127]);
    await p.close();
  });
  if (process.env.AMS_TEST_SPIDER_HTML) await t.test("Choose the original game and artwork in Create app",async()=>{
    const p=await device();
    const click=(root,name)=>root.getByRole("button",{name,exact:true}).first().click();
    await click(p,"Launcher menu");
    await click(p.getByRole("group",{name:"Launcher controls"}),"Apps");
    await click(p,"Create app");
    const dialog=p.locator("dialog[open]").last();
    await dialog.getByLabel("App name").fill("Spider Solitaire");
    await dialog.getByRole("radio",{name:"Self-contained app"}).check();
    await dialog.getByRole("radio",{name:"Public"}).check();
    if(process.env.AMS_TEST_SPIDER_ICON) {
      await click(dialog,"Choose app icon");
      await dialog.getByLabel("Custom app icon").setInputFiles(process.env.AMS_TEST_SPIDER_ICON);
      await dialog.getByRole("button",{name:"Reset",exact:true,disabled:false}).waitFor();
      await click(dialog,"Done");
    }
    await click(dialog,"Next");
    await dialog.getByLabel("HTML file").setInputFiles(process.env.AMS_TEST_SPIDER_HTML);
    await click(dialog,"Go to Review");
    await dialog.getByLabel("Open after creating").waitFor();
    await click(dialog,"Create app");
    await dialog.waitFor({state:"hidden"});
    const made=(await run(p,"list")).find(row=>row.name==="Spider Solitaire");
    const copy=await run(p,"export",{id:made.id,...dry});
    assert.equal(copy.visibility,"public");
    if (process.env.AMS_TEST_SPIDER_ICON) assert.ok(copy.icon.startsWith("data:image/png;"));
    const pageText=copy.page.bundle ? await p.evaluate(async ref=>(await (await import("/src/bundle-cache.ts")).openBundle(ref)).html,copy.page.bundle) : copy.page.html;
    assert.ok(pageText===await readFile(process.env.AMS_TEST_SPIDER_HTML,"utf8"));
    const original=(await run(p,"inspect",{id:made.id})).record;
    await click(p.locator(".pages"),"App Library");
    const panel=p.getByRole("region",{name:"App Library"});
    await click(panel,"Manage Spider Solitaire");
    await click(panel,"Edit app");
    const editor=p.getByRole("dialog",{name:"Edit app"});
    assert.equal(await editor.getByLabel("New version").inputValue(),"1.0.1");
    await click(editor,"Go to Review");
    await click(editor,"Save & share");
    await p.getByRole("heading",{name:"Share Spider Solitaire"}).waitFor();
    const saved=(await run(p,"inspect",{id:made.id})).record;
    assert.equal(saved.instance,original.instance);
    assert.equal(saved.app.version,"1.0.1");
    assert.equal(saved.app.icon,copy.icon);
    assert.ok(saved.app.page.html===copy.page.html);
    await p.close();
  });
  await t.test("App Library groups by purpose and reveals matches inside collapsed categories",async()=>{
    const p=await device(true);
    const add=(name,tags)=>run(p,"create",{package:JSON.stringify({
      format:"ams.app/v1",id:"test."+name.toLowerCase(),name,tags,version:"1.0.0",
      view:"page",page:{html:"<p>Test</p>",multiplayer:false}
    })});
    await add("Calendar",["Co-Editing","Essentials","Planning"]);
    await add("Clock",["essentials","Co-Editing"]);
    await add("Chess",["Games","Planning","Co-Editing"]);
    await add("Unsorted",["Co-Editing"]);
    await add("Untagged",[]);
    for(let i=0;i<7;i++) await add("Tool"+i,["Utilities","Planning","Co-Editing"]);
    await p.locator(".pages").getByRole("button",{name:"App Library",exact:true}).first().click();
    const panel=p.getByRole("region",{name:"App Library",exact:true});
    const mine=panel.getByRole("region",{name:"Made by you",exact:true});
    const search=panel.getByRole("searchbox",{name:"Search App Library"});
    const button=name=>mine.getByRole("button",{name});
    await button("Expand all").waitFor();
    assert.equal(await mine.getByRole("heading",{level:3}).count(),4);
    assert.equal(await button(/Co-Editing|Planning/).count(),0);
    assert.equal(await button(/Open /).count(),0);
    assert.equal(await mine.locator('[title="Calendar"]').count(),1);
    await button(/Essentials 2/).click();
    await button("Manage Clock").click();
    await button("App settings").waitFor();
    await search.fill("Planning");
    await button("Open Chess").waitFor();
    assert.equal(await button(/Open /).count(),9);
    await mine.getByRole("heading",{name:"Games",exact:true}).waitFor();
    await search.fill("Co-Editing");
    assert.equal(await button(/Open /).count(),11);
    await search.fill("");
    await button("Open Calendar").waitFor();
    assert.equal(await button(/Open /).count(),2);
    assert.equal(await button("App settings").count(),0);
    await p.setViewportSize({width:1160,height:900});
    await button("Expand all").click();
    assert.equal(await button(/Open /).count(),12);
    await button("Collapse all").click();
    assert.equal(await button(/Open /).count(),0);
    await button(/Other apps 2/).click();
    await button("Open Unsorted").waitFor();
    await button("Open Untagged").waitFor();
    await p.close();
  });
  await t.test("App Library manages icons, edits and updates a copy in place", async()=>{
    const p=await device(true);
    const id="test.update";
    const game={format:"ams.app/v1",id,name:"Card table",visibility:"public",version:"1.9.9",view:"page",
      desktop:"main-if-open",page:{html:"<h1>Deal</h1>",multiplayer:false}};
    const click=(root,name)=>root.getByRole("button",{name,exact:true}).first().click();
    const initial=await run(p,"install",{package:JSON.stringify(game)});
    const instance=initial.record.instance;
    assert.ok((await run(p,"library")).some(row=>row.id==="builtin:library"));
    assert.equal((await run(p,"hide",{id,...dry})).hidden,false);
    assert.equal((await run(p,"hide",{id})).hidden,true);
    assert.equal((await run(p,"show",{id})).hidden,false);
    const pinned=await run(p,"hide",{id:"builtin:rooms"});
    assert.ok(pinned.clearsQuickLaunch && pinned.hidden && !pinned.quickLaunch);
    await run(p,"show",{id:"builtin:rooms"});
    const panel=p.getByRole("region",{name:"App Library"});
    await click(p.locator(".pages"),"App Library");
    await panel.waitFor();
    const received=panel.getByRole("region",{name:"Shared with you"});
    await received.getByText("Your copy", {exact:true}).waitFor();
    await received.getByRole("button",{name:"Open Card table"}).waitFor();
    await panel.getByRole("region",{name:"Built into AMS"}).waitFor();
    assert.equal(await panel.getByRole("button",{name:"Open App Library",exact:true}).count(),0);
    await click(panel,"Manage App Library");
    await panel.getByRole("button",{name:"App settings",exact:true}).waitFor();
    await click(panel,"Manage App Library");
    if(process.env.AMS_LIBRARY_HOME_SHOT) await p.screenshot({path:process.env.AMS_LIBRARY_HOME_SHOT});
    await click(panel,"Received");
    assert.equal(await panel.getByRole("region",{name:"Built into AMS"}).count(),0);
    await click(panel,"Manage Card table");
    await panel.getByRole("button",{name:"App settings",exact:true}).waitFor();
    assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(process.env.AMS_LIBRARY_SHOT) await p.screenshot({path:process.env.AMS_LIBRARY_SHOT});
    await click(panel,"Remove from Home");
    await click(p.getByRole("dialog"),"Remove from Home");
    await click(panel,"Hidden");
    await panel.getByRole("button",{name:"Add Card table to Home"}).waitFor();
    await click(panel,"Manage Card table");
    await click(panel,"Edit app");
    const editor=p.getByRole("dialog",{name:"Edit app"});
    assert.equal(await editor.getByLabel("New version").inputValue(),"1.9.10");
    await editor.getByLabel("App name").fill("My table");
    await click(editor,"Next");
    assert.equal(await editor.getByLabel("Page source").inputValue(),game.page.html);
    await editor.getByLabel("Page source").fill("<h1>Custom</h1>");
    await click(editor,"Go to Review");
    await click(editor,"Save changes");
    await editor.waitFor({state:"hidden"});
    const changed=(await run(p,"inspect",{id})).record;
    assert.equal(changed.instance,instance);
    assert.equal(changed.app.name,"My table");
    assert.equal(changed.app.desktop,"main-if-open");
    assert.equal(changed.app.page.html,"<h1>Custom</h1>");
    assert.equal(changed.source,"copy");
    await panel.getByRole("button",{name:"Add My table to Home"}).waitFor();
    const next={...game,version:"1.10.0",page:{...game.page,html:"<h1>New deal</h1>"}};
    await click(panel,"Install app");
    await p.getByLabel("Open app file").setInputFiles({name:"Next.amsapp",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(next))});
    const update=p.getByRole("dialog",{name:"Update app"});
    await update.getByText(/replaces your edits/).waitFor();
    await click(update,"Update");
    await click(update,"Open");
    await p.frameLocator('iframe[title="Card table"]').getByText("New deal").waitFor();
    assert.equal((await run(p,"inspect",{id})).record.instance,instance);
    await click(p,"Back");
    if (!await panel.isVisible()) await click(p.locator(".pages"),"App Library");
    await click(panel,"Hidden");
    await click(panel,"Add Card table to Home");
    await click(panel,"All");
    await click(panel,"Manage Card table");
    await click(panel,"Remove from fleet");
    await click(p.getByRole("dialog"),"Cancel");
    assert.equal((await run(p,"inspect",{id})).record.instance,instance);
    await click(panel,"Remove from fleet");
    await click(p.getByRole("dialog"),"Confirm removal");
    await panel.getByRole("button",{name:"Manage Card table"}).waitFor({state:"detached"});
    assert.equal((await run(p,"list")).length,0);
    await p.close();
  });
  await t.test("Home creates a page without asking for fleet access",async()=>{
    const click=(p,name)=>p.getByRole("button",{name,exact:true}).first().click();
    await click(a,"Launcher menu");
    await click(a.getByRole("group",{name:"Launcher controls"}),"Apps");
    await click(a,"Create app");
    const dialog=a.locator("dialog[open]").last();
    await dialog.getByLabel("App name").fill("Pocket score");
    await dialog.getByRole("radio",{name:"Self-contained app"}).check();
    await click(dialog,"Next");
    assert.equal(await dialog.getByLabel("Use the main window when open").isChecked(),false);
    await dialog.getByLabel("Page source").fill("<h1>Five points</h1>");
    await dialog.getByLabel("Enable multiplayer rooms").check();
    await click(dialog,"Go to Review");
    await dialog.getByLabel("Open after creating").waitFor();
    assert.equal(await dialog.getByText("Access on this device").count(),0);
    await click(dialog,"Create app");
    await dialog.waitFor({state:"hidden"});
    const made=(await run(a,"list")).find(item=>item.name==="Pocket score");
    assert.equal(made.view,"page");
    assert.equal(made.visibility,"requestable");
    assert.equal((await run(a,"inspect",{id:made.id})).record.app.desktop,"window");
    await run(a,"remove",{id:made.id,yes:true});
  });
  await t.test("Server launches without a database, client requires both database and media",async()=>{
    await a.evaluate(async()=>{
      const app=window.demo;
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      const {hostFolders}=await import("/src/app-folder-sources.svelte.ts");
      app.localNode.id=app.localId="studiohost";
      app.localNode.label="Studio computer";
      app.myListening=[{id:"tcp:5432",port:5432,kind:"tcp",name:"PostgreSQL",scheme:"tcp",loopback:true,process:"postgres",title:""}];
      app.exposedSites={...app.exposedSites,"tcp:5432":"Project database"};
      app.syncLocalSites();
      app.localNode.features=[...(app.localNode.features??[]),"files"];
      hostFolders.desktop=true;
      hostFolders.pick=async()=>"/studio/media";
      hostFolders.register=async()=>({id:"studio-media",label:"Media",path:"/studio/media"});
      await hostFolders.choose("studiohost",()=>true);
      window.launches=[];
      window.programs=new Set();
      registerBrowserBackend({local_client:req=>{
        if(!window.programs.has(req.subject)) return null;
        if(req.action==="launch")window.launches.push(req);
        return {path:"Davinci.exe",digest:"fixture"};
      }});
    });
    const serverDef=JSON.parse(await example("davinci-server.amsapp"));
    const client=JSON.parse(await example("davinci-client.amsapp"));
    for (const def of [serverDef,client]) {
      const {id}=def, file={package:JSON.stringify(def)};
      await run(a,"validate",file);
      await run(a,"create",{...file,...dry});
      await run(a,"create",file);
      if(def===client){
        await assert.rejects(run(a,"setup",{id,yes:true}),/Bind/);
        const {services,folders}=await run(a,"resources");
        await run(a,"bind",{id,service:services.find(s=>s.ref.site==="tcp:5432").key,
          drive:[folders.find(f=>f.ref.id==="studio-media").key]});
      }
      await assert.rejects(run(a,"setup",{id,yes:true}),/Select the local program/);
      const {subject}=await run(a,"program",{id,yes:true});
      await a.evaluate(key=>window.programs.add(key),subject);
      const plan=await run(a,"setup",{id,...dry});
      assert.equal(plan.actions.length,def===client?3:1);
      assert.equal(plan.saved,false);
      await run(a,"setup",{id,yes:true});
      if (def===client) {
        await a.evaluate(()=>{window.listening=window.demo.myListening;window.demo.myListening=[];});
        await assert.rejects(run(a,"launch",{id}),/unavailable/);
        await a.evaluate(()=>{window.demo.myListening=window.listening;});
      }
      assert.equal((await run(a,"launch",{id})).launched,"program");
      const home=await a.evaluate(async id=>{
        const {launchUserApp}=await import("/src/user-app-launch.ts");
        const {catalog}=await import("/src/ui/tasks/catalog.ts");
        const library=window.testLibrary;
        return launchUserApp(library,library.installed.find(r=>r.app.id===id),()=>catalog([]));
      },id);
      assert.equal(home,"program");
      assert.equal((await run(a,"export",{id})).binding,undefined);
    }
    const launches=await a.evaluate(()=>window.launches);
    assert.deepEqual(launches.map(l=>l.port),[undefined,undefined,5432,5432]);
    const id=client.id;
    const updated=await run(a,"update",{id,package:JSON.stringify({...client,version:"1.1.1"})});
    assert.deepEqual(updated.record.attachments,updated.previous.attachments);
    assert.equal(updated.setup.launch,true);
    assert.equal((await run(a,"launch",{id})).launched,"program");
    const {folders}=await run(a,"resources");
    const key=folders.find(f=>f.ref.id==="studio-media").key;
    const shortcut={...client,version:"1.1.2",setup:{...client.setup,drives:[]}};
    await run(a,"edit",{id,package:JSON.stringify(shortcut),folder:key});
    const before=await run(a,"inspect",{id});
    assert.equal(before.setup.launch,false);
    const change={id,package:JSON.stringify({...client,version:"1.1.3"}),drive:[key],"clear-folder":true};
    await assert.rejects(run(a,"edit",{...change,drive:["missing"]}));
    const preview=await run(a,"edit",{...change,...dry});
    assert.deepEqual(preview.record.attachments.drives,[before.record.folder]);
    assert.equal((await run(a,"inspect",{id})).record.app.version,"1.1.2");
    const saved=await run(a,"edit",change);
    assert.equal(saved.record.instance,before.record.instance);
    assert.deepEqual(saved.record.binding,before.record.binding);
    assert.equal(saved.record.folder,undefined);
    assert.equal(saved.setup.launch,true);
    assert.equal((await run(a,"launch",{id})).launched,"program");
    await run(a,"remove",{id,yes:true});
  });
  const b=await device(true);
  const game=JSON.parse(await example("high-tide.json"));
  game.page.html=await example("high-tide.html");
  game.signal="ws://127.0.0.1:"+signal.address().port;
  const {id}=game, file={package:JSON.stringify(game)};
  const room=(p,action,options={})=>run(p,"room",{id,action,...options});
  // Playwright checks a predicate's truthiness synchronously. Poll the
  // resolved status and use the same snapshot that satisfied the wait.
  async function waitForRoom(p, field){
    const deadline=Date.now()+8500;
    for(;;){
      const state=await room(p,"status");
      if(state[field]) return state;
      if(Date.now()>=deadline) assert.fail(`Missing room ${field} while ${state.status}`);
      await delay(50);
    }
  }
  async function approve(){
    for(const p of [a,b]){
      const {request}=await waitForRoom(p,"request");
      await assert.rejects(room(p,"accept",{request:"old"}));
      await room(p,"accept",{request});
    }
  }
  const frame=p=>p.frameLocator('iframe[title="High Tide"]');
  async function snapshotTime(p,id){
    return p.evaluate(async id=>{
      const {readSnapshot}=await import("/src/widget-snapshot.ts");
      return (await readSnapshot(window.testLibrary.installed.find(r=>r.app.id===id)))?.at;
    },id);
  }
  async function waitForSnapshot(p,id,after=0){
    const deadline=Date.now()+7500;
    while(Date.now()<deadline){
      if(await snapshotTime(p,id)>after) return;
      await delay(80);
    }
    assert.fail("Missing snapshot for "+id);
  }
  await t.test("A web app widget caches its snapshot and respects Cancel, Save and CLI choices",async()=>{
    const p=await device();
    try {
      // A separator in a license comment is valid HTML but breaks an XML image.
      const page={...game.page,html:"<!-- Cards -- practice -->"+game.page.html};
      await run(p,"create",{package:JSON.stringify({...game,page})});
      const exported=await run(p,"export",{id});
      const widget=await run(p,"widget",{id,size:"large"});
      const setting=async()=>(await run(p,"library")).find(x=>x.id===id).widgets[0].snapshot;
      assert.equal(await setting(),"on");
      assert.equal(await snapshotTime(p,id),undefined);
      await run(p,"launch",{id});
      await frame(p).locator("#hand button").first().waitFor();
      await waitForSnapshot(p,id);
      const first=await snapshotTime(p,id);
      await frame(p).locator("#hand button").first().click();
      await p.evaluate(()=>window.dispatchEvent(new Event("focus")));
      await waitForSnapshot(p,id,first);
      await p.getByRole("button",{name:"Back",exact:true}).first().click();
      const tile=p.locator('[data-home-widget="'+widget.id+'"]');
      const image=tile.getByRole("img",{name:/Snapshot from/});
      await image.waitFor();
      const share=tile.getByRole("button",{name:"Share",exact:true});
      assert.equal((await share.innerText()).trim(),"");
      assert.ok(await share.evaluate(b=>b.offsetWidth<=2.2*parseFloat(getComputedStyle(document.documentElement).fontSize)));
      await share.click();
      const composer=p.getByRole("dialog").filter({hasText:"Share "+game.name});
      await composer.waitFor();
      await composer.getByRole("button",{name:"Close",exact:true}).click();
      await composer.waitFor({state:"hidden"});
      assert.ok(await image.evaluate(async img=>{
        await img.decode();
        return img.src.startsWith("data:image/jpeg;base64,") && img.naturalWidth<=480 && img.naturalWidth>0;
      }));
      assert.deepEqual(await run(p,"export",{id}),exported);
      assert.ok(!JSON.stringify(await run(p,"library")).includes("data:image/jpeg"));
      await run(p,"widget",{id,snapshot:"off",...dry});
      assert.equal(await setting(),"on");
      const dialog=p.getByRole("dialog",{name:"Edit widget"});
      const toggle=dialog.getByRole("switch",{name:/Automatically update snapshot/});
      for(const action of ["Cancel","Save"]){
        await tile.click({button:"right"});
        await p.getByText("Edit widget",{exact:true}).filter({visible:true}).first().click();
        await toggle.waitFor();
        assert.equal(await toggle.isChecked(),true);
        await toggle.click();
        await dialog.locator(".snapshot img").waitFor({state:"hidden"});
        await dialog.getByRole("button",{name:action,exact:true}).click();
        if(action==="Cancel") assert.ok(await snapshotTime(p,id));
      }
      await image.waitFor({state:"hidden"});
      assert.equal(await setting(),"off");
      assert.equal(await snapshotTime(p,id),undefined);
      await run(p,"launch",{id});
      await frame(p).locator("#hand button").first().waitFor();
      await delay(1350);
      assert.equal(await snapshotTime(p,id),undefined);
      await run(p,"widget",{id,snapshot:"on"});
      assert.equal(await setting(),"on");
      await assert.rejects(run(p,"widget",{id,snapshot:"bad"}),/--snapshot/);
      await assert.rejects(run(p,"widget",{id:"builtin:devices",snapshot:"on"}),/web app/);
    } finally { await p.close(); }
  });
  await t.test("Back from a web app handles window blur during frame removal",async()=>{
    const errorCount=errors.length;
    const p=await device();
    const url="https://studio.example.org/start", id="studio.back";
    try {
      await p.route(url,route=>route.fulfill({contentType:"text/html",body:"<input>"}));
      await run(p,"create",{package:JSON.stringify({format:"ams.app/v1",id,name:"Studio",visibility:"public",
        view:"connection",client:{kind:"browser",server:false,url}})});
      await run(p,"launch",{id});
      const frame=p.locator('iframe[title="Studio"]');
      await frame.contentFrame().locator("input").click();
      await frame.evaluate(async el=>{
        const {inbox}=await import("/src/chat.svelte.ts");
        // WebView can fire blur inside remove(). Chrome usually fires it earlier.
        customElements.define("blur-on-remove",class extends HTMLElement {
          disconnectedCallback() {
            window.dispatchEvent(new Event("blur"));
            window.attentiveAfterBlur=inbox.attentive();
          }
        });
        el.parentNode.appendChild(document.createElement("blur-on-remove"));
      });
      await p.getByRole("button",{name:"Back",exact:true}).first().click();
      await frame.waitFor({state:"detached"});
      assert.equal(await p.evaluate(()=>window.demo.taskLocation.page),"home");
      assert.equal(await p.evaluate(()=>window.attentiveAfterBlur),false);
      await p.keyboard.press("Shift");
      assert.equal(await p.evaluate(async()=>(await import("/src/chat.svelte.ts")).inbox.attentive()),true);
      assert.deepEqual(errors.slice(errorCount),[]);
    } finally { await p.close(); }
  });
  await t.test("Widget JPEG follows a fleet layout to another device without opening the app",async t=>{
    const pc=await device(),phone=await device(true);
    t.after(()=>Promise.all([pc.close(),phone.close()]));
    // Isolated browser profiles. Only the Fleetfiles peer and replication of
    // the canvas records are fixtures. No sharing of browser caches.
    for(const p of [pc,phone])await p.evaluate(async()=>{
      const {digest}=await import("/src/widget-file.ts");
      const app=window.demo;
      const lookup=app.machineByAnyId.bind(app);
      app.machineByAnyId=id=>id==="files-peer"?{id,online:true}:lookup(id);
      app.webFleetPeers=["files-peer"];
      window.files={ledger:[],bytes:[]};
      window.reads=0;
      app.webLedger={
        index:async()=>window.files.ledger,
        write:async(peer,actor,path,counter,file)=>{
          const directory=file==="directory";
          const data=directory?new Uint8Array():new Uint8Array(await file.arrayBuffer());
          if(!directory)window.files.bytes=[...data];
          window.files.ledger.push({operation:String(counter),version:{actor,counter},path,
            kind:directory?"directory":"file",size:data.length,tombstone:false,sha256:directory?null:digest(data)});
        },
        read:async()=>{window.reads++;return new Blob([Uint8Array.from(window.files.bytes)])},
      };
    });
    await run(pc,"create",file);
    const widget=await run(pc,"widget",{id});
    await run(pc,"launch",{id});
    await frame(pc).locator("#hand button").first().waitFor();
    await waitForSnapshot(pc,id);
    await pc.waitForFunction(()=>window.testLibrary.widgetImages.size===1);
    const transfer=()=>pc.evaluate(()=>({records:window.testLibrary.preview(),files:window.files}));
    const first=await transfer();
    assert.equal(first.files.ledger.length,2);
    assert.match(first.files.ledger[1].path,/^Desktop\/Widget snapshots\/widget-[\w.-]+-[0-9a-f]{32}\.jpg$/);
    assert.ok(!JSON.stringify(first.records).includes("data:image/jpeg"));
    const deliver=({records,files})=>phone.evaluate(({records,files})=>{
      if(files)window.files=files;
      localStorage.setItem("ams.apps.preview.v1",JSON.stringify(records));
      window.dispatchEvent(new StorageEvent("storage",{key:"ams.apps.preview.v1"}));
    },{records,files});
    await deliver({records:first.records});
    await phone.waitForFunction(()=>window.testLibrary.widgetImages.size===1);
    const img=phone.locator('[data-home-widget="'+widget.id+'"] .snapshot img');
    await delay(180);
    assert.equal(await img.count(),0,"Wait for the body without launching the app");
    await phone.evaluate(files=>{window.files={...files,bytes:[1,2,3]};window.dispatchEvent(new Event("focus"))},first.files);
    await phone.waitForFunction(()=>window.reads===1);
    assert.equal(await img.count(),0,"A mismatched body must never become the preview");
    await phone.evaluate(files=>{window.files=files;window.dispatchEvent(new Event("focus"))},first.files);
    await img.waitFor();
    assert.equal(await img.evaluate(async el=>{await el.decode();return el.src}),
      "data:image/jpeg;base64,"+Buffer.from(first.files.bytes).toString("base64"));
    assert.equal(await phone.locator('iframe[title="High Tide"]').count(),0);
    await frame(pc).locator("#hand button").first().click();
    await pc.evaluate(()=>window.dispatchEvent(new Event("focus")));
    await pc.waitForFunction(hash=>[...window.testLibrary.widgetImages.values()][0]?.sha256!==hash,first.files.ledger[1].sha256);
    const next=await transfer();
    assert.equal(next.files.ledger.length,3);
    assert.equal(next.files.ledger[2].path,first.files.ledger[1].path);
    await deliver(next);
    await pollUntil(()=>img.getAttribute("src"),s=>s==="data:image/jpeg;base64,"+Buffer.from(next.files.bytes).toString("base64"),"new widget image");
    await phone.evaluate(()=>window.testLibrary.activeLayout="other");
    await img.waitFor({state:"hidden"});
    await phone.evaluate(()=>window.testLibrary.activeLayout="");
    await img.waitFor();
    await phone.evaluate(async id=>{
      const {snapshotKey,setSnapshot}=await import("/src/widget-snapshot.ts");
      await setSnapshot(snapshotKey(window.testLibrary.installed.find(r=>r.app.id===id)),false);
    },id);
    await img.waitFor({state:"hidden"});
    assert.equal(await snapshotTime(phone,id),undefined);
    assert.equal(await phone.evaluate(()=>window.reads),3);
  });
  await t.test("A hosted widget requests pixels only from the open site",async()=>{
    const p=await device();
    const url="https://studio.example.org/start";
    const id="studio.widget", app={format:"ams.app/v1",id,name:"Studio",visibility:"public",
      view:"connection",client:{kind:"browser",server:false,url}};
    try {
      let visits=0;
      await p.route(url,route=>{
        visits++;
        return route.fulfill({contentType:"text/html",body:`<canvas width="220" height="120"></canvas>
          <script>
            addEventListener("message",async e=>{
              if(e.source!==parent||e.data?.kind!=="ams.widget-snapshot/v1") return;
              const canvas=document.querySelector("canvas"),ctx=canvas.getContext("2d");
              ctx.fillStyle="teal";ctx.fillRect(0,0,220,120);
              const pixels=await createImageBitmap(canvas);
              e.ports[0].postMessage(pixels,[pixels]);
            });
          </script>`});
      });
      await run(p,"create",{package:JSON.stringify(app)});
      const widget=await run(p,"widget",{id});
      const tile=p.locator('[data-home-widget="'+widget.id+'"]');
      assert.equal(visits,0);
      await run(p,"launch",{id});
      const site=p.frameLocator('iframe[title="Studio"]');
      await site.locator("canvas").waitFor();
      await waitForSnapshot(p,id);
      await p.getByRole("button",{name:"Back",exact:true}).first().click();
      await tile.locator(".snapshot img").waitFor();
      assert.equal(visits,1);
      await run(p,"widget",{id,snapshot:"off"});
      assert.equal(await snapshotTime(p,id),undefined);
      await tile.locator(".snapshot img").waitFor({state:"hidden"});
    } finally { await p.close(); }
  });
  await t.test("Only an original Chat card addressed to this fleet installs",async()=>{
    await b.evaluate(async game=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      const {chatInvitation}=await import("/src/fleet-apps.ts");
      const app={...game,visibility:"private",id:"ams.examples.private-duel"};
      const invite={format:"ams.invite/v1",type:"copy",app};
      const card=to=>chatInvitation(invite,{from:"inviter",to});
      window.received=card(inbox.me);
      window.privateText=card("someone-else");
      inbox.supportsChanges=true;
      inbox.threads=[{key:"friend",kind:"fleet",title:"Studio",peers:[]}];
      inbox.search=async()=>[{thread:"friend",seq:41,id:"card",author:"inviter",text:window.privateText.slice(0,240)}];
      inbox.originalMessage=async hit=>({...hit,text:window.privateText});
    },game);
    const {items:[card]}=await run(b,"inbox");
    assert.equal(card.name,game.name);
    const request={id:card.key};
    await assert.rejects(run(b,"receive",{...request,yes:true}),/addressed/);
    const text=await b.evaluate(()=>window.privateText=window.received);
    await assert.rejects(run(b,"install",{package:text}),/original Chat/);
    assert.ok((await run(b,"receive",{...request,...dry})).installing.length);
    const entry=await run(b,"receive",{...request,yes:true});
    assert.equal(entry.record.source,"copy");
    assert.equal(entry.permissions,undefined);
    await run(b,"remove",{id:entry.record.app.id,yes:true});
  });
  await t.test("Play together from Chat binds verified friends, waits for Start and accepts a CLI invite",async()=>{
    // Give both players a working primary venue. test-independent.mjs
    // exercises fallback separately with the primary deliberately offline.
    const pool=relay("myownmesh.com");
    const pages=[await device(),await device(true)];
    const ids=["a".repeat(52),"b".repeat(51)+"a"];
    const thread="fleet:table";
    const def=JSON.parse(await example("high-tide.json"));
    def.page={multiplayer:true,players:4,html:'<h1>Waiting</h1><script>ams.on("state",s=>document.querySelector("h1").textContent=s.connected?"Playing":"Waiting");ams.on("message",()=>{})</script>'};
    const status=(p,action="status",input={})=>run(p,"room",{id:def.id,action,...input});
    for (const [i,p] of pages.entries()) {
      await p.routeWebSocket("**/*",socket=>pool.connect(socket));
      await p.route(/\/ams-(browser-core|chat-v2)(_bg\.wasm|\.js)(\?.*)?$/,route=>{
        const file=new URL(route.request().url()).pathname.split("/").at(-1);
        return route.fulfill({path:fileURLToPath(new URL("./dist-browser/app/runtime/"+file,import.meta.url)),
          contentType:file.endsWith(".js")?"text/javascript":"application/wasm"});
      });
      await p.exposeFunction("sendPair",async packet=>{
        if(JSON.stringify(packet).includes("ams.play/1"))throw Error("Unsealed identity check");
        if(!pages[1-i].isClosed())await pages[1-i].evaluate(({peer,packet,thread})=>window.pair.receive(peer,thread,packet,"test"),
          {peer:ids[i],packet,thread});
      });
      await p.evaluate(async({ids,i,thread})=>{
        const {inbox}=await import("/src/chat.svelte.ts");
        const {loadBrowserCore}=await import("/src/browser/browser-presence.ts");
        const {createChat}=await import("/src/browser/browser-chat.ts");
        window.player=inbox;
        const side=(key,name)=>({key,name,anchor:key,devices:[{key,label:name}],fleet:true});
        window.demo.direct={...window.demo.direct,links:[
          {id:"table",local:side(window.demo.localId,"Home"),remote:side(ids[1-i],i?"Chris":"Alex")}]};
        await inbox.refresh();
        window.pair=createChat(await loadBrowserCore(),(_peer,_route,_channel,data)=>{
          void window.sendPair(typeof data==="function"?data("test"):data);return true;
        },e=>{window.fail=String(e);},()=>undefined);
        window.introduce=()=>window.pair.reconcile({me:ids[i],space:"test",name:"Test",device:"Test",inFleet:true,
          peers:{[ids[1-i]]:{thread,online:true,name:i?"Chris":"Alex"}}});
        window.hold=i===1;
        inbox.play=async(thread,device,value)=>{
          const packet={action:"play",thread,device,value};
          if(window.hold){window.proof=packet;return false;}
          return window.pair.action(packet);
        };
        window.addEventListener("allmystuff://chat-play",event=>window.proofReceived=event.detail.data);
        window.demo.showTask({page:"rooms",selected:thread});
      },{ids,i,thread});
      await run(p,"create",{package:JSON.stringify(def)});
    }
    const [host,guest]=pages;
    await Promise.all(pages.map(p=>p.evaluate(()=>window.introduce())));
    for(const p of pages)await pollUntil(()=>p.evaluate(()=>window.pair.action({action:"list"})),
      state=>state.securePeers.length===1,"the verified Chat peer");
    const preview=await status(host,"invite",{fleet:thread,...dry});
    assert.equal(preview.sent,false);
    assert.equal((await status(host)).status,"Offline");
    await host.evaluate(thread=>window.demo.showTask({page:"rooms",selected:thread}),thread);
    await host.locator("button.resource").last().click();
    const offer=host.getByRole("dialog",{name:"Send an AllMyStuff resource"});
    await offer.getByRole("button",{name:"Play a game",exact:true}).click();
    await offer.getByRole("button",{name:"High Tide"}).click();
    await host.getByText(/Waiting for Alex/).waitFor();
    const card=await host.evaluate(()=>window.player.demo.at(-1));
    assert.ok(card.text.startsWith("AMS app · High Tide"));
    await guest.evaluate(async({card,thread,author})=>{
      window.player.demo.push({...card,author,name:"Chris",thread});
      await window.player.refresh();
      window.demo.showTask({page:"rooms",selected:thread});
    },{card,thread,author:ids[0]});
    await guest.getByRole("button",{name:"Decline",exact:true}).waitFor();
    if(process.env.AMS_PLAY_SHOTS)await guest.screenshot({path:process.env.AMS_PLAY_SHOTS+"-invite.png"});
    assert.equal(await guest.locator(".game-invite .room").count(),0);
    await guest.getByRole("button",{name:"Join game",exact:true}).click();
    await guest.waitForFunction(()=>window.proof);
    const proof=await guest.evaluate(()=>window.proof);
    // A different thread or a different venue signer must leave both
    // reviews pending, even when the latter arrives over pinned Chat.
    await host.evaluate(({device,data})=>window.dispatchEvent(new CustomEvent("allmystuff://chat-play",{
      detail:{thread:"fleet:other",device,data}})),{device:ids[1],data:proof.value});
    const packet=JSON.parse(proof.value);
    packet[8]="0".repeat(64);
    const invalid=JSON.stringify(packet);
    await guest.evaluate(value=>window.pair.action({...window.proof,value}),invalid);
    await host.waitForFunction(value=>window.proofReceived===value,invalid);
    for(const p of pages)assert.ok((await status(p)).request);
    await guest.evaluate(()=>{window.hold=false;return window.pair.action(window.proof);});
    const start=host.getByRole("button",{name:"Start game",exact:true});
    await host.locator(".seat").filter({hasText:"Alex"}).getByText("Ready").waitFor({timeout:14000}).catch(async e=>{
      for(const p of pages)console.log("play",await status(p),await p.evaluate(()=>window.fail));
      throw e;
    });
    for(const [i,p] of pages.entries()){
      const state=await status(p);
      assert.equal(state.players[0].name,i?"Chris":"Alex");
      assert.equal(state.connected,0);
      assert.ok(state.lobby);
      assert.equal(state.request,undefined);
    }
    if(process.env.AMS_PLAY_SHOTS)await host.screenshot({path:process.env.AMS_PLAY_SHOTS+"-host.png"});
    await start.click();
    for (const p of pages)await frame(p).getByText("Playing").waitFor();
    await status(host,"leave");
    await status(guest,"leave").catch(()=>{});
    await host.evaluate(thread=>window.demo.showTask({page:"rooms",selected:thread}),thread);
    await host.locator("button.resource").last().waitFor();
    const sent=await status(host,"invite",{fleet:thread,yes:true});
    assert.equal(sent.sent,true);
    assert.equal(sent.recipient,"Alex");
    const second=await host.evaluate(()=>window.player.demo.at(-1));
    await guest.evaluate(({card,author,thread})=>{
      const message={...card,thread,author,seq:99,id:"second"};
      window.player.supportsChanges=true;
      window.player.search=async()=>[message];
      window.player.originalMessage=async()=>message;
    },{card:second,author:ids[0],thread});
    const {items:[invitation]}=await run(guest,"inbox");
    assert.equal((await status(guest,"join",{request:invitation.key,...dry})).author,ids[0]);
    await assert.rejects(status(guest,"join",{request:invitation.key,code:"123456789",yes:true}),/matching game/);
    await status(guest,"decline",{request:invitation.key,...dry});
    assert.deepEqual((await status(host)).waiting,["Alex"]);
    const refused=await status(guest,"decline",{request:invitation.key,yes:true});
    assert.ok(refused.declined && refused.notified);
    await host.waitForFunction(()=>window.proofReceived?.includes("ams.decline/1"));
    assert.deepEqual((await status(host)).waiting,[]);
    await status(host,"leave");
    // A live drop-in game stays mounted on both ends of a Chat handoff.
    def.id="example.flight";
    def.name="Flight";
    const flight=p=>p.frameLocator('iframe[title="Flight"]');
    def.page.dropIn=true;
    for (const p of pages) {
      await run(p,"create",{package:JSON.stringify(def)});
      await p.evaluate(id=>window.demo.showTask({page:"userApp",selected:id}),def.id);
      await flight(p).getByText("Waiting").waitFor();
      await flight(p).locator("h1").evaluate(el=>el.dataset.quest="37");
    }
    await host.evaluate(async ({id,thread})=>{
      const {openPlay}=await import("/src/play-together.ts");
      openPlay(window.testLibrary.installed.find(r=>r.app.id===id),{thread});
    },{id:def.id,thread});
    await pollUntil(()=>status(host),state=>state.waiting?.includes("Alex"),"the drop-in invitation");
    const live=await host.evaluate(()=>window.player.demo.at(-1));
    await guest.evaluate(async({card,author,thread,id})=>{
      const {openInvitation}=await import("/src/play-together.ts");
      const {readChatInvitation}=await import("/src/fleet-apps.ts");
      openInvitation(window.testLibrary.installed.find(r=>r.app.id===id),{thread,author},readChatInvitation(card.text).link);
    },{card:live,thread,author:ids[0],id:def.id});
    for (const p of pages) {
      await flight(p).getByText("Playing").waitFor();
      assert.equal(await flight(p).locator("h1").getAttribute("data-quest"),"37");
      const state=await status(p);
      assert.ok(state.dropIn && !state.lobby && state.session.phase==="live");
    }
    await Promise.all(pages.map(p=>p.close()));
  });
  await t.test("Group Chat starts Last Light, rotates through three fleets and resumes from the CLI",async()=>{
    const p=await device(true);
    const def=JSON.parse(await example("last-light.json"));
    def.page.html=await example("last-light.html");
    const {id}=def,group="group:owner:"+"5".repeat(32);
    const room=(action,options={})=>run(p,"room",{id,action,...options});
    const board=p.frameLocator('iframe[title="Last Light"]');
    await run(p,"create",{package:JSON.stringify(def)});
    await p.evaluate(async thread=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      window.turnChat=inbox;
      const side=(key,name)=>({key,name,anchor:key,devices:[{key,label:name}],fleet:true});
      window.demo.direct={...window.demo.direct,links:["Alex","Jo"].map(name=>({id:name,
        local:side(window.demo.localId,"Home"),remote:side(name.toLowerCase(),name)}))};
      inbox.demo.push({thread,id:crypto.randomUUID(),seq:1,at:Date.now(),author:"alex",name:"Alex",text:"Ready?",
        group:{host:"alex",members:[inbox.me,"alex","jo"].sort(),title:"Game night",policy:{rev:2}}});
      await inbox.refresh();
      window.demo.showTask({page:"rooms",selected:thread});
    },group);
    const rows=await room("chats");
    assert.ok(rows.some(t=>t.key===group && t.kind==="group"));
    await p.getByRole("button",{name:"Send an AllMyStuff resource"}).click();
    const offer=p.getByRole("dialog",{name:"Send an AllMyStuff resource"});
    await offer.getByRole("button",{name:"Play a game",exact:true}).click();
    await offer.getByRole("button",{name:"Last Light",exact:true}).click();
    await board.getByText("Choose your move.").waitFor();
    await board.getByRole("button",{name:"Take one"}).click();
    await p.getByRole("button",{name:"Send move"}).click();
    await p.getByText("Waiting for Alex",{exact:true}).waitFor();
    const first=await room("status");
    assert.equal(first.players,3);
    assert.equal(first.nextPlayer,2);
    assert.equal(first.yourTurn,false);
    await p.evaluate(async thread=>{
      const {readMove,moveText,turnId}=await import("/src/game-turns.ts");
      const inbox=window.turnChat;
      for(const author of ["alex","jo"]){
        const prev=inbox.demo.at(-1);
        const move=readMove(prev.text);
        inbox.demo.push({...prev,id:crypto.randomUUID(),author,seq:prev.seq+1,at:prev.at+1,
          text:moveText({...move,number:move.number+1,id:turnId(),previous:move.id,data:[...move.data,1]})});
      }
      await inbox.refresh();
      window.demo.showTask({page:"rooms",selected:thread});
    },group);
    await p.getByRole("button",{name:"Your turn",exact:true}).waitFor();
    assert.equal(await p.locator(".turn-card").count(),1);
    await run(p,"launch",{id});
    await board.getByText("Last Light",{exact:true}).waitFor();
    assert.equal((await room("chats")).find(row=>row.key===group).latest.game,first.game);
    await room("turns",{group,request:first.game});
    await board.getByText("Choose your move.").waitFor();
    const resumed=await room("status");
    assert.equal(resumed.number,3);
    assert.equal(resumed.yourTurn,true);
    assert.equal(resumed.player,1);
    assert.equal(resumed.nextPlayer,1);
    await p.close();
  });

  await t.test("Play by turns with one Chat card, a private save and explicit move approval",async()=>{
    const left=await device(true), right=await device(true);
    const def=JSON.parse(await example("last-light.json"));
    def.page.html=await example("last-light.html");
    const {id}=def, thread="fleet:table";
    const status=(p,action="status",options={})=>run(p,"room",{id,action,...options});
    const log=p=>p.getByRole("log",{name:"Messages"});
    const board=p=>p.frameLocator('iframe[title="Last Light"]');
    const deliver=async(from,to)=>{
      const message=await from.evaluate(()=>window.turnChat.demo.at(-1));
      assert.ok(message.text.startsWith("Game move · Last Light"));
      assert.ok(!message.text.includes("private-hand"));
      await to.evaluate(async message=>{
        const inbox=window.turnChat;
        inbox.demo.push({...message,author:"rival",name:"Alex",seq:inbox.demo.length+1});
        await inbox.refresh();
        window.demo.showTask({page:"rooms",selected:message.thread});
      },message);
      await log(to).getByText("Last Light",{exact:true}).waitFor();
      assert.equal(await log(to).locator(".turn-card").count(),1);
    };
    for (const p of [left,right]) {
      await p.evaluate(async()=>{
        const {inbox}=await import("/src/chat.svelte.ts");
        window.turnChat=inbox;
        const side=(key,name)=>({key,name,anchor:key,devices:[{key,label:name}],fleet:true});
        window.demo.direct={...window.demo.direct,links:[
          {id:"table",local:side(window.demo.localId,"Home"),remote:side("rival","Alex")}]};
        await inbox.refresh();
      });
      await run(p,"create",{package:JSON.stringify(def)});
    }
    await run(left,"launch",{id});
    await board(left).getByText("Last Light",{exact:true}).waitFor();
    await board(left).locator("body").evaluate(()=>localStorage.setItem("hand","private-hand"));
    await left.getByRole("button",{name:"Play together",exact:true}).click();
    await left.getByText("Play by turns",{exact:true}).waitFor();
    assert.equal(await left.getByText("Go Online",{exact:true}).count(),0);
    await left.locator("button.choice").filter({hasText:"Alex"}).click();
    await board(left).getByText("Choose your move.").waitFor();
    assert.equal(await board(left).locator("body").evaluate(()=>localStorage.getItem("hand")),null);
    await board(left).getByRole("button",{name:"Take two"}).click();
    await left.getByRole("button",{name:"Send move"}).waitFor();
    const proposal=await status(left);
    assert.deepEqual(proposal.proposal,[2]);
    assert.equal(await left.evaluate(()=>window.turnChat.demo.length),0);
    await left.getByRole("button",{name:"Send move"}).click();
    await left.getByText("Waiting for a move",{exact:true}).waitFor();
    await deliver(left,right);
    if(process.env.AMS_TURN_SHOT) await right.screenshot({path:process.env.AMS_TURN_SHOT});
    await log(right).getByRole("button",{name:"Your turn"}).click();
    await board(right).getByText("Choose your move.").waitFor();
    assert.equal(await board(right).locator("i.on").count(),5);
    await board(right).getByRole("button",{name:"Take one"}).click();
    await right.getByText("Send move",{exact:true}).waitFor();
    const stale=await status(right);
    await board(right).getByRole("button",{name:"Take two"}).click();
    const deadline=Date.now()+5000;
    while ((await status(right)).proposal?.[1]!==2) {
      if (Date.now()>deadline) assert.fail("Missing revised proposal");
      await delay(50);
    }
    await assert.rejects(status(right,"move",{request:stale.request,yes:true}),/Review/);
    const {request}=await status(right);
    await status(right,"move",{request,...dry});
    assert.equal(await right.evaluate(()=>window.turnChat.demo.length),1);
    await status(right,"move",{request,yes:true});
    await right.getByRole("button",{name:"Chat",exact:true}).last().click();
    await log(right).getByText("Waiting for Alex").waitFor();
    assert.equal(await log(right).locator(".turn-card").count(),1);
    await deliver(right,left);
    await log(left).getByRole("button",{name:"Your turn"}).click();
    await board(left).getByText("Choose your move.").waitFor();
    assert.equal(await board(left).locator("i.on").count(),3);
    assert.equal((await status(left)).game,proposal.game);
    assert.equal((await status(left)).thread,thread);
    // Finish from a reopened board. A final position never invites another move.
    await board(left).getByRole("button",{name:"Take two"}).click();
    await left.getByRole("button",{name:"Send move"}).click();
    await left.getByText("Waiting for a move",{exact:true}).waitFor();
    await deliver(left,right);
    await run(right,"launch",{id});
    await board(right).getByText("Last Light",{exact:true}).waitFor();
    await status(right,"turns",{fleet:thread,request:proposal.game});
    await board(right).getByText("Choose your move.").waitFor();
    assert.equal(await board(right).locator("i.on").count(),1);
    await board(right).getByRole("button",{name:"Take one"}).click();
    await right.getByRole("button",{name:"Send final move"}).click();
    await board(right).getByText("You won!").waitFor();
    await deliver(right,left);
    await log(left).getByText("Game over",{exact:true}).waitFor();
    assert.equal(await log(left).getByRole("button",{name:"Your turn"}).count(),0);
    await log(left).getByRole("button",{name:"View board"}).click();
    await board(left).getByText("They won!").waitFor();
    assert.equal((await status(left)).yourTurn,false);
    await left.close();
    await right.close();
  });
  async function showInChat(p,lines) {
    await p.evaluate(async lines=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      const thread="own";
      inbox.demo.push(...lines.map((line,i)=>({
        thread,id:crypto.randomUUID(),seq:i+1,at:Date.now()+i,author:"friend",name:"Alex",...line,
      })));
      await inbox.refresh();
      inbox.originalMessage=async hit=>inbox.demo.find(line=>line.id===hit.id);
      window.demo.showTask({page:"rooms",selected:thread});
    },lines);
  }
  await t.test("A game invite with an attachment leads to review, then the invited room",async()=>{
    const phone=await device(true);
    const line=await phone.evaluate(async()=>{
      const {prepareAppMessage,verifyDetails}=await import("/src/app-parcel.ts");
      const {readParcel}=await import("/src/fleet-apps.ts");
      const app={format:"ams.app/v1",id:"test.cards",name:"Card table",version:"1.0.0",visibility:"public",
        icon:"game:lagoon",view:"page",page:{multiplayer:true,html:"<h1>Play</h1>"+" ".repeat(8500)}};
      const {text,file}=await prepareAppMessage({format:"ams.invite/v1",type:"copy",app,link:"ams://app/test.cards/join/012345678"});
      const header=readParcel(text);
      const body=file.appPackage;
      if(header.room!=="012345678")throw Error("Missing room preview");
      let refused=false;
      try {verifyDetails({...header,room:"111111111"},body);} catch {refused=true;}
      if(!refused)throw Error("Mismatched room accepted");
      if(!verifyDetails({...header,room:undefined},body).link)throw Error("Old package lost its destination");
      window.gamePackage=file.blob;
      return {text,attachment:{name:file.name,size:header.size,sha256:header.sha256}};
    });
    await showInChat(phone,[line]);
    const card=phone.getByRole("region",{name:"Game invitation"});
    await card.getByText("Alex invited you to play").waitFor();
    assert.doesNotMatch(await card.innerText(),/Download|Independent copy|Review app/);
    assert.equal(await card.evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().right<=innerWidth),true);
    if(process.env.AMS_GAME_INVITE_SHOT)await phone.screenshot({path:process.env.AMS_GAME_INVITE_SHOT});
    await phone.evaluate(async()=>{
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      window.demo.browserWorkspace={};
      registerBrowserBackend({chat_attachment:async()=>window.gamePackage});
    });
    await card.getByRole("button",{name:"Join game"}).click();
    const review=phone.getByRole("dialog",{name:"Game invitation"});
    await review.getByText(/Unsigned app/).waitFor();
    assert.equal(await phone.locator("iframe").count(),0);
    await phone.evaluate(()=>window.demo.browserWorkspace=undefined);
    await review.getByRole("button",{name:"Install",exact:true}).click();
    await review.getByRole("button",{name:"Open",exact:true}).waitFor();
    assert.equal(await phone.locator("iframe").count(),0);
    await review.getByRole("button",{name:"Open",exact:true}).click();
    await phone.getByRole("button",{name:"Request to join"}).waitFor();
    assert.equal(await phone.getByLabel("Room number").inputValue(),"012345678");
    if(process.env.AMS_GAME_ROOM_SHOT)await phone.screenshot({path:process.env.AMS_GAME_ROOM_SHOT});
    await phone.close();
  });
  await t.test("Game tabs clear the top corners and the Play together menu fits after rotation",async()=>{
    const phone=await device(true);
    await run(phone,"create",file);
    await run(phone,"launch",{id});
    const viewer=phone.locator(".page-app"), play=viewer.getByRole("button",{name:"Play together",exact:true});
    await play.waitFor();
    for (const [width,height] of [[390,844],[844,320]]) {
      await phone.setViewportSize({width,height});
      const frame=await viewer.locator("iframe").boundingBox();
      const back=await viewer.getByRole("button",{name:"Back",exact:true}).boundingBox();
      const tab=await play.boundingBox();
      assert.equal(back.y,frame.y+82);
      assert.equal(tab.y,back.y);
      await play.tap();
      const menu=viewer.locator("#game-room");
      await menu.waitFor();
      const box=await menu.boundingBox();
      assert.ok(box.y>=tab.y+tab.height && box.y+box.height<=height);
      await menu.getByRole("button",{name:"Close game room"}).tap();
    }
    await phone.close();
  });
  await t.test("Install, isolate and play without fleet permissions",async()=>{
    for(const extra of [{requests:{"device.name":"No"}},{client:{kind:"binary"}},{setup:{}},{page:{...game.page,players:1}}])
      await assert.rejects(run(a,"validate",{package:JSON.stringify({...game,...extra})}));
    const made=await run(a,"create",file);
    assert.equal(made.permissions,undefined);
    const copy=await run(a,"export",{id});
    const invitation=await a.evaluate(async app=>{
      const {chatInvitation}=await import("/src/fleet-apps.ts");
      return chatInvitation({format:"ams.invite/v1",type:"copy",app});
    },copy);
    assert.equal((await run(b,"install",{package:invitation})).permissions,undefined);
    await room(a,"host",dry);
    assert.equal((await room(a,"status")).status,"Offline");
    await run(a,"launch",{id});
    await frame(a).locator("#hand button").first().click();
    await frame(a).getByText(/Round 2/).waitFor();
    assert.equal(await frame(a).locator("body").evaluate(()=>{
      try {return !!parent.document;} catch {return false;}
    }),false);
    assert.equal(await frame(a).locator("body").evaluate(()=>typeof window.__TAURI_INTERNALS__),"undefined");
    await room(a,"host");
    const host=await waitForRoom(a,"link");
    assert.match(host.link,/\/join\/\d{9}$/);
    await a.evaluate(async()=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      inbox.threads=[{key:"friend",kind:"fleet",title:"Studio",peers:[]}];
    });
    const request={id,fleet:"friend",mode:"join-me",...dry};
    const invite=await run(a,"share",request);
    assert.equal(invite.link,host.link);
    assert.deepEqual(invite.grants,[]);
    assert.equal(invite.sent,false);
    await assert.rejects(run(a,"share",{...request,grant:true}));
    await a.getByRole("button",{name:"Play together",exact:true}).click();
    await a.getByRole("button",{name:"Invite",exact:true}).click();
    await a.getByRole("button",{name:/Studio.*Invite/}).waitFor();
    await a.getByRole("button",{name:"Back to game"}).click();
    const play=await a.evaluate(async({app,link})=>{
      const {chatInvitation}=await import("/src/fleet-apps.ts");
      return chatInvitation({format:"ams.invite/v1",type:"copy",app,link});
    },{app:copy,link:host.link});
    await showInChat(b,[{text:invitation},{text:play}]);
    await b.getByRole("button",{name:"Open app",exact:true}).waitFor();
    await b.getByRole("region",{name:"Game invitation"}).getByRole("button",{name:"Join game"}).click();
    const number=b.getByRole("textbox",{name:"Room number"});
    await number.waitFor();
    assert.equal(await number.inputValue(),host.code);
    assert.equal(await b.getByRole("button",{name:"Go Online"}).count(),0);
    await b.getByRole("button",{name:"Request to join"}).click();
    await approve();
    for(const p of [a,b]) await frame(p).getByText(/Paired!/).waitFor();
    await frame(a).locator("#hand button").last().click();
    await frame(b).locator("#hand button").first().click();
    await frame(a).getByText("Your point!").waitFor();
    await frame(b).getByText("Their point.").waitFor();
    for(let i=0;i<4;i++){
      await frame(a).locator("#hand button:enabled").last().click();
      await frame(b).locator("#hand button:enabled").first().click();
    }
    for(const p of [a,b]) await frame(p).getByText(/^Draw!/).waitFor();
    assert.ok(await frame(b).locator("body").evaluate(el=>el.scrollWidth<=innerWidth));
    await room(a,"leave");
    await room(b,"leave").catch(()=>{});
    assert.equal((await room(a,"status")).connected,0);
    await assert.rejects(run(a,"share",request),/live app room/);
    await room(a,"match");
    await room(b,"match");
    for (const p of [a,b]) await p.getByRole("button",{name:"Accept",exact:true}).waitFor();
    await approve();
    for(const p of [a,b]) await frame(p).getByText(/Paired!/).waitFor();
    await assert.rejects(room(a,"send",{data:"x".repeat(4097)}));
    await room(a,"send",{data:{round:1,n:3,match:0}});
    await frame(b).getByText(/Rival is ready/).waitFor();
    await room(a,"leave");
    await run(a,"remove",{id,yes:true});
    await a.locator('iframe[title="High Tide"]').waitFor({state:"detached"});
  });
  await t.test("Large page packages survive Home sync, sharing, local saves and updates",async()=>{
    const owner=await device(), phone=await device(true);
    const real=process.env.AMS_TEST_SPIDER_PACKAGE;
    const game=real ? JSON.parse(await readFile(real,"utf8")) : {
      format:"ams.app/v1",id:"test.spider",name:"Spider Solitaire",desktop:"main-if-open",
      visibility:"public",view:"page",page:{multiplayer:false,
        html:'<button id="deal" onclick="localStorage.setItem(\'spider-table-v1\',\'dealt\')">Deal</button><!--' +
          "🂡♥".repeat(45000)+"-->"},
    };
    const id=game.id, source=game.page.html;
    const packaged={package:JSON.stringify(game)};
    const before=await run(owner,"validate",packaged);
    assert.equal(before.permissions,undefined);
    assert.equal((await run(owner,"create",packaged)).record.source,"own");
    assert.equal((await run(owner,"export",{id})).page.html,source);
    const chunks=await owner.evaluate(async id=>{
      const {artworkReader}=await import("/src/app-artwork.ts");
      const records=window.testLibrary.source;
      const entry=records.find(r=>r.id===id).value;
      const piece=records.find(r=>r.id.includes("art/page/"));
      const broken=records.filter(r=>r!==piece);
      try { artworkReader(broken)(entry); return -1; } catch {}
      if(records.some(r=>new TextEncoder().encode(JSON.stringify(r.value)).length>8192)) return -2;
      return entry.app.page.html.count;
    },id);
    assert.ok(chunks>40);
    const page=p=>p.frameLocator('iframe[title="Spider Solitaire"]');
    await run(owner,"launch",{id});
    await page(owner).locator("#deal").click();
    await owner.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith("ams.page/v1:") &&
      localStorage[k].includes("spider-table-v1")));
    const state=await page(owner).locator("body").evaluate(()=>{
      localStorage.setItem("test","</script><script>throw Error('injected')</script>");
      return localStorage.getItem("spider-table-v1");
    });
    assert.ok(state);
    await owner.evaluate(async()=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      inbox.threads=[{key:"friend",kind:"fleet",title:"Studio",peers:[]}];
      inbox.send=async(params,text,file)=>{
        const body=await file.blob.text();
        if(body!==file.appPackage)throw Error("Native and browser packages differ");
        const bytes=await file.blob.arrayBuffer();
        const sha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
        window.delivery={body,line:{thread:params.thread,author:"creator",seq:87,id:"package",text,
          attachment:{name:file.name,size:bytes.byteLength,sha256}}};
      };
    });
    const request={id,fleet:"friend",mode:"run-their-own"};
    const plan=await run(owner,"share",{...request,...dry});
    assert.ok(plan.packageBytes>300000);
    assert.deepEqual(plan.grants,[]);
    assert.equal(await owner.evaluate(()=>!!window.delivery),false);
    await run(owner,"share",{...request,yes:true});
    const delivery=await owner.evaluate(()=>window.delivery);
    assert.ok(Buffer.byteLength(delivery.line.text)<6144);
    assert.equal(JSON.parse(delivery.line.text.split("\n")[1]).app.version,"1.0.0");
    assert.equal(JSON.parse(delivery.body).app.page.html,source);
    assert.ok(!delivery.body.includes("throw Error('injected')"));
    await phone.evaluate(async({body,line})=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      window.demo.browserWorkspace={};
      inbox.threads=[{key:"friend",kind:"fleet",title:"Studio",peers:[]}];
      inbox.supportsChanges=true;
      inbox.search=async()=>[line];
      inbox.originalMessage=async()=>line;
      window.damaged=true;
      registerBrowserBackend({chat_attachment:async()=>new Blob([window.damaged?"X"+body.slice(1):body])});
    },delivery);
    const card=(await run(phone,"inbox")).items[0];
    await assert.rejects(run(phone,"receive",{id:card.key,...dry}),/does not match/);
    await phone.evaluate(()=>window.damaged=false);
    assert.equal((await run(phone,"receive",{id:card.key,...dry})).record.app.page.html,source);
    assert.equal((await run(phone,"receive",{id:card.key,yes:true})).record.source,"copy");
    await phone.evaluate(()=>window.demo.browserWorkspace=undefined);
    await run(phone,"launch",{id});
    await page(phone).locator("#deal").waitFor();
    const viewer=phone.locator(".page-app");
    const exit=viewer.getByRole("button",{name:"Back",exact:true});
    await exit.waitFor();
    assert.equal(await phone.locator(".tasks .app-title, .page-app header").count(),0);
    assert.deepEqual(await viewer.getByRole("button").evaluateAll(nodes=>nodes.map(n=>n.ariaLabel)),["Back","Refresh"]);
    const reload = viewer.getByRole("button",{name:"Refresh",exact:true});
    if(process.env.AMS_SPIDER_SHOT) {
      await delay(1800); // Let the deal finish before capturing the table.
      await phone.screenshot({path:process.env.AMS_SPIDER_SHOT});
    }
    assert.deepEqual(await viewer.locator("iframe").boundingBox(),await viewer.boundingBox());
    await viewer.evaluate(el=>el.style.setProperty("--safe-top","50px"));
    const tab=await exit.boundingBox();
    assert.equal(tab.width,44);
    assert.equal(tab.height,44);
    assert.equal(tab.x,0);
    assert.equal(tab.y,50+82);
    assert.equal((await reload.boundingBox()).y,tab.y+44);
    assert.equal((await viewer.locator("iframe").boundingBox()).y,50);
    await exit.hover({position:{x:10,y:22}});
    await phone.mouse.down();
    await phone.mouse.move(10,440,{steps:18});
    await phone.mouse.up();
    const moved=await exit.boundingBox();
    assert.ok(moved.y>400,`Back tab stayed at ${moved.y}`);
    await viewer.evaluate(el=>el.style.removeProperty("--safe-top"));
    await phone.setViewportSize({width:844,height:320});
    await phone.waitForFunction(()=>innerHeight===320);
    assert.ok((await exit.boundingBox()).y+44<=320);
    assert.ok((await reload.boundingBox()).y+44<=320);
    assert.deepEqual(await viewer.locator("iframe").boundingBox(),await viewer.boundingBox());
    await phone.setViewportSize({width:390,height:844});
    assert.equal(await page(phone).locator("body").evaluate(()=>localStorage.getItem("test")),null);
    assert.equal((await run(phone,"export",{id})).icon,game.icon);
    const received=(await run(phone,"inspect",{id})).record;
    assert.equal(received.receivedFrom,"creator");
    await page(phone).locator("#deal").click();
    await phone.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith("ams.page/v1:") &&
      localStorage[k].includes("spider-table-v1")));
    const dealt=await page(phone).locator("body").evaluate(()=>localStorage.getItem("spider-table-v1"));
    await exit.tap();
    await viewer.waitFor({state:"detached"});
    await run(phone,"launch",{id});
    await page(phone).locator("#deal").waitFor();
    assert.equal(await page(phone).locator("body").evaluate(()=>localStorage.getItem("spider-table-v1")),dealt);
    await owner.reload();
    await owner.waitForFunction(()=>window.testLibrary?.ready);
    await owner.evaluate(async()=>{
      const {appCommand}=await import("/src/app-commands.ts");
      window.run=(op,options={})=>appCommand(window.testLibrary,{op,...options});
    });
    await run(owner,"update",{id,package:JSON.stringify({...game,version:"1.0.1"})});
    const revised=await owner.evaluate(async id=>{
      const {prepareAppMessage}=await import("/src/app-parcel.ts");
      const app=await window.run("export",{id});
      const {text,file}=await prepareAppMessage({format:"ams.invite/v1",type:"copy",app});
      return {text,body:file.appPackage,sha256:JSON.parse(text.split("\n")[1]).sha256};
    },id);
    await phone.evaluate(async({line,revised})=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      const {registerBrowserBackend}=await import("/src/browser/browser-backend.ts");
      window.demo.browserWorkspace={};
      line.text=revised.text;
      line.attachment.sha256=revised.sha256;
      line.attachment.size=new Blob([revised.body]).size;
      line.seq=88; line.id="upgrade";
      inbox.search=async()=>[line];
      inbox.originalMessage=async()=>line;
      registerBrowserBackend({chat_attachment:async()=>new Blob([revised.body])});
    },{line:delivery.line,revised});
    const upgrade={id:"88:upgrade"};
    const preview=await run(phone,"receive",{...upgrade,...dry});
    assert.equal(preview.update.senderVerified,true);
    assert.equal(preview.update.to,"1.0.1");
    assert.equal((await run(phone,"inspect",{id})).record.app.version,"1.0.0");
    const updated=await run(phone,"receive",{...upgrade,yes:true});
    assert.equal(updated.record.instance,received.instance);
    assert.equal(updated.record.app.version,"1.0.1");
    assert.equal((await run(phone,"list")).filter(r=>r.id===id).length,1);
    await phone.evaluate(()=>window.demo.browserWorkspace=undefined);
    await page(phone).locator("#deal").waitFor();
    assert.equal(await page(phone).locator("body").evaluate(()=>localStorage.getItem("spider-table-v1")),dealt);
    const ownCopy=await run(phone,"edit",{id,package:JSON.stringify({...game,version:"1.0.2"})});
    assert.equal(ownCopy.record.source,"copy");
    assert.equal(ownCopy.record.instance,received.instance);
    assert.equal(ownCopy.record.customizedFrom,"1.0.1");
    await run(owner,"launch",{id});
    await page(owner).locator("#deal").waitFor();
    assert.equal(await page(owner).locator("body").evaluate(()=>localStorage.getItem("spider-table-v1")),state);
    await run(owner,"remove",{id,yes:true});
    assert.equal(await owner.evaluate(()=>window.testLibrary.source.some(r=>r.id.includes("art/page/"))),false);
    await owner.close(); await phone.close();
  });
  assert.deepEqual(errors,[]);
});
