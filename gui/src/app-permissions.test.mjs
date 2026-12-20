import test from "node:test";
import assert from "node:assert/strict";
import { subject, decision, declared } from "./app-permissions.ts";
import { readInstallation, parsePackage, sharePackage, readApp } from "./fleet-apps.ts";

const make = (view = "checklist") =>
  readInstallation({
    source: "own",
    instance: "12345678-90ab-1234-1234-abcdef123456",
    mode: "hubs",
    app: {
      format: "ams.app/v1",
      id: "studio.test",
      name: "Studio",
      view,
      requests: { "device.name": "Label this workspace." },
      ...(view === "room" ? { signal: "wss://room.example.org" } : {}),
    },
    binding: view === "service" ? { host: "myhost", site: "tcp:3000" } : undefined,
  });
const scope = (record) => subject(record, "my-device", "my-fleet");

test("a manifest has a closed request vocabulary and cannot supply a permission decision", () => {
  const record = make();
  assert.ok(declared(record, "device.name"));
  for (const p of ["fleet.name", "terminal", "service.use", "room.connect", "files.read", "__proto__"])
    assert.ok(!declared(record, p));
  for (const requests of [
    { "device.name": true },
    { "device.name": "" },
    { files: true },
    { terminal: "reason" },
    { "fleet.members": "List everyone" },
  ])
    assert.throws(() => readApp({ ...record.app, requests }));
  assert.throws(() => parsePackage(JSON.stringify({ ...record.app, instance: record.instance })));
  assert.throws(() => readApp({ ...record.app, grants: { allowed: true } }));
  assert.ok(!JSON.stringify(sharePackage(record, "copy")).includes(record.instance));
});

test("the mesh handle, service and room are mutually exclusive", () => {
  for (const [view, expected] of [
    ["room", "room.connect"],
    ["checklist", "fleet.mesh"],
    ["service", "service.use"],
  ])
    assert.deepEqual(
      ["room.connect", "fleet.mesh", "service.use"].filter((p) => declared(make(view), p)),
      [expected]
    );
});

test("remembered decisions are local, per permission and bound to the reviewed installation", () => {
  const record = make("service"),
    key = scope(record);
  const prefs = { mode: "ask", choices: [{ subject: key, permission: "device.name", allowed: true }] };
  assert.equal(decision(prefs, record, key, "device.name"), "allow");
  assert.equal(decision(prefs, record, key, "fleet.name"), "deny");
  assert.equal(decision(prefs, record, key, "service.use"), "ask");
  assert.equal(decision({ ...prefs, mode: "once" }, record, key, "device.name"), "ask");
  assert.equal(decision({ ...prefs, mode: "block" }, record, key, "device.name"), "deny");
  for (const other of [
    subject(record, "their-device", "my-fleet"),
    subject(record, "my-device", "another"),
    scope({ ...record, instance: "new" }),
    scope({ ...record, binding: { host: "new", site: "tcp:3000" } }),
    scope({ ...record, app: { ...record.app, version: "2.0.0" } }),
    scope({ ...record, app: { ...record.app, requests: { "device.name": "Changed purpose" } } }),
  ])
    assert.equal(decision(prefs, record, other, "device.name"), "ask");
  prefs.choices[0].allowed = false;
  assert.equal(decision(prefs, record, key, "device.name"), "deny");
});

test("public definitions cannot address local network services or arbitrary protocols", () => {
  const record = make("room");
  for (const signal of [
    "wss://127.0.0.1",
    "wss://192.168.1.10",
    "wss://[::1]",
    "wss://intranet",
    "wss://my.lan",
    "wss://host.example.org:8080",
    "file:///example",
  ])
    assert.throws(() => readApp({ ...record.app, signal }));
  for (const stun of ["stun:127.0.0.1:3478", "stun:host.example.org:22", "turn:example.org:3478"])
    assert.throws(() => readApp({ ...record.app, stun }));
});
