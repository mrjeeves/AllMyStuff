import test from "node:test";
import assert from "node:assert/strict";
import { feedReader,feedScope,permission,recipes,setPermission } from "./app-feeds.ts";

const input={latitude:47.612, longitude:-122.331};
const values=(count,n)=>Array(count).fill(n);
const forecast={
  latitude:47.61, longitude:-122.33, utc_offset_seconds:-28800,extra:"ignore",
  current_units:{temperature_2m:"°C",wind_speed_10m:"km/h"},
  current:{time:"2026-10-14T12:15",temperature_2m:13,weather_code:0,wind_speed_10m:4,
    relative_humidity_2m:35,apparent_temperature:12,is_day:1},
  hourly:{time:values(24,"2026-10-14T12:00"),temperature_2m:values(24,13),weather_code:values(24,0),precipitation_probability:values(24,0)},
  daily:{time:values(7,"2026-10-14"),weather_code:values(7,0),temperature_2m_max:values(7,15),
    temperature_2m_min:values(7,12),precipitation_probability_max:values(7,null)}
};
const ok=()=>Response.json(forecast);
function mocks(t){
  const store=new Map();
  const prev=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}});
  t.after(()=>{if(prev)Object.defineProperty(globalThis,"localStorage",prev);else delete globalThis.localStorage;});
  return t.mock.method(globalThis,"fetch",async()=>ok());
}
test("Only named recipes and bounded numeric parameters can leave AMS",async t=>{
  const fetch=mocks(t);
  const read=feedReader("a",()=>true,()=>assert.fail());
  await assert.rejects(read("https://example.org",{},true));
  for(const x of [null,{}, {latitude:1,longitude:190},{latitude:NaN,longitude:-1},{longitude:1,latitude:"52.33"}])
    await assert.rejects(read("weather",x,true));
  await assert.rejects(read("weather",input),/approval/);
  assert.equal(fetch.mock.callCount(),0);
  assert.throws(()=>recipes.get("weather").decode({...forecast,hourly:{}}));
});
test("One decision per app covers new places, deduplicates requests and can be revoked",async t=>{
  const fetch=mocks(t);
  const app={app:{id:"preview"},instance:"one",source:"own"};
  const scope=feedScope(app,"fleet","pc");
  let prompts=0;
  const read=feedReader(scope,()=>true,p=>{prompts++;p.answer("allow");});
  const data=await read("weather",{...input,token:"unknown"},true);
  assert.equal(data.extra,undefined);
  const [url,options]=fetch.mock.calls[0].arguments;
  assert.equal(new URL(url).origin,"https://api.open-meteo.com");
  assert.ok(url.includes("latitude=47.61&longitude=-122.33")&&!url.includes("unknown"));
  assert.equal(options.credentials,"omit");assert.equal(options.redirect,"error");assert.equal(options.referrerPolicy,"no-referrer");
  await read("weather",input);
  await Promise.all([read("weather",{...input,latitude:15}),read("weather",{...input,latitude:15})]);
  assert.equal(fetch.mock.callCount(),2);assert.equal(prompts,1);
  assert.equal(permission(feedScope(app,"fleet","phone"),"weather"),"ask");
  assert.equal(permission(feedScope({...app,instance:"two"},"fleet","pc"),"weather"),"ask");
  assert.equal(permission(feedScope(app,"other","pc"),"weather"),"ask");
  setPermission(scope,"weather","off");
  await assert.rejects(read("weather",input,true),/off/);
  assert.equal(prompts,1);
});
test("Refusal sticks and closing during a prompt or fetch suppresses delivery",async t=>{
  const fetch=mocks(t);
  let active=true;
  const denied=feedReader("denied",()=>true,p=>p.answer("off"));
  await assert.rejects(denied("weather",input,true),/off/);
  assert.equal(permission("denied","weather"),"off");
  const read=feedReader("closed",()=>active,p=>{active=false;p.answer("allow");});
  await assert.rejects(read("weather",input,true));assert.equal(fetch.mock.callCount(),0);
  assert.equal(permission("closed","weather"),"ask");
  active=true;
  setPermission("closed","weather","allow");
  fetch.mock.mockImplementation(async()=>{active=false;return ok();});
  await assert.rejects(read("weather",input));
});
test("Ignore malformed, oversized, HTML and failed responses",async t=>{
  const fetch=mocks(t);
  const read=feedReader("bad",()=>true,p=>p.answer("allow"));
  for(const r of [Response.json({}),new Response("no"),Response.json({s:"a".repeat(65536)}),Response.json(forecast,{status:503})]){
    fetch.mock.mockImplementation(async()=>r);
    await assert.rejects(read("weather",input,true),/unavailable/);
  }
  assert.equal(fetch.mock.callCount(),4);
});
