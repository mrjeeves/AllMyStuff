// Run after building the web app. Uses the actual wasm-bindgen fleet implementation.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initSync, browser_fleet_prepare as prepare } from "./dist-browser/app/runtime/ams-browser-core.js";
import { signFleetChange } from "./src/browser/fleet-signing.ts";
import { signMeshAction, signPolicy, meshPolicy } from "./src/mesh-approval.ts";
initSync({
  module: readFileSync(new URL("./dist-browser/app/runtime/ams-browser-core_bg.wasm", import.meta.url)),
});
const b32 = (buf) =>
  Array.from(new Uint8Array(buf), (v) => v.toString(2).padStart(8, "0"))
    .join("")
    .match(/.{1,5}/g)
    .map((bits) => "abcdefghijklmnopqrstuvwxyz234567"[parseInt(bits.padEnd(5, "0"), 2)])
    .join("");
const sub = crypto.subtle;
const node = async () => {
  const pair = await sub.generateKey("Ed25519", false, ["sign", "verify"]);
  return { id: b32(await sub.exportKey("raw", pair.publicKey)), key: pair.privateKey };
};
const signing = async () => {
  const pair = await sub.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  return {
    key: pair.privateKey,
    pub: Buffer.from(await sub.exportKey("raw", pair.publicKey)).toString("base64"),
  };
};
const owner = await node(),
  manager = await node(),
  guest = await node();
const o = await signing(),
  m = await signing(),
  scope = "studio";
const rules = {
  scope,
  keys: { [owner.id]: { key: o.pub, code: true } },
  add: "allow",
  remove: "code",
  managers: "approval",
};
let prior,
  now = Math.floor(Date.now() / 1000) - 30;
async function op(actor, action, target, signer, operation, refuse = false) {
  const edit = prepare(scope, actor.id, prior, action, target, now++);
  assert.ok(edit, "prepare " + action);
  const raw = edit.approval_request();
  if (signer) {
    const request = JSON.parse(raw);
    if (action === "policy") {
      const seal = await signPolicy(rules, owner.id, o.key, request);
      assert.ok(edit.attach_approval(JSON.stringify(seal)));
    } else {
      const c = { mesh: request, mode: request.mode, requester: actor.id, action: operation, target };
      await assert.rejects(signMeshAction(signer.key, rules, { ...c, target: "other" }));
      const seal = await signMeshAction(signer.key, rules, c);
      assert.ok(
        edit.attach_approval(
          JSON.stringify({ signer: signer === o ? owner.id : manager.id, signature: seal.mesh_signature }),
        ),
      );
    }
  }
  const result = await signFleetChange(actor.key, edit);
  if (refuse) {
    assert.equal(result, undefined);
    return;
  }
  assert.ok(result, "commit " + action);
  prior = JSON.stringify(JSON.parse(result).proof);
}
await op(owner, "found", "");
const policy = () => op(owner, "policy", JSON.stringify(meshPolicy(rules)), o);
await policy();
await op(owner, "admit", manager.id);
await op(owner, "promote", manager.id, null, null, true);
await op(owner, "promote", manager.id, o, "controller");
rules.manager_keys = { [manager.id]: m.pub };
rules.add = "manager";
await policy();
await op(manager, "admit", guest.id, null, null, true);
await op(manager, "admit", guest.id, m, "admit");
await op(manager, "remove", guest.id, o, "remove");
console.log(
  "Signed owner policy, role grant, delegated admission and removal verified. Missing seals rejected.",
);
