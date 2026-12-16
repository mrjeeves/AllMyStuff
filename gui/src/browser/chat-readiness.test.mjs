import test from "node:test";
import assert from "node:assert/strict";
import { ChatReadiness, listenForChatResume, recentChatPush } from "./chat-readiness.ts";

test("a returning device can request queued messages without sending a chat", t=>{
  t.mock.timers.enable({apis:["Date","setTimeout"],now:123456});
  const sync=new ChatReadiness();
  let sent=0;
  const wake=()=>sync.request("pc",()=>{sent++;return true});
  wake();wake();
  assert.equal(sent,1);
  t.mock.timers.tick(2000);
  assert.equal(sent,2);
  sync.finish("pc");
  t.mock.timers.tick(60000);
  assert.equal(sent,2);
  wake();
  assert.equal(sent,3);
  sync.reconcile(()=>false);
  t.mock.timers.tick(60000);
  assert.equal(sent,3);
});

test("a lost introduction has bounded retries and never becomes an idle heartbeat", t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const sync=new ChatReadiness();
  let sent=0;
  sync.request("pc",()=>{sent++;return true});
  for (const ms of [2000,5000,15000,60000,60000])t.mock.timers.tick(ms);
  assert.equal(sent,4);
});

test("wake hints refresh an open tab without stealing focus or accepting other origins", t=>{
  const worker=new EventTarget(),win=new EventTarget(),doc=new EventTarget();
  for(const [key,value] of Object.entries({document:doc,window:win,navigator:{serviceWorker:worker},location:{origin:"https://ams.test"}})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>old?Object.defineProperty(globalThis,key,old):delete globalThis[key]);
  }
  let count=0;
  const stop=listenForChatResume(()=>count++);
  doc.hidden=true;
  doc.dispatchEvent(new Event("visibilitychange"));
  const hint=origin=>worker.dispatchEvent(new MessageEvent("message",{origin,data:{type:"ams-chat-wake"}}));
  hint("https://other.test");
  assert.equal(count,0);
  assert.equal(recentChatPush(),false);
  hint(location.origin);
  assert.equal(recentChatPush(),true);
  assert.equal(recentChatPush(Date.now()+15_000),false);
  assert.equal(count,1);
  doc.hidden=false;
  doc.dispatchEvent(new Event("visibilitychange"));
  win.dispatchEvent(new Event("online"));
  win.dispatchEvent(new Event("pageshow"));
  assert.equal(count,4);
  stop();
  hint(location.origin);
  assert.equal(count,4);
});
