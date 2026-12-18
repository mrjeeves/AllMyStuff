import assert from "node:assert/strict";
import { test } from "node:test";
import { publicationQueue, subscribeRoom } from "./browser-relay.mjs";

test("simultaneous ICE gathering fits the legacy 50/s bucket and cancels a departing room", () => {
  let now = 0, job, credit = 50, last = 0;
  const sent = [];
  const queue = publicationQueue((room, i) => {
    credit = Math.min(50, credit + (now - last) * 0.05);
    assert.ok(credit >= 1, "the legacy relay should accept every publication");
    credit--;
    last = now;
    sent.push([room, i]);
  }, () => now, (fn, delay) => {
    job = () => { now += delay; fn(); };
    return 1;
  }, () => { job = undefined; });
  for (let i = 0; i < 150; i++) assert.ok(queue.push(i % 2, i));
  assert.equal(sent.length, 32);
  queue.remove(1);
  while (job) {
    const fire = job;
    job = undefined;
    fire();
  }
  assert.deepEqual(sent.filter(([room]) => room === 0).map(([, i]) => i),
    Array.from({length:75}, (_, i) => 2 * i));
  assert.equal(sent.filter(([room]) => room === 1).length, 16);
  assert.ok(now < 3000);
});

test("resuming a suspended tab discards stale offers before the next send", () => {
  let now = 0, wake;
  const sent = [];
  const queue = publicationQueue((_, i) => sent.push(i), () => now, fn => { wake = fn; return 1; });
  for (let i = 0; i < 80; i++) queue.push("phone", i);
  assert.equal(sent.length, 32);
  now = 15_000;
  queue.push("phone", "fresh");
  wake();
  assert.equal(sent.length, 33);
  assert.equal(sent.at(-1), "fresh");
});

function fixture(t) {
  const sockets = [];
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    sent = [];
    constructor() { super(); sockets.push(this); }
    open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
    receive(...frame) { this.dispatchEvent(new MessageEvent("message", {data: JSON.stringify(frame)})); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.dispatchEvent(new Event("close"));
    }
  }
  const original = globalThis.WebSocket;
  globalThis.WebSocket = Socket;
  t.after(() => {
    for (const socket of sockets) socket.close();
    globalThis.WebSocket = original;
  });
  function room(mesh, device = "phone", shared = true) {
    const frames = [];
    const member = subscribeRoom({
      url: "wss://test.invalid", device, mesh, shared,
      subscriptions: () => ["presence", "negotiation"].map(sub => JSON.stringify(["REQ", sub, {"#r": [mesh]}])),
      opened() {}, lost() { frames.push(["lost"]); }, message(frame) { frames.push(frame); }, sent() {},
    });
    return {member, frames};
  }
  return {sockets, room};
}

test("a scoped relay isolates subscriptions, cancellations and identity boundaries", t => {
  const { sockets, room } = fixture(t);
  const first = room("fleet"), other = room("mesh");
  assert.equal(sockets.length, 1);
  const [ws] = sockets;
  ws.open();
  assert.equal(ws.sent.length, 2);
  ws.receive("EOSE", ws.sent[0][1], "mom-room-v1");
  assert.equal(ws.sent.length, 4);
  ws.receive("EVENT", ws.sent[3][1], {id:"other"});
  assert.deepEqual(other.frames, [["EVENT", "negotiation", {id:"other"}]]);
  assert.equal(first.frames.length, 1);
  first.member.close();
  assert.deepEqual(ws.sent.slice(-2), ws.sent.slice(0,2).map(req => ["CLOSE",req[1]]));
  assert.equal(ws.readyState, 1);
  ws.receive("EVENT", ws.sent[0][1], {id:"late"});
  assert.equal(first.frames.length, 2);
  room("different", "another-device");
  room("claim", "phone", false);
  assert.equal(sockets.length, 3);
  ws.close();
  assert.deepEqual(other.frames.at(-1), ["lost"]);
});

test("an old relay keeps independent sockets, and a cancelled pending join stays gone", t => {
  const { sockets, room } = fixture(t);
  room("first");
  const second = room("second");
  room("cancelled").member.close();
  sockets[0].open();
  sockets[0].receive("EOSE", sockets[0].sent[0][1]);
  assert.equal(sockets.length, 2);
  sockets[1].open();
  sockets[0].close();
  assert.equal(second.frames.length, 0);
  assert.equal(sockets[1].sent.length, 2);
});
