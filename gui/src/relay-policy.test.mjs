import {test} from "node:test";
import assert from "node:assert/strict";
import {publicRelays,rememberRelay,standby} from "./relay-policy.ts";

const primary=["wss://myownmesh.com"];
test("public fallback follows the venue, opt-out and exclusions",()=>{
  assert.deepEqual(publicRelays(["wss://private.example"]),[]);
  assert.deepEqual(publicRelays([...primary,"wss://private.example"]),[]);
  assert.deepEqual(publicRelays(["wss://myownmesh.com/custom"]),[]);
  assert.deepEqual(publicRelays(primary,false),[]);
  assert.equal(publicRelays(primary)[0],"wss://nos.lol/");
  assert.ok(!publicRelays(primary,undefined,["NOS.LOL"]).includes("wss://nos.lol/"));
});
test("a last good public relay is only a preference within the permitted pool",t=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  let value;
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    getItem:()=>value,setItem:(_,v)=>{value=v;}
  }});
  t.after(()=>{
    if(previous)Object.defineProperty(globalThis,"localStorage",previous);
    else delete globalThis.localStorage;
  });
  const last=publicRelays(primary).at(-1);
  rememberRelay(last);
  assert.equal(publicRelays(primary)[0],last);
  assert.deepEqual(publicRelays(primary,false),[]);
  assert.ok(!publicRelays(primary,true,[new URL(last).hostname]).includes(last));
  value=JSON.stringify({url:"wss://other.example",at:Date.now()});
  assert.equal(publicRelays(primary)[0],"wss://nos.lol/");
});
test("recovery retires alternates and subsequent loss can redial",async()=>{
  const wait=()=>new Promise(resolve=>setTimeout(resolve,35));
  let active=0;
  const group=standby(["one","two"],()=>{active++;return ()=>active--;},1);
  group.available("primary");
  await wait();
  assert.equal(active,0);
  group.lost("primary");
  await wait();
  assert.equal(active,1);
  group.available("primary");
  assert.equal(active,0);
  group.lost("primary");
  group.stop();
  await wait();
  assert.equal(active,0);
});
