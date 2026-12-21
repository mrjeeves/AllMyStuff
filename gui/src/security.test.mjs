import assert from "node:assert/strict";
import test from "node:test";
import {
  initialOptions,
  createPin,
  verify,
  expired,
  failed,
  validPin,
  isPolicy,
  readIncident,
} from "./security.ts";
import { savedLayouts, projectHome, routeHome, layoutKey, isPlacement } from "./saved-layouts.ts";
import { NoticeGate, historyItem, preferences } from "./notifications.ts";

test("30 minutes of AMS inactivity, including time away, with no other lock trigger", () => {
  const state = { active: 1000, locked: false, failures: 0, until: 0 };
  assert.equal(initialOptions.idle, 30);
  assert.equal(expired(initialOptions, state, 1800999), false);
  assert.equal(expired(initialOptions, state, 1801000), true);
  assert.equal(expired({ ...initialOptions, idle: 0 }, state, 1e10), false);
  assert.equal(expired({ ...initialOptions, idle: 0 }, { ...state, locked: true }, 1e10), true);
});

test("PIN and recovery are bound to one policy and never travel in clear", async () => {
  for (const s of ["1", "123", "12345a", "1234567890123", "1234 "]) assert.equal(validPin(s), false);
  assert.ok(validPin("0000") && validPin("123456789012"));
  const { policy, file } = await createPin("0842", initialOptions);
  assert.ok(isPolicy(policy));
  assert.ok(!isPolicy({ ...policy, attempts: 1000 }));
  assert.ok(!isPolicy({ ...policy, screen: 1 }));
  assert.ok(!JSON.stringify(policy).includes(JSON.parse(file).secret));
  assert.ok(!Object.hasOwn(policy, "pin"));
  assert.equal(await verify(policy, "0842"), true);
  assert.equal(await verify(policy, "0843"), false);
  assert.equal(await verify(policy, file, true), true);
  assert.equal(await verify({ ...policy, id: "other" }, file, true), false);
  assert.equal(await verify(policy, "malformed", true), false);
});

test("the last wrong PIN starts a fixed lockout and blocked submissions do not extend it", () => {
  const settings = { ...initialOptions, minutes: 10, attempts: 4 };
  let s = { active: 0, locked: false, failures: 0, until: 0 };
  for (let n = 1; n <= 3; n++) {
    s = failed(settings, s, n);
    assert.equal(s.until, 0);
    assert.equal(s.failures, n);
  }
  s = failed(settings, s, 10);
  assert.equal(s.until, 600010);
  assert.equal(failed(settings, s, 600009), s);
  assert.equal(failed(settings, s, s.until).failures, 1);
});

test("incident records are bounded to the actor and notifications only carry a route", () => {
  const row = {
    id: crypto.randomUUID(),
    device: "Phone",
    source: "phone",
    at: 1000,
    attempts: 3,
    until: 0,
    details: ["Support session"],
    images: [],
    evidence: "No images",
  };
  assert.ok(readIncident(row, "phone"));
  assert.equal(readIncident(row, "laptop"), null);
  assert.equal(readIncident({ ...row, images: ["https://example.org/image"] }, "phone"), null);
  const event = { kind: "security", id: row.id, sender: row.device, until: 0 };
  const note = historyItem(event, 1, 1000, false);
  assert.equal(note.messageId, row.id);
  assert.ok(!note.body.includes(row.device));
  const gate = new NoticeGate();
  assert.ok(gate.accept(event, preferences(null, false), ""));
  assert.ok(!gate.accept(event, preferences(null, false), ""));
});

test("layout edits are isolated, while installations, incident data and artwork remain shared", () => {
  const id = crypto.randomUUID(),
    metadata = { id: layoutKey(id), value: { name: "Studio" } };
  const home = [
    ":launcher/background",
    ":launcher/photo/1",
    ":launcher/quick-launch",
    ":launcher/widget/a",
    ":launcher/group/Tools",
  ].map((id) => ({ id, value: { base: true } }));
  const shared = [":launcher/art/abc", "studio.clock", ":security/policy"].map((id) => ({ id, value: {} }));
  const updates = routeHome(
    home.map((r) => ({ ...r, value: { base: false } })),
    id
  );
  const all = [metadata, ...home, ...updates, ...shared];
  assert.deepEqual(savedLayouts(all), [{ id, name: "Studio" }]);
  assert.deepEqual(projectHome(all, ""), [...home, ...shared]);
  assert.deepEqual(projectHome(all, id), [...home.map((r) => ({ ...r, value: { base: false } })), ...shared]);
  assert.deepEqual(routeHome(shared, id), shared);
  assert.equal(isPlacement(":launcher/art/abc"), false);
  assert.deepEqual(savedLayouts([{ ...metadata, deleted: true }]), []);
  assert.deepEqual(projectHome([{ id: layoutKey(id) + "/:security/policy", value: {} }], id), []);
});
