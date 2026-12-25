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

test("permitted browsers discover each other on open, then claim only after an explicit offer and review",async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  // The local offer uses the Rust bridge. After approval the private fleet
  // exchanges its signed roster over a separate, simulated venue.
  const fleetRelay=relay("myownmesh.com");
  let approved=false;
  const pages=await Promise.all([0,1].map(async()=>{
    const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
      userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"});
    p.setDefaultTimeout(15000);
    await grantLocal(p);
    await p.addInitScript(pauseSupport);
    await p.routeWebSocket("wss://**/*",socket=>{
      assert.ok(approved,"Nearby discovery must stay on the LAN");
      return fleetRelay.connect(socket);
    });
    await p.addInitScript(()=>{
      Object.defineProperty(navigator,"standalone",{value:true});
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
          if(!String(url).startsWith("wss://") && url!=="ws://ams.local:47837/ams/local/v1") throw Error("Unexpected venue");
          super(url,...args);
          if(String(url).startsWith("ws://"))window.lanConnections++;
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
  await phone.getByRole("button",{name:"Make claimable",exact:true}).waitFor();
  await tap(owner,"Settings");
  await tap(owner,"Settings menu");
  await owner.getByRole("navigation",{name:"Settings sections"}).getByRole("button",{name:"Networking"}).tap();
  await owner.getByText(/ams\.local · 1 device nearby/).waitFor();
  await tap(owner,"Back");
  await tap(owner,"Add device");
  const picker=owner.getByRole("dialog",{name:"Add device"});
  assert.equal(await picker.getByText(/Ready to claim/).count(),0);
  await tap(phone,"Make claimable");
  const offer=picker.getByRole("button",{name:/Kitchen phone.*Review/});
  await offer.waitFor();
  assert.equal(await offer.count(),1);
  await tap(phone,"Stop claiming");
  await offer.waitFor({state:"hidden"});
  await picker.getByRole("button",{name:/Phone or tablet/}).tap();
  await tap(phone,"Make claimable");
  const addPhone=owner.getByRole("dialog",{name:"Add your phone"});
  await addPhone.getByRole("button",{name:/Kitchen phone.*Review/}).tap();
  const review=owner.getByRole("dialog",{name:"Devices ready to claim"});
  await review.getByText("Kitchen phone",{exact:true}).waitFor();
  approved=true;
  await review.getByRole("button",{name:"Claim",exact:true}).tap();
  await review.waitFor({state:"hidden"});
  await phone.locator("[aria-current=step]").filter({hasText:"Alerts"}).waitFor();
  for(const page of pages) assert.equal(await page.evaluate(()=>window.lanConnections),1);
});

test("two PWAs join ams.local, signal again after a drop and keep their direct channel", async t=>{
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

test("Play nearby pairs two High Tide games through the Rust bridge with no public signaling", async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  const source=file=>readFile(new URL("./examples/ecosystem/"+file,import.meta.url),"utf8");
  const game=JSON.parse(await source("high-tide.json"));
  game.page.html=await source("high-tide.html");
  const player=async()=>{
    const page=await browser.newPage({serviceWorkers:"block"});
    await grantLocal(page);
    await page.addInitScript(pauseSupport);
    page.setDefaultTimeout(25000);
    await page.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin || !/^\/(app|assets)\//.test(url.pathname))return route.abort();
      const path=url.pathname==="/app/"?"/app/index.html":url.pathname;
      return route.fulfill({path:fileURLToPath(new URL("./dist-browser"+path,import.meta.url))});
    });
    await page.addInitScript(()=>{
      // A player who opts out of device discovery can still join a game directly.
      localStorage.setItem("allmystuff.nearby.v1","off");
      window.attempts=[];
      window.WebSocket=class extends WebSocket{
        constructor(url){
          window.attempts.push(String(url));
          if(!String(url).startsWith("ws://ams.local:47837/ams/rooms/v1/"))throw Error("Unexpected venue");
          super(url);
          window.matchSocket=this;
        }
      };
      window.RTCPeerConnection=class extends RTCPeerConnection {
        constructor(config){
          if(config?.iceServers?.length)throw Error("Unexpected ICE server");
          super(config);
        }
      };
    });
    const button=name=>page.getByRole("button",{name,exact:true}).first();
    await page.goto(origin+"/app/");
    for(const label of ["Skip","Launcher menu","Apps","Install app"])await button(label).click();
    await page.locator("dialog[open]").last().locator("textarea").fill(JSON.stringify(game));
    for(const label of ["Review invitation","Install & open","Game room"])await button(label).click();
    assert.deepEqual(await page.evaluate(()=>window.attempts),[]);
    await button("Play nearby").click();
    return {page,button,hand:page.frameLocator('iframe[title="High Tide"]')};
  };
  const [a,b]=await Promise.all([player(),player()]);
  await Promise.all([a.button("Accept").click(),b.button("Accept").click()]);
  for(const {hand,page} of [a,b]){
    await hand.getByText(/Paired!/).waitFor();
    const urls=await page.evaluate(()=>window.attempts);
    assert.equal(urls.length,1,JSON.stringify(urls));
    assert.match(urls[0],/^ws:\/\/ams\.local:47837\/ams\/rooms\/v1\/amsapp-[a-f0-9]{48}$/);
  }
  // An admitted session should also survive the signaling host going away.
  await Promise.all([a,b].map(({page})=>page.evaluate(()=>window.matchSocket.close())));
  await a.hand.locator("#hand button").last().click();
  await b.hand.locator("#hand button").first().click();
  await a.hand.getByText("Your point!").waitFor();
});
