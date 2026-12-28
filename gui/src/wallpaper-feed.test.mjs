import assert from "node:assert/strict";
import test from "node:test";
import {buildSync} from "esbuild";
import {fileURLToPath} from "node:url";
import {readBackground, setBackground, sceneArtwork, artwork, motionScenes, liveScenes} from "./app-layout.ts";

const bundle = buildSync({
  entryPoints:[fileURLToPath(new URL("wallpaper-feed.ts",import.meta.url))],
  bundle:true, format:"esm", write:false, platform:"browser",
});
const {parseSchedule,readSource,frameAt,cardText,readWallpaperCard,defaultFeed,publicURL,fetchSchedule,
  loadFrame,watchWallpaper,approve,approved} =
  await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));

test("short loops stay within decoded memory budgets and long clips use native playback",async()=>{
  const playback=buildSync({entryPoints:[fileURLToPath(new URL("movie-wallpaper.ts",import.meta.url))],
    bundle:true,format:"esm",write:false,platform:"browser"});
  const {loopPlan,prepareMovie,cacheWidth,completeLoop,fitsSurface}=await import("data:text/javascript;base64,"+Buffer.from(playback.outputFiles[0].contents).toString("base64"));
  assert.equal(cacheWidth(1280,800,false),1280);
  assert.equal(cacheWidth(1280,800,true),640);
  assert.equal(cacheWidth(540,1080,true),540);
  for (const small of [false,true]) {
    for (const duration of [1,5,10,15]) {
      const plan=loopPlan(1920,1080,duration,small);
      assert.ok(plan);
      assert.ok(plan.width*plan.height*plan.frames*4 <= (small?36:96)*1024*1024);
    }
    const width=cacheWidth(1280,800,small);
    const full=loopPlan(width,800,8,small);
    const water=loopPlan(width,800,8,small,sceneArtwork("Beacon Live").motionStart);
    assert.equal(full.top,0);
    assert.equal(water.top,520);
    assert.equal(water.frames,192);
    const frames=Array.from({length:192},(_,i)=>({time:i*1000/24}));
    assert.ok(completeLoop(frames,8000));
    assert.ok(!completeLoop(frames.slice(2),8000));
    assert.ok(!completeLoop(frames.slice(0,-1),8000));
    assert.ok(!completeLoop(frames.filter((_,i)=>i!==17),8000));
    assert.ok(!fitsSurface(small?390:1440,small?844:900,1280,800,full,small,2));
    assert.ok(fitsSurface(small?96:232,145,1280,800,full,small,1));
    assert.ok(water.width>full.width);
    assert.ok(water.height>full.height*.35);
    assert.ok(water.width*water.height*water.frames*4 <= (small?36:96)*1024*1024);
    for (const seconds of [0,Infinity,16,NaN]) assert.equal(loopPlan(640,360,seconds,small),undefined);
  }
  const phonePreview=loopPlan(1280,800,8,true,sceneArtwork("Beacon Live").motionStart);
  assert.ok(phonePreview && phonePreview.top===520 && phonePreview.height>=100);
  assert.ok(phonePreview.width*phonePreview.height*phonePreview.frames*4 <= 36*1024*1024);
  assert.equal(loopPlan(1280,800,8,true,1),undefined);
  await assert.rejects(prepareMovie(new Blob(["bad"],{type:"video/mp4"})),/WebM or MP4/);
});

const source = {url:"https://wallpapers.example.org/skies.json"};
const feed = overrides => parseSchedule(JSON.stringify({...defaultFeed,...overrides}));
const on = (date,preset) => ({date,preset});

test("every original wallpaper is packaged and survives layout and Chat sync",async()=>{
  const {readFile}=await import("node:fs/promises");
  for (const preset of [...artwork,...motionScenes,...liveScenes]) {
    const records=new Map(setBackground({preset},new Map()).filter(m=>!m.deleted).map(m=>[m.id,m.value]));
    assert.deepEqual(readBackground(records),{preset});
    const schedule=feed({items:[{preset}]});
    assert.equal(readWallpaperCard(cardText(schedule)).items[0].preset,preset);
    assert.equal(approved(schedule),true);
    const scene=sceneArtwork(preset);
    const file="../public/wallpapers/";
    const asset=async part=>readFile(new URL(file+part,import.meta.url));
    assert.equal((await asset(scene.file+".webp")).toString("ascii",8,12),"WEBP");
    assert.equal((await asset("thumbs/"+scene.file+".webp")).toString("ascii",8,12),"WEBP");
    if(scene.live) assert.equal((await asset(scene.file+".mp4")).toString("ascii",4,8),"ftyp");
  }
});

test("old Ebb layouts, feeds and canonical Chat cards resolve to Beacon",()=>{
  for(const suffix of [""," Live"]) {
    const preset="Beacon"+suffix;
    const old="Ebb"+suffix;
    const records=new Map(setBackground({preset},new Map()).filter(m=>!m.deleted).map(m=>[m.id,{preset:old}]));
    assert.deepEqual(readBackground(records),{preset});
    const schedule=feed({name:"Ebb",items:[{preset:old}]});
    assert.deepEqual(schedule.items,[{preset}]);
    const legacy=cardText(schedule).replace('"preset":"Beacon','"preset":"Ebb');
    assert.deepEqual(readWallpaperCard(legacy),schedule);
    assert.equal(readWallpaperCard(legacy+" "),undefined);
  }
});

test("rotation is independent of when a device opened Home",()=>{
  const list = feed({minutes:5});
  assert.equal(frameAt(list,new Date(0)).preset,"Aurora");
  assert.equal(frameAt(list,new Date(299999)).preset,"Aurora");
  assert.equal(frameAt(list,new Date(300000)).preset,"Lagoon");
  assert.equal(frameAt(list,new Date(1200000)).preset,"Aurora");
  assert.equal(frameAt(list,new Date(1200000*50000+600000)).preset,"Sunset");
  for(const minutes of [0,-1,1.1,null,"10",525601]) assert.throws(()=>feed({minutes}));
});

test("calendar is local, ordered, holds between dates and rejects invalid dates",()=>{
  const first=on("2028-02-29","Lagoon"), last=on("2028-03-05","Iris");
  const calendar=feed({mode:"calendar", items:[last,first]});
  assert.equal(frameAt(calendar,new Date(2028,1,28,23,59)).preset,"Sunset");
  assert.deepEqual(frameAt(calendar,new Date(2028,1,29,0,0)),first);
  assert.deepEqual(frameAt(calendar,new Date(2028,2,4,23,59)),first);
  assert.deepEqual(frameAt(calendar,new Date(2028,2,5,0,0)),last);
  for(const items of [[],[first,first],[on("2027-02-29","Aurora")],[on("2026-13-01","Iris")]])
    assert.throws(()=>feed({mode:"calendar",items}));
});

test("Chat cards are bounded snapshots or canonical public references",()=>{
  for(const s of [source,defaultFeed]) assert.deepEqual(readWallpaperCard(cardText(s)),s);
  const raw=cardText(source);
  for(const s of [raw+" ",raw.replace("example","other"),"prefix"+raw,raw+"\n{}",raw.repeat(1000)])
    assert.equal(readWallpaperCard(s),undefined);
  const big=feed({items:Array(800).fill({preset:"Sunset"})});
  assert.throws(()=>cardText(big),/too long/);
  assert.throws(()=>readSource('{"url":"https://localhost"}'));
  assert.throws(()=>feed({items:[{preset:"url(javascript:)"}]}));
  assert.throws(()=>feed({name:"fake\nfeed"}));
});

test("movie cards are opt-in and use the publisher’s origin",()=>{
  const list=parseSchedule(JSON.stringify({...defaultFeed,items:[{movie:"sky.mp4"}]}),source.url);
  assert.equal(list.items[0].movie,"https://wallpapers.example.org/sky.mp4");
  assert.equal(approved(list),false);
  assert.deepEqual(readWallpaperCard(cardText(list)),list);
  assert.throws(()=>feed({items:[{movie:source.url,preset:"Iris"}]}));
  assert.throws(()=>feed({items:[{movie:source.url,image:source.url}]}));
  assert.throws(()=>feed({items:[{movie:source.url},{image:"https://other.example.org/a.jpg"}]}));
  assert.throws(()=>feed({items:[{movie:"file:///private.mp4"}]}));
});

test("a feed can load public pictures only from its own origin",()=>{
  const schedule=parseSchedule(JSON.stringify({...defaultFeed,items:[{image:"sky.jpg"}]}),source.url);
  assert.equal(schedule.items[0].image,"https://wallpapers.example.org/sky.jpg");
  for(const url of ["file:///home/sky","data:text/html,hello","blob:test","https://127.0.0.1/p","http://example.org",
    "https://a.local/x","https://[::1]/","https://x:y@host.example.org/","https://host.example.org/a?key=secret",
    "https://example.org:8000/","https://example.org/#secret"]) assert.throws(()=>publicURL(url));
  assert.throws(()=>parseSchedule(JSON.stringify({...defaultFeed,items:[{image:"//tracking.example.org/a"}]}),source.url));
  assert.throws(()=>feed({items:[{image:source.url},{image:"https://other.example.org/x.jpg"}]}));
});

test("layout chunks round trip across devices and never mix interrupted edits",()=>{
  const list=feed({name:"Ångström ☀",items:Array(350).fill({preset:"Iris"})});
  const data={feed:JSON.stringify(list)};
  const records=new Map();
  const changes=setBackground(data,records);
  for(const m of changes) if(!m.deleted) records.set(m.id,m.value);
  assert.ok(records.size>2);
  assert.deepEqual(readBackground(records),data);
  const newer=setBackground({feed:JSON.stringify(source)},records)[0];
  records.set(newer.id,newer.value);
  assert.deepEqual(readBackground(records),{preset:"Default"});
  const cleared=setBackground({preset:"Midnight"},records);
  for(const m of cleared) if(m.deleted) records.delete(m.id); else records.set(m.id,m.value);
  assert.equal(records.size,1);
  assert.deepEqual(readBackground(records),{preset:"Midnight"});
});

test("unapproved layouts make no requests, then load anonymously and keep the last frame",async t=>{
  const storage=new Map();
  globalThis.localStorage={getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)};
  globalThis.document=new EventTarget();
  globalThis.window=Object.assign(new EventTarget(),{setTimeout});
  const fetchBefore=globalThis.fetch;
  t.after(()=>{stop();globalThis.fetch=fetchBefore;delete globalThis.document;delete globalThis.window;delete globalThis.localStorage;});
  let calls=0;
  globalThis.fetch=async (url,options)=>{
    calls++;
    assert.equal(url,source.url);
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    assert.equal(options.referrerPolicy,"no-referrer");
    return Response.json({...defaultFeed,items:[{preset:"Iris"}]});
  };
  const seen=[];
  const stop=watchWallpaper(JSON.stringify(source),still=>seen.push(still.preset));
  assert.equal(calls,0);
  approve(source);
  await new Promise(r=>setTimeout(r,20));
  assert.equal(calls,1);
  assert.equal(seen.at(-1),"Iris");
  assert.equal(approved({url:source.url+"2"}),false);
  stop();
  window.dispatchEvent(new Event("online"));
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(calls,1);
  globalThis.fetch=async()=>{throw Error("offline")};
  const offline=watchWallpaper(JSON.stringify(source),still=>seen.push(still.preset));
  await new Promise(r=>setTimeout(r,5));
  offline();
  assert.equal(seen.at(-1),"Iris");
  const signal=new AbortController().signal;
  globalThis.fetch=async()=>new Response("x".repeat(256*1024+1));
  await assert.rejects(fetchSchedule(source,signal),/too large/);
  globalThis.fetch=async()=>new Response("<svg/>",{headers:{"Content-Type":"image/jpeg"}});
  await assert.rejects(loadFrame({image:source.url},signal),/JPEG/);
});
