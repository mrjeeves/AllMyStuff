import assert from "node:assert/strict";
import test from "node:test";
import { FleetPush, initialPushState, waitForPush } from "./fleet-push.ts";

const key="ams.webpush.v1";
const channel="allmystuff/chat/v2";
function fixture(saved, wrap=worker=>worker, security=false) {
  const db=new Map();
  if (saved) db.set(key,JSON.stringify(saved));
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    getItem:k=>db.get(k), setItem:(k,v)=>db.set(k,v), removeItem:k=>db.delete(k)
  }});
  const state=initialPushState(security?"ams.security-push.v1":key), active=new Map(), sent=[], removed=[];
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
  const push=new FleetPush(state,wrap(worker),()=>permission,security);
  const send=(peer,name,msg)=>{
    sent.push([peer,msg.action]);
    if (peer==="old") return false;
    queueMicrotask(()=>push.receive(peer,name,{type:"push",request:msg.request,
      action:msg.action.endsWith("prepare")?"key":peer==="broken"?"error":"enabled",value:"A".repeat(87)}));
    return true;
  };
  const connect=(online, members=online, fn=send, fleet="home")=>
    push.connect({network_id:fleet,members:members.map(device=>({device}))},online,channel,fn);
  const settle=async()=>{await push.queue; await push.queue};
  return {push,state,db,active,removed,sent,send,connect,settle,revoke:()=>{permission=false}};
}

test("security push requires an explicit home computer, and leaves Chat consent alone",async()=>{
  const {push,state,db,sent,connect,settle,active}=fixture(undefined,undefined,true);
  const host="a".repeat(52);
  connect([host]);
  push.ready(host);
  await push.ensure();
  await settle();
  assert.equal(state.plan,undefined);
  assert.deepEqual(sent,[]);
  assert.throws(()=>push.enable("relay:"+host+":"+"b".repeat(52)+":ams-mgr-"+"c".repeat(32)));
  await push.enable(host);
  assert.equal(state.plan.only,host);
  assert.deepEqual(sent.map(s=>s[1]),["security_prepare","security_subscribe"]);
  assert.equal(db.has(key),false);
  assert.equal(active.size,1);
  await push.remove();
  assert.equal(active.size,0);
  assert.equal(sent.at(-1)[1],"security_unsubscribe");
});

test("automatic includes managers, keeps the home PC and permits pickup with notifications off",async()=>{
  const {push,state,active,settle}=fixture();
  const host="a".repeat(52),manager="b".repeat(52),bridge="ams-mgr-"+"c".repeat(32);
  const key=["relay",host,manager,bridge].join(":");
  const fleet={network_id:"home",members:[{device:host,role:"owner"}]};
  let providers=[{peer:manager,bridge,name:"Helper"}];
  const calls=[];
  function send(peer,name,msg) {
    assert.equal(peer,host);
    calls.push(msg);
    const reply={...msg,action:msg.action==="providers"?"providers":msg.action==="prepare"?"key":"enabled",
      value:msg.action==="providers"?JSON.stringify(providers):"A".repeat(87)};
    queueMicrotask(()=>{
      push.receive(manager,name,{...reply,action:"error"});
      push.receive(peer,name,reply);
    });
    return true;
  }
  push.connect(fleet,[host,manager],channel,send);
  await push.discover(manager);
  assert.equal(calls.length,0);
  await push.discover(host);
  assert.deepEqual(state.providers,[{key,name:"Helper"}]);
  assert.equal(active.size,0);
  assert.deepEqual(push.mailboxes(manager),[{manager,host,bridge}]);
  await push.enable();
  assert.deepEqual(new Set(state.plan.senders.map(s=>s.peer)),new Set([host,key]));
  assert.equal(active.size,2);
  await push.enable(key);
  assert.equal(state.confirmedManager,key);
  assert.deepEqual(state.plan.senders.map(s=>s.peer),[key]);
  assert.equal(active.size,1);
  assert.ok(calls.some(m=>m.action==="subscribe" && m.manager===manager && m.bridge===bridge));
  assert.deepEqual(push.mailboxes(host),[]);
  push.connect(fleet,[],channel,send);
  await settle();
  assert.equal(state.confirmedManager,"");
  assert.deepEqual(push.mailboxes(manager),[{manager,host,bridge}]);
  push.connect(fleet,[host],channel,send);
  await push.discover(host);
  await settle();
  assert.equal(state.confirmedManager,key);
  assert.equal(calls.filter(m=>m.action==="subscribe" && m.manager===manager).length,2);
  await push.remove();
  assert.equal(active.size,0);
  assert.deepEqual(push.mailboxes(manager),[{manager,host,bridge}]);
  providers=[];
  push.connect(fleet,[host],channel,send);
  await push.discover(host);
  await settle();
  assert.deepEqual(push.mailboxes(manager),[]);
  assert.equal(active.size,0);
  assert.equal(state.plan,undefined);
});

test("automatic adds two late managers, revokes one and keeps the other across a cold relaunch",async()=>{
  const {push,state,active,settle,db}=fixture();
  const host="a".repeat(52),one="b".repeat(52),two="c".repeat(52);
  const bridge="ams-mgr-"+"d".repeat(32);
  const fleet={network_id:"home",members:[{device:host,role:"owner"}]};
  let rows=[{peer:one,bridge,name:"One"},{peer:two,bridge:"ams-mgr-"+"e".repeat(32),name:"Two"}];
  const send=(peer,name,msg)=>{
    queueMicrotask(()=>push.receive(peer,name,{...msg,
      action:msg.action==="providers"?"providers":msg.action==="prepare"?"key":"enabled",
      value:msg.action==="providers"?JSON.stringify(rows):"A".repeat(87)}));
    return true;
  };
  push.connect(fleet,[host],channel,send);
  await push.enable();
  assert.equal(active.size,1);
  await push.discover(host);
  await settle();
  assert.equal(active.size,3);
  assert.equal(push.mailboxes().length,2);
  rows=rows.slice(1);
  await push.discover(host);
  await settle();
  assert.equal(active.size,2);
  assert.deepEqual(push.mailboxes(one),[]);
  assert.ok(state.plan.senders.some(s=>s.peer===host));
  await push.enable(host);
  assert.equal(active.size,1);
  assert.equal(push.mailboxes(two).length,1);
  assert.ok(db.has("ams.chat.relays.v1"));
  const reopened=new FleetPush(initialPushState(),async()=>undefined,()=>false);
  reopened.connect(fleet,[],channel,send);
  assert.equal(reopened.mailboxes(two).length,1);
  reopened.connect({network_id:"other",members:fleet.members},[],channel,send);
  assert.deepEqual(reopened.mailboxes(),[]);
});

test("skipping a prompt or timing out ignores a late permission grant",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const permission=Promise.withResolvers();
  const controller=new AbortController();
  const skipped=waitForPush(permission.promise,"timeout",{signal:controller.signal});
  controller.abort();
  await assert.rejects(skipped,{name:"AbortError"});
  const timeout=waitForPush(permission.promise,"timeout",{ms:30_000});
  t.mock.timers.tick(30_000);
  await assert.rejects(timeout,/timeout/);
  permission.resolve("granted");
  assert.equal(await waitForPush(permission.promise,"timeout"),"granted");
});

for (const stage of ["worker","subscription"]) {
  test("a stalled "+stage+" releases setup, and late completion cannot replace the retry",async t=>{
    t.mock.timers.enable({apis:["setTimeout"]});
    const entered=Promise.withResolvers(), resume=Promise.withResolvers();
    let stalled;
    const {push,state,active,removed,sent,connect}=fixture(null,worker=>async slot=>{
      const reg=await worker(slot);
      if (stalled) return reg;
      stalled=slot;
      const wait=async()=>{entered.resolve(); await resume.promise};
      if (stage==="worker") await wait();
      else {
        const subscribe=reg.pushManager.subscribe;
        reg.pushManager.subscribe=async options=>{await wait();return subscribe(options)};
      }
      return reg;
    });
    connect(["one"]);
    const setup=push.enable();
    await entered.promise;
    assert.equal(state.busy,true);
    t.mock.timers.tick(15_000);
    if (stage==="subscription") {
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(state.busy,true);
      t.mock.timers.tick(30_000);
    }
    await setup;
    assert.equal(state.busy,false);
    assert.match(state.error,/try again/i);
    assert.deepEqual(state.plan.senders,[]);
    await push.enable();
    const current=state.plan.senders[0].slot;
    assert.notEqual(current,stalled);
    resume.resolve();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(removed,[stalled]);
    assert.deepEqual([...active.keys()],[current]);
    assert.deepEqual(sent,[["one","prepare"],["one","prepare"],["one","subscribe"]]);
    assert.equal(state.error,"");
  });
}

test("the signed PC can repair a lost sender key even if the browser still has a subscription",async()=>{
  const slot=crypto.randomUUID();
  const saved={fleet:"home",only:"one",senders:[{peer:"one",slot}]};
  const {state,push,active,removed,connect,settle,sent}=fixture(saved);
  active.set(slot,{options:{applicationServerKey:new Uint8Array(65).fill(1).buffer},
    unsubscribe:async()=>active.delete(slot)});
  connect(["one","other"]);
  await settle();
  assert.deepEqual(sent,[]);
  push.ready("one");
  await settle();
  const next=state.plan.senders[0];
  assert.notEqual(next.slot,slot);
  assert.equal(next.peer,"one");
  assert.equal(state.plan.only,"one");
  assert.deepEqual([...active.keys()],[next.slot]);
  assert.deepEqual(removed,[slot]);
  push.ready("one");
  await settle();
  assert.deepEqual(sent,[["one","prepare"],["one","subscribe"]]);
});

test("one signing key check per connection keeps a matching subscription unchanged",async()=>{
  const slot=crypto.randomUUID();
  const saved={fleet:"home",only:"",senders:[{peer:"one",slot}]};
  const {state,push,active,removed,connect,settle,sent}=fixture(saved);
  active.set(slot,{options:{applicationServerKey:new Uint8Array(65).buffer}});
  connect(["one"]);
  push.ready("one");
  await settle();
  push.ready("one");
  await settle();
  assert.deepEqual(state.plan,saved);
  assert.deepEqual(removed,[]);
  assert.deepEqual(sent,[["one","prepare"]]);
});

test("a suspended tab cannot hold a new sender request indefinitely",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const locked=Promise.withResolvers();
  const original=Object.getOwnPropertyDescriptor(navigator,"locks");
  t.after(()=>{if (original) Object.defineProperty(navigator,"locks",original); else delete navigator.locks});
  let held=true;
  Object.defineProperty(navigator,"locks",{configurable:true,value:{
    request:async(name,{signal},change)=>{
      assert.equal(name,key);
      if (!held) return change();
      locked.resolve();
      return new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason)));
    }
  }});
  const {push,state,connect,sent}=fixture();
  connect(["one"]);
  const setup=push.enable();
  await locked.promise;
  t.mock.timers.tick(10_000);
  await setup;
  assert.equal(state.busy,false);
  assert.match(state.error,/another tab/i);
  assert.deepEqual(sent,[]);
  held=false;
  await push.enable();
  assert.equal(state.plan.senders.length,1);
});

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
