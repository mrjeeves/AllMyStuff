import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { serve } from "../examples/app-rooms/server.mjs";
import { readApp, parsePackage, readInstallation, sharePackage, neighbors, modes } from "./fleet-apps.ts";

const app = { format: "ams.app/v1", id: "studio.notes", name: "Notes", view: "checklist" };
const room = { ...app, view: "room", signal: "wss://rooms.example.org" };
const binding = { host: "device", site: "tcp:3000" };
const parse = (value) => parsePackage(JSON.stringify(value));

test("a user app declares its desktop placement and Overview contributions", () => {
  const a = parse({
    ...app,
    desktop: "main-if-open",
    overview: { recent: false, small: "Read", large: "Read notes" },
  });
  assert.equal(a.app.desktop, "main-if-open");
  assert.deepEqual(a.app.overview, { recent: false, attention: true, small: "Read", large: "Read notes" });
  assert.equal(parse(app).app.desktop, "window");
});

test("invitations separate client installation, hosted access and independent copies", () => {
  const record = readInstallation({ app: { ...app, view: "service" }, source: "own", mode: "hubs", binding });
  for (const type of ["client", "hosted"]) {
    const invite = sharePackage(record, type);
    const installed = parse(invite);
    assert.deepEqual(installed.binding, binding);
    assert.equal(installed.source, type);
    assert.throws(() => sharePackage(installed, "copy"));
    assert.throws(() => parse({ ...invite, binding: undefined }));
    assert.throws(() => parse({ ...invite, binding: { ...binding, credential: "never" } }));
    assert.throws(() => parse({ ...invite, binding: { ...binding, site: "tcp:65536" } }));
  }
  const copy = sharePackage(record, "copy");
  assert.equal(parse(copy).binding, undefined);
  assert.throws(() => parse({ ...copy, binding }));
  assert.throws(() => sharePackage(parse(app), "hosted"));
});

test("a package and a replicated record pass the same closed schema", () => {
  for (const bad of [
    { id: "a:b" },
    { view: "script" },
    { name: " " },
    { name: "a\u202etxt" },
    { command: "run" },
    { desktop: "https://example.org" },
    { overview: { recent: "true" } },
    { overview: { script: "x" } },
    { network: { supported: ["ring"] } },
    { version: "latest" },
    { signal: "wss://unrelated.example.org" },
  ]) {
    assert.throws(() => parse({ ...app, ...bad }));
    assert.throws(() => readInstallation({ app: { ...app, ...bad }, source: "own", mode: "hubs" }));
  }
  assert.throws(() => parsePackage(" ".repeat(6145)));
  for (const signal of [
    "http://example.org",
    "ws://example.org",
    "wss://user:pass@host/",
    "wss://host/?token=x",
  ]) {
    assert.throws(() => readApp({ ...room, signal }));
  }
  assert.throws(() => readApp({ ...room, stun: "https://test.example.org" }));
});

test("required or preferred modes must actually be supported", () => {
  assert.equal(parse({ ...room, network: { supported: ["ring"] } }).mode, "ring");
  assert.equal(parse({ ...room, network: { supported: modes, preferred: "full_mesh" } }).mode, "full_mesh");
  for (const network of [
    { supported: [] },
    { supported: ["ring", "ring"] },
    { supported: ["new"] },
    { supported: ["ring"], preferred: "hubs" },
  ])
    assert.throws(() => parse({ ...room, network }));
});

test("room graphs are symmetric with the creator as hub and wraparound ring edges", () => {
  const people = [..."abcdefgh"];
  for (const mode of modes)
    for (const id of people) {
      const adjacent = neighbors(people, id, mode);
      assert.ok(!adjacent.includes(id));
      for (const other of adjacent) assert.ok(neighbors(people, other, mode).includes(id));
    }
  assert.deepEqual(neighbors(people, "b", "hubs"), ["a"]);
  assert.deepEqual(neighbors(people, "a", "ring"), ["b", "c", "g", "h"]);
  assert.equal(neighbors(people, "d", "full_mesh").length, 7);
  assert.deepEqual(neighbors(people, "stranger", "ring"), []);
});

async function fixture(t, timeout) {
  const server = serve(0, timeout);
  await once(server, "listening");
  t.after(() => {
    for (const ws of server.clients) ws.terminate();
    server.close();
  });
  return async (type, extra = {}) => {
    const ws = new WebSocket("ws://127.0.0.1:" + server.address().port, "ams-room-v1");
    const queue = [],
      pending = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);
      if (pending.length) pending.shift()(msg);
      else queue.push(msg);
    });
    const closed = once(ws, "close");
    await once(ws, "open");
    const send = (data) => ws.send(JSON.stringify(data));
    send({ type, app: "studio.room", mode: "hubs", ...extra });
    return {
      ws,
      send,
      closed,
      read: () => (queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => pending.push(r))),
    };
  };
}

test("numbers are scoped by app and mode, declining keeps the host available", { timeout: 5000 }, async (t) => {
  const client = await fixture(t);
  const host = await client("host"),
    { code } = await host.read();
  assert.match(code, /^\d{9}$/);
  for (const mismatch of [{ app: "other" }, { mode: "ring" }]) {
    const wrong = await client("join", { code, ...mismatch });
    assert.equal((await wrong.closed)[0], 1008);
  }
  const guest = await client("join", { code });
  const review = await host.read();
  assert.equal(review.type, "review");
  host.send({ type: "decline", id: review.id });
  assert.equal((await host.read()).type, "cancelled");
  await guest.closed;
  const next = await client("join", { code });
  assert.notEqual((await next.read()).id, review.id);
  next.send({ type: "accept", id: review.id });
  assert.equal((await next.closed)[0], 1008);
});

test("a match cannot relay signaling before both participants accept", { timeout: 5000 }, async (t) => {
  const client = await fixture(t);
  const a = await client("match");
  assert.equal((await a.read()).type, "waiting");
  const b = await client("match");
  const { id } = await a.read();
  assert.equal((await b.read()).id, id);
  a.send({ type: "accept", id });
  a.send({ type: "signal", kind: "offer", to: "unknown", sdp: "unapproved" });
  assert.equal((await a.closed)[0], 1008);
  await b.closed;
});

test("unmatched clients expire", { timeout: 5000 }, async (t) => {
  const client = await fixture(t, 150);
  const a = await client("match");
  assert.equal((await a.read()).type, "waiting");
  await a.closed;
});
