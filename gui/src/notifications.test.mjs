import { test } from "node:test";
import assert from "node:assert/strict";
import { content, defaults, incomingLines, NoticeGate, notify, onNotice, preferences, incomingSupport } from "./notifications.ts";

const now = 1_800_000_000_000;
const message = { kind: "chat", thread: "fleet:studio", id: "one", sender: "Sam", text: "Still there?" };
const request = { kind: "request", id: "secret-id", sender: "Alex", control: true };
const line = { ...message, at: now, author: "them" };

test("a snapshot, a receipt and older synchronized history stay quiet", () => {
  const incoming = (lines, previous = [], changed = [line.thread]) =>
    incomingLines(lines, previous, new Set(changed), "me", new Set(["me","laptop"]), now);
  assert.deepEqual(incoming([line], [], []), []);
  assert.deepEqual(incoming([line], [line]), []);
  assert.deepEqual(incoming([{...line, at: now - 120001}]), []);
  assert.deepEqual(incoming([{...line, author: "me"}]), []);
  assert.deepEqual(incoming([{...line, author: "laptop"}]), []);
  assert.deepEqual(incoming([line]), [line]);
  const internal = {...line, author: "laptop", thread: "own"};
  assert.deepEqual(incoming([internal], [], ["own"]), [internal]);
});

test("only live incoming Support lines are eligible on each side", () => {
  assert.equal(incomingSupport("technician", true, true), false);
  assert.equal(incomingSupport("client", true, false), true);
  assert.equal(incomingSupport("client", false, true), false);
  assert.equal(incomingSupport("technician", false, true), true);
  assert.equal(incomingSupport("technician", false, false), false);
});

test("defaults, explicit opt-in, disabled categories and corrupt preferences", () => {
  assert.deepEqual(preferences(null, true), defaults);
  assert.equal(preferences("?", false).enabled, false);
  assert.equal(preferences('{"previews":"false"}', true).previews, true);
  for (const [event, category] of [[message,"chat"], [{...message,kind:"supportChat"},"supportChat"], [request,"approvals"]]) {
    const opts = preferences(JSON.stringify({ [category]: false }), true);
    assert.equal(new NoticeGate().accept(event, opts, "", now), false);
    assert.equal(new NoticeGate().accept(event, {...defaults,enabled:false}, "", now), false);
  }
});

test("no repeats after focus changes, and independent threads with the same ID still alert", () => {
  const gate = new NoticeGate();
  assert.equal(gate.accept(message, defaults, message.thread, now), false);
  assert.equal(gate.accept(message, defaults, "", now + 1), false);
  assert.equal(gate.accept({...message, thread:"room:two"}, defaults, message.thread, now), true);
  assert.equal(gate.accept(request, defaults, "", now), true);
  assert.equal(gate.accept(request, defaults, "", now), false);
  assert.equal(gate.accept({...request, kind:"approved"}, defaults, "", now), true);
});

test("a chat burst cannot crowd out Support decisions", () => {
  const gate = new NoticeGate();
  const send = (id, at) => gate.accept({...message,id},defaults,"",at);
  for (let i = 0; i < 5; i++) assert.equal(send(String(i),now), true);
  assert.equal(send("six",now), false);
  assert.equal(gate.accept(request, defaults, "", now), true);
  assert.equal(send("seven",now+10000), true);
});

test("preview and request payloads are bounded plain text with no consent data", () => {
  assert.deepEqual(content(message, defaults.previews), {title:"Sam",body:"Still there?"});
  assert.deepEqual(content({...message,context:"Studio"}, false), {title:"Sam · Studio",body:"New message"});
  assert.equal(content({...message,text:"hey\n\u202e  there"},true).body, "hey there");
  assert.equal(Array.from(content({...message,text:"👩".repeat(200)},true).body).length,180);
  assert.deepEqual(content({...request, verification_code:"123456"},true),
    {title:"Support request",body:"Alex wants to view and control this device. Review in AllMyStuff."});
  assert.doesNotMatch(content({...request, control:false}, true).body, /control/);
  assert.match(content({...request, kind:"declined"},true).body,/declined/);
});

test("without the main window listener no other webview dispatches alerts", () => {
  const seen = [];
  notify(request);
  const stop = onNotice(e => seen.push(e));
  notify(message);
  stop();
  notify(request);
  assert.deepEqual(seen, [message]);
});
