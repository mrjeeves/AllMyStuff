import assert from "node:assert/strict";
import test from "node:test";
import { loadWebOptions, notificationStatus, requestWebPermission, webOptionsKey } from "./browser-notifications.ts";

test("an unanswered OS prompt recovers on a real permission change, never on focus alone",async t=>{
  function install(key,value) {
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>{if(descriptor) Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]});
  }
  const status=new EventTarget();
  install("navigator",{permissions:{query:async()=>status}});
  install("window",new EventTarget());
  install("document",new EventTarget());
  let prompts=0;
  install("Notification",{permission:"default",requestPermission(){
    prompts++;
    return new Promise(()=>{});
  }});
  for(const [target,event,permission] of [
    [window,"focus","granted"],[document,"visibilitychange","granted"],
    [status,"change","granted"],[window,"pageshow","denied"]
  ]){
    const watch=new AbortController();
    Notification.permission="default";
    let result;
    const before=prompts;
    const pending=requestWebPermission(watch.signal).then(answer=>result=answer);
    assert.equal(prompts,before+1,"permission request must start in the tap");
    await Promise.resolve();
    target.dispatchEvent(new Event(event));
    await Promise.resolve();
    assert.equal(result,undefined);
    Notification.permission=permission;
    target.dispatchEvent(new Event(event));
    await pending;
    assert.equal(result,permission);
    assert.equal(prompts,before+1);
    watch.abort();
  }
});

test("background and closed-app alerts default on independently of saved options", () => {
  const data = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: k => data.get(k) } });
  assert.deepEqual(loadWebOptions(), { tab:true, badge:true, away:true, closed:true, silent:false });
  data.set(webOptionsKey, JSON.stringify({ away:false, silent:true }));
  assert.deepEqual(loadWebOptions(), { tab:true, badge:true, away:false, closed:true, silent:true });
  data.set(webOptionsKey, JSON.stringify({ closed:false, away:false }));
  assert.equal(loadWebOptions().closed, false);
  assert.equal(loadWebOptions().away, false);
});

const sender = { peer:"pc", slot:"" };
const plan = { fleet:"home", senders:[sender], only:"" };
const base = { enabled:true, permission:"granted", chat:true, closed:true, supported:true, fleet:"home",
  online:["pc"], push:{ plan, busy:false, error:"" } };
const status = options => notificationStatus({ ...base, ...options });

test("only confirmed, currently online senders in the active fleet produce green", () => {
  assert.equal(status({}).severity, "ready");
  assert.match(status({}).detail, /1 paired PC online/);
  assert.match(status({ online:["other"] }).detail, /offline/);
  for (const options of [{ chat:false },{ closed:false },{ supported:false },{ fleet:null },{ fleet:"other" },
    { online:[] },{ push:{} },{ push:{plan:{...plan,senders:[]}} },{ push:{plan,error:"Error"} },
    { push:{plan:{...plan,removing:true}} }]) assert.equal(status(options).severity, "partial");
  assert.equal(status({ push:{plan,busy:true} }).severity, "unknown");
});

test("a manager offer alone does not confirm the bridge",()=>{
  const key="relay:host:manager:bridge";
  const push={providers:[{key,name:"Manager"}],plan:{...plan,only:key,senders:[{peer:key}]}};
  assert.equal(status({push}).severity,"partial");
  assert.equal(status({push:{...push,confirmedManager:key}}).severity,"ready");
  assert.equal(status({push:{...push,confirmedManager:key,providers:[]}}).severity,"partial");
  assert.equal(status({online:[],push:{...push,providers:[],direct:[key]}}).severity,"ready");
  assert.equal(status({online:[],push:{...push,plan:{...push.plan,only:""},providers:[],direct:[key]}}).severity,"ready");
});

test("permission and installation lead to the appropriate next action", () => {
  assert.equal(status({enabled:false}).action, "Enable notifications");
  assert.equal(status({permission:"default"}).action, "Enable notifications");
  assert.equal(status({permission:"install"}).action, "Add to Home Screen");
  assert.match(status({permission:"denied"}).detail, /Blocked/);
  assert.equal(status({permission:"unsupported"}).severity, "off");
});


import { closeChatPush } from "./browser-notifications.ts";
test("clearing chat push respects sender scopes, support and newer notifications",async t=>{
  const closed=[];
  const root="https://example.org/app/";
  const original=Object.getOwnPropertyDescriptor(globalThis,"navigator");
  const registration=scope=>({scope,getNotifications:async()=>[
    {tag:"ams-chat",data:{chat:true,at:10},close:()=>closed.push(scope)},
    {tag:"ams-chat",data:{chat:true,at:11},close:()=>closed.push("new")},
    {tag:"ams-42",data:{id:42},close:()=>closed.push("support")},
  ]});
  globalThis.location={href:root};
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{serviceWorker:{
    getRegistrations:async()=>[root,root+"push/a/",root+"push/b/","https://example.org/"].map(registration)
  }}});
  t.after(()=>{
    delete globalThis.location;
    if(original)Object.defineProperty(globalThis,"navigator",original);
    else delete globalThis.navigator;
  });
  await closeChatPush(10);
  assert.deepEqual(closed,[root,root+"push/a/",root+"push/b/"]);
});
