// Opt-in Windows integration check. Use a provisioned test guest with no
// active personal desktop. Never attach to a running Chrome profile.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { tabStream } from "./src/browser-stream.ts";

test("a phone gets the same live Chrome, with guest audio and guest-only input", { timeout: 95000 }, async t => {
  const script = await readFile(new URL("./src-tauri/src/fleet_browser/personal.py", import.meta.url), "utf8");
  const page = `<!doctype html><style>html{background:#922043}body{height:100vh;margin:0}</style>
    <body onclick="play()"><script>
    function play(){
      document.documentElement.style.background='#178a40';
      const ac=new AudioContext(), o=ac.createOscillator(), gain=ac.createGain();
      gain.gain.value=0.065; o.connect(gain).connect(ac.destination);o.start();ac.resume();
    }
    let keys="";
    window.onkeydown=e=>{keys+=e.key;if(keys.endsWith('abc')) document.documentElement.style.background='#2247b8'};
    <\/script>`;
  // Only replace Chrome's landing URL. The fixture cannot access any profile,
  // camera, microphone, external page or network service.
  const worker = script.replace('"chrome://newtab/"', '"data:text/html;base64,' + Buffer.from(page).toString("base64")+'"');
  assert.notEqual(worker,script);
  const guest = spawn("wsl.exe",["-d","AMS-Browser","-u","amsbrowser","--cd","/","--exec","/usr/bin/python3","-I","-u","-c",worker],
    {windowsHide:true,stdio:["pipe","pipe","inherit"]});
  t.after(()=>guest.stdin.end());
  const lines = createInterface({input:guest.stdout, terminal:false})[Symbol.asyncIterator]();
  let chain = Promise.resolve();
  const clients=new Map();
  const session="fedcba9876543210fedcba9876543210";
  const host = tabStream({
    valid: peer=>clients.has(peer),
    allowed: peer=>clients.has(peer),
    send: (peer,packet)=>clients.get(peer).receive("host",packet),
    serve: (_peer, req)=>{
      const result = chain.then(async()=>{
        const op = req.action.replace("desktop-","");
        if(op!=="open") assert.equal(req.session,session);
        guest.stdin.write(JSON.stringify({op,event:req.event})+"\n");
        const line=await lines.next();
        assert.ok(!line.done,"guest terminated");
        const row=JSON.parse(line.value);
        assert.ok(row.ok);
        return {...row,session};
      });
      chain=result.catch(()=>{});
      return result;
    },
  });
  t.after(()=>host.close());
  const server=await createServer({
    plugins:[{name:"guest-viewer",resolveId(id){if(id==="/viewer-entry.js")return id;},
      load(id){if(id==="/viewer-entry.js")return 'export {mount,unmount} from "svelte";export {default} from "/src/ui/tasks/PersonalBrowser.svelte";'}}],
    server:{host:"127.0.0.1",port:0,strictPort:false,hmr:false,watch:null},cacheDir:"node_modules/.vite-guest",
    optimizeDeps:{entries:["src/ui/tasks/PersonalBrowser.svelte"]}});
  await server.listen();
  t.after(()=>server.close());
  const browser=await chromium.launch({channel:process.env.AMS_TEST_BROWSER||"chrome"});
  t.after(()=>browser.close());
  const errors=[];
  const open = async (id,mobile=false)=>{
    const p=await browser.newPage(mobile?{viewport:{width:390,height:844},hasTouch:true,isMobile:true}:{viewport:{width:1230,height:820}});
    p.setDefaultTimeout(18000);
    const link=tabStream({valid:peer=>peer==="host",send:(_,packet)=>host.receive(id,packet)});
    clients.set(id,link);
    t.after(()=>link.close());
    p.on("pageerror",e=>errors.push(e.message));
    await p.exposeFunction("request",req=>link.call("host",req));
    await p.route("**/viewer",r=>r.fulfill({contentType:"text/html",body:
      '<meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;height:100dvh;display:flex;flex-direction:column;color:white;font:16px Arial}</style>'}));
    await p.goto(server.resolvedUrls.local[0]+"viewer");
    await p.evaluate(async()=>{
      const {mount,unmount,default:Desktop}=await import("/viewer-entry.js");
      const viewer=mount(Desktop,{target:document.body,props:{name:"Guest",call:window.request,leave:()=>unmount(viewer)}});
      window.middle=()=>{
        const v=document.querySelector("video"), canvas=document.createElement("canvas");
        if(!v?.videoWidth)return [];
        const ctx=canvas.getContext("2d");ctx.drawImage(v,v.videoWidth*.28,v.videoHeight*.72,1,1,0,0,1,1);
        return Array.from(ctx.getImageData(0,0,1,1).data);
      };
    });
    return p;
  };
  const color=async (p,index)=>{
    try { await p.waitForFunction(i=>window.middle()[i]>105&&window.middle()[i]>Math.max(...window.middle().slice(0,3).filter((_,j)=>i!==j))*1.6,index); }
    catch(e){
      await p.screenshot({path:"node_modules/ams-guest-preview.png"});
      console.log(await p.evaluate(()=>{const v=document.querySelector("video");
        return [window.middle(),document.body.innerText,v.currentTime,v.readyState,v.paused,
          v.buffered.length?[v.buffered.start(0),v.buffered.end(0)]:null]}),errors);throw e;
    }
  };
  const desktop=await open("computer");
  await color(desktop,0);
  await desktop.getByRole("application").click();
  await color(desktop,1);
  await desktop.getByRole("button",{name:"Back to Browser"}).click();
  await desktop.locator("video").waitFor({state:"detached"});
  await chain;
  const phone=await open("phone",true);
  await color(phone,1);
  await phone.getByRole("button",{name:"Play audio"}).tap();
  // Analyse only the guest stream. Never send the test tone to speakers.
  await phone.evaluate(async()=>{
    const v=document.querySelector("video"),ac=new AudioContext(),meter=ac.createAnalyser();
    ac.createMediaElementSource(v).connect(meter);await ac.resume();
    window.signal=()=>{const data=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(data);return data.some(n=>Math.abs(n)>.006)};
  });
  await phone.waitForFunction(()=>window.signal());
  await phone.getByRole("button",{name:"Keyboard"}).tap();
  await phone.getByLabel("Type in Chrome").fill("abc");
  await color(phone,2);
  assert.deepEqual(errors,[]);
});
