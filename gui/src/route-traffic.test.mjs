import {test} from "node:test";
import assert from "node:assert/strict";
import {rates,reading,trafficShare} from "./route-traffic.ts";
import {BrowserRouteTraffic} from "./browser/route-traffic.ts";
import {createBrowserFiles} from "./browser/browser-files.ts";
import {createSitesClient} from "./browser/browser-sites.ts";

const control="allmystuff/control/v1", media="allmystuff/media/v1";
const counter=(id, sent, received, generation=1)=>({id,sent,received,generation});

test("use rates over the same interval, excluding new, reset, missing and retired routes",()=>{
  const a=reading([counter("a",10,100),counter("b",5,3),counter("gone",0,50),
    counter("reset",1000,0),counter("reuse",0,0),counter("idle",10,10)],2500);
  const b=reading([counter("a",60,200),counter("b",5,53),counter("new",50,0),
    counter("reset",1,0),counter("reuse",9000,0,2),counter("idle",10,10)],4500);
  assert.equal(rates(undefined,a).size,0);
  assert.equal(rates(a,a).size,0);
  const speed=rates(a,b);
  assert.equal(speed.size,3);
  assert.deepEqual(speed.get("a"),{sent:25,received:50,total:75});
  assert.equal(speed.get("b").total,25);
  assert.equal(speed.get("idle").total,0);
  assert.equal(trafficShare(75,100),"75%");
  assert.equal(trafficShare(1,8),"12.5%");
  assert.equal(trafficShare(0,0),"Idle");
  assert.equal(trafficShare(1,5000),"<0.1%");
  assert.equal(trafficShare(4999,5000),">99.9%");
});

test("browser folder transfers count only accepted peer data and drop the row on close",async()=>{
  const meter = new BrowserRouteTraffic();
  const frames=[];
  const files=createBrowserFiles("me",(_peer,_channel,frame)=>{frames.push(frame);return true;},
    ()=>{},()=>true,()=>{},meter);
  const pending=files.open("desk","projects",new AbortController().signal);
  const {request,mapping}=frames[0];
  const id="route:desk:folder:projects→me:storage-in";
  const route={from:"desk:folder:projects",to:"me:storage-in",media:"storage",id};
  files.receive("desk",control,{t:"route",kind:"offer",route,drive:{request,mapping}});
  assert.equal(await pending,id);
  const chunk={t:"file",kind:"chunk",route:id,req:1,data:btoa("hello")};
  files.receive("other",media,chunk);
  files.receive("desk",media,chunk);
  await files.sendEvent(id,{kind:"write",path:"/file",req:1,data:btoa("123")});
  assert.deepEqual(await meter.snapshot(),[{...counter(id,3,5),route}]);
  files.close(id);
  assert.deepEqual(await meter.snapshot(),[]);
});

test("Sites measure each open tunnel separately, even for the same host and port",async()=>{
  const meter=new BrowserRouteTraffic();
  const offers=[];
  const client=createSitesClient("me",(_peer,_channel,frame)=>{
    if(frame.kind==="offer") offers.push(frame.route.id);
    return true;
  },()=>true,meter);
  const signal=new AbortController();
  const pending=Promise.allSettled([1,2].map(()=>client.read("peer",{id:"tcp:80",port:80,scheme:"http"},"home",signal.signal)));
  assert.equal(offers.length,2);
  for(const [i,id] of offers.entries()) {
    client.receive("peer",control,{t:"route",kind:"accept",route_id:id});
    client.receive("peer",media,{t:"site",conn:1,route:id,kind:"data",data:btoa("abc".repeat(i+1))});
  }
  const samples=await meter.snapshot();
  assert.deepEqual(samples.map(s=>s.received),[3,6]);
  assert.ok(samples.every(s=>s.sent>0));
  signal.abort();
  await pending;
  assert.deepEqual(await meter.snapshot(),[]);
});

test("late WebRTC results cannot resurrect an old connection",async()=>{
  const meter=new BrowserRouteTraffic();
  const route={id:"call",from:"a:camera",to:"b:screen",media:"video"};
  const track={getStats:async()=>[{type:"inbound-rtp",bytesReceived:80},{type:"outbound-rtp",bytesSent:55}]};
  meter.start(route,()=>track);
  assert.deepEqual(await meter.snapshot(),[{...counter(route.id,55,80),route}]);
  const result=meter.snapshot();
  meter.end(route.id);
  meter.start(route);
  assert.deepEqual(await result,[]);
  assert.deepEqual(await meter.snapshot(),[{...counter(route.id,0,0,2),route}]);
});

test("unavailable WebRTC stats keep the connection visible without inventing an idle sample or a spike",async()=>{
  const meter=new BrowserRouteTraffic();
  const route={id:"call",from:"a:camera",to:"b:screen",media:"video"};
  let fail=false;
  const track={getStats:async()=>{
    if(fail) throw new Error("temporarily unavailable");
    return [{type:"inbound-rtp",bytesReceived:80}];
  }};
  meter.start(route,()=>track);
  const before=reading(await meter.snapshot(),0);
  fail=true;
  const missing=reading(await meter.snapshot(),1000);
  assert.equal(missing.counters.get("call").unavailable,true);
  assert.deepEqual(missing.counters.get("call").route,route);
  fail=false;
  const after=reading(await meter.snapshot(),2000);
  assert.equal(rates(before,missing).size,0);
  assert.equal(rates(missing,after).size,0);
  assert.equal(rates(after,reading(await meter.snapshot(),3000)).get("call").total,0);
});
