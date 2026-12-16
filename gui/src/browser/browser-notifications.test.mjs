import assert from "node:assert/strict";
import test from "node:test";
import { loadWebOptions, notificationStatus, webOptionsKey } from "./browser-notifications.ts";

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
