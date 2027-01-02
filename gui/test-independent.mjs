// Run serially AFTER the native fixture has exited. Every browser is a fresh
// process. The only test services are a static file server and an ordinary
// NIP-01 relay double. No AMS node, special room support, or external traffic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
import { relay, serveBundle, syntheticGameAudio } from "./test-web-fixture.mjs";

async function fresh(t,url,relay) {
  const browser = await chromium.launch({channel:process.env.AMS_TEST_BROWSER || "chrome",
    args:["--no-proxy-server","--host-resolver-rules=MAP myownmesh.com ~NOTFOUND, MAP *.myownmesh.com ~NOTFOUND, MAP ams.local ~NOTFOUND"]});
  t.after(()=>browser.close());
  const context = await browser.newContext();
  context.setDefaultTimeout(25000);
  await context.addInitScript(()=>{
    window.rtc=[];
    window.RTCPeerConnection = class extends RTCPeerConnection{
      constructor(config){
        super(config);
        window.rtc.push(this);
      }
    }
  });
  const attempts = [];
  await context.routeWebSocket("**/*",socket=>{
    attempts.push(new URL(socket.url()).hostname);
    return relay.connect(socket);
  });
  context.on("page",p=>p.on("pageerror",e=>console.log("pageerror",e.message)));
  const page = await context.newPage();
  await page.goto(url);
  const button = name=>page.getByRole("button",{name,exact:true}).first();
  await button("Skip").click();
  await page.waitForFunction(()=>navigator.serviceWorker.controller && document.documentElement.dataset.amsOffline==="ready");
  return {page,context,attempts,button,hand:page.frameLocator('iframe[title="High Tide"]')};
}
async function install({page,button},dropIn=false) {
  const source = file=>readFile(new URL("./examples/ecosystem/"+file,import.meta.url),"utf8");
  const game = JSON.parse(await source("high-tide.json"));
  if (dropIn) game.page.dropIn=true;
  game.page.html = await source("high-tide.html");
  for (const label of ["Launcher menu","Apps","Install app"]) await button(label).click();
  await page.locator("dialog[open]").last().locator("textarea").fill(JSON.stringify(game));
  for (const label of ["Review invitation","Install","Open","Play together"]) await button(label).click();
}
async function play(a,b) {
  await a.hand.locator("#hand button").last().click();
  await b.hand.locator("#hand button").first().click();
  await a.hand.getByText("Your point!").waitFor();
}

for (const role of ["solo","files","host","guest","closed-host","closed-guest","closed-solo"]) test("fleet handoff resumes "+role+" play on the first launch", async t=>{
  const closing=role.startsWith("closed-");
  const url=await serveBundle(t), pool=relay("myownmesh.com");
  const single=role.endsWith("solo") || role==="files";
  const [owner,phone,friend]=await Promise.all(Array.from({length:single?2:3},()=>fresh(t,url,pool)));
  const flight=p=>p.page.locator('iframe[title="Flight"]');
  const ready=async p=>{
    const frame=await (await flight(p).elementHandle()).contentFrame();
    await frame.waitForFunction(()=>current.players.length===2 && current.players.every(p=>p.connected));
    return frame;
  };
  async function installFlight(p){
    const game={format:"ams.app/v1",id:"example.handoff",name:"Flight",icon:"game:lagoon",version:"1.0.0",
      visibility:"private",view:"page",desktop:"main-if-open",page:{multiplayer:true,players:6,dropIn:true,
        html:`<body><button id="go">Continue</button><script>
          window.log=[];window.current=null;
          ams.on("session",s=>window.current=s);ams.on("message",m=>log.push(m));
          window.quest=Number(localStorage.getItem("quest"))||7;
          function play(){document.body.textContent="Playing quest "+quest;}
          document.getElementById("go").onclick=play;
          if(ams.launchReason==="handoff")play();
          localStorage.setItem("quest",quest);
          if(${closing})ams.rememberRoom();
          if("${role}"==="host" || ${closing})ams.on("checkpoint",async()=>{await Promise.resolve();localStorage.setItem("quest",quest);});
          else addEventListener("pagehide",()=>localStorage.setItem("quest",quest));
        </script></body>`}};
    for(const label of ["Launcher menu","Apps","Install app"])await p.button(label).click();
    await p.page.locator("dialog[open]").last().locator("textarea").fill(JSON.stringify(game));
    for(const label of ["Review invitation","Install","Open"])await p.button(label).click();
    await flight(p).waitFor();
  }
  const number=await phone.page.locator(".get-help .number-block strong").first().innerText();
  await owner.button("Add device").click();
  await owner.page.getByRole("button",{name:/Other device/}).click();
  await owner.button("Start with just this computer").click();
  await owner.page.getByLabel("This computer’s name").fill("Casey PC");
  await owner.page.getByLabel("Your name",{exact:true}).fill("Casey");
  await owner.button("Start my fleet").click();
  await owner.button("Done").click();
  await owner.button("Add device").click();
  await owner.page.getByRole("button",{name:/Other device/}).click();
  await owner.page.getByLabel("Their Connect Number",{exact:true}).fill(number);
  await owner.button("Send request").click();
  phone.page.once("dialog",d=>d.accept());
  await phone.button("Join fleet").click();
  await owner.page.getByText("Device added to your fleet.",{exact:true}).waitFor();
  await owner.button("Close setup").click();
  await Promise.all([installFlight(owner),friend && installFlight(friend)]);
  await owner.page.waitForFunction(()=>Object.keys(localStorage).some(k=>k.startsWith("ams.page/v1:") && localStorage[k].includes("quest")));
  async function closeAndOpen(){
    await owner.page.locator(".back[aria-label=Back]").click();
    await flight(owner).waitFor({state:"detached"});
    await phone.button("Flight").click();
    const choice=phone.page.locator(".resume .choice").first();
    await phone.page.locator('.resume .choice,[aria-label="Recent game room"],iframe[title="Flight"]').first().waitFor();
    if(await choice.count())await choice.click();
  }
  if(role==="closed-solo"){
    const frame=await (await flight(owner).elementHandle()).contentFrame();
    await frame.evaluate(()=>window.quest=42);
    await closeAndOpen();
    const next=await (await flight(phone).elementHandle()).contentFrame();
    assert.equal(await next.evaluate(()=>quest),42);
    return;
  }
  if(single){
    const original=await (await flight(owner).elementHandle()).contentFrame();
    assert.equal(await original.evaluate(()=>ams.launchReason),"open");
    await original.getByText("Continue").click();
    await original.evaluate(()=>window.quest=42);
    // Opt out on the receiver through Settings. Only a game with actual file
    // data should need to ask to turn it back on.
    await phone.button("Flight").waitFor();
    await phone.button("Settings").click();
    const panel=phone.page.getByRole("region",{name:"Settings"});
    await panel.getByRole("navigation",{name:"Settings sections"}).getByRole("button",{name:"Apps",exact:true}).click();
    await panel.getByRole("button",{name:/Flight/}).first().click();
    const toggle=panel.getByRole("switch",{name:"Sync files and databases"});
    assert.ok(await toggle.isChecked());
    await toggle.uncheck();
    await panel.getByText(/Off on this device/).waitFor();
    await phone.page.reload();
    if(role==="files")await original.evaluate(()=>ams.storage.write("maps/quest","island"));
    await phone.page.setViewportSize({width:390,height:844});
    // Model Chat coming up later than the old 1.3-second launch window.
    await phone.page.evaluate(()=>{
      window.missed=0;
      let start;
      addEventListener("allmystuff://game-handoff",event=>{
        if(JSON.parse(event.detail.data).op!=="offer")return;
        start??=performance.now();
        if(performance.now()-start<1600){window.missed++;event.stopImmediatePropagation();}
      },true);
    });
    await phone.button("Flight").click();
    await phone.button("Take control").waitFor();
    assert.ok(await phone.page.evaluate(()=>window.missed>0));
    assert.equal(await flight(phone).count(),0);
    await phone.button("Take control").click();
    if(role==="files"){
      const enable=phone.button("Turn on file sync");
      await enable.waitFor();
      assert.ok(await flight(owner).isVisible(),"the owner keeps playing until sync is ready");
      assert.equal(await flight(phone).count(),0);
      await enable.click();
      await phone.button("Take control").click();
    }
    await flight(owner).waitFor({state:"detached"});
    const game=phone.page.frameLocator('iframe[title="Flight"]');
    await game.getByText("Playing quest 42").waitFor();
    if(role==="files")assert.equal(await game.locator("body").evaluate(()=>ams.storage.readText("maps/quest")),"island");
    await phone.page.locator(".page-app .reload").click();
    await game.getByText("Continue").waitFor();
    const refreshed=await (await flight(phone).elementHandle()).contentFrame();
    assert.deepEqual(await refreshed.evaluate(()=>[ams.launchReason,quest]),["open",42]);
    return;
  }
  const open=async p=>{
    await p.button("Play together").click();
    await p.page.getByText("More ways to connect").click();
  };
  const [host,joiner]=role.endsWith("host")?[owner,friend]:[friend,owner];
  await open(host);
  await host.button("Host").click();
  const code=(await host.page.locator("#game-room").getByText(/Copy link · \d{9}/).textContent()).match(/\d{9}/)[0];
  await open(joiner);
  await joiner.page.getByLabel("Room number").fill(code);
  await joiner.button("Join").click();
  await Promise.all([owner.button("Accept").click(),friend.button("Accept").click()]);
  const [old,guest]=await Promise.all([ready(owner),ready(friend)]);
  const before=await old.evaluate(()=>{window.quest=42;return current;});
  if(closing){
    await closeAndOpen();
    await phone.button("Rejoin room").click();
    await Promise.all([phone.button("Accept").click(),friend.button("Accept").click()]);
    const next=await ready(phone);
    assert.equal(await next.evaluate(()=>quest),42);
    assert.equal(await next.evaluate(()=>current.id),before.id);
    assert.notEqual(await next.evaluate(()=>current.me),before.me);
    await next.evaluate(()=>ams.send("back again"));
    await guest.waitForFunction(()=>log.some(m=>m.data==="back again"));
    if(role==="closed-guest"){
      await phone.button("Play together").click();
      await phone.button("Leave").click();
      await next.waitForFunction(()=>current.phase==="solo");
      await phone.page.locator(".back[aria-label=Back]").click();
      await flight(phone).waitFor({state:"detached"});
      await phone.button("Flight").click();
      await flight(phone).waitFor();
      assert.equal(await phone.button("Rejoin room").count(),0);
    }
    return;
  }
  await phone.button("Flight").click();
  await phone.page.getByRole("heading",{name:"Take control from Casey PC?"}).waitFor();
  if(process.env.AMS_HANDOFF_SHOT && role==="host"){
    await phone.page.setViewportSize({width:390,height:844});
    await phone.page.screenshot({path:process.env.AMS_HANDOFF_SHOT});
  }
  assert.equal(await flight(phone).count(),0);
  await phone.page.locator(".resume").getByText("Cancel").click();
  assert.equal(await old.evaluate(()=>quest),42);
  await phone.button("Flight").click();
  await phone.button("Take control").click();
  const next=await ready(phone);
  await flight(owner).waitFor({state:"detached"});
  assert.equal(await next.evaluate(()=>ams.launchReason),"handoff");
  assert.equal(await next.evaluate(()=>quest),42);
  assert.deepEqual(await next.evaluate(()=>current),before);
  await next.evaluate(()=>ams.send("still here"));
  await guest.waitForFunction(()=>log.some(m=>m.data==="still here"));
  await guest.evaluate(()=>ams.send("welcome back"));
  await next.waitForFunction(()=>log.some(m=>m.data==="welcome back"));
  await next.evaluate(()=>window.quest=125);
  await owner.button("Flight").click();
  await owner.button("Take control").click();
  const back=await ready(owner);
  await flight(phone).waitFor({state:"detached"});
  assert.equal(await back.evaluate(()=>ams.launchReason),"handoff");
  assert.equal(await back.evaluate(()=>quest),125);
  assert.deepEqual(await back.evaluate(()=>current),before);
  await back.evaluate(()=>ams.send("round trip"));
  await guest.waitForFunction(()=>log.some(m=>m.data==="round trip"));
});

test("drop-in play keeps the page and room through late joins, link repair, handoff and rejoin", async t => {
  const url=await serveBundle(t), pool=relay("myownmesh.com");
  async function player() {
    const p=await fresh(t,url,pool);
    const {page,button}=p;
    const game={format:"ams.app/v1",id:"example.dropin",name:"Flight",icon:"game:lagoon",version:"1.0.0",
      visibility:"private",view:"page",desktop:"main-if-open",page:{multiplayer:true,players:6,dropIn:true,
        html:'<body><script>window.log=[];window.events=[];ams.on("session",s=>{window.current=s;events.push(s)});ams.on("message",m=>log.push(m));</script></body>'}};
    for (const label of ["Launcher menu","Apps","Install app"]) await button(label).click();
    await page.locator("dialog[open]").last().locator("textarea").fill(JSON.stringify(game));
    for (const label of ["Review invitation","Install","Open"]) await button(label).click();
    const body=page.frameLocator('iframe[title="Flight"]').locator("body");
    const frame=await (await page.locator('iframe[title="Flight"]').elementHandle()).contentFrame();
    await frame.waitForFunction(()=>window.current?.phase==="solo");
    await body.evaluate(()=>{window.quest=37;});
    return {...p, frame, info:()=>frame.evaluate(()=>current), open:async()=>{
      await button("Play together").click();
      await page.getByText("More ways to connect").click();
    }, ready:n=>frame.waitForFunction(n=>current.players.length===n && current.players.every(p=>p.connected),n)};
  }
  const [a,b,c]=await Promise.all([player(),player(),player()]);
  await a.open();
  await a.button("Host").click();
  const copy=p=>p.page.locator("#game-room").getByText(/Copy link · \d{9}/);
  const code=(await copy(a).textContent()).match(/\d{9}/)[0];
  async function accept(host,guest) {
    await Promise.all([host.button("Accept").click(),guest.button("Accept").click()]);
    await Promise.all([host,guest].map(p=>p.page.locator("#game-room:popover-open").waitFor({state:"hidden"})));
  }
  async function join(p) {
    await p.open();
    await p.page.getByLabel("Room number").fill(code);
    await p.button("Join").click();
    await accept(a,p);
  }
  await join(b);
  await Promise.all([a.ready(2),b.ready(2)]);
  const first=await a.info(), second=await b.info();
  assert.deepEqual(Object.keys(first).sort(),["epoch","host","id","me","phase","players"]);
  assert.equal(first.host,first.me);
  assert.equal(first.id,second.id);
  assert.equal(first.phase,"live");
  assert.equal(await a.button("Start game").count(),0);
  await a.page.evaluate(()=>window.rtc.find(pc=>pc.connectionState==="connected").close());
  for (const p of [a,b]) {
    await p.frame.waitForFunction(()=>events.some(e=>e.phase==="reconnecting") && current.phase==="live");
    await p.ready(2);
  }
  assert.deepEqual(await b.info(),second);
  await a.button("Game chat").click();
  await b.button("Game chat").click();
  await a.page.getByLabel("Game message",{exact:true}).fill("Back in flight");
  await a.button("Send game message").click();
  await b.page.getByText("Back in flight",{exact:true}).waitFor();
  for (const p of [a,b]) await p.button("Close game chat").click();
  await join(c);
  await Promise.all([a.ready(3),b.ready(3),c.ready(3)]);
  const third=await c.info();
  await a.frame.evaluate(id=>{ams.sendTo(id,{world:9});ams.send("after");},third.me);
  for (const p of [b,c]) await p.frame.waitForFunction(()=>log.some(m=>m.data==="after"));
  assert.deepEqual(await b.frame.evaluate(()=>log.map(m=>m.data)),["after"]);
  assert.deepEqual(await c.frame.evaluate(()=>log[0]),{from:first.me,data:{world:9}});
  await a.button("Play together").click();
  await a.button("Leave").click();
  await Promise.all([b.ready(2),c.ready(2)]);
  for (const p of [b,c]) {
    const s=await p.info();
    assert.equal(s.id,first.id);
    assert.equal(s.epoch,1);
    assert.equal(s.host,second.me);
  }
  await a.button("Reconnect · "+code).click();
  await accept(b,a);
  for (const p of [a,b,c]) {
    await p.ready(3);
    assert.equal((await p.info()).host,second.me);
    assert.equal(await p.frame.evaluate(()=>quest),37);
  }
  assert.notEqual((await a.info()).me,first.me);
  // Also lose a host without a departure frame. Advance the silence
  // deadline on both survivors while keeping real peer channels running.
  await b.page.close();
  await Promise.all([a,c].map(async p=>{
    await p.frame.waitForFunction(()=>current.phase==="reconnecting");
    await p.page.evaluate(()=>{
      const now=Date.now;
      Date.now=()=>now()+90_000;
    });
    await p.ready(2);
    const s=await p.info();
    assert.equal(s.id,first.id);
    assert.equal(s.host,third.me);
    assert.equal(s.epoch,2);
  }));
  await c.frame.evaluate(()=>ams.send({world:10}));
  await a.frame.waitForFunction(()=>log.some(m=>m.data.world===10));
  const reopened=await b.context.newPage();
  await reopened.goto(url);
  for (const name of ["Flight","Play together"]) await reopened.getByRole("button",{name,exact:true}).first().click();
  await reopened.getByRole("button",{name:"Reconnect · "+code,exact:true}).waitFor();
  assert.equal(await reopened.evaluate(()=>rtc.length),0);
});

test("drop-in matched pairs can recover without making a private room or repeating consent", async t=>{
  const url=await serveBundle(t), pool=relay("myownmesh.com","nearby");
  const [a,b]=await Promise.all([0,1].map(async()=>{
    const p=await fresh(t,url,pool);
    await install(p,true);
    await p.button("Play nearby").click();
    return p;
  }));
  await a.page.locator("#game-room .choice").first().click();
  await b.button("Accept").click();
  for (const p of [a,b]) await p.hand.getByText("Paired!").waitFor();
  await b.page.evaluate(()=>rtc.find(pc=>pc.connectionState==="connected").close());
  for (const p of [a,b]) {
    await p.page.waitForFunction(()=>rtc.length>1 && rtc.at(-1).connectionState==="connected");
    assert.equal(await p.page.locator("#game-room").getByText(/Copy link/).count(),0);
  }
  await play(a,b);
});

test("Home refreshes open AMS tabs while an app refresh replaces just its sandbox", async t => {
  const url = await serveBundle(t);
  const {page,button,context} = await fresh(t,url,relay());
  const manifest = {
    format:"ams.app/v1",id:"example.reload",name:"Refresh test",version:"1.0.0",
    visibility:"private",icon:"game:lagoon",view:"page",page:{multiplayer:false,
      html:'<b></b><button onclick="localStorage.setItem(\'level\',\'7\')">Save</button>'+
        '<script>document.querySelector("b").textContent=localStorage.getItem("level")||"new"</script>'},
  };
  for (const label of ["Launcher menu","Apps","Install app"]) await button(label).click();
  await page.locator("dialog[open]").last().locator("textarea").fill(JSON.stringify(manifest));
  for (const label of ["Review invitation","Install","Open"]) await button(label).click();
  const frame = p => p.frameLocator('iframe[title="Refresh test"]');
  const refresh = p => p.locator(".topbar button.refresh");
  const level = p => frame(p).locator("b");
  const tab = async () => {
    const sibling = await context.newPage();
    await sibling.goto(url);
    await sibling.getByRole("button",{name:"Refresh test",exact:true}).first().waitFor();
    return sibling;
  };
  await frame(page).getByText("new").waitFor();
  const sibling = await tab(), home = await tab();
  await sibling.getByRole("button",{name:"Refresh test",exact:true}).first().click();
  await frame(sibling).getByText("new").waitFor();
  const old = await level(sibling).elementHandle();
  const origin = await page.evaluate(()=>performance.timeOrigin);
  await frame(page).getByText("Save").click();
  await refresh(page).click();
  await frame(page).getByText("7").waitFor();
  await page.locator(".refresh-panel .check.done").getByText("This window",{exact:true}).waitFor();
  // Desktop keeps the toolbar and the same movable pair as a phone.
  const viewer = page.locator(".page-app");
  const back = viewer.getByRole("button",{name:"Back",exact:true});
  const reload = viewer.getByRole("button",{name:"Refresh",exact:true});
  const top = await back.boundingBox(), below = await reload.boundingBox();
  assert.equal(below.x,top.x);
  assert.equal(below.y,top.y+top.height);
  await page.mouse.move(below.x+10,below.y+18);
  await page.mouse.down();
  await page.mouse.move(below.x+10,below.y+98,{steps:8});
  await page.mouse.up();
  assert.equal((await back.boundingBox()).y,top.y+80);
  assert.equal((await reload.boundingBox()).y,below.y+80);
  await level(page).evaluate(e=>e.textContent="unsaved");
  await reload.click();
  await frame(page).getByText("7").waitFor();
  // The frame can finish before the connection checks. Let this window
  // finish its own refresh before asking Home to refresh all tabs.
  await page.locator(".refresh-panel").waitFor({state:"detached"});
  assert.equal(await old.evaluate(e=>e.isConnected),true);
  assert.equal(await level(sibling).innerText(),"new");
  await level(page).evaluate(e=>e.textContent="transient");
  await refresh(home).click();
  await home.locator(".refresh-panel .check.done").getByText("All windows",{exact:true}).waitFor();
  for (const p of [page,sibling]) {
    await frame(p).getByText("7").waitFor();
    assert.equal(await p.locator(".page-app iframe").getAttribute("sandbox"), "allow-scripts");
    assert.equal(await p.locator(".refresh-panel").count(),0);
  }
  assert.equal(await page.evaluate(()=>performance.timeOrigin),origin);
});

test("Connect Number connects nearby fleets and the direct bridge can be disconnected", async t => {
  const url = await serveBundle(t), pool = relay("myownmesh.com", "nearby");
  const [a,b] = await Promise.all([fresh(t,url,pool), fresh(t,url,pool)]);
  async function setup({page,button}, name) {
    const own = await page.locator(".number-block strong").first().innerText();
    await button("Add device").click();
    await page.getByRole("button",{name:/Other device/}).click();
    await button("Start with just this computer").click();
    await page.getByLabel("This computer’s name").fill(name+" PC");
    await page.getByLabel("Your name",{exact:true}).fill(name);
    await button("Start my fleet").click();
    await button("Done").click();
    await button("Sharing").click();
    await button("Find a fleet").click();
    const dialog = page.locator("dialog[open]").last();
    assert.equal(await dialog.locator(".my-number strong").innerText(), own);
    await dialog.getByText("Your Connect Number", {exact:true}).waitFor();
    return own;
  }
  try {
    const [mine,number] = await Promise.all([setup(a,"Casey"),setup(b,"Riley")]);
    await b.page.locator("dialog[open]").last().getByRole("button",{name:"Close",exact:true}).click();
    await b.button("Back").click();
    // A number lookup can succeed even if the remote room's presence
    // wasn't replayed. Don't wait for the next periodic announcement.
    const room = await b.page.evaluate(async number => {
      const core = await import("/app/runtime/ams-browser-core.js");
      await core.default();
      const codec = new core.BrowserVenue(core.browser_support_room(number.replace(/\s/g,"")), "test");
      const [subscription] = codec.subscriptions(Math.floor(Date.now()/1000), true);
      codec.free();
      return JSON.parse(subscription)[2]["#r"][0];
    },number);
    assert.ok(pool.forgetPresence(room) > 0);
    await a.page.getByLabel("Their Connect Number",{exact:true}).fill(number);
    await a.button("Send request").click();
    await a.page.getByText("Waiting for approval",{exact:true}).waitFor({timeout:15000});
    await b.button("Review connection request").click();
    for (const [client,own] of [[a,mine],[b,number]]) {
      const review = client.page.locator("dialog[open]").last();
      assert.equal(await review.locator(".my-number strong").innerText(),own);
      assert.equal(await review.getByRole("button",{name:"Show QR"}).count(),0);
    }
    assert.equal(await a.page.locator(".verification b").innerText(), await b.page.locator(".verification b").innerText());
    await b.button("Connect fleets").click();
    await a.page.getByText(/Connected to Riley/).waitFor();
    await b.page.getByText(/Connected to Casey/).waitFor();
    async function openChat({page,button}, other) {
      await page.locator("dialog[open]").last().getByRole("button",{name:"Close",exact:true}).click();
      if (await button("Back").isVisible()) await button("Back").click();
      await button("Chat").click();
      await page.locator("button.person").filter({hasText:other}).first().click();
    }
    await Promise.all([openChat(a,"Riley"), openChat(b,"Casey")]);
    for (const [from,to,text] of [[a,b,"Hello Riley"],[b,a,"Hello Casey"]]) {
      await from.page.getByRole("textbox",{name:"Message",exact:true}).fill(text);
      await from.button("Send message").click();
      await to.page.getByText(text,{exact:true}).first().waitFor();
    }
    // Use the two independent, connected fleets before removing the bridge.
    await a.button("Play a game").click();
    await a.page.getByText("Install a multiplayer game to play together.").waitFor();
    await a.button("Cancel").click();
    const original=p=>p.page.locator(".msg").filter({hasText:"Hello Riley"}).first();
    await original(b).click({button:"right"});
    assert.equal(await b.button("Mark as outdated").count(),0);
    await b.button("Reply with update").click();
    await b.page.getByRole("textbox",{name:"Message",exact:true}).fill("Ready to play");
    await b.button("Send message").click();
    await original(a).getByText("See update ↓").click();
    const correction=a.page.locator(".msg.highlighted").filter({hasText:"Ready to play"});
    await correction.locator("button.quote").click();
    await original(a).locator(".follow-up").waitFor();
    assert.match(await original(a).getAttribute("class"),/highlighted/);
    await original(a).click({button:"right"});
    await a.button("Mark as outdated").click();
    await a.button("Post status").click();
    await original(b).getByText("Outdated",{exact:true}).waitFor();
    await original(a).click({button:"right"});
    await a.button("Mark as current").click();
    await a.button("Post status").click();
    await original(b).getByText("Outdated",{exact:true}).waitFor({state:"hidden"});
    for(const caption of ["One selection","Second selection"]) {
      const picked=a.page.waitForEvent("filechooser");
      await a.button("Attach files").click();
      await (await picked).setFiles(["one","two","three"].map(name=>({
        name:name+".txt",mimeType:"text/plain",buffer:Buffer.from(name)
      })));
      await a.page.getByRole("textbox",{name:"Message",exact:true}).fill(caption);
      await a.button("Send message").click();
      const album=b.page.locator(".msg").filter({hasText:caption});
      await album.getByText("3 files",{exact:true}).waitFor();
      assert.equal(await album.locator(".card").count(),3);
    }
    assert.equal(await b.page.locator(".file-set").count(),2);
    await a.button("Back").click(); // close the conversation, then Chat
    await a.button("Back").click();
    await a.button("Devices").click();
    const cards = a.page.locator(".device-map .node");
    await cards.filter({hasText:"Riley PC"}).getByText("Connected fleet",{exact:true}).waitFor();
    assert.equal(await cards.count(), 2);
    assert.equal(await cards.filter({hasText:"Possibly nearby"}).count(),0);
    await a.button("Back").click();
    await a.button("Networking").click();
    const bridges = a.page.getByRole("region",{name:"Fleet bridges"});
    await b.button("Back").click();
    await b.button("Back").click();
    await b.button("Networking").click();
    const other = b.page.getByRole("region",{name:"Fleet bridges"});
    await other.waitFor();
    await bridges.locator("summary").click();
    await bridges.getByText("Direct · No management").waitFor();
    await bridges.getByText("Riley’s fleet").waitFor();
    assert.equal(await bridges.getByRole("switch").count(),0);
    await a.button("Disconnect").click();
    await bridges.getByRole("button",{name:"Cancel"}).click();
    await a.button("Disconnect").click();
    await a.button("Confirm disconnect").click();
    await bridges.waitFor({state:"hidden"});
    await other.waitFor({state:"hidden"});
    await a.button("Back").click();
    await a.button("Devices").click();
    await cards.filter({hasText:"Possibly nearby"}).waitFor();
    assert.equal(await cards.count(), 2);
  } catch(e) {
    for (const p of [a,b]) console.log(await p.page.locator("body").innerText(),await p.page.evaluate(()=>window.rtc.map(x=>x.connectionState)));
    throw e;
  }
});

test("a fleet contact stays private until its own first message, even with the approver offline", async t => {
  const url = await serveBundle(t), pool = relay("myownmesh.com");
  const [owner, guest, sender, idle] = await Promise.all(Array.from({length:4},()=>fresh(t,url,pool)));
  const number = p => p.page.locator(".get-help .number-block strong").first().innerText();
  const [recipient, from, quiet] = await Promise.all([guest, sender, idle].map(number));
  await owner.button("Add device").click();
  await owner.page.getByRole("button",{name:/Other device/}).click();
  await owner.button("Start with just this computer").click();
  await owner.page.getByLabel("This computer’s name").fill("Casey PC");
  await owner.page.getByLabel("Your name",{exact:true}).fill("Casey");
  await owner.button("Start my fleet").click();
  await owner.button("Done").click();
  async function add(p, n) {
    await owner.button("Add device").click();
    await owner.page.getByRole("button",{name:/Other device/}).click();
    await owner.page.getByLabel("Their Connect Number",{exact:true}).fill(n);
    await owner.button("Send request").click();
    p.page.once("dialog",d=>d.accept());
    await p.button("Join fleet").click();
    await owner.page.getByText("Device added to your fleet.",{exact:true}).waitFor();
    await owner.button("Close setup").click();
  }
  await add(sender,from);
  await add(idle,quiet);
  await owner.button("Sharing").click();
  await owner.button("Find a fleet").click();
  await owner.page.getByLabel("Their Connect Number",{exact:true}).fill(recipient);
  await owner.button("Send request").click();
  await guest.button("Review connection request").click();
  await guest.button("Connect fleets").click();
  await guest.page.getByText(/Connected to Casey/).waitFor();
  // Inspect the saved data, not just the rendered cards. Only report device
  // keys for these synthetic profiles, never the credentials.
  async function view(p) {
    const result=await p.page.waitForFunction(()=>{
      const l=Object.entries(localStorage).filter(([k])=>k.startsWith("ams.connections."))
        .flatMap(([,v])=>JSON.parse(v).links)[0];
      if (!l || (l.local.fleet ? !l.privacy.ticket : !l.privacy.eligible?.length)) return;
      return {active:l.privacy.active,keys:l.remote.devices.map(d=>d.key),me:l.local.devices
        .find(d=>Object.keys(localStorage).some(k=>k.startsWith("ams.connections."+d.key+":")))?.key};
    });
    return result.jsonValue();
  }
  const [initial, sibling, unused] = await Promise.all([guest,sender,idle].map(view));
  assert.equal(initial.keys.length,1);
  assert.equal(sibling.active,false);
  assert.equal(unused.active,false);
  assert.ok(sibling.me && unused.me && sibling.me!==unused.me);
  await owner.page.close();
  await guest.button("Done").click();
  await guest.button("Chat").click();
  await guest.page.locator("button.person").filter({hasText:"Casey"}).first().click();
  await sender.button("Chat").click();
  await sender.page.locator("button.person").filter({hasText:"Fleet ·"}).first().click();
  assert.deepEqual((await view(guest)).keys,initial.keys);
  assert.equal((await view(sender)).active,false);
  await sender.page.getByRole("textbox",{name:"Message",exact:true}).fill("First contact");
  await sender.button("Send message").click();
  await guest.page.getByText("First contact",{exact:true}).first().waitFor({timeout:50000});
  assert.deepEqual((await view(guest)).keys,[...initial.keys,sibling.me]);
  assert.equal((await view(idle)).active,false);
  assert.equal(await guest.button("Review connection request").count(),0);
  await guest.page.getByRole("textbox",{name:"Message",exact:true}).fill("Reply from the guest");
  await guest.button("Send message").click();
  await sender.page.getByText("Reply from the guest",{exact:true}).first().waitFor();
  await guest.page.reload();
  assert.deepEqual((await view(guest)).keys,[...initial.keys,sibling.me]);
});

test("a standalone fleet invitation can be reviewed later in Chat and declined", async t => {
  const url = await serveBundle(t), pool = relay("myownmesh.com","nearby");
  const [a,b] = await Promise.all([fresh(t,url,pool),fresh(t,url,pool)]);
  await a.button("Devices").click();
  await a.page.locator(".device-map .node").filter({hasText:"Possibly nearby"}).click();
  await a.button("Connect a fleet").click();
  await a.button("Send request").click();
  await b.button("Review later in Chat or Sharing").click();
  await a.page.getByText("Waiting for approval",{exact:true}).waitFor();
  await b.button("Chat").click();
  await b.button("Review connection request").click();
  await b.button("Decline").click();
  await a.page.getByText("Connection request declined.",{exact:true}).waitFor();
  await a.page.getByLabel("Their Connect Number",{exact:true}).waitFor();
  assert.equal(await b.button("Connect fleets").count(),0);
});

test("An unclaimed Devices card offers joining or starting a fleet without a detour", async t => {
  const url = await serveBundle(t);
  const {page,button} = await fresh(t,url,relay());
  await button("Devices").click();
  const card = page.locator(".device-map .node.self");
  await card.getByRole("button",{name:/Make claimable/}).waitFor();
  const start = card.getByRole("button",{name:/Start fleet/});
  await start.click();
  await page.getByRole("dialog").getByRole("button",{name:"Back"}).click();
  await start.click();
  await page.getByLabel("Your name",{exact:true}).fill("Casey");
  await button("Start my fleet").click();
  await button("Done").click();
  await card.getByText("Owner",{exact:true}).waitFor();
  assert.equal(await card.locator(".fleet-choices").count(),0);
});

test("Local shows fresh browsers in Devices before pairing, in all three views, without granting access", async t => {
  const url = await serveBundle(t), pool = relay("myownmesh.com", "nearby");
  const [a,b] = await Promise.all([fresh(t,url,pool), fresh(t,url,pool)]);
  const nearby = p => p.page.locator(".device-map .node").filter({hasText:"Possibly nearby"});
  const find = async p => {
    await p.button("Devices").click();
    await nearby(p).first().waitFor({timeout:10000});
    assert.equal(await nearby(p).count(), 1);
    assert.equal(await p.page.evaluate(()=>window.rtc.length), 0);
    assert.ok(!p.attempts.includes("ams.local"));
    assert.equal(await p.page.locator(".device-map .node").count(),2);
    assert.equal(await p.page.locator(".device-claiming").getByText("Possibly nearby").count(),0);
    const number = await nearby(p).getAttribute("aria-label");
    assert.match(number, /^\d{3} \d{3} \d{3}$/);
    return number;
  };
  // B is still on Home. No Help, Meshes or Make claimable interaction.
  const numberB = await find(a);
  const numberA = await find(b);
  assert.notEqual(numberA,numberB);
  await a.button("Filter meshes").click();
  await a.page.getByRole("switch",{name:"Filter by Local"}).click();
  await a.page.keyboard.press("Escape");
  for (const view of ["List view, grouped by mesh","Venn diagram","Grid view, grouped by fleet"]) {
    await a.button(view).click();
    await nearby(a).getByText("Local", {exact:true}).waitFor();
    assert.equal(await a.page.locator(".device-map .node").count(),2);
  }
  await a.button("Networking").press("ArrowDown");
  await a.page.getByRole("switch",{name:"Disable Local"}).click();
  await nearby(a).waitFor({state:"hidden"});
  await nearby(b).waitFor();
  await a.page.getByRole("switch",{name:"Enable Local"}).click();
  await a.page.keyboard.press("Escape");
  await nearby(a).waitFor();
  // A narrow desktop browser uses the same overlay drawer as the phone.
  await a.page.setViewportSize({width:390,height:735});
  await nearby(a).click();
  const drawer=a.page.getByRole("complementary",{name:numberB+" details"});
  await drawer.getByRole("button",{name:"Connect a fleet"}).click();
  const dialog=a.page.getByRole("dialog",{name:"Connect by number"});
  assert.equal(await dialog.getByLabel("Their Connect Number",{exact:true}).inputValue(),numberB);
  assert.equal(await dialog.locator(".my-number strong").innerText(),numberA);
  await dialog.getByRole("button",{name:"Close",exact:true}).click();
  await drawer.getByRole("button",{name:"Add to fleet"}).click();
  const input = a.page.getByLabel("Their Connect Number", {exact:true});
  assert.equal(await input.inputValue(),numberB);
  const panel=a.page.locator(".device-claiming");
  const mine=panel.getByRole("button",{name:/Copy your Connect Number/});
  assert.equal(await mine.locator("strong").innerText(),numberA);
  // Copy must use this browser’s raw digits and leave the prefilled target alone.
  await a.page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:{
    writeText:async text=>{window.copied=text;}
  }}));
  await mine.click();
  await mine.getByText("Copied",{exact:true}).waitFor();
  assert.equal(await a.page.evaluate(()=>window.copied),numberA.replaceAll(" ",""));
  await panel.getByRole("button",{name:"Show QR"}).click();
  await panel.getByAltText("Invitation QR code").waitFor();
  await panel.getByRole("button",{name:"Hide QR"}).click();
  assert.equal(await input.inputValue(),numberB);
  await input.fill(numberA);
  await panel.getByText("That’s your Connect Number. Enter theirs instead.").waitFor();
  assert.ok(await panel.getByRole("button",{name:"Send request"}).isDisabled());
  await input.fill(numberB);
  await a.page.waitForFunction(() => {
    const panel = document.querySelector(".device-claiming");
    const form = panel?.querySelector('input[aria-label="Their Connect Number"]')?.form;
    return form && form.getBoundingClientRect().bottom <= panel.getBoundingClientRect().bottom + 1;
  });
  assert.equal(await a.page.evaluate(()=>window.rtc.length), 0);
  assert.equal(await b.button("Join fleet").count(),0);
  await a.button("Send request").click();
  await b.button("Join fleet").waitFor();
  assert.equal(await mine.locator("strong").innerText(),numberA);
  await b.page.getByText(numberA,{exact:true}).filter({visible:true}).last().waitFor();
  await b.button("Decline").click();
  await b.button("Join fleet").waitFor({state:"hidden"});
});

test("saved meshes share reconnect progress on cold launch and foreground without a warning burst", async t => {
  let accepting = true;
  let pool = relay("myownmesh.com");
  const {page} = await fresh(t, await serveBundle(t), {
    connect: socket => accepting ? pool.connect(socket) : socket.close(),
  });
  await page.setViewportSize({width:390, height:844});
  const panel = page.locator(".refresh-panel");
  assert.equal(await panel.count(), 0);
  await page.evaluate(async () => {
    const sdk = await import("/app/runtime/ams-browser.js");
    for (const name of ["studio", "library", "family"]) {
      await sdk.saveBrowserMeshSelection(sdk.browserMeshConfig(name, "wss://myownmesh.com"), true);
    }
  });
  await page.addInitScript(() => {
    window.warnings = [];
    new MutationObserver(() => {
      for (const warning of document.querySelectorAll(".toast.warn")) {
        window.warnings.push(warning.textContent);
      }
    }).observe(document, {childList:true, subtree:true});
  });
  accepting = false;
  await page.reload();
  await panel.getByText("0 of 3 networks connected").waitFor();
  assert.equal(await panel.count(), 1);
  assert.equal(await panel.locator(".count").textContent(), "0/3");
  // Give the first failed subscriptions time to reach the retry callbacks.
  await panel.getByText("Still connecting").waitFor();
  assert.deepEqual(await page.evaluate(() => window.warnings), []);
  // Reopen with a responsive venue. A repeated outage on a single session
  // may deliberately back off longer than the foreground progress deadline.
  accepting = true;
  await page.reload();
  await panel.getByText("Connected", {exact:true}).waitFor();
  await panel.waitFor({state:"hidden"});
  // A phone can drop a socket while its timers and rendering are suspended.
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {value:true, configurable:true});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await pool.down();
  pool = relay("myownmesh.com");
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await panel.getByText("Checking connections").waitFor();
  await panel.getByText("Connected", {exact:true}).waitFor();
  await panel.waitFor({state:"hidden"});
  assert.deepEqual(await page.evaluate(() => window.warnings), []);
  // The same failures during ordinary, visible use must still be reported.
  await pool.down();
  await page.locator(".toast.warn").filter({hasText:"Retrying"}).first().waitFor();
  assert.equal(await page.locator(".toast.warn").count(), 1);
});

test("a real peer in Local and a custom mesh keeps one card and the same connection when Local is off", async t => {
  const url=await serveBundle(t), pool=relay("myownmesh.com","nearby");
  const [a,b]=await Promise.all([fresh(t,url,pool),fresh(t,url,pool)]);
  const join=async ({page})=>{
    await page.evaluate(async()=>{
      const sdk=await import("/app/runtime/ams-browser.js");
      await sdk.saveBrowserMeshSelection(sdk.browserMeshConfig("study","wss://myownmesh.com"),true);
    });
    await page.reload();
    await page.waitForFunction(()=>window.rtc.some(pc=>pc.connectionState==="connected"));
  };
  await Promise.all([join(a),join(b)]);
  await a.button("Devices").click();
  const cards=a.page.locator(".device-map .node");
  const filter=a.page.getByRole("button",{name:/^Filter meshes/});
  await filter.click();
  for(const label of ["Local","study"]) await a.page.getByRole("switch",{name:"Filter by "+label}).click();
  await a.page.keyboard.press("Escape");
  await a.button("Venn diagram").click();
  await a.page.waitForFunction(()=>{
    const cards=[...document.querySelectorAll(".device-map .node")];
    return cards.length===2 && cards.every(card=>card.querySelectorAll(".mesh-badges > span").length===2);
  });
  const ids=()=>cards.evaluateAll(nodes=>nodes.map(node=>node.dataset.nodeId).sort());
  const before=await ids();
  assert.equal(await cards.filter({hasText:"Possibly nearby"}).count(),0);
  await a.page.evaluate(()=>{window.originalPeer=window.rtc.find(pc=>pc.connectionState==="connected");});
  // A third browser shares only the network hint. Filter it out and back
  // without changing Local's switch or the existing active session.
  await fresh(t,url,pool);
  const neighbor=cards.filter({hasText:"Possibly nearby"});
  await neighbor.waitFor();
  for (const state of ["hidden","visible"]) {
    await filter.click();
    await a.page.getByRole("switch",{name:"Filter by Local"}).click();
    await a.page.keyboard.press("Escape");
    await neighbor.waitFor({state});
    if (state==="hidden") assert.deepEqual(await ids(),before);
    assert.equal(await a.page.evaluate(()=>window.originalPeer.connectionState),"connected");
  }
  await a.button("Networking").press("ArrowDown");
  await a.page.getByRole("switch",{name:"Disable Local"}).click();
  await a.page.keyboard.press("Escape");
  await a.page.locator(".mesh-badges").getByText("Local",{exact:true}).first().waitFor({state:"hidden"});
  assert.deepEqual(await ids(),before);
  assert.equal(await cards.getByText("study",{exact:true}).count(),2);
  assert.equal(await a.page.evaluate(()=>window.originalPeer.connectionState),"connected");
  await a.page.reload();
  await a.button("Networking").press("ArrowDown");
  await a.page.getByRole("switch",{name:"Enable Local"}).waitFor();
});

test("only fresh verified nearby announcements add Local cards and they expire without leaving roster entries", async t => {
  const pool = relay("myownmesh.com");
  const {page,button} = await fresh(t,await serveBundle(t),pool);
  const {events,expected} = await page.evaluate(async () => {
    const core = await import("/app/runtime/ams-browser-core.js");
    await core.default();
    const now = Math.floor(Date.now()/1000);
    function announce(key, scope, age = 0) {
      const peer_id = key.repeat(51)+"a-AB12C";
      const codec = new core.BrowserVenue(core.browser_support_directory(),peer_id);
      const [,event] = JSON.parse(codec.publish(undefined,JSON.stringify({kind:"announce",peer_id}),now-age));
      codec.free();
      return {...event,mom_scope:scope};
    }
    return {events:[
      announce("a","remote"), announce("b",undefined), announce("c","nearby",100),
      {...announce("d","nearby"),sig:"0".repeat(128)}, announce("e","nearby"),
      announce("e","nearby",1),
    ],expected:core.browser_support_number("e".repeat(51)+"a")};
  });
  for (const event of events) pool.seedPresence(event);
  await button("Devices").click();
  const region = page.locator(".device-map .node").filter({hasText:"Possibly nearby"});
  await region.waitFor();
  assert.equal(await region.count(),1);
  assert.equal((await region.getAttribute("aria-label")).replace(/\D/g,""),expected);
  assert.equal(await page.locator(".device-map .node").count(),2);
  await page.evaluate(() => { const now = Date.now(); Date.now = () => now + 95000; });
  await region.waitFor({state:"hidden",timeout:10000});
  assert.equal(await page.locator(".device-map .node").count(),1);
  assert.equal(await page.evaluate(()=>window.rtc.length),0);
});

test("two fresh browsers match without myownmesh.com or a native node and keep playing after all relays drop",async t=>{
  const url = await serveBundle(t);
  const pool = relay();
  const players = await Promise.all([fresh(t,url,pool),fresh(t,url,pool)]);
  await Promise.all(players.map(async p=>{
    await install(p);
    p.attempts.length=0;
    await p.button("Find a match").click();
    await p.page.getByRole("button",{name:/Online Play$/}).waitFor();
  }));
  await players[0].page.getByRole("button",{name:/Online Play$/}).click();
  await players[1].button("Accept").click();
  await Promise.all(players.map(async p=>{
    await p.hand.getByText("Paired!").waitFor().catch(async e=>{await diagnose(p); throw e;});
    assert.ok(p.attempts.includes("myownmesh.com") && p.attempts.includes("nos.lol"),JSON.stringify(p.attempts));
    assert.equal(await p.page.evaluate(()=>JSON.parse(localStorage.getItem("ams.signal.last-good.v1")).url),"wss://nos.lol/");
  }));
  await pool.down();
  // A sandbox restart should reattach the player to the existing room even
  // when there's no signaling service left to negotiate another one.
  const first = players[0];
  const prior = await first.page.locator('iframe[title="High Tide"]').elementHandle();
  await first.page.locator(".topbar button.refresh").click();
  await prior.waitForElementState("hidden");
  await first.hand.getByText("Paired!").waitFor();
  await play(...players);
});

// Supply the real rendered QR pixels as a camera stream. Exercise the shipped
// jsQR lazy import and the RTC handshake instead of reading component state.
async function diagnose({page,attempts}){
  console.log(attempts,await page.evaluate(()=>[document.querySelector("#game-room")?.innerText,window.rtc.map(pc=>[pc.connectionState,pc.iceConnectionState,pc.signalingState,pc.localDescription?.sdp.match(/a=candidate:/g)?.length,pc.remoteDescription?.sdp.match(/a=candidate:/g)?.length])]));
}
async function scan(sender,receiver,label) {
  const img = sender.page.getByAltText("Invitation QR code");
  await img.waitFor().catch(async e=>{await diagnose(sender);throw e;});
  await receiver.page.evaluate(async src=>{
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = image.width;
    canvas.getContext("2d").drawImage(image,0,0);
    navigator.mediaDevices.getUserMedia = async ()=>{
      const stream=canvas.captureStream(8);
      const id=setInterval(()=>canvas.getContext("2d").drawImage(image,0,0),130);
      const track = stream.getTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(id); stop(); };
      return stream;
    };
  },await img.getAttribute("src"));
  await receiver.button(label).click();
}
test("two cold offline PWAs pair by QR, using cached assets and real data channels",async t=>{
  const url = await serveBundle(t), pool = relay();
  await pool.down();
  const [a,b] = await Promise.all([0,1].map(async()=>{
    const p = await fresh(t,url,pool);
    const {page,context} = p;
    await install(p);
    await p.hand.locator("body").evaluate(async()=>{
      const bytes=new Uint8Array(1048577);
      bytes[1048576]=91;
      await ams.storage.write("maps/reef",bytes);
      await new Promise((resolve,reject)=>{
        const req=indexedDB.open("maps",1);
        req.onupgradeneeded=()=>req.result.createObjectStore("levels").put("coral","name");
        req.onsuccess=()=>{req.result.close();resolve();};
        req.onerror=()=>reject(req.error);
      });
    });
    // Simulate partial eviction. An online launch must repair the missing
    // object before marking the installation ready again.
    await page.evaluate(async()=>{
      const name=(await caches.keys()).find(n=>n.startsWith("ams-shell-"));
      const cache=await caches.open(name);
      if (!await cache.delete("/app/icon-512.png")) throw Error("Icon missing");
      window.dispatchEvent(new Event("online"));
    });
    await page.waitForFunction(()=>document.documentElement.dataset.amsOffline==="ready");
    const names=await page.evaluate(async()=>{
      const name=(await caches.keys()).find(n=>n.startsWith("ams-shell-"));
      return (await (await caches.open(name)).keys()).map(r=>new URL(r.url).pathname);
    });
    for (const path of ["/assets/releases.json","/app/icon-512.png","/app/runtime/ams-chat-v2_bg.wasm",
      "/app/runtime/ams-tls.js","/app/runtime/ams-tls_bg.wasm","/app/runtime/ams-browser-core_bg.wasm"])
      assert.ok(names.includes(path),path);
    await (await context.newCDPSession(page)).send("Network.clearBrowserCache");
    await page.close();
    await context.setOffline(true);
    const next=await context.newPage();
    await next.goto(url);
    const button=name=>next.getByRole("button",{name,exact:true}).first();
    await next.waitForFunction(()=>document.documentElement.dataset.amsOffline==="ready");
    // Chromium's offline switch also blocks local ICE. Restore LAN packets
    // only after cold launch. All network requests and relays still fail.
    await context.route("**/*",route=>route.abort());
    await context.setOffline(false);
    await button("High Tide").click();
    const saved=next.frameLocator('iframe[title="High Tide"]').locator("body");
    assert.equal(await saved.evaluate(async()=>(await ams.storage.read("maps/reef",1048576,1))[0]),91);
    assert.equal(await saved.evaluate(()=>new Promise((resolve,reject)=>{
      const req=indexedDB.open("maps",1);
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const value=req.result.transaction("levels").objectStore("levels").get("name");
        value.onsuccess=()=>{resolve(value.result);req.result.close();};
      };
    })),"coral");
    await button("Play together").click();
    await next.getByText("More ways to connect").click();
    p.attempts.length=0;
    return {...p,page:next,button,hand:next.frameLocator('iframe[title="High Tide"]')};
  }));
  await a.button("Create offline QR").click();
  await b.button("Join offline").click();
  await scan(a,b,"Scan invitation QR code");
  await scan(b,a,"Scan reply QR code");
  for (const {hand,attempts} of [a,b]) {
    await hand.getByText("Paired!").waitFor().catch(async e=>{await diagnose(a);await diagnose(b);throw e;});
    assert.ok(!attempts.includes("ams.local"));
    const game = hand === a.hand ? a : b;
    assert.deepEqual(await game.page.evaluate(()=>rtc.map(pc=>pc.getConfiguration().iceServers)),[[]]);
  }
  for (const game of [a,b]) {
    await syntheticGameAudio(game.page);
    await game.button("Game chat").click();
    await game.button("Join voice").click();
    await game.button("Unmute").waitFor();
  }
  await a.page.getByLabel("Game message",{exact:true}).fill("Offline and playing");
  await a.button("Send game message").click();
  await b.page.getByText("Offline and playing",{exact:true}).waitFor();
  await a.button("Unmute").click();
  await b.page.waitForFunction(()=>window.packets>0);
  await a.button("Mute").click();
  assert.ok(await a.page.evaluate(()=>window.captures[0]?.readyState==="ended"));
  for (const game of [a,b]) {
    await game.button("Leave voice").click();
    await game.button("Close game chat").click();
    assert.deepEqual(await game.page.evaluate(()=>rtc.map(pc=>pc.getConfiguration().iceServers)),[[]]);
  }
  await play(a,b);
});

test("default discovery mesh exchanges data via ordinary relay fallback and survives signaling loss",async t=>{
  const url=await serveBundle(t), pool=relay();
  const players = await Promise.all(["Ash","Casey"].map(async name=>{
    const p=await fresh(t,url,pool);
    await p.page.evaluate(async name=>{
      const sdk=await import("/app/runtime/ams-browser.js");
      const key=await sdk.createBrowserIdentity(name);
      const identity={...key,...await sdk.describeBrowserIdentity(key)};
      window.log={peers:[],received:[],status:[]};
      window.mesh=sdk.joinBrowserMesh(sdk.browserMeshConfig("test-mesh","wss://myownmesh.com"),identity,{
        onDevices(peers){log.peers=peers.map(peer=>peer.id);},
        onStatus(state){log.status.push(state);},
        onChannel(_,channel,data){if(channel==="probe")log.received.push(data);}
      });
    },name);
    return p;
  }));
  const [a,b]=players;
  await Promise.all(players.map(async p=>{
    await p.page.waitForFunction(()=>log.peers.length===1);
    assert.ok(p.attempts.includes("myownmesh.com") && p.attempts.includes("nos.lol"));
  }));
  await pool.down();
  await a.page.evaluate(()=>mesh.sendChannel(log.peers[0],"probe","still here"));
  await b.page.waitForFunction(()=>log.received[0]==="still here");
});
test("Support QR fills the number and the recipient must still approve over fallback",async t=>{
  const url=await serveBundle(t), pool=relay();
  const [a,b] = await Promise.all([fresh(t,url,pool),fresh(t,url,pool)]);
  for (const p of [a,b]) {
    await p.button("Support").click();
    await p.page.getByText("Ready for requests",{exact:true}).first().waitFor();
  }
  await a.button("Show QR").click();
  await b.page.getByRole("button",{name:/Edit support name/i}).first().click();
  await b.page.getByPlaceholder("Your name").first().fill("Casey");
  await b.button("Save").click();
  await scan(a,b,"Scan QR code");
  await b.page.waitForFunction(()=>/^\d{3} \d{3} \d{3}$/.test(document.querySelector('[aria-label="Their Connect Number"]')?.value));
  assert.equal(await a.button("Approve once").count(),0);
  await b.button("Send request").click();
  await a.button("Approve once").waitFor();
  await a.button("Approve once").click();
  await a.button("End session").waitFor();
});

test("game mesh is optional, mutual, and not suggested again on the next match",async t=>{
  const url=await serveBundle(t), pool=relay("myownmesh.com","nearby");
  const players=await Promise.all([fresh(t,url,pool),fresh(t,url,pool)]);
  const [a,b]=players;
  const history=p=>p.page.evaluate(async()=>{
    const sdk=await import("/app/runtime/ams-browser.js");
    return (await sdk.loadBrowserMeshHistory()).enabled.map(row=>row.mesh);
  });
  const find=async()=>{
    await Promise.all(players.map(p=>p.button("Find a match").click()));
    const tag = (await b.page.locator("#game-room .searching small").innerText()).replace("You’re ","");
    await a.page.getByRole("button",{name:tag+" Possibly nearby Play",exact:true}).last().click();
    await b.button("Accept").click();
    for (const p of players) {
      await p.page.locator(".room.active").waitFor();
      await p.page.locator("#game-room").waitFor({state:"hidden"});
      await p.button("Play together").click();
      await p.button("Leave").waitFor();
    }
  };
  const leave=async()=>{
    await a.button("Leave").click();
    for (const p of players) await p.button("Find a match").waitFor();
  };
  await Promise.all(players.map(p=>install(p)));
  await find();
  for (const p of players) await p.button("Join mesh").waitFor();
  await a.button("Join mesh").click();
  await b.button("Join together").waitFor();
  for (const p of players) assert.deepEqual(await history(p),[]);
  await b.button("Not now").click();
  for (const p of players) {
    await p.page.locator(".mesh-offer").waitFor({state:"hidden"});
    assert.deepEqual(await history(p),[]);
  }
  await leave();
  await find();
  // One local save fails. Retrying must use the proposal the other player
  // already joined, without pausing the game or creating a second mesh.
  await a.page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key){
      if (key==="mesh-history" && value.enabled?.some(row=>row.mesh.startsWith("play-"))) {
        IDBObjectStore.prototype.put=put;
        this.transaction.abort();
        return;
      }
      return put.apply(this,arguments);
    };
  });
  await b.button("Join mesh").click();
  await a.button("Join together").click();
  await b.page.getByText("You joined. The other player couldn’t connect.").waitFor();
  assert.deepEqual(await history(a),[]);
  await a.button("Retry").click();
  for (const p of players) await p.page.locator(".mesh-connected").waitFor();
  const meshes=await history(a);
  assert.equal(meshes.length,1);
  assert.match(meshes[0],/^play(-[a-z]+){6}$/);
  assert.deepEqual(await history(b),meshes);
  await leave();
  await find();
  for (const p of players) {
    await p.page.locator(".mesh-connected").waitFor();
    assert.equal(await p.page.locator(".mesh-offer").count(),0);
    assert.deepEqual(await history(p),meshes);
    await p.button("Close game room").click();
  }
  await play(a,b);
});

test("Find a match lists nearby players once, with no IP lookup or RTC until both agree",async t=>{
  const url=await serveBundle(t), pool=relay("myownmesh.com", "nearby");
  const players=await Promise.all([0,1,2].map(async()=>{
    const p=await fresh(t,url,pool);
    await install(p);
    p.attempts.length=0;
    await p.button("Find a match").click();
    return p;
  }));
  const [a,b,c]=players;
  const name = p => p.page.locator("#game-room .searching small").innerText().then(t=>t.replace("You’re ",""));
  const choice = (p,n)=>p.page.getByRole("button",{name:n+" Possibly nearby Play",exact:true});
  const [first,second,third] = await Promise.all(players.map(name));
  await choice(a,second).waitFor();
  await choice(a,third).waitFor();
  assert.equal(await a.page.locator("#game-room .choice").count(),2);
  await choice(a,third).click();
  await c.button("Decline").click();
  await choice(a,second).click();
  await b.button("Accept").waitFor();
  await b.page.getByText("Play with "+first+"?").waitFor();
  for (const p of players) {
    assert.equal(await p.page.evaluate(()=>rtc.length),0);
    assert.ok(!p.attempts.includes("ams.local"));
  }
  await b.button("Accept").click();
  for (const p of [a,b]) {
    await p.hand.getByText("Paired!").waitFor();
    const servers=await p.page.evaluate(()=>rtc.flatMap(pc=>pc.getConfiguration().iceServers.flatMap(s=>s.urls)));
    assert.ok(servers.includes("stun:stun.myownmesh.com:3478"));
    assert.ok(servers.every(url=>!url.includes("cloudflare")));
  }
  await c.button("Go offline").click();
  await c.button("Find a match").waitFor();
  await play(a,b);
});

test("desktop sees one player across LAN and relay and can play locally after the relay drops",async t=>{
  const url=await serveBundle(t);
  const lan=relay("ams.local"), online=relay("myownmesh.com","nearby");
  const pool={connect:ws=>(new URL(ws.url()).hostname==="ams.local"?lan:online).connect(ws)};
  const [a,b]=await Promise.all([0,1].map(async()=>{
    const p=await fresh(t,url,pool);
    await install(p);
    // Adapt the native codec command to the same MoM Venue compiled to WASM.
    // Both transports, signed frames, discovery and WebRTC run as shipped.
    await p.page.evaluate(async()=>{
      const {default:init,BrowserVenue}=await import("/app/runtime/ams-browser-core.js");
      await init();
      let venue;
      window.__TAURI_INTERNALS__={async invoke(cmd,{action,session,value,to}){
        if(cmd!=="app_room_codec") throw Error("Unexpected command "+cmd);
        const now=Math.floor(Date.now()/1000);
        if(action==="open"){
          venue=new BrowserVenue(value,session);
          return venue.subscriptions(now,false);
        }
        if(action==="publish")return venue.publish(to,value,now);
        if(action==="receive")return JSON.parse(venue.receive(value,now)??"null");
        if(action==="close")return venue.free();
      }};
    });
    p.attempts.length=0;
    await p.button("Play nearby").click();
    await p.page.getByRole("button",{name:/Local network Play$/}).waitFor();
    assert.equal(await p.page.locator("#game-room .choice").count(),1);
    assert.ok(p.attempts.includes("ams.local") && p.attempts.includes("myownmesh.com"));
    return p;
  }));
  await online.down();
  await a.page.getByRole("button",{name:/Local network Play$/}).click();
  await b.button("Accept").click();
  for(const p of [a,b]){
    await p.hand.getByText("Paired!").waitFor();
    assert.deepEqual(await p.page.evaluate(()=>rtc.map(pc=>pc.getConfiguration().iceServers)),[[]]);
  }
  await play(a,b);
});
