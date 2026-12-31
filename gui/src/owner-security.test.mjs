import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approvalMode,
  CodeWindow,
  createOwner,
  preparePin,
  openPin,
  wrapId,
  unlockOwner,
  needsWarning,
  parseChallenge,
  validUpdate,
  checkProof,
  prove,
  readRules,
} from "./owner-security.ts";

const scope = "studio",
  device = "desktop",
  pin = "223344";
const base = {
  scope,
  pin: btoa("x".repeat(32)),
  version: 1,
  revision: crypto.randomUUID(),
  previous: "",
  add: "allow",
  remove: "code",
  managers: "approval",
  keys: { desktop: { code: true, key: "" } },
};
const request = {
  scope,
  requester: "manager",
  target: "phone",
  current: "member",
  action: "remove",
  nonce: crypto.randomUUID(),
  expires: 90000,
  mode: "code",
  revision: base.revision,
};

test("an owner unlocks only their own vault and can rewrap without replacing the approval key", async () => {
  const vault = await createOwner(scope, device, pin);
  const key = await unlockOwner(scope, device, vault, pin);
  assert.equal(key.extractable, false);
  for (const args of [
    [scope, device, vault, "002244"],
    ["other", device, vault, pin],
    [scope, "other", vault, pin],
  ])
    await assert.rejects(unlockOwner(...args), /Owner PIN/);
  const old = await unlockOwner(scope, device, vault, pin, true);
  const updated = await createOwner(scope, device, "678901", old, vault.key);
  await assert.rejects(unlockOwner(scope, device, updated, pin));
  const key2 = await unlockOwner(scope, device, updated, "678901");
  const body = JSON.stringify(request);
  const { signature } = await prove(key2, device, "approval", body);
  assert.equal(await checkProof(vault.key, "approval", body, signature), true);
  assert.equal(await checkProof(vault.key, "owners", body, signature), false);
  assert.equal(
    await checkProof(
      vault.key,
      "approval",
      JSON.stringify({ ...request, nonce: crypto.randomUUID() }),
      signature,
    ),
    false,
  );
});

test("owner policy needs an enrolled signature, a fresh revision and an active code device for code rules", async () => {
  const vault = await createOwner(scope, device, pin);
  const key = await unlockOwner(scope, device, vault, pin);
  const first = { ...base, keys: { desktop: { key: vault.key, code: true } } };
  const signed = async (p) => {
    const body = JSON.stringify(p);
    return { body, ...(await prove(key, device, "owners", body)) };
  };
  const a = await signed(first);
  assert.ok(await validUpdate(scope, device, a, null, true));
  const second = {
    ...first,
    version: 2,
    previous: first.revision,
    revision: crypto.randomUUID(),
    managers: "code",
  };
  const b = await signed(second);
  assert.ok(await validUpdate(scope, device, b, a, true));
  assert.ok(!(await validUpdate(scope, "other", b, a, true)));
  assert.ok(!(await validUpdate(scope, device, b, b, true)));
  assert.ok(!(await validUpdate(scope, device, a, b, false)));
  assert.ok(
    !(await validUpdate(scope, device, { ...b, body: b.body.replace('"code"', '"allow"') }, a, false)),
  );
  assert.ok(!(await validUpdate(scope, device, await signed({ ...second, previous: "" }), a, true)));
  assert.throws(() =>
    readRules(
      { body: JSON.stringify({ ...second, keys: { desktop: { key: vault.key, code: false } } }) },
      scope,
    ),
  );
});

test("role and action decide approval, and a request cannot name another peer, fleet or expired session", () => {
  assert.equal(approvalMode(base, "member", "owner"), "owner");
  assert.equal(approvalMode(base, "owner", "controller"), "owner");
  assert.equal(approvalMode(base, "controller", "remove"), "approval");
  assert.equal(approvalMode(base, "member", "controller"), "approval");
  assert.equal(approvalMode(base, "new", "admit"), "allow");
  const parse = (change, now = 1) =>
    parseChallenge(JSON.stringify({ ...request, ...change }), scope, base, "manager", now);
  assert.deepEqual(parse({}), request);
  for (const change of [
    { mode: "allow" },
    { current: "owner" },
    { nonce: "x" },
    { scope: "other" },
    { requester: "unrelated" },
    { revision: "stale" },
    { action: "bogus" },
  ])
    assert.throws(() => parse(change));
  assert.throws(() => parse({}, 90000));
});

test("warn separately at three, four and every additional authenticator", () => {
  const p = structuredClone(base);
  for (let i = 2; i < 8; i++) {
    const d = "device" + i;
    p.keys[d] = { code: false };
    assert.equal(needsWarning(p, d), i > 2);
    p.keys[d].code = true;
    assert.equal(needsWarning(p, d), false);
  }
});

test("display rotates every 30 seconds, is single-use and closes after 90 seconds or five failed attempts", () => {
  const window = new CodeWindow(),
    key = {};
  window.start(key, 1000);
  const current = window.tick(1000).digits;
  assert.match(current, /^\d{6}$/);
  assert.equal(window.tick(30999).left, 1);
  assert.equal(window.tick(31000).left, 30);
  const next = window.tick(31000).digits;
  assert.equal(window.use(next, 31001), key);
  assert.equal(window.use(next, 31002), undefined);
  window.start(key, 1000);
  assert.equal(window.tick(91000).digits, "");
  window.start(key, 1000);
  for (let i = 0; i < 5; i++) assert.equal(window.use("wrong", 1002), undefined);
  assert.equal(window.tick(1003).digits, "");
});

test("One Owner PIN and recovery file unlock independent owner keys across rotations", async () => {
  const first = await preparePin(scope, pin);
  const a = await createOwner(scope, device, await openPin(scope, first.wrap, pin));
  const b = await createOwner(scope, "phone", await openPin(scope, first.wrap, pin));
  assert.notEqual(a.key, b.key);
  await assert.rejects(openPin("other", first.wrap, first.file, true));
  await assert.rejects(openPin(scope, first.wrap, '{"format":"ams.recovery/v1"}', true));
  const master = await openPin(scope, first.wrap, first.file, true, true);
  const next = await preparePin(scope, "314159", master);
  assert.equal(next.id, await wrapId(next.wrap));
  assert.notEqual(next.id, first.id);
  await assert.rejects(openPin(scope, next.wrap, first.file, true));
  await assert.rejects(openPin(scope, next.wrap, pin));
  for (const [id, v] of [
    [device, a],
    ["phone", b],
  ]) {
    const k = await unlockOwner(scope, id, v, await openPin(scope, next.wrap, "314159"));
    const proof = await prove(k, id, "approval", "specific action");
    assert.ok(await checkProof(v.key, "approval", "specific action", proof.signature));
    await assert.rejects(unlockOwner(scope, "stranger", v, master));
  }
});
