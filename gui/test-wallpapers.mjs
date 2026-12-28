// Synthetic local fleet, with all wallpaper traffic intercepted. No live Chat or accounts.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

const preview = await createServer({
  root:fileURLToPath(new URL(".",import.meta.url)),
  server:{host:"127.0.0.1", port:5489, strictPort:false, open:false, hmr:false, watch:null},
  optimizeDeps:{entries:["index.html"]},
});
await preview.listen();
const browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {channel:"msedge"});
const click = (scope,name)=>scope.getByRole("button",{name,exact:true}).first().click();
const errors = [];
const sample = "https://wallpapers.example.org/seasons.json";
const origin = new URL(sample).origin;
// The browser can skip frame callbacks under load. In that case we
// require ongoing native playback through the wrap, never a partial cache.
async function throughLoop(player,wraps=1) {
  const mode=await player.evaluate(async (element,count)=>{
    const video=element.querySelector("video");
    if(!video)return element.dataset.playback;
    let previous=video.currentTime;
    const end=performance.now()+count*11000+3500;
    while(performance.now()<end) {
      await new Promise(resolve=>setTimeout(resolve,40));
      if(element.dataset.playback==="cache")return "cache";
      if(!video.loop || video.paused || video.error)throw Error("Wallpaper stopped.");
      if(video.currentTime<previous && --count===0)return "video";
      previous=video.currentTime;
    }
    throw Error("Wallpaper did not repeat.");
  },wraps);
  assert.ok(["video","cache"].includes(mode));
  return mode;
}
// Record a silent, synthetic one-second color sweep.
async function makeClip(page) {
  const bytes = Buffer.from(await page.evaluate(async()=>{
    const canvas=document.createElement("canvas");
    canvas.width=320; canvas.height=180;
    const ctx=canvas.getContext("2d");
    const stream=canvas.captureStream(20);
    const recorder=new MediaRecorder(stream,{mimeType:"video/webm;codecs=vp8"});
    const chunks=[];
    recorder.ondataavailable=e=>chunks.push(e.data);
    const done=new Promise(resolve=>recorder.onstop=resolve);
    recorder.start();
    for(let i=0;i<20;i++){
      ctx.fillStyle="hsl("+(160+5*i)+" 75% 30%)";
      ctx.fillRect(0,0,320,180);
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    recorder.stop();
    await done;
    stream.getTracks().forEach(track=>track.stop());
    return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
  }));
  return bytes;
}
try {
  for (const mobile of [false,true]) {
    const page = await browser.newPage(mobile ? {viewport:{width:390,height:844},userAgent:"Android Mobile",isMobile:true,hasTouch:true} :
      {viewport:{width:1100,height:810}});
    page.setDefaultTimeout(10000);
    page.on("pageerror",error=>errors.push(error.message));
    let downloads = 0, clip;
    const shot = async name=>{
      if(process.env.WALLPAPER_SHOTS) await page.screenshot({path:process.env.WALLPAPER_SHOTS+"/"+name+"-"+(mobile?"phone":"desktop")+".png"});
    };
    await page.route(origin+"/**",async route=>{
      downloads++;
      const headers = {"Access-Control-Allow-Origin":"*"};
      if (route.request().url().endsWith("/sky.webm")) {
        await route.fulfill({headers,contentType:"video/webm",body:clip});
        return;
      }
      const payload = {kind:"ams.wallpaper/v1",name:"Blue hour",mode:"rotate",minutes:5,items:[{preset:"Lagoon"}]};
      await route.fulfill({headers,json:payload});
    });
    await page.goto(preview.resolvedUrls.local[0]);
    await page.locator(".tile").first().waitFor();
    const dialog = page.getByRole("dialog",{name:"Wallpaper feed",exact:true});
    const background = page.getByRole("dialog",{name:"AllMyStuff background"});
    await click(page,"Launcher menu");
    await click(page,"Background");
    const videos=[];
    page.on("request",req=>{if(req.url().endsWith(".mp4")) videos.push(req.url())});
    const checkImages=async()=>{
      await background.locator("img").evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
      assert.ok(await background.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    };
    await click(background,"Artwork");
    await click(background,"Sky Port");
    await checkImages();
    await shot("collection");
    await click(background,"Apply to layout");
    await page.locator('.workspace-wallpaper [data-preset="Sky Port"]').waitFor();
    await shot("art-home");
    await click(page,"Launcher menu");
    await click(page,"Background");
    await click(background,"Motion");
    await checkImages();
    assert.equal(videos.length,0);
    for (const name of ["Solar Wind","Lantern Tide","First Snow","Night Ferry","Beacon","Caustic"]) {
      await click(background,name);
      await background.locator(".preview img[data-preset='"+name+" Live']").waitFor();
      const movie=background.locator(".preview video");
      await movie.waitFor();
      await page.waitForFunction(()=>document.querySelector("dialog[open] .preview video")?.currentTime>.08);
      assert.ok(await movie.evaluate(v=>v.muted && v.videoWidth===1280 && v.duration===8));
      assert.equal(await background.locator(".sample video").count(),0);
      if (name==="Beacon") {
        // Only the water can switch to cached playback. The high-res
        // poster must still cover the sky, even in a wide preview.
        const preview=background.locator(".preview");
        const sky=preview.locator("img[data-preset='Beacon Live']");
        await sky.evaluate(img=>img.decode());
        assert.equal(await sky.evaluate(img=>img.naturalWidth),2400);
        const shore=await movie.evaluate(video=>{
          const {width,height}=video.getBoundingClientRect();
          const top=height/2+.15*Math.max(height,width*5/8);
          const clip=getComputedStyle(video).clipPath;
          if (!clip.startsWith("inset(") || Math.abs(parseFloat(clip.slice(6))-top)>1) throw Error(clip);
          return top;
        });
        const strip=preview.locator('[data-playback="cache"] canvas');
        if(await throughLoop(preview.locator(".movie"))==="video")continue;
        assert.equal(await movie.count(),0);
        assert.ok(await strip.evaluate((c,top)=>{
          const box=c.getBoundingClientRect(), scene=c.parentElement.getBoundingClientRect();
          return Math.abs(box.top-scene.top-top)<1 &&
            Math.abs(box.bottom-scene.bottom)<1 && getComputedStyle(c).objectPosition==="50% 0%";
        },shore));
      }
    }
    await shot("collection-live");
    await click(background,"Motion on");
    assert.equal(await background.locator("video").count(),0);
    await click(background,"Still");
    await click(background,"Apply to layout");
    await page.locator('.workspace-wallpaper [data-preset="Caustic Live"]').waitFor();
    await page.locator('.workspace-wallpaper video').waitFor();
    await shot("motion-home");
    const full=page.locator(".workspace-wallpaper .movie").first();
    assert.equal(await throughLoop(full,2),"video");
    assert.equal(await full.locator("canvas").count(),0);
    await shot("motion-loop");
    await click(page,"Launcher menu");
    await click(page,"Background");
    await click(background,"Classic");
    await click(background,"Aurora");
    clip=await makeClip(page);
    await background.locator('input[accept*="video/mp4"]').setInputFiles({name:"sky.webm",mimeType:"video/webm",buffer:clip});
    await throughLoop(background.locator(".preview .movie"));
    await shot("movie");
    await click(background,"Apply to layout");
    // Saving the local clip is asynchronous. Wait for its poster before
    // testing playback so we cannot accidentally select Caustic's canvas.
    await background.waitFor({state:"hidden"});
    await page.locator('.workspace-wallpaper img[src^="data:image/jpeg"]').first().waitFor();
    const player=page.locator(".workspace-wallpaper .movie").first();
    const mode=await throughLoop(player);
    await page.evaluate(()=>{
      Object.defineProperty(document,"hidden",{configurable:true,value:true});
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await player.getAttribute("data-playback"),"paused");
    await page.evaluate(()=>{
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    assert.equal(await player.getAttribute("data-playback"),mode);
    await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
    assert.equal(await player.getAttribute("data-playback"),"paused");
    await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
    assert.equal(await player.getAttribute("data-playback"),mode);
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.locator('.workspace-wallpaper [data-playback="still"]').first().waitFor({state:"attached"});
    await page.emulateMedia({reducedMotion:"no-preference"});
    await throughLoop(player);
    await click(page,"Launcher menu");
    await click(page,"Background");
    await click(background,"Wallpaper feed");
    await click(dialog,"Calendar");
    await dialog.getByLabel("Feed name").fill("Postcards");
    await dialog.getByLabel("Wallpaper 1",{exact:true}).selectOption("Beacon Live");
    await dialog.locator(".preview video").waitFor();
    await dialog.getByLabel("Wallpaper 1",{exact:true}).selectOption("Iris");
    await dialog.getByLabel("Wallpaper 2",{exact:true}).selectOption("Blue Hour");
    await dialog.getByLabel("Wallpaper 3",{exact:true}).selectOption("Caustic Live");
    await dialog.getByLabel("Date 2",{exact:true}).fill(await dialog.getByLabel("Date 1",{exact:true}).inputValue());
    await dialog.getByRole("alert").waitFor();
    await dialog.getByLabel("Date 2",{exact:true}).fill("2098-01-01");
    assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    if (process.env.WALLPAPER_SHOTS) await page.screenshot({path:process.env.WALLPAPER_SHOTS+"/calendar-"+(mobile?"phone":"desktop")+".png"});
    await dialog.locator("summary").click();
    const download=page.waitForEvent("download");
    await click(dialog,"Download JSON");
    const exported = JSON.parse(await readFile(await (await download).path(),"utf8"));
    assert.equal(exported.name,"Postcards");
    assert.equal(exported.items.find(item=>item.date==="2098-01-01").preset,"Blue Hour");
    assert.ok(exported.items.some(item=>item.preset==="Caustic Live"));
    assert.equal(exported.mode,"calendar");
    await click(dialog,"Apply to layout");
    await page.locator('.workspace-wallpaper [data-preset="Iris"]').waitFor();
    await page.locator(".dock").getByRole("button",{name:"Chat",exact:true}).click();
    const message=page.getByLabel("Message",{exact:true});
    if (!await message.isVisible()) await page.locator("button").filter({hasText:"My devices"}).first().click();
    await message.waitFor();
    assert.equal(await player.count(),0);
    await page.evaluate(async()=>{
      const {inbox}=await import("/src/chat.svelte.ts");
      inbox.encryptedChat=true;
      inbox.supportsChanges=true;
    });
    await click(page,"Send an AllMyStuff resource");
    const menu=page.getByRole("dialog",{name:"Send an AllMyStuff resource"});
    assert.equal(await menu.getByRole("button",{name:"Device",exact:true}).count(),0);
    await menu.getByText(/confirm before sending/).waitFor();
    await shot("chat-cards");
    await click(menu,"Admin");
    for(const name of ["Remote Control","Drive","Site","Terminal"]) await menu.getByRole("button",{name,exact:true}).waitFor();
    assert.equal(await menu.getByRole("button",{name:/Send card/}).count(),0);
    await click(menu,"Terminal");
    await menu.getByRole("button",{name:/Send card/}).waitFor();
    assert.ok(await menu.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await shot("chat-admin");
    await click(menu,"All cards");
    await click(menu,"Cancel");
    const share=async()=>{
      await click(page,"Send an AllMyStuff resource");
      await click(page,"Wallpaper");
      await dialog.waitFor();
    };
    await share();
    assert.equal(await dialog.getByLabel("Feed name").inputValue(),"Postcards");
    await click(dialog,"Send card ↑");
    const cards=page.getByRole("group",{name:"Wallpaper feed",exact:true});
    await cards.filter({hasText:"Postcards"}).first().waitFor();
    await share();
    await click(dialog,"Feed URL");
    await dialog.getByLabel("Public feed URL").fill(sample);
    await click(dialog,"Send card ↑");
    const card = cards.filter({hasText:"wallpapers.example.org"}).first();
    await card.waitFor();
    assert.equal(downloads,0);
    if(process.env.WALLPAPER_SHOTS) await page.screenshot({path:process.env.WALLPAPER_SHOTS+"/wallpaper-chat-"+(mobile?"phone":"desktop")+".png"});
    await click(card,"Preview");
    await dialog.waitFor();
    assert.equal(downloads,0);
    await click(dialog,"Load preview");
    await dialog.getByText(/Blue hour/).waitFor();
    assert.equal(downloads,1);
    await click(dialog,"Follow on this layout");
    await page.locator('.workspace-wallpaper [data-preset="Lagoon"]').waitFor();
    await click(card,"Preview");
    await click(dialog,"Cancel");
    assert.equal(await dialog.isVisible(),false);
    await click(card,"Preview");
    await click(dialog,"Rotate");
    for(const n of [4,3,2]) await click(dialog,"Remove wallpaper "+n);
    await dialog.getByLabel("Wallpaper 1",{exact:true}).selectOption("movie");
    await dialog.getByLabel("Movie URL 1").fill(origin+"/sky.webm");
    const before=downloads;
    await click(dialog,"Load preview");
    await throughLoop(dialog.locator(".movie").first());
    await click(dialog,"Apply to layout");
    await throughLoop(player);
    assert.equal(downloads,before+1);
    await page.close();
    console.log(mobile?"Phone":"Desktop","calendar, export, Admin, Chat, external consent, local and feed movies, loop playback and reduced motion passed");
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  await preview.close();
}
