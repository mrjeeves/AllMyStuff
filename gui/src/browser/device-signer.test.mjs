import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { useIdentityStore as transaction } from "./identity-store.mjs";
import { protectIdentity } from "./device-signer.mjs";
import { openFleet, sealFleet } from "./credential-vault.ts";
import { loadBrowserMeshHistory, saveBrowserMeshSelection, forgetBrowserMesh } from "./browser-mesh-history.mjs";

test("saved TURN credentials migrate in every mesh list and remain available offline", async () => {
  const entry = {mesh:"studio",relay:"wss://offline.invalid",iceServers:[
    {urls:"turn:host",username:"user",credential:"old password"}]};
  await save("mesh-history",{active:entry,last:entry,meshes:[entry]});
  const previous = await loadBrowserMeshHistory();
  assert.deepEqual(previous.enabled[0],entry);
  assert.ok(!JSON.stringify(await get("mesh-history")).includes("old password"));
  assert.deepEqual(await loadBrowserMeshHistory(),previous);
  const second = {...entry,mesh:"other",iceServers:[{urls:"turn:new",credential:"new password"}]};
  await saveBrowserMeshSelection(second,true);
  const stored = await get("mesh-history");
  assert.ok(!JSON.stringify(stored).includes("password"));
  assert.deepEqual((await loadBrowserMeshHistory()).enabled.map(e=>e.iceServers),
    [second.iceServers,entry.iceServers]);
  assert.deepEqual((await forgetBrowserMesh(second)).active,entry);
  stored.active.relay = "wss://changed.invalid";
  await save("mesh-history",stored);
  await assert.rejects(loadBrowserMeshHistory());
});

const legacy = () => crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
const get = id => transaction("readonly", store => store.get(id));
const save = (id, value) => transaction("readwrite", store => store.put(value, id));

test("simultaneous tab conversions keep the original key and a concurrent rename", async () => {
  const pair = await legacy();
  const id = "current";
  const before = { ...pair, name:"Old name" };
  await save(id, before);
  const attempts = Array.from({length:4}, () => protectIdentity(before,transaction,id));
  await transaction("readwrite", store => {
    const request = store.get(id);
    request.onsuccess = () => store.put({...request.result, name:"Studio"},id);
    return request;
  });
  const converted = await Promise.all(attempts);
  const saved = await get(id);
  assert.equal(saved.name, "Studio");
  assert.equal(saved.migration, undefined);
  for (const {privateKey} of [...converted,saved]) {
    assert.equal(privateKey.extractable,false);
    await assert.rejects(crypto.subtle.exportKey("pkcs8",privateKey));
    const bytes = new Uint8Array([3,1,4]);
    const signature = await crypto.subtle.sign("Ed25519",privateKey,bytes);
    assert.ok(await crypto.subtle.verify("Ed25519",pair.publicKey,signature,bytes));
  }
  assert.equal(await protectIdentity(saved,transaction,id),saved);
});

test("a mismatched legacy key is preserved, never regenerated", async () => {
  const pair = { ...await legacy(), publicKey:(await legacy()).publicKey };
  await save("bad",pair);
  await assert.rejects(protectIdentity(pair,transaction,"bad"),/verification failed/);
  const retained = await get("bad");
  assert.deepEqual(await crypto.subtle.exportKey("pkcs8",retained.privateKey),
    await crypto.subtle.exportKey("pkcs8",pair.privateKey));
});

test("a stale tab cannot resurrect a forgotten key or overwrite its replacement", async () => {
  for (const next of [null, await legacy()]) {
    const pair = await legacy();
    await save("old",pair);
    let calls=0;
    const race = async (...args) => {
      if (++calls === 2) {
        if (next) await save("old",next);
        else await transaction("readwrite",store=>store.delete("old"));
      }
      return transaction(...args);
    };
    await assert.rejects(protectIdentity(pair,race,"old"),/changed/);
    const stored = await get("old");
    if (!next) assert.equal(stored,undefined);
    else assert.deepEqual(await crypto.subtle.exportKey("raw",stored.publicKey),
      await crypto.subtle.exportKey("raw",next.publicKey));
  }
});

test("fleet migration survives IndexedDB, authenticates device and revision, and rejects tampering",async () => {
  const entry = {owner:"Owner", key:"private key", code:"123456", revision:"rev-A", labels:{foo:"bar"}};
  assert.deepEqual(await openFleet("device",entry),entry);
  const protectedEntry = await sealFleet("device",entry);
  await save("fleet",protectedEntry);
  const stored = await get("fleet");
  assert.equal(stored.wrappingKey.extractable,false);
  await assert.rejects(crypto.subtle.exportKey("raw",stored.wrappingKey));
  assert.equal(stored.key,undefined);
  assert.equal(stored.code,undefined);
  assert.deepEqual(await openFleet("device",stored),entry);
  await assert.rejects(openFleet("another",stored));
  await assert.rejects(openFleet("device",{...stored,revision:"rev-B"}));
  await assert.rejects(openFleet("device",{...stored,format:"newer"}));
  await assert.rejects(openFleet("device",{...stored,format:undefined}));
  new Uint8Array(stored.encrypted)[0] ^= 1;
  await assert.rejects(openFleet("device",stored));
  assert.deepEqual(await openFleet("device",await get("fleet")),entry);
});
