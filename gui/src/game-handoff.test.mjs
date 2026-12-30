import test from "node:test";
import assert from "node:assert/strict";
import {setTimeout as wait} from "node:timers/promises";
import {gameHandoff} from "./game-handoff.ts";

function pair(t,overrides={}) {
  const order=[], wire=[], peers={};
  function host(name,other) {
    return gameHandoff({
      scope:"same-installation",
      peers:()=>[other],
      available:()=>name==="pc",
      multiplayer:()=>false,
      status:()=>{},
      send:async(device,data)=>{
        const p=JSON.parse(data);
        wire.push({name,device,...p});
        if(!overrides.drop?.(p))queueMicrotask(()=>peers[device].handle(name,data));
        return true;
      },
      save:async()=>{order.push("save");return {save:"a".repeat(64)};},
      stage:async()=>{order.push("stage");},
      authorize:async()=>{order.push("authorize");},
      release:()=>order.push("release"),
      activate:()=>order.push("activate"),
      finish:()=>order.push("finish"),
      rollback:out=>order.push(out?"resume":"stop"),
      ...overrides[name]
    });
  }
  peers.pc=host("pc","phone");
  peers.phone=host("phone","pc");
  t.after(()=>{peers.pc.close();peers.phone.close();});
  return {...peers,wire,order};
}

test("only a fresh probe from the same installation and own peer can request a move",async t=>{
  const {pc,phone,order,wire}=pair(t);
  const request={scope:"same-installation",op:"find",id:crypto.randomUUID()};
  await pc.handle("outsider",JSON.stringify(request));
  await pc.handle("phone",JSON.stringify({...request,scope:"other-installation"}));
  await pc.handle("phone","{");
  assert.equal(wire.length,0);
  const [offer]=await phone.find();
  assert.equal(offer.device,"pc");
  assert.deepEqual(order,[]);
  phone.take({...offer});
  await pc.handle("phone",JSON.stringify({...request,op:"take",source:offer.source}));
  await pc.handle("phone",JSON.stringify({...request,op:"take",id:offer.id,source:crypto.randomUUID()}));
  assert.deepEqual(order,[]);
});

test("a silent fleet costs at most 3 s for games or 650 ms for ordinary pages",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  for (const [extended,ms,attempts] of [[true,3000,6],[false,650,2]]) {
    const {phone,wire}=pair(t,{drop:()=>true});
    let result;
    phone.find(extended).then(found=>result=found);
    for(let elapsed=0;elapsed<ms;elapsed+=25){
      assert.equal(result,undefined);
      t.mock.timers.tick(25);
      await Promise.resolve();
      await Promise.resolve();
    }
    assert.deepEqual(result,[]);
    assert.equal(wire.length,attempts);
    assert.equal(new Set(wire.map(p=>p.id)).size,1);
  }
});

test("a cold roster and missed early messages recover during the same launch",async t=>{
  let visible=false, misses=0;
  const {phone,wire}=pair(t,{
    phone:{peers:()=>visible?["pc"]:[]},
    drop:p=>p.op==="find" && ++misses<=2
  });
  const pending=phone.find();
  assert.equal(wire.length,0);
  visible=true;
  const [offer]=await pending;
  assert.equal(offer.device,"pc");
  assert.equal(misses,3);
  assert.ok(wire.every(p=>p.id===offer.id));
});

test("opening locally, closing and superseding a search invalidate late offers",async t=>{
  for(const action of ["skip","close","retry"]){
    const {phone,wire,order}=pair(t,{drop:p=>p.op==="offer"});
    const first=phone.find();
    await wait(0);
    const late=wire.find(p=>p.op==="offer");
    assert.ok(late);
    let second;
    if(action==="close")phone.close();
    else if(action==="skip")phone.stopFinding();
    else second=phone.find();
    await phone.handle("pc",JSON.stringify(late));
    assert.deepEqual(await first,[]);
    if(second){
      assert.notEqual(wire.at(-1).id,late.id);
      phone.stopFinding();
      assert.deepEqual(await second,[]);
    }
    assert.deepEqual(order,[]);
  }
});

test("revoked fleet membership invalidates an offer before saving",async t=>{
  let visible=true;
  const {phone,order}=pair(t,{phone:{peers:()=>visible?["pc"]:[]}});
  const [offer]=await phone.find();
  visible=false;
  phone.take(offer);
  assert.deepEqual(order,["stop"]);
});

test("saved progress is verified before release and a dropped receipt never opens the game twice",async t=>{
  let lost=false;
  const {pc,phone,order,wire}=pair(t,{drop:p=>p.op==="done" && !lost && (lost=true)});
  const [offer]=await phone.find();
  phone.take(offer);
  await wait(20);
  assert.deepEqual(order,["save","stage","authorize","release","activate"]);
  await wait(1100);
  assert.deepEqual(order,["save","stage","authorize","release","activate","finish"]);
  await pc.handle("phone",JSON.stringify(wire.find(p=>p.op==="take")));
  assert.equal(order.length,6);
});

test("a failed checkpoint or unconfirmed room keeps the current game",async t=>{
  for(const method of ["save","authorize"]){
    const {phone,order}=pair(t,{pc:{[method]:async()=>{throw Error("Failed");}}});
    phone.take((await phone.find())[0]);
    await wait(10);
    assert.deepEqual(order.slice(-2),["resume","stop"]);
    assert.ok(!order.includes("release") && !order.includes("activate"));
  }
});

test("a cancelled or mismatched save cannot release a running game",async t=>{
  for(const cancelled of [true,false]){
    let finish;
    const {phone,order}=pair(t,{phone:{stage:async()=>{
      if(!cancelled)throw Error("Divergent saves");
      await new Promise(resolve=>finish=resolve);
    }}});
    phone.take((await phone.find())[0]);
    await wait(10);
    phone.cancel();
    finish?.();
    await wait(10);
    assert.deepEqual(order,["save","stop","resume"]);
  }
});
