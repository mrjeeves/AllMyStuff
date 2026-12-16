import assert from "node:assert/strict";
import test from "node:test";
import { FleetPush, initialPushState } from "./fleet-push.ts";

const key="ams.webpush.v1";
const channel="allmystuff/chat/v2";
function fixture(saved) {
  const db=new Map();
  if (saved) db.set(key,JSON.stringify(saved));
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    getItem:k=>db.get(k), setItem:(k,v)=>db.set(k,v), removeItem:k=>db.delete(k)
  }});
  const state=initialPushState(), active=new Map(), sent=[], removed=[];
  let permission=true;
  const worker=async slot=>({
    pushManager:{
      getSubscription:async()=>active.get(slot),
      subscribe:async options=>{
        assert.ok(options.userVisibleOnly);
        const sub={endpoint:"https://example.invalid/"+slot,unsubscribe:async()=>active.delete(slot)};
        active.set(slot,sub);
        return sub;
      }
    },
    unregister:async()=>{removed.push(slot);return true}
  });
  const push=new FleetPush(state,worker,()=>permission);
  const send=(peer,name,msg)=>{
    sent.push([peer,msg.action]);
    if (peer==="old") return false;
    queueMicrotask(()=>push.receive(peer,name,{type:"push",request:msg.request,
      action:msg.action==="prepare"?"key":peer==="broken"?"error":"enabled",value:"A".repeat(87)}));
    return true;
  };
  const connect=(online, members=online, fn=send, fleet="home")=>
    push.connect({network_id:fleet,members:members.map(device=>({device}))},online,channel,fn);
  const settle=async()=>{await push.queue; await push.queue};
  return {push,state,db,active,removed,sent,send,connect,settle,revoke:()=>{permission=false}};
}

test("automatic pairs only after consent and uses independent subscriptions for current and future siblings",async()=>{
  const {push,state,db,active,removed,sent,connect,settle}=fixture();
  connect(["one","outsider"],["one","two"]);
  push.ready("one");
  await settle();
  assert.deepEqual(sent,[]);
  await push.enable();
  connect(["two","outsider"],["one","two"]);
  await settle();
  assert.deepEqual(state.plan.senders.map(s=>s.peer),["one","two"]);
  assert.equal(active.size,2);
  assert.ok(!db.get(key).includes("https:"));
  connect(["one","two"],["one","two"]);
  await settle();
  assert.deepEqual(sent,[["one","prepare"],["one","subscribe"],["two","prepare"],["two","subscribe"]]);
  connect([],["one","two"]);
  await push.remove();
  assert.equal(removed.length,2);
  assert.equal(active.size,0);
  assert.equal(db.has(key),false);
});

test("one PC can be pinned or replaced without losing working delivery on a failed switch",async()=>{
  const {push,state,connect,active}=fixture();
  connect(["one","two","broken"]);
  await push.enable("one");
  await push.enable("broken");
  assert.equal(state.plan.only,"one");
  assert.equal(active.size,1);
  assert.ok(state.error);
  await push.enable("two");
  assert.equal(state.plan.only,"two");
  assert.deepEqual(state.plan.senders.map(s=>s.peer),["two"]);
  await push.enable();
  assert.equal(state.plan.only,"");
  assert.equal(active.size,2);
});

test("preserve the previously selected computer and the original app worker",async()=>{
  const {push,state,connect,active,removed,sent,settle}=fixture({fleet:"home",peer:"one"});
  active.set("",{unsubscribe:async()=>active.delete("")});
  connect(["one","two"]);
  await settle();
  assert.deepEqual(sent,[]);
  assert.equal(state.plan.only,"one");
  await push.remove();
  assert.equal(active.size,0);
  assert.deepEqual(removed,[]);
});

test("lost membership and lost permission both revoke even if a sender is away",async()=>{
  const {push,state,connect,active,settle,revoke}=fixture();
  connect(["one","two"]);
  await push.enable();
  connect([],["two"]);
  await settle();
  assert.deepEqual(state.plan.senders.map(s=>s.peer),["two"]);
  assert.equal(active.size,1);
  revoke();
  await push.checkSubscription();
  assert.equal(active.size,0);
  assert.equal(state.plan,undefined);
});

test("a missing subscription is repaired, an offline sibling is retained, and consent never follows a different fleet",async()=>{
  const {push,state,connect,active,settle}=fixture();
  connect(["one","two"]);
  await push.enable();
  const [first,second]=state.plan.senders;
  active.delete(first.slot);
  connect(["one"],["one","two"]);
  await push.checkSubscription();
  await settle();
  assert.equal(active.size,2);
  assert.ok(active.has(second.slot));
  connect(["three"],["three"],undefined,"other");
  await settle();
  assert.equal(active.size,0);
  assert.equal(state.plan,undefined);
});

test("an unready route pairs on the signed Chat handshake without background polling",async()=>{
  const {push,connect,active,settle,send}=fixture();
  connect(["one"],["one"],()=>false);
  await push.enable();
  assert.equal(active.size,0);
  connect(["one"],["one"],send);
  push.ready("one");
  await settle();
  assert.equal(active.size,1);
});

test("a wrong sender cannot complete a pending request and cancellation rejects late replies",async()=>{
  const {push,state,connect,active}=fixture();
  const {promise,resolve}=Promise.withResolvers();
  connect(["one"],["one"],(id,name,msg)=>{resolve(msg);return true});
  const enrolling=push.enable();
  const request=(await promise).request;
  const reply={type:"push",request,action:"key",value:"A".repeat(87)};
  push.receive("other",channel,reply);
  push.receive("one","wrong",reply);
  assert.equal(push.pending.size,1);
  const disabled=push.remove();
  push.receive("one",channel,reply);
  await Promise.all([enrolling,disabled]);
  assert.equal(active.size,0);
  assert.equal(state.plan,undefined);
});

test("failed revocation never authorizes pairing new senders",async()=>{
  const {push,state,connect,active,settle,sent}=fixture();
  connect(["one"]);
  await push.enable();
  const sub=active.values().next().value;
  const revoke=sub.unsubscribe;
  sub.unsubscribe=async()=>false;
  await push.remove();
  assert.ok(state.plan.removing);
  connect(["one","two"]);
  await settle();
  assert.ok(sent.every(([id])=>id==="one"));
  sub.unsubscribe=revoke;
  await push.remove();
  assert.equal(active.size,0);
  assert.equal(state.plan,undefined);
});

test("the initial introduction can race pairing, so resend the same request once",async()=>{
  const {push,connect,active,send}=fixture();
  const prepares=[];
  connect(["one"],["one"],(peer,name,msg)=>{
    if (msg.action==="prepare") {
      prepares.push(msg.request);
      if (prepares.length===1) return true;
    }
    return send(peer,name,msg);
  });
  await push.enable();
  assert.equal(prepares.length,2);
  assert.equal(prepares[0],prepares[1]);
  assert.equal(active.size,1);
});

test("default activation is idempotent and preserves the chosen sender after a toggle", async()=>{
  const {push,state,connect,active,sent,settle}=fixture();
  await push.ensure();
  assert.equal(state.plan,undefined);
  connect(["one","two"]);
  await Promise.all([push.ensure(), push.ensure()]);
  assert.equal(active.size,2);
  assert.equal(sent.length,4);
  await push.enable("one");
  await push.remove();
  await push.ensure();
  assert.equal(state.plan.only,"one");
  assert.deepEqual(state.plan.senders.map(s=>s.peer),["one"]);
  connect(["two"]);
  await settle();
  await push.ensure();
  assert.equal(state.plan,undefined);
  assert.equal(active.size,0);
});

test("automatic setup never grants a replacement fleet or bypasses opt-out", async()=>{
  const {push,state,connect,active,settle,revoke}=fixture();
  connect(["one"]);
  await push.ensure();
  connect(["other"],["other"],undefined,"elsewhere");
  await settle();
  await push.ensure();
  assert.equal(state.plan,undefined);
  assert.equal(active.size,0);
  connect(["one"]);
  revoke();
  await push.ensure();
  assert.equal(state.plan,undefined);
});
