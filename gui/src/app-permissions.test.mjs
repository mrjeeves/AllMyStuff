import test from "node:test";
import assert from "node:assert/strict";
import {
  durationOf,
  expiration,
  durations,
  subject,
  decision,
  declared,
  reviewChoices,
  matchesReview,
  appRequests,
  startReview,
} from "./app-permissions.ts";
import { readInstallation, parsePackage, sharePackage, readApp } from "./fleet-apps.ts";

test("setup grants apply to one exact service and drive set", () => {
  const app = {
    format: "ams.app/v1",
    id: "work",
    name: "Work",
    view: "service",
    setup: {
      launch: "manual",
      services: [{ name: "Render", optional: false }],
      drives: [{ name: "Clips", optional: true }],
      apps: [],
    },
  };
  const r = readInstallation({
    app,
    mode: "hubs",
    source: "client",
    instance: crypto.randomUUID(),
    binding: { host: "studio", site: "tcp:5432" },
    attachments: { services: [{ host: "studio", site: "tcp:8443" }], drives: [{ host: "studio", id: "clips" }] },
  });
  const key = subject(r, "alex", "fleet");
  const prefs = { mode: "ask", choices: [] };
  assert.deepEqual(appRequests(r, true), ["service.use", "service.0", "drive.0"]);
  const rows = startReview(appRequests(r, true), prefs, true, true);
  rows[1].answer = "Block";
  prefs.choices = reviewChoices(prefs, r, key, rows).saved;
  assert.equal(decision(prefs, r, key, "drive.0"), "allow");
  assert.equal(decision(prefs, r, key, "drive.1"), "deny");
  assert.equal(decision(prefs, r, key, "service.0"), "deny");
  const changed = structuredClone(r);
  changed.attachments.drives[0].id = "assets";
  assert.equal(matchesReview(r, changed, r.instance), false);
  assert.equal(decision(prefs, changed, subject(changed, "alex", "fleet"), "drive.0"), "ask");
});
test("server, program and folder decisions are separate and scoped to the installation", () => {
  const r = readInstallation({
    app: {
      format: "ams.app/v1",
      name: "Clock",
      id: "studio.clock",
      view: "connection",
      client: { kind: "binary", server: true, program: "Clock", alternative: true },
    },
    mode: "hubs",
    source: "own",
    instance: "11111111-2222-3333-4444-aaaaaaaaaaaa",
    binding: { host: "studio", site: "tcp:5489" },
    folder: { host: "studio", id: "exports" },
  });
  assert.deepEqual(appRequests(r, true), ["service.use", "binary.launch", "folder.use"]);
  const key = subject(r, "here", "ours");
  const prefs = { mode: "ask", choices: [] };
  const rows = startReview(appRequests(r, true), prefs, true);
  rows[0].answer = "Allow";
  rows[1].answer = "Block";
  prefs.choices = reviewChoices(prefs, r, key, rows).saved;
  assert.equal(decision(prefs, r, key, "service.use"), "allow");
  assert.equal(decision(prefs, r, key, "binary.launch"), "deny");
  assert.equal(decision(prefs, r, key, "folder.use"), "ask");
  const changed = { ...r, folder: { ...r.folder, id: "other" } };
  assert.equal(matchesReview(r, changed, r.instance), false);
  assert.equal(decision(prefs, changed, subject(changed, "here", "ours"), "service.use"), "ask");
  assert.deepEqual(appRequests(parsePackage(JSON.stringify(sharePackage(r, "hosted"))), true), [
    "service.use",
    "folder.use",
  ]);
  assert.deepEqual(appRequests(parsePackage(JSON.stringify(sharePackage(r, "copy"))), true), ["binary.launch"]);
});

test("remembered permission terms use calendar months, including month ends and leap years", () => {
  assert.equal(durationOf(undefined), 6);
  assert.deepEqual(
    durations.map(([n]) => n),
    [1, 3, 6, 12, 36, 60, 120, 0]
  );
  const from = Date.UTC(2024, 0, 31, 13, 30);
  assert.equal(expiration(1, from), Date.UTC(2024, 1, 29, 13, 30));
  assert.equal(expiration(3, from), Date.UTC(2024, 3, 30, 13, 30));
  assert.equal(expiration(12, Date.UTC(2024, 1, 29)), Date.UTC(2025, 1, 28));
  assert.equal(expiration(120, from), Date.UTC(2034, 0, 31, 13, 30));
  assert.equal(expiration(0, from), null);
});

test("a remembered name stops at the deadline, stays blocked on denial and needs explicit indefinite approval", () => {
  const record = make(),
    key = scope(record);
  const stored = { subject: key, permission: "device.name", allowed: true, duration: 6, expires: 500 };
  const query = (now) => decision({ mode: "ask", choices: [stored] }, record, key, "device.name", now);
  assert.equal(query(499), "allow");
  assert.equal(query(500), "ask");
  stored.expires = null;
  assert.equal(query(501), "ask");
  stored.duration = 0;
  assert.equal(query(9999999999999), "allow");
  stored.allowed = false;
  assert.equal(query(9999999999999), "deny");
});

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

test("install and later reviews list only the connections and names the app can request", () => {
  const service = make("service");
  assert.deepEqual(appRequests(make(), true), ["fleet.mesh", "device.name"]);
  assert.deepEqual(appRequests(make(), false), ["device.name"]);
  assert.deepEqual(appRequests(make("room"), false), ["room.connect", "device.name"]);
  assert.deepEqual(appRequests(service, true), ["service.use", "device.name"]);
  assert.deepEqual(appRequests({ ...service, binding: undefined }, true), ["device.name"]);
  const prefs = { mode: "ask", choices: [], duration: 36 };
  assert.deepEqual(startReview(["service.use"], prefs, true), [
    { permission: "service.use", answer: "Later", duration: 36 },
  ]);
  assert.equal(startReview(["device.name"], prefs, false)[0].duration, null);
  assert.deepEqual(startReview(["service.use"], prefs, true, true), [
    { permission: "service.use", answer: "Allow", duration: 36 },
  ]);
  assert.equal(startReview(["device.name"], { ...prefs, mode: "block" }, false, true)[0].answer, "Later");
  assert.deepEqual(startReview(["device.name"], prefs, false, true), [
    { permission: "device.name", answer: "Allow", duration: null },
  ]);
});

test("only the installation just reviewed can receive the selected permissions", () => {
  const record = make("service");
  record.app.requests["fleet.name"] = "Label the server.";
  const installed = structuredClone(record);
  installed.app.requests = Object.fromEntries(Object.entries(record.app.requests).reverse());
  const match = (value) => matchesReview(record, value, record.instance);
  assert.ok(match(installed));
  assert.ok(!match({ ...installed, instance: "different" }));
  assert.ok(!match({ ...installed, binding: { ...record.binding, host: "another" } }));
  assert.ok(!match({ ...installed, source: "client" }));
  assert.ok(!match({ ...installed, mode: "mesh" }));
  installed.app.requests["fleet.name"] = "Change of purpose.";
  assert.ok(!match(installed));
});

test("mesh, service and public connections share the same expiry rules as names", () => {
  for (const [view, p] of [
    ["room", "room.connect"],
    ["service", "service.use"],
    ["checklist", "fleet.mesh"],
  ]) {
    const record = make(view),
      key = scope(record);
    for (const allowed of [true, false]) {
      const saved = { subject: key, permission: p, allowed, duration: 3, expires: 200 };
      const query = (now) => decision({ mode: "ask", duration: 6, choices: [saved] }, record, key, p, now);
      assert.equal(query(199), allowed ? "allow" : "deny");
      assert.equal(query(200), "ask");
      delete saved.expires;
      assert.equal(query(199), "ask");
      saved.duration = 0;
      saved.expires = null;
      assert.equal(query(300), allowed ? "allow" : "deny");
    }
  }
});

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
  const prefs = {
    mode: "ask",
    choices: [
      { subject: key, permission: "device.name", allowed: true, duration: 6, expires: Date.now() + 86400000 },
    ],
  };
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

test("one review can remember mixed durations, leave a decision open or keep it in this session", () => {
  const record = make();
  record.app.requests["fleet.name"] = "Label the checklist.";
  const key = scope(record),
    now = Date.UTC(2026, 0, 31);
  const prefs = { mode: "ask", choices: [] };
  const rows = [
    { permission: "fleet.mesh", answer: "Allow", duration: 6 },
    { permission: "device.name", answer: "Block", duration: 1 },
    { permission: "fleet.name", answer: "Later", duration: 0 },
  ];
  const result = reviewChoices(prefs, record, key, rows, now);
  assert.deepEqual(result.temporary, {});
  assert.equal(result.saved.length, 2);
  assert.deepEqual(prefs.choices, []);
  const decided = { ...prefs, choices: result.saved };
  assert.equal(decision(decided, record, key, "fleet.mesh", now), "allow");
  assert.equal(decision(decided, record, key, "fleet.name", now), "ask");
  assert.equal(decision(decided, record, key, "device.name", now), "deny");
  assert.equal(decision(decided, record, key, "device.name", expiration(1, now)), "ask");
  assert.equal(decision(decided, record, key, "fleet.mesh", expiration(1, now)), "allow");
  rows[2] = { permission: "fleet.name", answer: "Allow", duration: null };
  rows[0].duration = 0;
  const mixed = reviewChoices(prefs, record, key, rows, now);
  assert.deepEqual(mixed.temporary, { "fleet.name": true });
  assert.equal(mixed.saved[0].expires, null);
  assert.equal(mixed.saved.length, 2);
  assert.deepEqual(reviewChoices({ ...prefs, mode: "once" }, record, key, rows), {
    temporary: { "fleet.mesh": true, "device.name": false, "fleet.name": true },
    saved: [],
  });
});

test("a policy change, conflicting choice, duplicate or undeclared row invalidates the whole review", () => {
  const record = make(),
    key = scope(record),
    prefs = { mode: "ask", choices: [] };
  const mesh = { permission: "fleet.mesh", answer: "Allow", duration: null };
  const name = { permission: "device.name", answer: "Allow", duration: 6 };
  const rows = [mesh, name];
  const otherWindow = reviewChoices(prefs, record, key, [{ ...name, answer: "Block" }]);
  assert.equal(reviewChoices({ ...prefs, choices: otherWindow.saved }, record, key, rows), undefined);
  assert.equal(reviewChoices({ ...prefs, mode: "block" }, record, key, rows), undefined);
  assert.equal(reviewChoices(prefs, record, key, [...rows, mesh]), undefined);
  assert.equal(reviewChoices(prefs, record, key, [...rows, { ...name, permission: "service.use" }]), undefined);
});
