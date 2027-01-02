// Exercise the shipped WASM and JS glue together, offline, with throwaway
// device keys. No mesh, real profile, installed app or npm packages needed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import {
  BrowserHandshake, BrowserRouteSession, browser_chat, browser_chat_channel, browser_chat_proof, browser_chat_relay,
  browser_fleet_network, browser_fleet_prepare, browser_verify_fleet,
  browser_peer_command, browser_device_support_reply,
  browser_chat_thread, browser_incoming_key, browser_profile, initSync, mesh_display_id,
} from "./dist-browser/app/runtime/ams-browser-core.js";

import { signChallenge } from "./src/browser/device-signer.mjs";
import { makeBinding } from "./dist-browser/app/runtime/ams-tls.js";
import { createBrowserTls } from "./src/browser/browser-tls.mjs";
const runtime = {makeBinding, module: await WebAssembly.compile(await readFile(
  new URL("./dist-browser/app/runtime/ams-tls_bg.wasm", import.meta.url)))};

import { signFleetChange } from "./src/browser/fleet-signing.ts";
import { restoreBrowserFleet } from "./src/browser/restore-fleet.ts";
import { browserFleetSharing } from "./src/browser/browser-fleet-sharing.ts";
import * as core from "./dist-browser/app/runtime/ams-browser-core.js";
import { ChatDevice, initSync as initChat } from "./dist-browser/app/runtime/ams-chat-v2.js";

initChat({module:await readFile(new URL("./dist-browser/app/runtime/ams-chat-v2_bg.wasm",import.meta.url))});
const module = await readFile(new URL("./dist-browser/app/runtime/ams-browser-core_bg.wasm", import.meta.url));
initSync({ module });

test("browser venue honors a late route hint without replaying the announcement", () => {
  const a = new core.BrowserVenue("room", "a");
  const b = new core.BrowserVenue("room", "b");
  try {
    const now = 1000;
    const announce = a.publish(undefined, JSON.stringify({kind:"announce", peer_id:"a", caps:[]}), now);
    const event = JSON.parse(announce)[1];
    const deliver = extra => b.receive(JSON.stringify(["EVENT", "presence", {...event, ...extra}]), now);
    const send = candidate => b.publish("a", JSON.stringify({kind:"candidate", peer_id:"b", candidate}), now);
    const local = "candidate:1 1 udp 30 192.168.7.7 4444 typ host";
    const relay = "candidate:2 1 udp 20 192.0.2.3 8888 typ relay";
    assert.ok(deliver({}));
    assert.ok(send(local), "ordinary relays still support LAN connections");
    assert.equal(deliver({mom_scope:"remote"}), undefined);
    assert.equal(send(local), undefined);
    assert.ok(send(relay));
  } finally {
    a.free();
    b.free();
  }
});

function sharingFixture() {
  const me="a".repeat(52), host="b".repeat(52), member="c".repeat(52), other="d".repeat(52);
  const fleet="f".repeat(64), link="e".repeat(32);
  const sent=[];
  const sharing=browserFleetSharing(me,core,(...args)=>!!sent.push(args),()=>String(sent.length).padStart(32,"0"));
  function join(role="controller",online=[host,member],network_id="private") {
    sharing.reconcile({network_id, members:[{device:me,role},{device:host,role:"owner"},{device:member,role:"member"}]},
      fleet,new Set([...online,other]),online);
  }
  join();
  return {me,host,member,other,fleet,link,sent,sharing,join};
}

test("native inventory reports bind the source, roster and link and clear on revocation", () => {
  const {me,member,other,link,sharing,join}=sharingFixture();
  const grant={id:"g",media:"display",role:"provide",capability:member+"-ABC12:screen:1",label:"Screen"};
  const direct={type:"inventory",id:link,request:true,grants:[grant]};
  const side={fleet:true,devices:[{key:member},{key:me}]};
  assert.equal(sharing.inventory(other,direct),false);
  assert.equal(sharing.inventory(member,{...direct,grants:[{...grant,capability:other+":screen"}]}),false);
  assert.equal(sharing.inventory(member,{...direct,grants:Array(513).fill(grant)}),false);
  assert.equal(sharing.inventory(member,direct),true);
  assert.deepEqual(sharing.sources("another",side),{});
  assert.deepEqual(sharing.sources(link,{fleet:true,devices:[{key:me}]}),{});
  assert.deepEqual(sharing.sources(link,side),{[member]:[grant]});
  const entry={person:{id:"person:"+other,name:"Studio"},nodes:[other,me+"-ABC12"],grants:[grant]};
  const mesh={type:"mesh_inventory",entries:[entry,{...entry,nodes:[me]}],reply:null};
  assert.equal(sharing.inventory(member,{...mesh,reply:["mesh:a","ticket",null]}),false);
  assert.equal(sharing.inventory(member,mesh),true);
  assert.deepEqual(sharing.meshSources(),{[member]:[{...entry,nodes:[other]}]});
  assert.equal(sharing.inventory(member,{...mesh,entries:[]}),true);
  assert.deepEqual(sharing.meshSources(),{[member]:[]});
  sharing.inventory(member,mesh);
  sharing.reconcile({network_id:"private",members:[me,member,other].map(device=>({
    device,role:device===me?"owner":"member"
  }))},"f".repeat(64),new Set([member]),[]);
  assert.deepEqual(sharing.meshSources(),{[member]:[]});
  join();
  assert.deepEqual(sharing.meshSources(),{[member]:[]});
  sharing.inventory(member,mesh);
  join("member");
  assert.equal(sharing.inventory(member,mesh),false);
  assert.deepEqual(sharing.meshSources(),{});
  sharing.inventory(member,{...direct,grants:[]});
  assert.deepEqual(sharing.sources(link,side),{[member]:[]});
  sharing.forget(link);
  assert.deepEqual(sharing.sources(link,side),{});
  sharing.inventory(member,direct);
  join("owner",[]);
  assert.deepEqual(sharing.sources(link,side),{});
  assert.equal(sharing.inventory(member,direct),false);
});

test("external mesh switches use the pinned gateway, destination and device", async () => {
  const {host,member,other,link,sent,sharing,join}=sharingFixture();
  const task={op:"meshes",device:other,destination:"1".repeat(64),key:"cards",enabled:true};
  const input={kind:"manage",gateway:host,route:[link],task};
  const rows=[{key:"cards",label:"Cards",on:true}];
  const result=sharing.manage(input);
  const [gateway,channel,ask]=sent.at(-1);
  assert.equal(gateway,host);
  assert.deepEqual(ask.body.task,task);
  assert.deepEqual(ask.body.route,[link]);
  sharing.receive(member,channel,{kind:"reply",nonce:ask.nonce,result:{Ok:[]}});
  sharing.receive(host,channel,{kind:"reply",nonce:ask.nonce,result:{Ok:rows}});
  assert.deepEqual(await result,rows);
  for (const edit of ["add","delete"]) {
    const change={op:"meshes",device:other,destination:task.destination,key:"cards",edit};
    const pending=sharing.manage({...input,task:change});
    const request=sent.at(-1)[2];
    assert.deepEqual(request.body.task,change);
    sharing.receive(host,channel,{kind:"reply",nonce:request.nonce,result:{Ok:[]}});
    assert.deepEqual(await pending,[]);
    await assert.rejects(sharing.manage({...input,task:{...change,enabled:true}}));
  }
  join("member");
  await assert.rejects(sharing.manage(input));
});

test("management reads use a private gateway, matching nonce, fleet and current role", async () => {
  const {host,member,other,link,fleet,sent,sharing,join}=sharingFixture();
  const channel="allmystuff/management/v1";
  const request={kind:"manage",gateway:host,route:[],task:{op:"browse"}};
  const page={home:{name:"Us",peer:host,fleet},devices:[],destinations:[],
    managers:[{contact:{name:"Studio",peer:other,fleet:"1".repeat(64)},include:true}]};
  const reply=(response=page)=>({kind:"reply",nonce:sent.at(-1)[2].nonce,result:{Ok:response}});
  await assert.rejects(sharing.manage({...request,gateway:member}));
  await assert.rejects(sharing.manage({...request,task:{op:"attach"}}));
  await assert.rejects(sharing.manage({...request,task:{op:"probe"},route:[link,link]}));
  assert.equal(sent.length,0);
  const first=sharing.manage(request);
  assert.deepEqual(sent[0],[host,channel,{kind:"ask",nonce:"0".repeat(32),
    body:{kind:"start",fleet,route:[],task:{op:"browse"}}}]);
  const wrong={...page,home:{...page.home,fleet:"0".repeat(64)}};
  sharing.receive(other,channel,reply(wrong));
  sharing.receive(host,channel,{...reply(wrong),nonce:"1".repeat(32)});
  sharing.receive(host,channel,reply());
  assert.deepEqual(await first,page);
  const second=sharing.manage(request);
  sharing.receive(host,channel,reply(wrong));
  await assert.rejects(second,/verify/);
  const probe=sharing.manage({...request,route:[link],task:{op:"probe",ignored:true}});
  assert.deepEqual(sent.at(-1)[2].body,{kind:"start",fleet,route:[link],task:{op:"probe"}});
  join("member");
  await assert.rejects(probe,/changed/);
  await assert.rejects(sharing.manage(request));
  join();
  const outstanding=sharing.manage(request);
  join("owner",[host],"another");
  await assert.rejects(outstanding,/changed/);
});

test("Support exchanges desktop request and status frames through the shipped browser core", () => {
  const request = browser_peer_command("device_support", JSON.stringify({ request: "r", action: "arm" }));
  assert.deepEqual(JSON.parse(request), { t: "app", kind: "device_support", request: "r", action: "arm" });
  assert.equal(browser_device_support_reply(request), undefined);
  const status = {
    enabled: true, supportId: "123456789", approvalRemainingSeconds: 300,
    authorised: false, grantSeconds: 10800, pending: [],
  };
  const result = { t: "app", kind: "device_support_result", request: "r", status };
  assert.deepEqual(JSON.parse(browser_device_support_reply(JSON.stringify(result))), result);
});

test("desktop download cards have their screenshots in the standalone build", async () => {
  const offers = await readFile(new URL("./src/ui/DesktopDownload.svelte", import.meta.url), "utf8");
  const names = Array.from(offers.matchAll(/image:\s*"([a-z-]+)"/g), match => match[1]);
  assert.ok(names.length);
  for (const name of names) {
    const image = await readFile(new URL(`./dist-browser/assets/features/workspaces/${name}.webp`, import.meta.url));
    assert.equal(image.toString("ascii", 8, 12), "WEBP", name);
  }
});

function deviceId(bytes) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0, word = 0, id = "";
  for (const byte of bytes) {
    word = (word << 8) | byte;
    bits += 8;
    while (bits >= 5) id += alphabet[(word >>> (bits -= 5)) & 31];
  }
  return bits ? id + alphabet[(word << (5 - bits)) & 31] : id;
}

async function identity() {
  const key = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key.publicKey));
  return { id: deviceId(raw), privateKey:key.privateKey };
}

const [alice, bob, other] = await Promise.all([identity(), identity(), identity()]);

test("existing browser device IDs keep their display suffix", () => {
  const suffix = createHash("sha256").update(alice.id).digest("hex").slice(0, 5).toUpperCase();
  assert.equal(mesh_display_id(alice.id), alice.id + "-" + suffix);
});

async function exchange(t) {
  const a = new BrowserHandshake(alice.id, bob.id, deviceId(new Uint8Array(32).fill(1)));
  const b = new BrowserHandshake(bob.id, alice.id, deviceId(new Uint8Array(32).fill(2)));
  t.after(() => { a.free(); b.free(); });
  const hello = b.hello("Bob", "123456", "{}", false);
  const response = b.answer(...await signChallenge(b, bob.privateKey, a.hello("Alice", "234567", "{}", false), "fingerprint-b"));
  return { a, hello, response };
}

test("the browser binds authentication to the expected peer and DTLS channel", async t => {
  const { a, hello, response } = await exchange(t);
  const wrong = { ...JSON.parse(hello), device_id: other.id };
  assert.throws(() => a.challenge(JSON.stringify(wrong), "fingerprint-a"));
  a.answer(...await signChallenge(a, alice.privateKey, hello, "fingerprint-a"));
  assert.throws(() => a.verify(response, "different-channel"));
});

test("a peer advertising hybrid cannot fall back to a classical proof", async t => {
  const { a, hello, response } = await exchange(t);
  a.answer(...await signChallenge(a, alice.privateKey, hello, "fingerprint-a"));
  const proof = JSON.parse(response);
  assert.ok(proof.hybrid_signature);
  delete proof.hybrid_signature;
  assert.throws(() => a.verify(JSON.stringify(proof), "fingerprint-b"), /Missing hybrid proof/);
});

async function pair(t, server = bob) {
  const client = await createBrowserTls(alice, bob.id, true, runtime);
  const host = await createBrowserTls(server, alice.id, false, runtime);
  t.after(() => { client.free(); host.free(); });
  assert.equal(client.ready(), false);
  assert.equal(await host.open(client.flight()), undefined);
  assert.equal(host.ready(), false);
  return { client, host };
}

test("the compiled browser advertises this AMS release", async () => {
  const encoded = browser_profile(alice.id, "Browser", 1, Date.now(), JSON.stringify({capabilities: [], claimable: false}));
  const profile = JSON.parse(encoded);
  const pkg = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));
  assert.equal(profile.version, pkg.version);
  assert.ok(profile.features.includes("chat-v2"));
  assert.ok(profile.features.includes("viewer-feedback-v1"));
  assert.equal(browser_chat_channel(), "allmystuff/chat/v2");
});

async function signedFleet() {
  const key = alice.privateKey;
  const secret = "ab".repeat(32);
  const network = browser_fleet_network(secret);
  let at = 100;
  const change = async (previous, action, target = "", now = at++) => {
    const result = await signFleetChange(key, browser_fleet_prepare(network, alice.id,
      previous && JSON.stringify(previous), action, target, now));
    assert.ok(result, "Could not sign " + action);
    return JSON.parse(result).proof;
  };
  const genesis = await change(undefined, "found");
  const first = await change(genesis, "admit", bob.id);
  const second = await change(first, "admit", other.id);
  return { secret, network, first, second, change };
}

test("a signed manager can manage members and other managers but cannot change an owner or itself", async () => {
  const { network, first, change } = await signedFleet();
  const key = bob.privateKey;
  async function asBob(proof, action, target = other.id) {
    return signFleetChange(key, browser_fleet_prepare(network, bob.id, JSON.stringify(proof), action, target, 200));
  }
  assert.equal(await asBob(first, "admit"), undefined);
  const promoted = await change(first, "promote", bob.id);
  const added = JSON.parse(await asBob(promoted, "admit"));
  assert.equal(added.roles[other.id], "member");
  assert.equal(added.roles[bob.id], "controller");
  const verified = browser_verify_fleet(network, bob.id, undefined, JSON.stringify(added.proof));
  assert.equal(JSON.parse(verified).roles[other.id], "member");
  const managed = JSON.parse(await asBob(added.proof, "promote"));
  assert.equal(managed.roles[other.id], "controller");
  for (const action of ["promote", "demote", "remove"]) {
    assert.equal(await asBob(managed.proof, action, alice.id), undefined);
    assert.equal(await asBob(managed.proof, action, bob.id), undefined);
  }
  const demoted = JSON.parse(await asBob(managed.proof, "demote"));
  assert.equal(demoted.roles[other.id], "member");
  const removed = JSON.parse(await asBob(demoted.proof, "remove"));
  assert.equal(removed.roles[other.id], undefined);
  assert.ok(removed.removed.includes(other.id));
  const revoked = await change(added.proof, "demote", bob.id, 300);
  const restore = proof => JSON.parse(browser_verify_fleet(network, alice.id, undefined, JSON.stringify(proof)));
  assert.equal(restore(revoked).roles[other.id], "member", "the owner confirmed this manager's prior admission");
  const afterRemoval = await change(removed.proof, "demote", bob.id, 301);
  assert.deepEqual(restore(afterRemoval).removed, [other.id]);
  for (const action of ["admit", "promote", "demote", "remove"]) {
    assert.equal(await asBob(revoked, action), undefined);
  }
});

test("independent promotions converge and a different founder cannot replace the fleet", async () => {
  const { network, second, change } = await signedFleet();
  const left = await change(second, "promote", bob.id, 120);
  const right = await change(second, "promote", other.id, 120);
  const merge = (a, b) => browser_verify_fleet(network, alice.id, JSON.stringify(a), JSON.stringify(b));
  const result = JSON.parse(merge(left, right));
  assert.deepEqual(result, JSON.parse(merge(right, left)));
  assert.equal(result.roles[bob.id], "controller");
  assert.equal(result.roles[other.id], "controller");
  const key = bob.privateKey;
  const foreign = await signFleetChange(key, browser_fleet_prepare(network, bob.id, undefined, "found", "", 100));
  assert.equal(merge(result.proof, JSON.parse(foreign).proof), undefined);
});

test("an unseen removal wins until an explicit re-admission, including after a legacy echo", async () => {
  const { network, first, change } = await signedFleet();
  const removed = await change(first, "remove", bob.id, 110);
  const stale = await change({ ...first, member_log: [] }, "admit", bob.id, 130);
  const merge = (a, b) => JSON.parse(browser_verify_fleet(network, alice.id, JSON.stringify(a), JSON.stringify(b)));
  const joined = merge(stale, removed);
  assert.deepEqual(joined, merge(removed, stale));
  assert.deepEqual(joined.removed, [bob.id]);
  const readmitted = await change(joined.proof, "admit", bob.id, 140);
  const legacy = structuredClone(removed);
  for (const item of legacy.member_log) delete item.witness;
  assert.deepEqual(merge(readmitted, legacy).proof, readmitted);
  assert.equal(merge(legacy, readmitted).roles[bob.id], "member");
});

test("stored and incoming member records need a valid witness when supplied", async () => {
  const { first, network } = await signedFleet();
  const bad = structuredClone(first);
  bad.member_log[0].at += 1;
  const verify = (a, b) => JSON.parse(browser_verify_fleet(network, alice.id, JSON.stringify(a), JSON.stringify(b)));
  assert.deepEqual(verify(bad, bad).proof.member_log, []);
  assert.deepEqual(verify(bad, first).proof, first);
  assert.deepEqual(verify(first, bad).proof, first);
  const future = structuredClone(first);
  delete future.member_log[0].witness;
  future.member_log[0].at = Math.floor(Date.now() / 1000) + 3600;
  assert.deepEqual(verify(future, first).proof, first);
});

test("an immediate removal and re-admission converge across stale fleet snapshots", async () => {
  const { network, first, change } = await signedFleet();
  const at = first.member_log[0].at;
  const removed = await change(first, "remove", bob.id, at);
  const rejoined = await change(removed, "admit", bob.id, at - 1);
  const merge = (a, b) => JSON.parse(browser_verify_fleet(network, alice.id, JSON.stringify(a), JSON.stringify(b)));
  assert.deepEqual(removed.member_log.map(t => t.at).sort((a, b) => a - b), [at, at + 1]);
  assert.deepEqual(merge(first, removed).removed, [bob.id]);
  assert.deepEqual(merge(removed, first).proof, removed);
  assert.deepEqual(rejoined.member_log.map(t => t.at).sort((a, b) => a - b), [at, at + 1, at + 2]);
  for (const stale of [removed, first]) {
    assert.equal(merge(stale, rejoined).roles[bob.id], "member");
    assert.deepEqual(merge(rejoined, stale).proof, rejoined);
  }
});

function duplicateGrant(proof) {
  return { ...proof, member_log: [...proof.member_log, proof.member_log[0]] };
}

test("a duplicate cannot hide a missing signed grant or eviction at equal log length", async () => {
  const { network, first, second, change } = await signedFleet();
  const removed = await change(second, "remove", other.id);
  const merge = (a, b) => JSON.parse(browser_verify_fleet(network, alice.id, JSON.stringify(a), JSON.stringify(b)));
  for (const [previous, incoming, role] of [[first, second, "member"], [second, removed, undefined]]) {
    const stale = duplicateGrant(previous);
    assert.equal(stale.member_log.length, incoming.member_log.length);
    const repaired = merge(stale, incoming);
    assert.equal(repaired.roles[other.id], role);
    assert.equal(repaired.removed.includes(other.id), role === undefined);
    assert.equal(repaired.roles[bob.id], "member");
    assert.deepEqual(repaired.proof, incoming);
    assert.deepEqual(merge(incoming, stale), repaired);
    assert.deepEqual(merge(repaired.proof, repaired.proof), repaired);
    const local = await change(stale, role === "member" ? "admit" : "remove", other.id);
    assert.equal(local.member_log.length, incoming.member_log.length);
    assert.deepEqual(merge(local, local).roles, repaired.roles);
  }
});

test("restore saves canonical membership once and never trusts a modified grant", async () => {
  const { secret, first } = await signedFleet();
  const protocol = { network: browser_fleet_network, verify: browser_verify_fleet };
  const original = { key: secret, owner: alice.id, name: "Test", labels: { [bob.id]: "Laptop" }, proof: first };
  const writes = [];
  const save = async record => writes.push(record);
  const restored = await restoreBrowserFleet({ ...original, proof: duplicateGrant(first) }, protocol, save);
  assert.equal(restored.roles[bob.id], "member");
  assert.deepEqual(writes, [original]);
  await restoreBrowserFleet(writes[0], protocol, save);
  const invalid = structuredClone(original);
  invalid.proof.member_log[0].variant.target = other.id;
  const filtered = await restoreBrowserFleet(invalid, protocol, save);
  assert.equal(filtered.roles[other.id], undefined);
  assert.deepEqual(filtered.proof.member_log, []);
  assert.deepEqual(writes[1].proof, filtered.proof);

  const broken = structuredClone(original);
  broken.proof.transitions[0].signatures[0] = "invalid";
  assert.equal(await restoreBrowserFleet(broken, protocol, save), undefined);
  assert.equal(writes.length, 2);
});

test("mesh chat binds a shared thread to the two authenticated identities", () => {
  const fleet = browser_chat_proof(alice.id, "sample fleet");
  const sibling = browser_chat_proof(other.id, "sample fleet");
  const solo = browser_chat_proof(bob.id);
  const a = JSON.parse(fleet).key, b = JSON.parse(solo).key;
  const thread = "fleet:mesh:" + [a, b].sort().join(".");
  assert.equal(browser_chat_thread(b, alice.id, fleet), thread);
  assert.equal(browser_chat_thread(b, other.id, sibling), thread);
  assert.equal(browser_chat_thread(a, bob.id, solo), thread);
  assert.equal(browser_chat_thread(a, other.id, sibling), undefined);
  assert.equal(browser_chat_thread(b, other.id, fleet), undefined);
  assert.equal(browser_chat_thread(a, other.id, solo), undefined);

  const book = mesh_id => JSON.stringify({ me: other.id, mesh_id, peers: {}, now: Date.now(), name: "Phone" });
  const line = { id: "ab".repeat(16), thread, at: 1, name: "Bob", author: bob.id, text: "Hi" };
  const history = JSON.stringify({ action: "history", line });
  assert.equal(JSON.parse(browser_chat(book(a), history)).allowed, true);
  assert.equal(JSON.parse(browser_chat(book(JSON.parse(browser_chat_proof(other.id)).key), history)).allowed, false);
  // Archive access alone cannot send a message without a live or remembered route.
  const send = JSON.stringify({ action: "send", thread, text: "Hello", nonce: line.id });
  assert.ok(JSON.parse(browser_chat(book(a), send)).error);
});

test("dismissals follow the desktop resource key across console grants and restarts", () => {
  const key = (media, scope, role = "provide", peer = alice.id) => browser_incoming_key(JSON.stringify({
    id: "grant", role, media, capability: peer + ":" + scope,
  }));
  const digest = scope => createHash("sha256").update(alice.id + "\0" + scope).digest("hex");
  const consoleKey = digest("console");
  assert.equal(key("display", "screen:1", "provide", alice.id + "-ABC12"), consoleKey);
  assert.equal(key("input", "control", "consume"), consoleKey);
  assert.equal(key("audio", "system-audio"), consoleKey);
  assert.equal(key("clipboard", "clipboard", "both"), consoleKey);
  assert.notEqual(key("display", "screen", "provide", bob.id), consoleKey);
  assert.equal(key("generic", "terminal"), digest("Generic:Provide:terminal"));
  assert.notEqual(key("storage", "folder:A"), key("storage", "folder:B"));
});

test("legacy peers without a hybrid offer keep classical authentication", async t => {
  const { a, hello, response } = await exchange(t);
  const older = { ...JSON.parse(hello), features: [] };
  const proof = JSON.parse(response);
  delete proof.hybrid_signature;
  a.answer(...await signChallenge(a,alice.privateKey,JSON.stringify(older),"fingerprint-a"));
  assert.equal(a.verify(JSON.stringify(proof),"fingerprint-b"),false);
});

test("local proof generation fails for a different device's private key", async t => {
  const {a,hello} = await exchange(t);
  const proofs = await signChallenge(a,other.privateKey,hello,"fingerprint-a");
  assert.throws(()=>a.answer(...proofs));
});

test("simultaneous hybrid handshakes isolate signing operations", async t => {
  await Promise.all([alice,bob,other,alice].map(async (local,i)=>{
    const remote = local === bob ? other : bob;
    const client = await createBrowserTls(local,remote.id,true,runtime);
    const host = await createBrowserTls(remote,local.id,false,runtime);
    t.after(()=>{client.free();host.free();});
    await host.open(client.flight());
    await client.open(host.flight());
    await host.open(client.flight());
    assert.ok(client.ready() && host.ready());
    const bytes = Uint8Array.of(i,42);
    assert.deepEqual(await host.open(client.seal(bytes)),bytes);
  }));
});

test("closing during a WebCrypto signature rejects the pending flight", async t => {
  const client = await createBrowserTls(alice,bob.id,true,runtime);
  const host = await createBrowserTls(bob,alice.id,false,runtime);
  t.after(()=>{client.free();host.free();});
  const pending = host.open(client.flight());
  host.free();
  await assert.rejects(pending);
  await assert.rejects(host.open(new Uint8Array()),/Unavailable/);
});

test("a failed WebCrypto signature cannot produce a TLS reply", async t => {
  const wrongKey = await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt"]);
  const client = await createBrowserTls(alice,bob.id,true,runtime);
  const host = await createBrowserTls({...bob,privateKey:wrongKey},alice.id,false,runtime);
  t.after(()=>{client.free();host.free();});
  await assert.rejects(host.open(client.flight()));
  assert.equal(host.ready(),false);
});

test("hybrid TLS rejects a device with a different signing key", async t => {
  const { client, host } = await pair(t, other);
  await assert.rejects(client.open(host.flight()));
  assert.equal(client.ready(), false);
});

test("hybrid TLS carries fragmented frames in both directions and rejects tampering", async t => {
  const { client, host } = await pair(t);
  await client.open(host.flight());
  await host.open(client.flight());
  assert.ok(client.ready() && host.ready());
  const prefix = Uint8Array.of(0, 77, 79, 77, 84, 76, 83, 1);
  const data = new Uint8Array(256 * 1024).fill(65);
  for (const [sender, receiver] of [[client, host], [host, client]]) {
    let count = 0;
    let received;
    for (let packet = sender.seal(data); packet; packet = sender.flight()) {
      count++;
      assert.ok(packet.length <= 65535);
      assert.deepEqual(packet.slice(0, prefix.length), prefix);
      assert.equal(Buffer.from(packet).includes(data.subarray(0, 128)), false);
      assert.equal(received, undefined);
      received = await receiver.open(packet);
    }
    assert.ok(count > 1);
    assert.deepEqual(received, data);
  }
  const altered = client.seal(data.subarray(0, 128));
  altered[altered.length - 1] ^= 1;
  await assert.rejects(host.open(altered));
});

const workerCode = await readFile(new URL("./dist-browser/app/notifications-sw.js", import.meta.url), "utf8");
function worker(windows = [], silent = false, suffix = "", cache) {
  const events = new Map(), banners = [], opened = [];
  const scope = "https://example.org/app/";
  const self = {
    location:{ href:scope + "notifications-sw.js" },
    registration:{ scope:scope + suffix, async showNotification(title,opts) { banners.push({ title,...opts }); } },
    caches:{ open:cache && (async()=>cache), async match(url) { return silent && url === scope + "silent"; } },
    clients:{
      async matchAll() { return windows; },
      async openWindow(url) { opened.push(url); },
    },
    addEventListener(type,handler) { events.set(type,handler); },
  };
  runInNewContext(workerCode,{self,URL,Request,Response,fetch:async()=>{throw Error("offline");}});
  async function emit(type,event) {
    let operation;
    events.get(type)({...event,waitUntil(p) { operation=p; }});
    assert.ok(operation,"keep worker alive until the operation completes");
    await operation;
  }
  return {events,banners,opened,emit};
}

test("a separate security wake keeps lock screen copy generic and opens Security",async()=>{
  const {banners,opened,emit}=worker([],false,"push/security/test/");
  await emit("push",{data:{text:()=>"Studio PC failed 3 times"}});
  assert.equal(banners.length,1);
  assert.equal(banners[0].body,"Review security activity in AMS.");
  assert.equal(banners[0].tag,"ams-security");
  assert.ok(!JSON.stringify(banners).includes("Studio PC"));
  await emit("notificationclick",{notification:{...banners[0],close(){}}});
  assert.deepEqual(opened,["https://example.org/app/#push-security"]);
});

test("offline library links load the cached shell without caching the destination", async () => {
  const seen = [];
  const {events} = worker([], false, "", {match:async key=>{seen.push(key);return new Response("cached");}});
  const root = "https://example.org/app/";
  const hash = "#library?url=https%3A%2F%2Fexample.org%2Flibraries%2Ffeatured.amslib&path=games&app=games.sunwake";
  const navigate = url => ({url, method:"GET", mode:"navigate", headers:new Headers()});
  for (const path of ["", "index.html"]) {
    let reply;
    events.get("fetch")({request:navigate(root + path + hash), respondWith:r=>reply=r});
    assert.ok(reply, "handle " + path + hash);
    assert.equal(await (await reply).text(), "cached");
    assert.equal(seen.at(-1), root);
  }
  for (const url of [root + "private" + hash, "https://other.invalid/app/" + hash, "https://example.org/libraries/featured.amslib"]) {
    events.get("fetch")({request:navigate(url), respondWith:()=>assert.fail("unexpected response for " + url)});
  }
});

test("offline fallback is limited to the current app shell and skips update checks", async () => {
  const seen=[];
  const {events}=worker([],false,"",{match:async key=>{seen.push(key);return new Response("cached");}});
  for(const path of ["/app/", "/app/runtime/ams-browser-core_bg.wasm", "/assets/browser-app.js",
    "/app/runtime/ams-tls.js", "/app/runtime/ams-tls_bg.wasm"]){
    const url="https://example.org"+path;
    let answer;
    events.get("fetch")({request:new Request(url),respondWith:v=>answer=v});
    assert.equal(await (await answer).text(),"cached");
    assert.equal(seen.at(-1),url);
    events.get("fetch")({request:new Request(url,{cache:"no-store"}),respondWith:()=>assert.fail("live updates must bypass the cache")});
  }
});

test("a closed browser gets a generic Chat notification, never peer-controlled content or a link", async () => {
  const {emit,events,banners,opened} = worker([],true);
  // The app worker only handles build assets. Push sender scopes never
  // intercept requests, and Chat or private downloads always bypass caching.
  assert.ok(!worker([],true,"push/a/").events.has("fetch"));
  for (const path of ["/chat", "/files/private", "/app/?ams-refresh=123", "/app/runtime/no.js", "https://elsewhere.invalid/app/"]) {
    events.get("fetch")({request:new Request(new URL(path,"https://example.org")),
      respondWith:()=>assert.fail("unexpected worker response for "+path)});
  }
  await emit("push",{data:{text:()=>"private message",json:()=>({url:"https://other.invalid/"})}});
  assert.equal(banners.length,1);
  assert.equal(banners[0].title,"AllMyStuff");
  assert.equal(banners[0].silent,true);
  assert.equal(banners[0].tag,"ams-chat");
  assert.equal(banners[0].data.chat,true);
  assert.ok(Number.isSafeInteger(banners[0].data.at));
  assert.ok(!JSON.stringify(banners).includes("private message"));
  let closed=false;
  await emit("notificationclick",{notification:{...banners[0],close(){closed=true;}}});
  assert.equal(closed,true);
  assert.deepEqual(opened,["https://example.org/app/#push-chat"]);
});

test("each backup sender uses the app’s sound setting, notification tag and launch URL", async () => {
  for (const slot of ["push/a/", "push/b/"]) {
    const {emit,banners,opened}=worker([],true,slot);
    await emit("push",{});
    assert.equal(banners[0].tag,"ams-chat");
    assert.equal(banners[0].renotify,false);
    assert.equal(banners[0].silent,true);
    assert.equal(banners[0].icon,"https://example.org/app/icon-192.png");
    await emit("notificationclick",{notification:{...banners[0],close(){}}});
    assert.deepEqual(opened,["https://example.org/app/#push-chat"]);
  }
});

test("clicks reuse an open app, skip other pages and resolve only local history IDs", async () => {
  const messages=[];
  let focused=false;
  const {emit,opened}=worker([
    {url:"https://example.org/",focus(){throw Error("wrong page");}},
    {url:"https://example.org/app/index.html",async focus(){focused=true;},postMessage(m){messages.push(m);}},
  ]);
  const click=data=>emit("notificationclick",{notification:{data,close(){}}});
  await click({id:123});
  await click({id:"https://other.invalid"});
  await click({chat:true});
  assert.equal(focused,true);
  assert.equal(opened.length,0);
  assert.deepEqual(messages.map(m=>[m.type,m.id]),[
    ["ams-notification",123],["ams-notification",0],["ams-chat",undefined],
  ]);
});

test("changes to drafts and read IDs stay within the signed home roster", () => {
  const thread = "fleet:direct";
  const book = JSON.stringify({me:alice.id, name:"Alice", now:12345,
    peers:{[other.id]:{thread:"own",name:"Sibling"}, [bob.id]:{thread,name:"Bob"}}});
  const parse = args => JSON.parse(browser_chat(book,JSON.stringify(args)));
  const line = {id:"b".repeat(32),at:12345,thread,name:"Alice",author:alice.id,text:"draft"};
  const change = {kind:"draft",target:"",line};
  assert.deepEqual(parse({action:"change",change}).recipients,[other.id]);
  for (const kind of ["draft","read","delivered","alias","pin","mute","archive","block","bookmark"]) {
    const target=["read","delivered","bookmark"].includes(kind) ? "a".repeat(32) : "";
    const from = id => parse({action:"change",peer:id,change:{kind,target,line:{...line,author:id,text:"1"}}});
    assert.equal(from(bob.id),null,kind);
    assert.equal(from(other.id).change.kind,kind);
  }
  const wire = {type:"changes",changes:[change]};
  assert.equal(parse({action:"wire",wire}).changes[0].line.text,"draft");
  assert.ok(parse({action:"wire",wire:{...wire,changes:Array(9).fill(change)}}).error);
});

test("handoff instructions are accepted only from a signed original author and stripped before storage", () => {
  const thread = "fleet:direct";
  const peers = {[bob.id]:{name:"Bob",thread}, [other.id]:{name:"Sibling",thread:"own"}};
  const line = {id:"a".repeat(32),at:42,thread,name:"Someone",author:other.id,text:"message",handoff:[bob.id]};
  const receive = (peer,line) => JSON.parse(browser_chat(
    JSON.stringify({me:alice.id,name:"Alice",now:42,peers}),
    JSON.stringify({action:"receive",peer,line})));
  const copy=receive(other.id,line);
  assert.deepEqual(copy.helpers,[bob.id]);
  assert.equal(copy.line.handoff,undefined);
  assert.deepEqual(receive(bob.id,{...line,author:bob.id}).helpers,[]);
  assert.equal(receive(bob.id,line),null);
  peers[other.id].thread=thread;
  assert.equal(receive(bob.id,line).line.author,other.id);
  assert.equal(receive(bob.id,{...line,withdrawn:"c".repeat(32)}),null);
  delete peers[other.id];
  assert.equal(receive(bob.id,line),null);
});

test("attachment metadata and replies round trip, but unsafe paths and mismatched withdrawals fail", () => {
  const thread="own",id="a".repeat(32),reply="b".repeat(32);
  const book=JSON.stringify({me:alice.id,name:"Alice",now:11,peers:{[other.id]:{thread,name:"Sibling"}}});
  const file={name:"report.txt",size:4,sha256:"1".repeat(64)};
  const send=(attachment,extra={})=>JSON.parse(browser_chat(book,JSON.stringify({
    action:"send",thread,nonce:id,text:"Report",reply,attachment,...extra})));
  const {line}=send(file);
  assert.deepEqual(line.attachment,file);
  assert.equal(line.reply,reply);
  for (const name of ["../file", "folder\\file", "NUL", "unsafe:stream", "file."]) {
    assert.ok(send({...file,name}).error);
  }
  assert.ok(send({...file,preview:"unsafe"}).error);
  assert.ok(send({...file,sha256:"short"}).error);
  assert.ok(send(file,{withdrawn:reply}).error);
});

// The exact JS and WASM modules served by Pages must interoperate, including
// serialization of signed fields retained in the browser's delivery queue.
function chatPair() {
  const left = new ChatDevice(alice.id, crypto.getRandomValues(new Uint8Array(64)));
  const right = new ChatDevice(bob.id, crypto.getRandomValues(new Uint8Array(64)));
  const key = device => JSON.stringify(JSON.parse(device.hello(false)).public);
  left.pin(bob.id, left.authenticate(bob.id,right.hello(false)));
  right.pin(alice.id, right.authenticate(alice.id,left.hello(true)));
  const book = (me, peer) => JSON.stringify({me, peers:{[peer]:{thread:"fleet:direct",name:"Peer"}}});
  return {left,right,key,a:book(alice.id,bob.id),b:book(bob.id,alice.id)};
}

test("Chat locks keys and binds ciphertext to sender, recipient and network", () => {
  const {left,right,key} = chatPair();
  const replace = new ChatDevice(bob.id, crypto.getRandomValues(new Uint8Array(64)));
  try {
    assert.throws(()=>left.pin(bob.id,key(replace)));
    const intro=JSON.parse(right.hello(false));
    assert.throws(()=>left.authenticate(other.id,JSON.stringify(intro)));
    assert.throws(()=>left.authenticate(bob.id,JSON.stringify({...intro,proof:""})));
    const code=(d,me,peer)=>d.line("compare_keys",JSON.stringify({me,peers:{[peer]:{thread:"own"}}}),JSON.stringify({device:peer}));
    assert.equal(code(left,alice.id,bob.id),code(right,bob.id,alice.id));
    const wire = JSON.stringify({type:"push",request:"pair privately",action:"prepare"});
    assert.throws(()=>left.seal(other.id,"home",wire));
    const frame = left.seal(bob.id,"home",wire);
    assert.equal(JSON.parse(frame).type,"sealed_v2");
    assert.ok(!frame.includes("pair privately"));
    assert.deepEqual(JSON.parse(right.open(alice.id,"home",frame)),JSON.parse(wire));
    assert.throws(()=>right.open(alice.id,"other",frame));
    assert.throws(()=>right.open(other.id,"home",frame));
    assert.throws(()=>right.open(alice.id,"home",wire));
    for(const field of ["enc","body","signature"]) {
      const broken=JSON.parse(frame);
      broken[field]=(broken[field][0]==="A"?"B":"A")+broken[field].slice(1);
      assert.throws(()=>right.open(alice.id,"home",JSON.stringify(broken)));
    }
  } finally { left.free();right.free();replace.free(); }
});

test("signed messages keep their author through handoff and bind edits to their target", () => {
  const {left,right,a,b}=chatPair();
  try {
    const message = {author:alice.id,id:"1".repeat(32),thread:"fleet:direct",
      name:"Original",text:"Good morning",at:12345};
    const sign = (line,context="")=>JSON.parse(left.line("sign",a,JSON.stringify({line,context})));
    const valid = (line,context="")=>right.line("verify",b,JSON.stringify({peer:alice.id,line,context}))==="true";
    const line = sign(message);
    assert.ok(valid({...line,handoff:[bob.id]}));
    assert.equal(Object.hasOwn(line,"target"),false);
    const book=JSON.stringify({me:alice.id,name:"Alice",now:12345,
      peers:{[bob.id]:{thread:"fleet:direct",name:"Bob"},[other.id]:{thread:"fleet:direct",name:"Studio"}}});
    const legacy={...message,target:bob.id};
    const history=JSON.parse(browser_chat(book,JSON.stringify({action:"history",line:legacy})));
    assert.equal(history.line.text,message.text);
    assert.equal(Object.hasOwn(history.line,"target"),false);
    const sent=JSON.parse(browser_chat(book,JSON.stringify({action:"send",thread:message.thread,target:bob.id,
      nonce:message.id,text:message.text})));
    assert.equal(Object.hasOwn(sent.line,"target"),false);
    assert.deepEqual(new Set(sent.recipients),new Set([bob.id,other.id]));
    assert.ok(!valid({...line,text:"altered"}));
    assert.ok(!valid({...line,name:"different"}));
    assert.ok(!valid(message));
    const edit = sign(message,"edit:"+message.id);
    assert.ok(valid(edit,"edit:"+message.id));
    assert.ok(!valid(edit,"delete:"+message.id));
    const change={kind:"edit",target:message.id,line:edit,revision:line.signature};
    const payload=JSON.parse(browser_chat(JSON.stringify({...JSON.parse(a),name:"Alice",now:12345}),
      JSON.stringify({action:"wire",wire:{type:"changes",changes:[change]}})));
    assert.equal(payload.changes[0].revision,line.signature);
    assert.ok(!valid(edit,"edit:"+"2".repeat(32)));
    assert.throws(()=>sign({...message,author:bob.id}));
    const card={kind:"device",device:alice.id,item:"",title:"This device"};
    assert.ok(valid(sign({...message,card})));
    assert.throws(()=>sign({...message,card:{...card,device:bob.id}}));
  } finally { left.free();right.free(); }
});

test("group revisions require the owner, resist rollback and deliver removal notices", () => {
  const {left,right,a,b}=chatPair();
  try {
    const first = {id:"1".repeat(32),name:"Alice",author:alice.id,
      thread:"group:"+alice.id+":"+"1".repeat(32),at:10,text:"Hello",
      group:{host:alice.id,title:"Project",members:[alice.id,bob.id]}};
    const intro=JSON.parse(left.line("sign",a,JSON.stringify({line:first,issue:true})));
    const valid=(line,known)=>right.line("verify",b,JSON.stringify({line,known,peer:alice.id}))==="true";
    assert.ok(valid(intro));
    const manage={thread:first.thread,nonce:"2".repeat(32),now:20,name:"Alice",known:intro.group,operation:"rename",title:"Build"};
    assert.throws(()=>right.line("group",b,JSON.stringify(manage)));
    const next=JSON.parse(left.line("group",a,JSON.stringify(manage)));
    assert.ok(valid(next,intro.group));
    const transfer=JSON.parse(left.line("group",a,JSON.stringify({...manage,known:next.group,
      operation:"transfer",device:bob.id,nonce:"4".repeat(32)})));
    assert.ok(valid(transfer,next.group));
    assert.ok(valid(transfer));
    assert.throws(()=>left.line("group",a,JSON.stringify({...manage,known:transfer.group})));
    const successor=JSON.parse(right.line("group",b,JSON.stringify({...manage,known:transfer.group,
      name:"Bob",title:"New owner",nonce:"5".repeat(32)})));
    assert.equal(left.line("verify",a,JSON.stringify({line:successor,peer:bob.id,known:transfer.group})),"true");
    assert.ok(!valid(intro,next.group));
    const removed=JSON.parse(left.line("group",a,JSON.stringify({...manage,known:next.group,
      operation:"remove",device:bob.id,nonce:"3".repeat(32)})));
    assert.ok(valid(removed,next.group));
    const result=JSON.parse(browser_chat(JSON.stringify({...JSON.parse(a),name:"Alice",now:30}),
      JSON.stringify({action:"pending",line:removed})));
    assert.deepEqual(result.recipients,[bob.id]);
  } finally { left.free();right.free(); }
});

test("push wakes open apps without a click, and backup senders share one audible alert",async()=>{
  const messages=[],state=new Map();
  const cache={async match(key){return state.get(key)?.clone()},async put(key,value){state.set(key,value)}};
  const windows=["https://elsewhere.example/app/", "https://example.org/", "https://example.org/app/", "https://example.org/app/index.html"]
    .map(url=>({url,postMessage(data){messages.push([url,data.type])}}));
  const a=worker(windows,false,"push/a/",cache), b=worker(windows,false,"push/b/",cache);
  await a.emit("push",{});
  assert.deepEqual(messages,[
    ["https://example.org/app/","ams-chat-wake"],
    ["https://example.org/app/index.html","ams-chat-wake"],
  ]);
  assert.equal(a.opened.length,0);
  await b.emit("push",{});
  assert.equal(!!a.banners[0].silent,false);
  assert.equal(b.banners[0].silent,true);
  assert.equal(b.banners[0].tag,a.banners[0].tag);
});

test("call offers are bound to the authenticated sender, room and viewer", t => {
  const caller = new BrowserRouteSession(alice.id);
  const viewer = new BrowserRouteSession(bob.id);
  t.after(() => { caller.free(); viewer.free(); });
  const room = "room:" + alice.id + ":test";
  const mic = alice.id + ":call-mic";
  const sink = bob.id + ":audio-out";
  assert.equal(caller.offer_call(bob.id, room, mic, other.id + ":audio-out", false), undefined);
  assert.equal(caller.offer_call(bob.id, room, alice.id + ":files", sink, false), undefined);
  const offer = caller.offer_call(bob.id, room, mic, sink, false);
  const { route } = JSON.parse(offer);
  assert.equal(viewer.accept_call(other.id, room, offer), undefined);
  assert.equal(viewer.accept_call(alice.id, room + "2", offer), undefined);
  assert.equal(viewer.accept_call(alice.id, room, offer.replaceAll(sink, bob.id + ":call-mic")), undefined);
  const samples = new Int16Array([5, -16, 20]);
  assert.equal(caller.call_audio(route.id, 1, 24000, samples), undefined);
  const accept = viewer.accept_call(alice.id, room, offer);
  assert.equal(caller.receive_control(other.id, accept), undefined);
  caller.receive_control(bob.id, accept);
  const frame = caller.call_audio(route.id, 2, 24000, samples);
  assert.equal(viewer.audio(other.id, frame), undefined);
  assert.deepEqual(viewer.audio(alice.id, frame).samples(), samples);
  viewer.receive_control(alice.id, caller.teardown(route.id));
  assert.equal(viewer.audio(alice.id, frame), undefined);
  assert.equal(caller.call_audio(route.id, 3, 24000, samples), undefined);
});

test("Chat negotiates H.264 and Opus with desktop endpoints in both directions", t => {
  const web = new BrowserRouteSession(alice.id);
  const desktop = new BrowserRouteSession(bob.id);
  t.after(() => { web.free(); desktop.free(); });
  const room = "room:" + alice.id + ":codecs";
  for (const [source, sink, field, codec] of [
    ["camera", "video-in", "video", "h264"],
    ["mic", "audio-out", "audio", "opus"],
  ]) {
    const send = web.offer_call(bob.id, room, alice.id + ":call-" + source, bob.id + ":" + sink, true);
    assert.deepEqual(JSON.parse(send)[field], [codec]);
    const accept = desktop.accept_call(alice.id, room, send);
    assert.equal(JSON.parse(accept).kind, "accept");
    web.receive_control(bob.id, accept);

    // Desktop publishes a scanned device ID, unlike the web call source.
    const receive = desktop.offer_call(alice.id, room, bob.id + ":call-" + source, alice.id + ":" + sink, true)
      .replaceAll(bob.id + ":call-" + source, bob.id + ":" + source + ":device-1");
    assert.deepEqual(JSON.parse(receive)[field], [codec]);
    assert.equal(JSON.parse(web.accept_call(bob.id, room, receive)).kind, "accept");
  }
});

test("camera and screen offers use different routes and reassemble channel frames", t => {
  const sender = new BrowserRouteSession(alice.id);
  const receiver = new BrowserRouteSession(bob.id);
  t.after(() => { sender.free(); receiver.free(); });
  const room = "room:" + alice.id + ":test";
  const legs = [["camera", "video-in"], ["screen", "display-in"]].map(([kind, sink]) => {
    const offer = sender.offer_call(bob.id, room, alice.id + ":call-" + kind, bob.id + ":" + sink, false);
    sender.receive_control(bob.id, receiver.accept_call(alice.id, room, offer));
    return JSON.parse(offer).route.id;
  });
  assert.notEqual(legs[0], legs[1]);
  const bytes = new Uint8Array(53_000).fill(101);
  const packets = legs.map(id => JSON.parse(sender.call_video(id, 1, 640, 480, bytes)));
  for (const parts of packets) {
    assert.equal(parts.length, 2);
    assert.equal(receiver.video(alice.id, JSON.stringify(parts[0])), undefined);
  }
  for (const parts of packets) {
    const f = receiver.video(alice.id, JSON.stringify(parts[1]));
    assert.equal(f.width(), 640);
    assert.deepEqual(f.jpeg(), bytes);
  }
});

test("a phone can reply through its fleet without the destination ever seeing the phone", t => {
  const a = JSON.parse(browser_chat_proof(alice.id, "home")).key;
  const b = JSON.parse(browser_chat_proof(bob.id, "away")).key;
  const thread = "fleet:mesh:"+[a,b].sort().join(".");
  const pc = alice.id, phone = other.id, dest = bob.id;
  const devices = Object.fromEntries([pc,phone,dest].map(id=>{
    const dev=new ChatDevice(id,crypto.getRandomValues(new Uint8Array(64)));
    t.after(()=>dev.free());
    return [id,dev];
  }));
  for(const [from,to] of [[pc,phone],[phone,pc],[pc,dest],[dest,pc]]) {
    devices[to].pin(from,devices[to].authenticate(from,devices[from].hello(false)));
  }
  const book=(me,peers)=>JSON.stringify({me,mesh_id:me===dest?b:a,now:80,name:"Fleet",
    peers:Object.fromEntries(Object.entries(peers).map(([id,thread])=>[id,{thread,name:"Peer"}]))});
  const p=book(phone,{[pc]:"own"}), d=book(pc,{[phone]:"own",[dest]:thread}), r=book(dest,{[pc]:thread});
  const run=(book,args)=>JSON.parse(browser_chat(book,JSON.stringify(args)));
  const sign=(id,book,line)=>JSON.parse(devices[id].line("sign",book,JSON.stringify({line})));
  const verify=(id,book,peer,line)=>devices[id].line("verify",book,JSON.stringify({peer,line}))==="true";
  const first=sign(dest,r,run(r,{action:"send",thread,text:"Hi",nonce:"1".repeat(32)}).line);
  assert.ok(verify(phone,p,pc,first));
  assert.ok(run(p,{action:"receive",peer:pc,line:first}).allowed);
  const send={action:"send",thread,text:"Reply",reply:first.id,nonce:"2".repeat(32)};
  assert.ok(run(p,send).error);
  const reply=run(p,{...send,archived:true});
  assert.deepEqual(reply.recipients,[pc]);
  const line={...sign(phone,p,reply.line),handoff:[thread]};
  assert.ok(verify(pc,d,phone,line));
  const request=run(d,{action:"receive",peer:phone,line});
  assert.deepEqual(request.helpers,[thread]);
  assert.equal(request.line.handoff,undefined);
  assert.equal(run(p,{action:"history",line,receipts:[pc]}).saved,false);
  assert.equal(verify(dest,r,pc,request.line),false);
  const relay=browser_chat_relay("home",pc,line.signature);
  const forwarded={...request.line,relay};
  assert.ok(verify(dest,r,pc,forwarded));
  const received=run(r,{action:"receive",peer:pc,line:forwarded});
  assert.equal(received.line.relay,undefined);
  assert.equal(received.line.author,phone);
  assert.equal(received.line.reply,first.id);
  assert.equal(received.line.text,"Reply");
  assert.equal(verify(dest,r,pc,{...forwarded,text:"Changed"}),false);
  for(const proof of [browser_chat_relay("elsewhere",pc,line.signature),browser_chat_relay("home",dest,line.signature)]){
    const wrong={...forwarded,relay:proof};
    assert.equal(verify(dest,r,pc,wrong),false);
    assert.equal(run(r,{action:"receive",peer:pc,line:wrong}),null);
  }
  const wrong=book(dest,{[pc]:thread,[phone]:"own"});
  assert.equal(verify(dest,wrong,pc,forwarded),false);
  assert.equal(run(r,{action:"receive",peer:pc,line:{...forwarded,handoff:[thread]}}).helpers.length,0);
});
