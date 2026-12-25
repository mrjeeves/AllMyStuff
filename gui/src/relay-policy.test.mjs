import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {test} from "node:test";
import assert from "node:assert/strict";
import {venueKey,defaultPublicFallback,publicRelays,rememberRelay,standby} from "./relay-policy.ts";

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

test("a Venue identifies the signaling surface and endpoint", () => {
  assert.equal(venueKey("nostr","wss://EXAMPLE.org:443"), venueKey("nostr","wss://example.org/"));
  assert.notEqual(venueKey("nostr","wss://example.org/a"), venueKey("nostr","wss://example.org/b"));
  assert.notEqual(venueKey("nostr","wss://example.org"), venueKey("local","wss://example.org"));
  assert.equal(defaultPublicFallback(primary),true);
  assert.equal(defaultPublicFallback(["wss://custom.example"]),false);
  assert.equal(defaultPublicFallback([...primary,"wss://custom.example"]),false);
  assert.equal(publicRelays(primary,true,[],false)[0],"wss://nos.lol/");
  assert.ok(!publicRelays(primary,true,["nos.lol"],false).includes("wss://nos.lol/"));
});

// Temporary source pin for the release gap. The protocol crate still
// resolves to the same release across desktop, browser and mobile.
test("browser recovery is the exact MoM #158 policy until the next release pin", async () => {
  const source = new URL("../../crates/allmystuff-browser-core/src/mesh/recovery.rs", import.meta.url);
  const content = (await readFile(source, "utf8")).replace(/\r\n/g, "\n");
  assert.equal(createHash("sha256").update(content).digest("hex"),
    "c9a19d2038fd044bb7b8156dec8fa44dc19bba3e322a9cf70897553c127d9ce3");
});
