// Exercise the same wire implementation shipped by the native host. The fixture
// binds only loopback and never announces a candidate on the real network.
import { after, before, test } from "node:test";
import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";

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
  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,"http://localhost").pathname;
    if(!/^\/(app\/|assets\/|apple-touch-icon.png|favicon.svg)/.test(path))return res.writeHead(404).end();
    const file=new URL("./dist-browser"+(path==="/app/"?"/app/index.html":path),import.meta.url);
    const mime={".js":"text/javascript",".html":"text/html",".wasm":"application/wasm",".css":"text/css",".webmanifest":"application/manifest+json"};
    try{
      const data=await readFile(file);
      res.writeHead(200,{"Content-Type":mime[extname(file.pathname)]??"application/octet-stream"}).end(data);
    }catch{res.writeHead(404).end();}
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.closeAllConnections();server.close();});
  const browser=await launch();
  t.after(()=>browser.close());
  const context=await browser.newContext();
  const url="http://127.0.0.1:"+server.address().port+"/app/";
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
    page.setDefaultTimeout(25000);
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
    // Other AMS features may already have tried to go online during startup.
    // The profile blocks those requests. Measure only the new match.
    await page.evaluate(()=>{window.attempts=[];});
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
