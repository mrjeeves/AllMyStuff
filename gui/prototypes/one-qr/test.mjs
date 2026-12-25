import { chromium, webkit, firefox } from "playwright-core";
import { serve, prepare, outDir } from "./demo.mjs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { once } from "node:events";
import qrcode from "qrcode-generator";

const btn = (p,name) => p.getByRole("button",{name,exact:true});
const simulated = "https://qr-lab.test";
async function camera(p,src) {
  await p.evaluate(async url=>{
    const image = new Image();
    image.src=url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width=canvas.height=image.width;
    const draw = () => canvas.getContext("2d").drawImage(image,0,0);
    draw();
    let called=false;
    navigator.mediaDevices.getUserMedia=async()=>{
      if(called) throw Error("Scanned twice");
      called=true;
      const stream=canvas.captureStream(8);
      const timer=setInterval(()=>stream.active?draw():clearInterval(timer),125);
      return stream;
    };
  },src);
}

// Tamper with one field at a time. Always pass a real QR image through the camera.
async function negativeCases(phone,pc,config,grant) {
  const demoInvite = "ams:phone:v2:"+"a".repeat(52)+":"+"b".repeat(32)+":";
  const different = value => (value[0]==="A"?"B":"A")+value.slice(1);
  const cases = [
    ["expired code", {expired:true},0],
    ["non-local destination", {address:"203.0.113.1:47837"},0],
    ["access denied", {},1],
    ["incorrect certificate", {hash:different(config.hash)},1],
    ["incorrect ticket", {phone:different(config.phone)},1],
  ];
  for (const [label,overrides,attempts] of cases) {
    await grant(label==="access denied"?"denied":"granted");
    await phone.reload();
    await btn(phone,"Scan PC code").waitFor();
    const {address,hash,phone:token,expired} = {...config,...overrides};
    const qr=qrcode(0,"M");
    qr.addData("ams:lab:1:"+[address,hash,token,demoInvite+(Date.now()+(expired?-5000:60000))].join("|"));
    qr.make();
    await camera(phone,qr.createDataURL(6));
    await btn(phone,"Scan PC code").click();
    await btn(phone,"Start over").waitFor();
    const {rtc,wt}=await phone.evaluate(()=>window.noWAN);
    assert.equal(rtc,0);
    assert.equal(wt,attempts);
    assert.ok(await pc.locator("#qr").isVisible());
    console.log("PASS rejected",label);
  }
  await phone.reload();
}

async function test(engine) {
  const address = process.env.QR_TEST_IP || "127.0.0.1";
  process.env.AMS_QR_SELF_TEST = "1";
  const lab=await serve(address,simulated);
  const browsers=[];
  let pc,phone;
  try {
    const launch=async name=>{
      const browser=await (name==="webkit"?webkit:name==="firefox"?firefox:chromium).launch(
        name==="webkit" || name==="firefox" ? {} : {channel:name,args:["--no-proxy-server"]});
      browsers.push(browser);
      return browser;
    };
    const owner=await launch("msedge");
    const guest=await launch(engine);
    console.log(engine,guest.version());
    pc=await owner.newPage({viewport:{width:860,height:765}});
    const context=await guest.newContext({viewport:{width:390,height:844},hasTouch:true});
    phone=await context.newPage();
    const requests=[];
    let phoneEndpoint;
    for(const p of [pc,phone]){
      p.setDefaultTimeout(13000);
      p.on("request",req=>{
        const url = new URL(req.url());
        if (p===phone && url.href === phoneEndpoint) return; // Firefox reports the CONNECT request.
        if (url.origin!==lab.origin && url.origin!==simulated && /^https?:$/.test(url.protocol)) requests.push(url.origin);
      });
      p.on("pageerror",e=>console.log("JS error",e.message.slice(0,120)));
      p.on("console",msg=>{if(msg.type()==="error" || process.env.QR_TRACE) console.log(p===pc?"PC":"mobile",msg.text().slice(0,112))});
      await p.addInitScript(()=>{
        window.noWAN = {ws:0, rtc:0, ice:0, wt:0};
        if (window.WebTransport) window.WebTransport=class extends WebTransport{
          constructor(url,options) {
            window.noWAN.wt++;
            if (!options?.serverCertificateHashes?.length) throw Error("Missing certificate");
            super(url,options);
          }
        };
        window.WebSocket=class {constructor(){window.noWAN.ws++;throw Error("Unexpected socket")}};
        if(window.RTCPeerConnection) window.RTCPeerConnection=class extends RTCPeerConnection {
          constructor(config){
            if(config?.iceServers?.length){ window.noWAN.ice++; throw Error("Unexpected ICE server"); }
            super(config);
            window.noWAN.rtc++;
            this.addEventListener("iceconnectionstatechange",()=>console.debug("ICE",this.iceConnectionState));
            this.addEventListener("connectionstatechange",()=>console.debug("RTC",this.connectionState));
            this.addEventListener("icecandidate",e=>console.debug("ICE candidate",e.candidate?.type));
          }
        };
      });
      await p.route("**/*",async route=>{
        const url=new URL(route.request().url());
        if(p===pc && url.origin===lab.origin) return route.continue();
        if(p===phone && url.origin===simulated){
          const name = url.pathname === "/"?"index.html":url.pathname.slice(1);
          if(/^[\w.-]+$/.test(name))return route.fulfill({path:join(outDir,name)});
        }
        requests.push(url.origin+url.pathname.slice(0,28));
        return route.abort();
      });
    }
    let grant;
    if (engine==="firefox") await phone.context().grantPermissions(["local-network-access"],{origin:simulated});
    if (["chrome","msedge"].includes(engine)) {
      const dev=await phone.context().newCDPSession(phone);
      const {targetInfo}=await dev.send("Target.getTargetInfo");
      grant=setting=>dev.send("Browser.setPermission",{permission:{name:address==="127.0.0.1"?"loopback-network":"local-network"},setting,
        origin:simulated,browserContextId:targetInfo.browserContextId});
      await grant("granted");
    }
    await Promise.all([pc.goto(lab.origin+"/?desktop"),phone.goto(simulated+"/")]);
    console.log("phone",await phone.evaluate(()=>[isSecureContext,typeof WebTransport,typeof RTCPeerConnection]));
    if (!await phone.evaluate(()=>!!window.WebTransport && !!window.RTCPeerConnection)) {
      await phone.getByText(/Use normal QR or ID/).waitFor();
      console.log("SKIP required browser APIs missing, fallback shown");
      return;
    }
    const readNumber=async p=>{
      await p.locator("output").waitFor();
      const value = await p.locator("output").innerText();
      assert.match(value,/^\d{3} \d{3} \d{3}$/);
      return value;
    };
    const pcNumber=await readNumber(pc);
    const issuance=pc.waitForResponse(r=>r.url()===lab.origin+"/invite");
    await btn(pc,"Show PC code").click();
    const image=pc.locator("#qr");
    await image.waitFor();
    // Firefox interception also stalls QUIC. The lab bundle has no lazy dependencies.
    if(engine==="firefox") await phone.unrouteAll();
    const config = await (await issuance).json();
    phoneEndpoint = "https://"+config.address+"/phone";
    if(engine==="chrome") await negativeCases(phone,pc,config,grant);
    if (engine==="msedge") await pc.screenshot({path:join(outDir,"../qr-pc.png")});
    assert.equal(await readNumber(pc),pcNumber);
    const phoneNumber=await readNumber(phone);
    const captured = await image.getAttribute("src");
    await camera(phone,captured);
    await btn(phone,"Scan PC code").click();
    await btn(pc,"Approve phone").waitFor();
    assert.equal(await readNumber(phone),phoneNumber);
    assert.equal(await readNumber(pc),phoneNumber);
    assert.ok(await pc.getByText("Test phone wants to join your fleet").isVisible());
    for(const p of [pc,phone]) assert.equal(await p.evaluate(()=>window.noWAN.rtc),1);
    console.log("PASS one scan, normal device numbers, authenticated phone awaiting review");
    if (engine==="chrome") {
      const duplicate=await phone.context().newPage();
      try {
        await duplicate.route("**/*",route=>{
          const url=new URL(route.request().url());
          if (url.origin!==simulated) return route.abort();
          return route.fulfill({path:join(outDir,url.pathname==="/"?"index.html":url.pathname.slice(1))});
        });
        await duplicate.goto(simulated+"/");
        await camera(duplicate,captured);
        await btn(duplicate,"Scan PC code").click();
        await btn(duplicate,"Start over").waitFor({timeout:9500});
        assert.equal(await readNumber(pc),phoneNumber);
        console.log("PASS replay refused during approval");
      } finally { await duplicate.close(); }
    }
    if (engine==="msedge") {
      await phone.screenshot({path:join(outDir,"../qr-compare-phone.png")});
      await pc.screenshot({path:join(outDir,"../qr-compare-pc.png")});
    }
    await btn(pc,"Approve phone").click();
    await Promise.all([pc,phone].map(p=>btn(p,"Test direct link").waitFor()));
    if (lab.host.exitCode===null) await once(lab.host,"exit",{signal:AbortSignal.timeout(4500)});
    assert.equal(lab.host.exitCode,0);
    for (const p of [pc,phone]){
      await btn(p,"Test direct link").click();
      await p.getByText(/Reply in .* ms/).waitFor();
      const state=await p.evaluate(()=>window.noWAN);
      assert.equal(state.ws+state.ice,0);
      assert.ok(state.rtc>=2);
      assert.equal(state.wt,1);
    }
    if (engine==="msedge") await phone.screenshot({path:join(outDir,"../qr-complete.png")});
    assert.deepEqual(requests,[]);
    console.log("PASS signed test fleet on both devices, host exited, two direct pings, zero external requests");
  } catch(e) {
    console.log(e.message.slice(0,300));
    for (const p of [pc,phone]) if(p) console.log(await p.locator("#info").textContent({timeout:1000}).catch(()=>null));
    process.exitCode=1;
  } finally {
    lab.close();
    await Promise.all(browsers.map(b=>b.close()));
  }
}
async function preview() {
  const lab=await serve();
  const browser=await chromium.launch({channel:"msedge"});
  try {
    const page=await browser.newPage({viewport:{width:1120,height:800}});
    page.setDefaultTimeout(12500);
    page.on("pageerror",e=>console.error(e.message));
    await page.goto(lab.origin+"/preview.html");
    const pc=page.frameLocator("#pc"), phone=page.frameLocator("#phone");
    await btn(pc,"Show PC code").click();
    await pc.locator("#qr").waitFor();
    await btn(phone,"Scan PC code").click();
    await btn(pc,"Approve phone").waitFor();
    await page.screenshot({path:join(outDir,"../qr-preview.png")});
    await btn(pc,"Approve phone").click();
    for (const p of [pc,phone]) {
      await btn(p,"Test direct link").click();
      await p.getByText(/Reply in .* ms/).waitFor();
    }
    await page.screenshot({path:join(outDir,"../qr-result.png")});
    await page.reload();
    await btn(pc,"Show PC code").click();
    await pc.locator("#qr").waitFor();
    await btn(phone,"Scan PC code").click();
    await btn(pc,"Approve phone").waitFor();
    await btn(pc,"Cancel").click();
    await btn(phone,"Start over").waitFor();
    console.log("PASS cancel before approval stops pairing");
    console.log("PASS interactive preview");
  } finally { await browser.close(); lab.close(); }
}
await prepare();
for (const engine of process.argv.length>2 ? process.argv.slice(2) : ["preview","chrome","msedge","firefox","webkit"]) {
  if (engine === "preview") await preview();
  else await test(engine);
}
