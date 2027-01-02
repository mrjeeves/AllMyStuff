import assert from "node:assert/strict";
import { test } from "node:test";
import { agentAccess, eligiblePins, liveCommand, liveHost, saveAgentAccess } from "./app-session.ts";
import { agentScope, mediaScope } from "./app-media.ts";

function preferences(t) {
  const values = new Map();
  globalThis.localStorage = {getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
  globalThis.window = new EventTarget();
  t.after(()=>{delete globalThis.localStorage;delete globalThis.window;});
  return values;
}

test("general unlock offers configured PINs and restricted prompts never fall back", () => {
  assert.deepEqual(eligiblePins("any", true, ["manager"]), ["fleet", "manager"]);
  assert.deepEqual(eligiblePins("any", false, ["owner"]), ["owner"]);
  assert.deepEqual(eligiblePins("any", false, []), []);
  assert.deepEqual(eligiblePins("owner", true, ["manager"]), []);
  assert.deepEqual(eligiblePins("manager", true, ["owner"]), []);
  assert.deepEqual(eligiblePins("manager", true, ["manager"]), ["manager"]);
  assert.deepEqual(eligiblePins("fleet", false, ["owner"]), []);
  assert.deepEqual(eligiblePins("unknown", true, ["manager"]), []);
});

test("approval binds one agent session and revocation drops in-flight replies", async t => {
  preferences(t);
  const scope = crypto.randomUUID();
  const calls = [];
  let available = true;
  let state;
  let sent;
  const delivery = new Promise(resolve => { sent = resolve; });
  const host = liveHost(scope, "key", ["score"], () => available,
    call => { calls.push(call); sent(call); }, next => { state = next; });
  t.after(() => host.close());
  const run = (action, session) => liveCommand(scope, {action, session}, () => true);
  const {session} = await run("connect");
  assert.equal(state, "pending");
  assert.deepEqual(await run("status"), {state:"pending", actions:["score"], permission:"unset"});
  await assert.rejects(run("score", session), /approval/);
  await assert.rejects(run("connect"), /already/);
  host.decide(true);
  await assert.rejects(run("score", "stale"), /expired/);
  await assert.rejects(run("settings", session), /offered/);
  available = false;
  await assert.rejects(run("score", session), /unlock/);
  assert.deepEqual(calls, []);
  available = true;
  const request = assert.rejects(run("score", session), /stopped/);
  const {id} = await delivery;
  await assert.rejects(run("score", session), /finish/);
  host.stop();
  host.answer(id, "42");
  await request;
  assert.equal(state, "off");
  const second = await run("connect");
  assert.notEqual(second.session, session);
  assert.equal(second.state,"active");
  await assert.rejects(run("score", session), /expired/);
  await run("stop", second.session);
  assert.equal(state, "off");
  assert.equal(calls.length, 1);
});

test("remember grants across host restarts, never session tokens or extra actions",async t=>{
  const saved = preferences(t);
  const scope = crypto.randomUUID();
  const run = (action,session)=>liveCommand(scope,{action,session},()=>true);
  const open = actions=>liveHost(scope,"key",actions,()=>true,()=>assert.fail("unexpected action"),()=>{});
  let host = open(["score","view"]);
  t.after(()=>host.close());
  const first = await run("connect");
  host.decide(true);
  host.close();
  assert.deepEqual([...saved.values()],['["score","view"]']);
  host = open(["view","score"]);
  const next = await run("connect");
  assert.equal(next.state,"active");
  assert.notEqual(first.session,next.session);
  await assert.rejects(run("score",first.session),/expired/);
  host.close();
  host = open(["view","score","delete"]);
  assert.equal((await run("connect")).state,"pending");
  host.decide(false);
  host.close();
  host = open(["view"]);
  await assert.rejects(run("connect"),/denied/);
  saveAgentAccess("key",{mode:"unset"});
  assert.equal((await run("connect")).state,"pending");
  host.stop();
  assert.equal(agentAccess("key").mode,"unset");
});

test("revoking in Settings invalidates an in-flight reply and Ask never saves a decision",async t=>{
  const saved = preferences(t);
  const scope = crypto.randomUUID();
  const run = (action,session)=>liveCommand(scope,{action,session},()=>true);
  let sent;
  const delivered = new Promise(resolve=>sent=resolve);
  const host = liveHost(scope,"key",["view"],()=>true,sent,()=>{});
  t.after(()=>host.close());
  const {session} = await run("connect");
  host.decide(true);
  const waiting = assert.rejects(run("view",session),/stopped/);
  const {id} = await delivered;
  // Simulate another window writing before the storage event arrives.
  saved.delete("key");
  host.answer(id,"42");
  await waiting;
  await assert.rejects(run("view",session),/expired/);
  saveAgentAccess("key",{mode:"ask"});
  for(const allow of [true,false,true]){
    assert.equal((await run("connect")).state,"pending");
    host.decide(allow);
    assert.equal((await run("status")).state,allow?"active":"off");
    assert.equal(agentAccess("key").mode,"ask");
    host.stop();
  }
  saveAgentAccess("key",{mode:"unset"});
  assert.equal((await run("connect")).state,"pending");
  host.decide(true);
  saved.set("key","deny");
  window.dispatchEvent(new Event("storage"));
  assert.equal((await run("status")).state,"off");
});

test("agent decisions are isolated from media, other devices, fleets, installs and publishers",t=>{
  preferences(t);
  const app = {app:{id:"test.app",page:{html:"one"}},instance:"a",source:"copy"};
  const pin = {url:"https://example.org",id:"apps",key:"key"};
  const key = agentScope(app,"fleet","pc",pin);
  saveAgentAccess(key,{mode:"allow",actions:["score"]});
  for(const other of [agentScope(app,"fleet","phone",pin),agentScope(app,"other","pc",pin),
    agentScope({...app,instance:"b"},"fleet","pc",pin),agentScope(app,"fleet","pc",{...pin,key:"other"}),
    agentScope(app,"fleet","pc"),mediaScope(app,"fleet","pc",pin)])
    assert.equal(agentAccess(other).mode,"unset");
});

test("live discovery projects only bounded schemas for registered names without calling the app",async t=>{
  preferences(t);
  const scope=crypto.randomUUID();
  const score={description:"Add points",mutates:true,private:"omit",inputSchema:{
    type:"object",properties:{by:{type:"integer",enum:[1,2],private:"omit"}},required:["by"]
  }};
  const host=liveHost(scope,"key",["score","view"],()=>true,
    ()=>assert.fail("discovery must not run app code"),()=>{},{
      score, hidden:score,view:{...score,description:"x".repeat(201)}
    });
  t.after(()=>host.close());
  const status=await liveCommand(scope,{},()=>true);
  assert.equal(status.state,"off");
  assert.deepEqual(status.actions,["score","view"]);
  assert.deepEqual(status.tools,[{name:"score",description:"Add points",mutates:true,inputSchema:{
    type:"object",properties:{by:{type:"integer",enum:[1,2]}},required:["by"],additionalProperties:false
  }}]);
  await assert.rejects(liveCommand(scope,{action:"score"},()=>true),/session/);
});

test("a failed save cannot grant access",async t=>{
  const saved=preferences(t);
  const scope=crypto.randomUUID();
  saved.set("key","invalid");
  const host=liveHost(scope,"key",["score"],()=>true,()=>assert.fail(),()=>{});
  t.after(()=>host.close());
  const run=(action,session)=>liveCommand(scope,{action,session},()=>true);
  const first=await run("connect");
  assert.equal(first.state,"pending");
  localStorage.setItem=()=>{throw Error("disk full");};
  assert.throws(()=>host.decide(true),/disk full/);
  await assert.rejects(run("score",first.session),/approval/);
});
