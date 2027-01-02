import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";

async function renderer(t, search = "") {
  const previous = globalThis.window;
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  const calls = [];
  const server = await createServer({
    // Other Node test workers create Vite servers in the same checkout.
    // Keep the launcher fixture out of their dependency cache and HMR port.
    cacheDir: "node_modules/.vite-app-launch-test",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  });
  globalThis.window = {
    location: { search },
    __AMS_FRAME__: { custom: true, height: 32, windows: true },
    addEventListener() {},
    __TAURI_INTERNALS__: {
      invoke: async (name, args) => {
        calls.push({ name, args });
      },
    },
  };
  t.after(async () => {
    await server.close();
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
    if (previous) globalThis.window = previous;
    else delete globalThis.window;
  });
  const { app } = await server.ssrLoadModule("/src/store.svelte.ts");
  return {
    app,
    server,
    calls,
    flush: async (count) => {
      for (let i = 0; calls.length < count && i < 100; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
    },
  };
}

test("CLI targets exact AMS windows and never closes Home for an inline app",async t=>{
  const {app,server,calls}=await renderer(t);
  const {windowCommand}=await server.ssrLoadModule("/src/app-windows.ts");
  const rows=[{label:"main",app:"home"},{label:"ams-app-devices-1",app:"builtin:devices"},
    {label:"terminal-abc",app:null},{label:"ams-app-userApp-1",app:"home"}];
  window.__TAURI_INTERNALS__.invoke=async(name,args)=>{
    if(name==="desktop_windows"&&args.action==="list")return rows;
    calls.push({name,args});
    if(name==="route_window_command")return {ok:true,result:{requested:true}};
  };
  const run=(id,action,options={})=>windowCommand({id,action,...options},[{app:{id:"home"}}],()=>true,()=>assert.fail("unexpected launch"));
  assert.equal((await run()).length,4);
  assert.equal((await run("app:home")).window,"window:ams-app-userApp-1");
  assert.equal((await run("home")).window,"window:main");
  assert.equal((await run("builtin:devices")).state.label,"ams-app-devices-1");
  await run("builtin:devices","close",{"dry-run":true});
  await assert.rejects(run("home","close"),/--yes/);
  await assert.rejects(run("window:gone","refresh"),/not open/);
  await assert.rejects(run("settings","open",{tab:"wrong"}),/Unknown Settings/);
  assert.equal(calls.length,0);
  await run("settings","open",{tab:"storage"});
  assert.equal(calls.at(-1).args.filter,"files");
  await run("builtin:rooms","settings");
  assert.equal(calls.at(-1).args.selected,"feature:rooms");
  await run("builtin:devices","open");
  assert.equal(calls.at(-1).args.action,"focus");
  for(const action of ["minimize","maximize","fullscreen","restore","focus","close"]){
    await run("window:terminal-abc",action,{yes:action==="close"});
    assert.deepEqual(calls.at(-1),{name:"desktop_windows",args:{label:"terminal-abc",action}});
  }
  await run("builtin:devices","refresh");
  const {label,request}=calls.at(-1).args;
  assert.equal(label,"ams-app-devices-1");
  assert.equal(request.op,"refresh");
  const refresh=[];
  app.restartNetwork=async all=>{refresh.push(all);};
  app.showTask({page:"agents"});
  await run("builtin:agents","refresh");
  await run("home","refresh");
  assert.deepEqual(refresh,[false,true]);
  const count=calls.length;
  await run("builtin:agents","close",{yes:true});
  assert.equal(app.taskLocation.page,"home");
  assert.equal(calls.length,count);
});

test("Home draws app widget values as text, keeps launch separate, and saves controls for large sizes", async t => {
  const { server } = await renderer(t);
  const { render } = await server.ssrLoadModule("svelte/server");
  const { default: Face } = await server.ssrLoadModule("/src/ui/tasks/CardFace.svelte");
  const face = (card,large=true) => render(Face, { props: {
    title:"Example", icon:"calendar", large, preview:{card,at:Date.now()}, open() {}
  }}).body;
  const calendar = {kind:"calendar",dates:[]};
  assert.match(face(calendar), /aria-label="Next month"/);
  assert.doesNotMatch(face(calendar,false), /aria-label="Next month"/);
  assert.match(face({kind:"clock",zones:["Europe/London"]}), /One hour later/);
  const score=face({kind:"score",teams:[{name:"<canvas>",score:5},{name:"South",score:0}],period:1});
  assert.match(score, /aria-label="Open Example"/);
  assert.match(score, /&lt;canvas/);
  assert.doesNotMatch(score, /<canvas>|Add a point/);
});

test("Always On defaults to reopening windows independently of Start with computer", async t => {
  const { app, server, calls } = await renderer(t);
  const { render } = await server.ssrLoadModule("svelte/server");
  const { default: Section } = await server.ssrLoadModule("/src/ui/settings/AlwaysOnSection.svelte");
  const checked = /aria-label="Reopen windows"[^>]*checked/;
  assert.match(render(Section).body, checked);
  assert.doesNotMatch(render(Section, { props: { serviceOnly: true } }).body, /Reopen windows/);
  await app.setWindowBehavior({ reopen_windows: false });
  assert.doesNotMatch(render(Section).body, checked);
  await app.setWindowBehavior({ close_to_tray: true });
  assert.equal(calls.at(-1).name, "window_behavior_set");
  assert.equal(calls.at(-1).args.reopenWindows, false);
  assert.equal(calls.at(-1).args.closeToTray, true);
  assert.equal(calls.some(c => c.name.includes("autostart")), false);
});

test("restart targets respect inline preferences and identify the same installation across updates", async t => {
  const { server } = await renderer(t);
  const { restartTargets, restartToken } = await server.ssrLoadModule("/src/window-restart.ts");
  const { appOptions } = await server.ssrLoadModule("/src/app-options.svelte.ts");
  const docs = { app: { id: "home.docs" }, instance: "one" };
  const inline = { app: { id: "home.notes", desktop: "main-if-open" }, instance: "two" };
  const token = restartToken(docs, "pc", "fleet");
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(restartToken({ ...docs, app: { ...docs.app, version: "2.0" } }, "pc", "fleet"), token);
  assert.notEqual(restartToken({ ...docs, instance: "new" }, "pc", "fleet"), token);
  assert.notEqual(restartToken(docs, "pc", "other"), token);
  assert.notEqual(restartToken(docs, "laptop", "fleet"), token);
  appOptions.set("feature:rooms", "inline", true);
  const targets = restartTargets([docs, inline, { app: { id: "legacy" } }], "pc", "fleet");
  assert.equal(targets.devices, "");
  assert.equal(targets.rooms, undefined);
  assert.equal(targets.performance, undefined);
  assert.equal(targets["userApp-home.docs"], token);
  assert.equal(targets["userApp-home.notes"], undefined);
  assert.equal(targets["userApp-legacy"], undefined);
});

test("desktop restart waits for unlock and a visible window and handles duplicate focus events", async t => {
  const { server, calls } = await renderer(t);
  const { onDesktopShown } = await server.ssrLoadModule("/src/window-restart.ts");
  const previous = globalThis.document;
  globalThis.document = Object.assign(new EventTarget(), { hidden: true });
  const events = new EventTarget();
  window.addEventListener = events.addEventListener.bind(events);
  window.removeEventListener = events.removeEventListener.bind(events);
  let unlocked = false, visible = false;
  window.__TAURI_INTERNALS__.invoke = async (name, args) => {
    calls.push({ name, args });
    return visible;
  };
  const focus = () => events.dispatchEvent(new Event("focus"));
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const stop = onDesktopShown(() => unlocked ? { devices: "" } : undefined);
  t.after(() => {
    stop();
    if (previous) globalThis.document = previous;
    else delete globalThis.document;
  });
  focus();
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls.length, 0);
  unlocked = true;
  focus();
  await tick();
  assert.deepEqual(calls, [{ name: "restore_app_windows", args: { eligible: { devices: "" } } }]);
  visible = true;
  focus();
  focus();
  await tick();
  focus();
  assert.equal(calls.length, 2);
});

test("Networking shortcuts, native messages and saved tasks share the Settings panel", async t => {
  const { app, calls } = await renderer(t);
  app.showTask({page:"agents"});
  const prior = app.taskLocation;
  for (const open of [() => app.showTask({page:"settings",filter:"networking"}), () => app.showTask({page:"networking"})]) {
    open();
    assert.equal(app.settingsOpen, true);
    assert.equal(app.settingsTab, "networking");
    assert.equal(app.settingsIndex, false);
    assert.equal(app.taskLocation, prior);
    assert.equal(app.taskHistory.length, 1);
    app.settingsOpen = false;
  }
  assert.equal(calls.filter(c => c.name === "launch_app_view").length, 0);

  const saved = new Map([["allmystuff.uiMode.v2", "tasks"], ["allmystuff.task.v1", "networking"]]);
  localStorage.getItem = key => saved.get(key) ?? null;
  app.restoreWorkspace();
  assert.equal(app.taskLocation.page, "home");
  assert.equal(app.settingsOpen, true);
  assert.equal(app.settingsTab, "networking");
});

test("built-ins, settings links and fleet updates open dedicated desktop windows", async t => {
  const {app,calls,flush,server}=await renderer(t);
  const {appIds}=await server.ssrLoadModule("/src/task-navigation.ts");
  for (const id of appIds) if (id!=="performance") app.openTask(id);
  app.openSettings("fleet","managers");
  app.openAppSettings("security");
  app.openTask("networking");
  app.openTask("devices","fleet-updates");
  await flush(appIds.length+3);
  const launches=calls.filter(c=>c.name==="launch_app_view").map(c=>c.args);
  const pages=appIds.filter(id=>id!=="performance");
  assert.deepEqual(launches.slice(0,pages.length).map(l=>l.page).sort(),pages.sort());
  assert.ok(launches.every(l=>!l.inline));
  assert.deepEqual(launches.slice(-4).map(({page,filter,selected})=>[page,filter,selected]),[
    ["settings","fleet","managers"],["settings","apps","security"],
    ["settings","networking",undefined],["devices","fleet-updates",undefined],
  ]);
  assert.equal(app.settingsOpen,false);
  assert.equal(app.taskLocation.page,"home");
});

test("an existing Settings window consumes focused destinations without opening more windows",async t=>{
  const {app,calls,flush}=await renderer(t,"?ams-app=settings");
  app.showTask({page:"settings",filter:"apps",selected:"security"});
  assert.equal(app.appSettingsTarget,"security");
  app.showTask({page:"settings",filter:"fleet",selected:"managers"});
  assert.equal(app.fleetSettingsTarget,"managers");
  assert.equal(app.appSettingsTarget,"");
  app.openSettings("networking");
  await flush(2);
  assert.equal(app.settingsTab,"networking");
  assert.ok(!calls.some(c=>c.name==="launch_app_view"));
});

test("custom desktop apps launch separately unless the author or this device opts in", async t=>{
  const {app,calls,server,flush}=await renderer(t);
  const {readInstallation,appKey}=await server.ssrLoadModule("/src/fleet-apps.ts");
  const {launchUserApp}=await server.ssrLoadModule("/src/user-app-launch.ts");
  const {appOptions}=await server.ssrLoadModule("/src/app-options.svelte.ts");
  const launch=async (desktop,override)=>{
    const record=readInstallation({source:"own",mode:"hubs",app:{
      format:"ams.app/v1",id:"studio.cards",name:"Cards",view:"page",desktop,
      page:{html:"<p>Cards</p>",multiplayer:false}
    }});
    if (override!==undefined) appOptions.set(appKey(record.app.id),"inline",override);
    await launchUserApp({ready:true,installed:[record]},record,()=>[]);
  };
  await launch();
  await launch("main-if-open");
  await launch("window",true);
  await launch("main-if-open",false);
  await flush(4);
  assert.deepEqual(calls.filter(c=>c.name==="launch_app_view").map(c=>c.args.inline),[false,true,true,false]);
  assert.equal(app.taskLocation.page,"home");
});

test("desktop dispatch keeps the caller on Home and preserves deep-link arguments", async (t) => {
  const { app, calls, flush } = await renderer(t);
  app.openTask("apps");
  app.openTask("rooms", undefined, "dm:peer");
  app.openTask("sites");
  app.openTask("drives");
  app.openTask("userApp", "ams://app/studio.editor/project/clip", "studio.editor", true);
  app.openTask("performance");
  await flush(5);
  assert.equal(app.taskLocation.page, "home");
  const launches = calls.filter((c) => c.name === "launch_app_view").map((c) => c.args);
  assert.equal(launches.length, 4);
  assert.equal(launches.find((a) => a.page === "rooms").selected, "dm:peer");
  assert.equal(launches.find((a) => a.page === "files").filter, "Drives");
  assert.equal(launches.find((a) => a.page === "sites").inline, false);
  assert.equal(launches.find((a) => a.page === "userApp").inline, true);
  assert.equal(launches.find((a) => a.page === "userApp").filter, "ams://app/studio.editor/project/clip");
  assert.ok(calls.some((c) => c.name === "open_performance_window"));
  app.showTask({ page: "sites" });
  app.backFromApp();
  assert.equal(app.taskLocation.page, "home");
});

test("the popout caption places launcher artwork before its title for built-in and customized apps", async t => {
  const { server } = await renderer(t, "?ams-app=devices");
  const { render } = await server.ssrLoadModule("svelte/server");
  const { default: Bar } = await server.ssrLoadModule("/src/ui/WindowBar.svelte");
  const { frame } = await server.ssrLoadModule("/src/window-frame.svelte.ts");
  frame.title = "Example title";
  const icons = ["devices", "music:ocean"].map(icon => {
    const { body } = render(Bar, { props: { icon } });
    assert.match(body, /aria-label="Refresh"[^]*aria-label="Minimize"/);
    const title = body.indexOf(frame.title);
    assert.ok(title > 0);
    const artwork = body.slice(0, title);
    assert.match(artwork, /window-icon/);
    assert.match(artwork, /<svg/);
    return artwork;
  });
  assert.notEqual(icons[0], icons[1]);
});

test("Performance uses the app caption above its scrolling dashboard and only one set of controls in either size", async t => {
  const { server } = await renderer(t, "?performance");
  const { render } = await server.ssrLoadModule("svelte/server");
  const { default: Popout } = await server.ssrLoadModule("/src/ui/PerformancePopout.svelte");
  const { frame } = await server.ssrLoadModule("/src/window-frame.svelte.ts");
  frame.title = "AllMyStuff Performance";
  for (const [innerWidth, innerHeight, compact] of [[926, 680, false], [530, 680, true], [926, 390, true]]) {
    Object.assign(window, { innerWidth, innerHeight });
    const { body } = render(Popout);
    assert.equal(body.match(/aria-label="Window controls"/g)?.length, 1);
    assert.equal(body.match(/aria-label="Refresh"/g)?.length, 1);
    assert.match(body, /aria-label="Refresh"[^]*aria-label="Minimize"/);
    assert.equal(body.match(/class="window-icon\b/g)?.length, 1);
    assert.match(body, /<main class="[^"]*task-typography/);
    assert.equal(body.includes(frame.title), !compact);
    assert.equal(body.indexOf('aria-label="Window controls"') < body.indexOf("<main"), !compact);
    assert.ok(body.includes(compact ? "Expand" : "Compact"));
  }
});

test("Devices opens separately and forwards a selection from the main window", async (t) => {
  const { app, calls, flush } = await renderer(t);
  app.openDevices();
  app.focusNode("nearby");
  await flush(2);
  const launches = calls.filter(c => c.name === "launch_app_view").map(c => c.args);
  assert.equal(launches.length, 2);
  assert.ok(launches.every(a => a.page === "devices" && !a.inline));
  assert.ok(launches.some(a => a.selected === "nearby"));
  assert.equal(app.taskLocation.page, "home");
});

test("Devices handles incoming and subsequent focus requests without relaunching itself", async (t) => {
  const { app, calls } = await renderer(t, "?ams-app=devices");
  app.showTask({page:"devices", selected:"nearby"});
  assert.equal(app.selectedNodeId, "nearby");
  app.focusNode("second");
  assert.equal(app.focusRequest.id, "second");
  assert.equal(app.taskHistory.length, 0);
  assert.ok(!calls.some(c => c.name === "launch_app_view"));
});

test("sharing uses verified routes and aborts if another host or recipient replaces the review", async (t) => {
  const { app, server } = await renderer(t);
  const { planAppShare, grantAppShare } = await server.ssrLoadModule("/src/app-sharing.ts");
  const { inbox } = await server.ssrLoadModule("/src/chat.svelte.ts");
  const { readInstallation } = await server.ssrLoadModule("/src/fleet-apps.ts");
  const record = readInstallation({
    source: "own",
    mode: "hubs",
    app: {
      format: "ams.app/v1",
      view: "connection",
      name: "Clock",
      id: "clock",
      client: { kind: "browser", server: true },
    },
    binding: { host: "source", site: "tcp:5489" },
    folder: { host: "drive", id: "exports" },
  });
  app.localId = "source";
  const peer = { id: "peer", label: "Friend", online: true, app: true, relationship: { kind: "none" } };
  const site = { id: "tcp:5489", port: 5489, label: "Clock" };
  app.catalog.nodes = [peer, { ...peer, id: "source", kind: "this", sites: [site] }, { ...peer, id: "drive" }];
  const row = { kind: "fleet", key: "fleet:mesh:verified", title: "Alias", peers: [peer] };
  app.isMyDevice = (id) => id === "source" || id === "drive";
  app.shareSourceReady = (id) => app.isMyDevice(id);
  app.sharedDriveGrants = [{ grant: { capability: "drive:folder:exports", label: "Exports" } }];
  app.deviceSelection = () => [];
  assert.throws(() => planAppShare(record, "client", row), /verified/);
  inbox.visible = [{ thread: row.key, key: "peer", name: "Verified fleet" }];
  for (const change of [
    { kind: "group" },
    { unavailable: "offline" },
    { key: "own" },
    { peers: [{ ...peer, id: "unknown" }] },
  ])
    assert.throws(() => planAppShare(record, "client", { ...row, ...change }));
  const plan = () => planAppShare(record, "client", row);
  assert.throws(() => planAppShare({ ...record, source: "client" }, "client", row));
  const contact = {peer:"peer",fleet:"theirs"};
  const scope = (links) => planAppShare(record,"client",row,links);
  assert.equal(scope([{side:"inc",contact}]).changes.length,2);
  assert.equal(scope([{side:"out",contact}]).managed,"owners");
  assert.deepEqual(scope([{side:"inc",contact},{side:"out",contact,include:true}]).changes,[]);
  assert.equal(scope([{side:"out",contact:{...contact,peer:"unrelated"}}]).changes.length,2);
  const review = plan();
  assert.equal(review.fleet, "Verified fleet");
  assert.equal(review.route, "mesh:peer");
  assert.deepEqual(
    review.changes.map((c) => c.sender),
    ["source", "drive"]
  );
  const writes = [];
  app.replaceDeviceShare = async (sender) => {
    writes.push(sender);
    inbox.visible = [];
    return true;
  };
  await assert.rejects(grantAppShare(review, plan), /verified/);
  assert.deepEqual(writes, ["source"]);
});

test("a secondary window cannot become a different app and refocus retains a selected thread", async (t) => {
  const { app, calls, flush } = await renderer(t, "?ams-app=rooms");
  app.showTask({ page: "rooms", selected: "dm:peer" });
  app.showTask({ page: "rooms" });
  app.showTask({ page: "files" });
  assert.equal(app.taskLocation.selected, "dm:peer");
  assert.equal(app.taskHistory.length, 0);
  app.focusNode("peer");
  await flush(1);
  const command = calls.find((c) => c.name === "launch_app_view");
  assert.equal(command.args.page, "devices");
  assert.equal(command.args.selected, "peer");
});

test("library windows can review current downloads and cannot approve stale requests or inject packages", async t => {
  const {server}=await renderer(t);
  const {librarySnapshot,handleLibraryAction}=await server.ssrLoadModule("/src/library-window.svelte.ts");
  const item={id:"game",name:"A game",version:"2.0.0",visibility:"public"};
  const offer={thread:"chat",device:"desktop",item};
  const request={ref:"current",title:"Studio",record:{app:item,binding:"local-only"}};
  const entry={app:item,source:"copy"};
  const queue={fleets:[{thread:offer.thread,apps:[offer]}],requests:[request],
    jobs:[{...offer,nonce:"one",entry,parts:["private bytes"],previous:request.record}],
    request:a=>assert.equal(a,offer),
    review:id=>{assert.equal(id,"one");return entry;},
    decide:(current,approved)=>{assert.equal(current,request);assert.equal(approved,true);}};
  const snapshot=librarySnapshot(queue);
  assert.equal(snapshot.jobs[0].entry,true);
  assert.doesNotMatch(JSON.stringify(snapshot),/local-only|private bytes|previous/);
  const get={type:"request",...item,device:"desktop",thread:"chat"};
  await handleLibraryAction(get,queue);
  await assert.rejects(handleLibraryAction({...get,version:"1.0.0"},queue),/listing changed/);
  assert.equal(await handleLibraryAction({type:"review",nonce:"one"},queue),entry);
  await assert.rejects(handleLibraryAction({type:"review-part",nonce:"one",offset:0},queue),/Invalid package/);
  const bundled={...entry,app:{...item,page:{bundle:{bytes:5000}}}};
  for(const offset of [-1,1,5000,NaN])await assert.rejects(
    handleLibraryAction({type:"review-part",nonce:"one",offset},{review:()=>bundled}),/Invalid package/);
  await handleLibraryAction({type:"decide",ref:"current",approve:true},queue);
  queue.requests=[];
  await assert.rejects(handleLibraryAction({type:"decide",ref:"current",approve:true},queue),/no longer/);
});

test("switching requires an unchanged installation, distinct source and unbound copy",async t=>{
  const {server}=await renderer(t);
  const {reviewSwitch,checkSwitch,movePlacements}=await server.ssrLoadModule("/src/library-switch.ts");
  const {memberKey}=await server.ssrLoadModule("/src/app-layout.ts");
  const app={id:"games.cards",version:"1.2.0"};
  const old={app,source:"own",instance:crypto.randomUUID()};
  const next={app,source:"copy",receivedFrom:"studio"};
  const lib={installed:[old],domains:{receipts:new Map()}};
  const review=reviewSwitch(lib,old,"Studio");
  checkSwitch(lib,review,next);
  for(const bad of [{binding:{}},{attachments:{}},{folder:{}},{instance:old.instance},
    {source:"hosted"},{receivedFrom:undefined}])
    assert.throws(()=>checkSwitch(lib,review,{...next,...bad}),/independent/);
  lib.domains.receipts.set(app.id,{});
  assert.throws(()=>checkSwitch(lib,review,next),/changed/);
  lib.domains.receipts.clear();
  const replaced={...next,instance:crypto.randomUUID()};
  lib.installed=[replaced];
  assert.throws(()=>checkSwitch(lib,review,next),/changed/);
  assert.throws(()=>checkSwitch(lib,reviewSwitch(lib,replaced,"Studio"),next),/normal update/);
  const prefix=":layouts/"+crypto.randomUUID()+"/:launcher/";
  const before=memberKey(old), after=memberKey(replaced);
  const row=(id,value)=>({kind:"preference",id,value});
  const edits=movePlacements([
    row(prefix+"position/"+before,{order:3}),row(":launcher/dock/0",{key:before}),
    row(":launcher/quick-launch",{slots:[before,"files"]}),row(prefix+"member/"+before,{group:"games"}),
    row(":launcher/frame-app/"+before,{id:"frame"}),row(":launcher/dock/1",{key:"files"}),
    row("other/"+before,{key:before})
  ],old,replaced);
  assert.equal(edits.length,8);
  const map=new Map(edits.map(e=>[e.id,e.value]));
  assert.deepEqual(map.get(prefix+"position/"+after),{order:3});
  assert.equal(map.get(prefix+"position/"+before),null);
  assert.deepEqual(map.get(":launcher/dock/0"),{key:after});
  assert.deepEqual(map.get(":launcher/quick-launch"),{slots:[after,"files"]});
  assert.deepEqual(map.get(prefix+"member/"+after),{group:"games"});
  assert.deepEqual(map.get(":launcher/frame-app/"+after),{id:"frame"});
});
