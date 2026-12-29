// Exercise the same wire implementation shipped by the native host. The fixture
// binds only loopback and never announces a candidate on the real network.
import { after, before, test } from "node:test";
import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { relay, serveBundle } from "./test-web-fixture.mjs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

let fixture;
before(async () => {
  const manifest = fileURLToPath(new URL("../node/Cargo.toml", import.meta.url));
  // Run the election and protocol tests and use Cargo's exact test executable.
  const output = execFileSync("cargo", [
    "test", "--manifest-path", manifest, "--locked", "-p", "allmystuff-lan",
    "--lib", "--message-format=json"
  ], { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", windowsHide: true,
    maxBuffer: 16 * 1024 * 1024 });
  const binary = output.split("\n").filter(line => line.startsWith("{"))
    .map(line => JSON.parse(line))
    .find(row => row.profile?.test && row.target?.name === "allmystuff_lan" && row.executable);
  assert.ok(binary, "missing LAN test executable");
  fixture = spawn(binary.executable, ["browser_fixture", "--ignored", "--nocapture"], {
    stdio: ["ignore", "pipe", "inherit"], windowsHide: true
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("LAN fixture startup timed out")), 10000);
    fixture.once("error", reject);
    fixture.once("exit", code => {
      clearTimeout(timer);
      reject(new Error("LAN fixture stopped before startup, exit " + code));
    });
    let log = "";
    fixture.stdout.on("data", chunk => {
      log += chunk;
      if (log.includes("fixture ready")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
});
after(() => { if (fixture?.exitCode === null) fixture.kill(); });

const origin="https://allmystuff.works";
const launch=()=>chromium.launch({channel:process.env.AMS_TEST_BROWSER || "chrome",
  args:["--host-resolver-rules=MAP ams.local 127.0.0.1","--no-proxy-server"]});
async function grantLocal(p) {
    const dev=await p.context().newCDPSession(p);
    const {targetInfo}=await dev.send("Target.getTargetInfo");
    for(const permission of ["local-network-access","local-network","loopback-network"]) {
      await dev.send("Browser.setPermission",{permission:{name:permission},setting:"granted",origin,browserContextId:targetInfo.browserContextId}).catch(e=>console.log(e.message));
    }
}

// Home's Connect Number normally starts its own public Support listener.
// Simulate the saved Pause setting for these disposable devices so we can
// assert that discovery and games never dial a public venue themselves.
function pauseSupport() {
  const get=Storage.prototype.getItem;
  Storage.prototype.getItem=function(key){
    return String(key).startsWith("allmystuff.support.paused.") ? "1" : get.call(this,key);
  };
}

async function feedQr(target,code) {
    await target.evaluate(async src=>{
      // Feed the other device’s real QR into the scanner without opening a camera.
      const image=new Image();
      image.src=src;
      await image.decode();
      const canvas=document.createElement("canvas");
      canvas.width=canvas.height=image.width;
      const draw=()=>canvas.getContext("2d").drawImage(image,0,0);
      draw();
      navigator.mediaDevices.getUserMedia=async ()=>{
        const stream=canvas.captureStream(8);
        const timer=setInterval(draw,125);
        stream.addEventListener("inactive",()=>clearInterval(timer));
        return stream;
      };
    },await code.getAttribute("src"));
}

for (const method of ["Connect Number from phone","Connect Number from phone (declined)","Connect Number from phone (cancelled)","Connect Number from phone (closed)","Connect Number","Connect Number scan","Connect Number (declined)","private ID","QR","QR (declined)"]) test("HTTPS browsers with previous LAN grants pair by "+method+" without contacting the bridge",async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  // Keep the Rust bridge up and permission granted throughout. The only
  // signaling for this flow should be through the simulated secure venue.
  const showNearby=method==="Connect Number from phone";
  const fleetRelay=relay("myownmesh.com",showNearby ? "nearby" : undefined);
  const manual=method.startsWith("Connect Number");
  let offering=manual;
  const pages=await Promise.all([0,1].map(async()=>{
    const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
      userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"});
    p.setDefaultTimeout(15000);
    await grantLocal(p);
    if (manual) p.on("pageerror",e=>console.log(e.message));
    if (!manual) await p.addInitScript(pauseSupport);
    await p.routeWebSocket("wss://**/*",socket=>{
      assert.ok(offering,"Pairing should wait for a private offer");
      return fleetRelay.connect(socket);
    });
    await p.addInitScript(()=>{
      Object.defineProperty(navigator,"standalone",{value:true});
      localStorage.setItem("allmystuff.nearby.v1","on");
      const query=navigator.permissions.query.bind(navigator.permissions);
      navigator.permissions.query=d=>d.name==="local-network"
        ? Promise.resolve(Object.assign(new EventTarget(),{state:"granted"})) : query(d);
      window.RTCPeerConnection=class extends RTCPeerConnection{
        constructor(){super({iceServers:[]});}
      };
      const Socket=window.WebSocket;
      window.lanConnections=0;
      window.WebSocket=class extends Socket {
        constructor(url,...args) {
          if(!String(url).startsWith("wss://")) {
            window.lanConnections++;
            throw Error("Unexpected insecure venue");
          }
          super(url,...args);
        }
      };
    });
    await p.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      const path=url.pathname==="/app/"?"/app/index.html":url.pathname;
      return route.fulfill({path:fileURLToPath(new URL("./dist-browser"+path,import.meta.url))});
    });
    await p.goto(origin+"/app/");
    return p;
  }));
  const [owner,phone]=pages;
  const tap=(page,name)=>page.getByRole("button",{name,exact:true}).first().tap();
  await tap(owner,"Skip");
  await phone.getByRole("textbox",{name:"Device name"}).fill("Kitchen phone");
  await tap(phone,"Next · Link to PC");
  await phone.getByRole("button",{name:"Scan PC QR code",exact:true}).waitFor();
  offering=true;
  await tap(owner,"Add device");
  const picker=owner.getByRole("dialog",{name:"Add device"});
  await picker.getByAltText("Private link code for the AllMyStuff scanner").waitFor();
  const homeNumber=await owner.locator(".number-block strong").first().textContent();
  // Scanning works straight from Add device.
  const qrNumber=owner.locator("dialog[open] .pair .number");
  assert.equal(await qrNumber.textContent(),homeNumber);
  if (method === "QR") {
    // Back must reopen a working invitation, not a picture of the old one.
    for (const path of ["Phone or tablet setup", "Other device"]) {
      const image = picker.getByAltText("Private link code for the AllMyStuff scanner");
      const previous = await image.getAttribute("src");
      await tap(owner, path);
      await tap(owner, "Back");
      await image.waitFor();
      assert.notEqual(await image.getAttribute("src"), previous);
      assert.equal(await qrNumber.textContent(), homeNumber);
    }
  }
  const fromPhone=method.includes("from phone");
  const ownNumber=await phone.locator(".setup .my-number strong").innerText();
  assert.match(ownNumber,/^\d{3} \d{3} \d{3}$/);
  assert.notEqual(ownNumber,homeNumber);
  if (!fromPhone && (manual || method==="private ID")) await tap(phone,"Show QR");
  if (fromPhone) {
    const field=phone.getByLabel("PC’s Connect Number");
    const submit=phone.getByRole("button",{name:"Ask to join"});
    assert.ok(await submit.isDisabled());
    await field.fill(homeNumber+"0");
    assert.ok(await submit.isDisabled());
    await field.fill(homeNumber.replaceAll(" ","-"));
    assert.equal(await field.inputValue(),homeNumber);
    if (showNearby) {
      assert.equal(await phone.getByRole("region",{name:"Possibly nearby"}).count(),0);
      assert.equal(await field.inputValue(),homeNumber);
    }
    assert.equal(await owner.getByRole("button",{name:"Send fleet invitation"}).count(),0);
    if (method.endsWith("(closed)")) {
      await tap(owner,"Cancel");
      await picker.waitFor({state:"hidden"});
      await submit.tap();
      await phone.getByText(/Request declined/).waitFor();
      assert.equal(await owner.getByRole("button",{name:"Send fleet invitation"}).count(),0);
      return;
    }
    await submit.tap();
    const review=owner.getByRole("dialog",{name:/Invite Kitchen phone/});
    await review.waitFor({timeout:30000}).catch(async e=>{
      for (const p of pages) console.log((await p.locator("body").innerText()).slice(0,580)); throw e;
    });
    assert.equal(await review.locator(".number strong").textContent(),await phone.locator(".setup .phone-number").textContent());
    assert.equal(await phone.getByRole("button",{name:"Join fleet"}).count(),0);
    if (method.endsWith("(declined)")) {
      await review.getByRole("button",{name:"Decline"}).tap();
      await phone.getByText(/Request declined/).waitFor();
      await field.waitFor();
      return;
    }
    if (method.endsWith("(cancelled)")) {
      await tap(phone,"Cancel request");
      await review.waitFor({state:"hidden"});
      await field.waitFor();
      return;
    }
    await review.getByRole("button",{name:"Send fleet invitation"}).tap();
    const prompt=phone.getByRole("dialog",{name:/^Join .+\?$/});
    await prompt.waitFor({timeout:31000});
    assert.equal(await prompt.locator(".number strong").textContent(),homeNumber);
    await prompt.getByText("Show your Connect Number").tap();
    assert.equal(await prompt.locator(".my-number strong").textContent(),ownNumber);
    await prompt.getByText("Hide your Connect Number").tap();
    await owner.getByText(/Waiting for approval on/).waitFor();
    assert.equal(await phone.getByText("Joining the fleet…").count(),0);
    await prompt.getByRole("button",{name:"Join fleet"}).tap();
    await owner.getByText("Device added to your fleet.").waitFor();
    assert.equal(await owner.getByRole("button",{name:"New code"}).count(),0);
  } else if (manual) {
    const number=await phone.locator(".join-number strong").textContent();
    assert.equal(number,ownNumber);
    assert.match(number,/^\d{3} \d{3} \d{3}$/);
    assert.equal(await owner.locator("#phone-id").count(),0);
    const entry=owner.getByLabel("Their Connect Number",{exact:true});
    const connectQr=phone.locator(".join-number img");
    await connectQr.waitFor();
    if (method==="Connect Number scan") {
      await feedQr(owner,connectQr);
      await tap(owner,"Scan QR code");
      await owner.waitForFunction(value=>document.querySelector('dialog[open] input[inputmode="numeric"]')?.value===value,number);
      assert.equal(await phone.getByRole("button",{name:"Join fleet"}).count(),0);
    } else await entry.fill(number);
    await tap(owner,"Send request");
    const prompt=phone.getByRole("dialog",{name:/^Join .+\?$/});
    await prompt.waitFor({timeout:31000}).catch(async e=>{
      console.log("owner", (await owner.locator("dialog[open]").last().innerText()).slice(0,430));
      console.log("phone", (await phone.locator("body").innerText()).slice(0,360)); throw e;
    });
    assert.equal(await prompt.locator(".number strong").textContent(),homeNumber);
    await owner.getByText(/Waiting for approval on/).waitFor();
    assert.equal(await phone.getByText("Joining the fleet…").count(),0);
    if (method.endsWith("(declined)")) {
      await prompt.getByRole("button",{name:"Decline"}).tap();
      await owner.getByText(/declined/i).first().waitFor();
      await phone.locator(".join-number").waitFor();
      return;
    }
    await prompt.getByRole("button",{name:"Join fleet"}).tap();
  } else if (method==="private ID") {
    await tap(owner,"Use an ID instead");
    await tap(phone,"Use an ID instead");
    const answer=await phone.locator(".setup .secret").textContent();
    await owner.locator("#phone-id").fill(homeNumber);
    await owner.getByText(/That’s a Connect Number/).waitFor();
    assert.equal(await owner.getByRole("button",{name:"Add this phone",exact:true}).isDisabled(),true);
    await owner.locator("#phone-id").fill(answer.replace(/\s/g,""));
    await tap(owner,"Add this phone");
  } else {
    const code=owner.getByAltText("Private link code for the AllMyStuff scanner");
    await feedQr(phone,code);
    await tap(phone,"Scan PC QR code");
    const number=await phone.locator(".setup .phone-number").textContent();
    assert.match(number,/^\d{3} \d{3} \d{3}$/);
    await owner.getByRole("status").filter({hasText:"Kitchen phone wants to join your fleet"}).waitFor();
    assert.equal(await owner.locator("dialog[open] strong.number").textContent(),number);
    assert.equal(await owner.locator("#phone-id").count(),0);
    assert.equal(await phone.locator(".setup .secret").count(),0);
    if (method === "QR (declined)") {
      await tap(owner,"Decline");
      await phone.getByText(/PC closed the invitation/).waitFor();
      await phone.getByRole("button",{name:"Scan PC QR code",exact:true}).waitFor();
      assert.equal(await phone.locator(".setup .phone-number").count(),0);
      return;
    }
    await tap(owner,"Approve phone");
  }
  await phone.locator("[aria-current=step]").filter({hasText:"Alerts"}).waitFor().catch(async err => {
    if (manual) for(const page of pages)console.log("after approval", (await page.locator("body").innerText()).slice(-820));
    throw err;
  });
  if (method==="private ID") {
    try {
      await phone.getByRole("button",{name:/^(Done|Not now)$/}).first().tap();
      await tap(phone,"Networking");
      await tap(phone,"Manage Networking");
      await phone.getByPlaceholder("Enter a name or paste an invite").fill("mesh-check");
      await tap(phone,"Join mesh");
      await tap(owner,"Done");
      await tap(owner,"Networking");
      await owner.getByRole("switch",{name:"Enable mesh-check"}).waitFor();
      await owner.keyboard.press("Escape");
      await tap(owner,"Devices");
      const meshes=owner.getByRole("button",{name:/Meshes · Kitchen phone/}).first();
      await meshes.tap();
      const popup=owner.locator(".mesh-popup");
      const leave=popup.getByRole("switch",{name:"Disable mesh-check"});
      await leave.waitFor();
      await leave.tap();
      const rejoin=popup.getByRole("switch",{name:"Enable mesh-check"});
      await rejoin.waitFor();
      if(process.env.AMS_MESH_SHOT) await owner.screenshot({path:process.env.AMS_MESH_SHOT});
      await rejoin.tap();
      await leave.waitFor();
      await owner.getByRole("button",{name:/Settings for Kitchen phone/}).first().tap();
      const gear=owner.locator(".node-menu");
      await gear.getByText("Promote to manager").waitFor();
      assert.deepEqual(await gear.locator(".nm-label").allTextContents(),
        ["Promote to manager","Remove from fleet","Refresh details","Forget this node"]);
      await tap(phone,"Edit meshes");
      await phone.getByRole("button",{name:"Remove mesh-check mesh"}).first().tap();
      await phone.getByText(/Deletes this mesh from every device/).waitFor();
      await tap(phone,"Remove mesh");
      await owner.keyboard.press("Escape");
      await tap(owner,"Back");
      await tap(owner,"Networking");
      await owner.getByRole("menu",{name:"Your meshes"}).waitFor();
      await owner.getByRole("switch",{name:/mesh-check/}).waitFor({state:"detached"});
    } catch(error) {
      for(const page of pages) console.log((await page.locator("body").innerText()).slice(-740));
      throw error;
    }
  }
  for(const page of pages) assert.equal(await page.evaluate(()=>window.lanConnections),0);
});

test("explicit bridge protocol clients signal again after a drop and keep their direct channel", async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  const pages=await Promise.all(["A","B"].map(async name=>{
    const p=await browser.newPage();
    p.on("console",msg=>{if(msg.type()==="error") console.error(msg.text().slice(0,180));});
    await grantLocal(p);
    await p.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin) return route.abort();
      if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:"<!doctype html>"});
      if(!/^\/[\w.-]+\.(js|wasm)$/.test(url.pathname))return route.abort();
      return route.fulfill({path:fileURLToPath(new URL("./dist-browser/app/runtime"+url.pathname,import.meta.url))});
    });
    await p.goto(origin);
    await p.evaluate(async name=>{
      const sdk=await import("/ams-browser.js");
      const key=await sdk.createBrowserIdentity(name);
      const identity={...key,...await sdk.describeBrowserIdentity(key)};
      window.log={peers:[],lost:0,joins:0,messages:[],status:[],sockets:[]};
      window.WebSocket=class extends WebSocket{
        constructor(url) {
          if(url!=="ws://ams.local:47837/ams/local/v1")throw Error("Unexpected venue");
          super(url);
          window.bridge=this;
          log.sockets.push(url);
        }
      };
      window.session=sdk.joinBrowserMesh({mesh:"allmystuff-local-claim-v1",relay:"local",iceServers:[]},identity,{
        onDevices(peers){if(log.peers.length && !peers.length)log.lost++;log.peers=peers.map(p=>p.id);},
        onStatus(phase,text){log.status.push(text);if(phase==="joined")log.joins++;},
        onChannel(_,channel,message){if(channel==="probe")log.messages.push(message);}
      },{local:"nearby"});
    },name);
    return p;
  }));
  const [a,b]=pages;
  const wait=async(p,f)=>{
    try{await p.waitForFunction(f,null,{timeout:15000});}
    catch(err){console.error(await p.evaluate(()=>({...log,peers:log.peers.length})));throw err;}
  };
  await Promise.all(pages.map(p=>wait(p,()=>log.peers.length===1)));
  await a.evaluate(()=>bridge.close());
  await a.evaluate(()=>session.sendChannel(log.peers[0],"probe","during handoff"));
  await wait(b,()=>log.messages[0]==="during handoff");
  await wait(a,()=>log.joins===2);
  await b.evaluate(()=>session.sendChannel(log.peers[0],"probe","after handoff"));
  await wait(a,()=>log.messages[0]==="after handoff");
  for(const p of pages)assert.equal(await p.evaluate(()=>log.lost),0);
});

test("cold-start the installed shell without network after the first visit", async t=>{
  const url=await serveBundle(t);
  const browser=await launch();
  t.after(()=>browser.close());
  const context=await browser.newContext();
  await context.routeWebSocket("**/*",socket=>socket.close());
  const first=await context.newPage();
  await first.goto(url);
  await first.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await first.close();
  await context.setOffline(true);
  const next=await context.newPage();
  await next.goto(url);
  await next.waitForFunction(()=>!!document.querySelector("#app:not([hidden])") && !document.querySelector("#startup"));
  assert.ok(await next.evaluate(()=>!!document.documentElement.dataset.amsBuild));
});

test("HTTPS games offer offline QR instead of calling the insecure LAN room endpoint",async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  const source=file=>readFile(new URL("./examples/ecosystem/"+file,import.meta.url),"utf8");
  const game=JSON.parse(await source("high-tide.json"));
  game.page.html=await source("high-tide.html");
  const page=await browser.newPage({serviceWorkers:"block"});
  await grantLocal(page);
  await page.addInitScript(pauseSupport);
  page.setDefaultTimeout(12000);
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin || !/^\/(app|assets)\//.test(url.pathname))return route.abort();
    const path=url.pathname==="/app/"?"/app/index.html":url.pathname;
    return route.fulfill({path:fileURLToPath(new URL("./dist-browser"+path,import.meta.url))});
  });
  await page.addInitScript(()=>{
    window.attempts=[];
    window.WebSocket=class extends WebSocket{
      constructor(url){
        window.attempts.push(String(url));
        throw Error("Unexpected venue");
      }
    };
  });
  const button=name=>page.getByRole("button",{name,exact:true}).first();
  await page.goto(origin+"/app/");
  for(const label of ["Skip","Launcher menu","Apps","Install app"])await button(label).click();
  await page.locator("dialog[open]").last().locator("textarea").fill(JSON.stringify(game));
  for(const label of ["Review invitation","Install","Open","Play together"])await button(label).click();
  await page.getByText("More ways to connect").click();
  await button("Create offline QR").waitFor();
  await button("Join offline").waitFor();
  assert.equal(await button("Local network only").count(),0);
  assert.deepEqual(await page.evaluate(()=>window.attempts),[]);
});

test("a downloaded contact file introduces one device and never enrolls it",async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  const pool=relay("myownmesh.com");
  const site=await serveBundle(t);
  const owner=await browser.newPage();
  const client=await browser.newPage();
  for(const page of [owner,client]){
    page.setDefaultTimeout(14000);
    await page.routeWebSocket("**/*",s=>pool.connect(s));
    await page.addInitScript(()=>{
      window.RTCPeerConnection=class extends RTCPeerConnection{constructor(){super({iceServers:[]})}};
    });
    await page.goto(site);
  }
  await owner.getByRole("button",{name:"Skip",exact:true}).first().click();
  const number=(await owner.locator(".number-block strong").first().textContent()).replace(/\s/g,"");
  await owner.getByRole("button",{name:"Add device",exact:true}).first().click();
  await owner.getByRole("button",{name:/Other device/}).first().click();
  const form=owner.getByRole("dialog",{name:"Link another computer"});
  await form.getByRole("button",{name:"More options"}).click();
  await form.getByText("Device without a screen?").click();
  const [saved]=await Promise.all([owner.waitForEvent("download"),form.getByText("Download contact file").click()]);
  const file=JSON.parse(await readFile(await saved.path(),"utf8"));
  assert.deepEqual(Object.keys(file).sort(),["coordinator","expires","kind","token"]);
  assert.equal(file.kind,"ams-contact-v1");
  assert.match(file.token,/^[a-f0-9]{32}$/);
  assert.ok(file.expires > Date.now()/1000 && file.expires <= Date.now()/1000 + 600);
  await client.getByRole("button",{name:"Skip",exact:true}).first().click();
  await client.locator(".number-block strong").first().waitFor();
  await client.evaluate(async ({file,number})=>{
    const sdk=await import("/app/runtime/ams-browser.js");
    const key=await sdk.loadBrowserIdentity();
    const identity={...key,...await sdk.describeBrowserIdentity(key)};
    const config=sdk.browserMeshConfig("cec-"+number,"");
    window.received=[];
    window.hello=(ticket,token=file.token)=>window.link.sendChannel(file.coordinator,"allmystuff/direct/v1",
      {type:"contact",ticket:ticket.repeat(32),token,device:"Headless test"});
    window.link=sdk.joinBrowserMesh(config,identity,{
      onDevices(peers){window.ready=peers.some(p=>p.id===file.coordinator);},
      onStatus(){},onChannel(_,channel,payload){window.received.push([channel,payload.type]);}
    },{targetPeer:file.coordinator});
  },{file,number});
  await client.waitForFunction(()=>window.ready);
  await client.evaluate(()=>hello("a","0".repeat(32)));
  await client.evaluate(()=>hello("b"));
  const prompt=owner.getByRole("dialog",{name:/Headless test wants to connect/});
  await prompt.waitFor();
  assert.equal(await prompt.getByRole("button",{name:"Join fleet"}).count(),0);
  await prompt.getByRole("button",{name:"Dismiss"}).click();
  await prompt.waitFor({state:"hidden"});
  await client.waitForFunction(()=>received.some(r=>r[1]==="decline"));
  await client.evaluate(()=>hello("c"));
  await owner.waitForTimeout(700);
  assert.equal(await prompt.count(),0);
  assert.deepEqual(await client.evaluate(()=>received),[["allmystuff/direct/v1","decline"]]);

  // A fresh introduction still requires independent decisions at both ends.
  await form.getByText("Download contact file").waitFor();
  assert.equal(await form.getByText("Invalidate file").count(),0);
  const [next]=await Promise.all([owner.waitForEvent("download"),form.getByText("Download contact file").click()]);
  const replacement=JSON.parse(await readFile(await next.path(),"utf8"));
  assert.notEqual(replacement.token,file.token);
  await client.evaluate(token=>hello("d",token),replacement.token);
  await prompt.waitFor();
  const join=client.getByRole("dialog",{name:/^Join .+\?$/});
  assert.equal(await join.count(),0);
  await prompt.getByRole("button",{name:"Send fleet invitation"}).click();
  await join.waitFor();
  await form.getByText(/Waiting for approval on/).waitFor();
  await join.getByRole("button",{name:"Decline"}).click();
  await form.getByText(/declined/i).waitFor();
});
