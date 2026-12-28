import { test } from "node:test";
import assert from "node:assert/strict";
import { tabProtocol, tabStream } from "./browser-stream.ts";

const id = "a".repeat(32);
const token = () => crypto.randomUUID();
test("only fleet members can probe a live host, and persistent preview sessions are incompatible", async () => {
  const replies = [];
  const host = tabStream({
    valid: (peer) => peer === "phone" || peer === "laptop",
    allowed: () => true,
    serve: async () => ({ available: true }),
    send: async (peer, packet) => { replies.push([peer, JSON.parse(packet.body).result.available]); },
  });
  for (const peer of ["outsider", "phone", "laptop"]) {
    for (const browser of ["ams-tab/1", tabProtocol])
      await host.receive(peer, { browser, token: token(), request: { action: "probe" } });
  }
  assert.deepEqual(replies, [["phone", true], ["laptop", true]]);
  host.close();
});
test("tab packets bind a reply to its requester and reassemble out of order", async () => {
  const chunks = [];
  let request;
  const client = tabStream({
    valid: () => true,
    send: async (_, packet) => {
      request = packet;
    },
  });
  const server = tabStream({
    valid: () => true,
    allowed: () => true,
    send: async (_, packet) => {
      chunks.push(packet);
    },
    serve: async () => ({ data: "/9j/" + "A".repeat(120000), title: "Héllo 🌎" }),
  });
  const reply = client.call("desktop", { action: "frame", id });
  await server.receive("phone", request);
  assert.equal(chunks.length, 3);
  await client.receive("other", { ...chunks[0], part: 0, count: 1, body: '{"result":{"title":"wrong host"}}' });
  for (const p of chunks.reverse()) await client.receive("desktop", p);
  const frame = await reply;
  assert.equal(frame.data.length, 120004);
  assert.equal(frame.title, "Héllo 🌎");
  server.close();
  client.close();
});
test("revocation during capture suppresses output and rejects follow-up actions", async () => {
  let calls = 0,
    allowed = true,
    replies = 0;
  const host = tabStream({
    valid: (peer) => peer === "phone",
    allowed: () => allowed,
    send: async () => {
      replies++;
    },
    serve: async () => {
      calls++;
      allowed = false;
      return { title: "sensitive" };
    },
  });
  const send = (peer, action) =>
    host.receive(peer, { browser: tabProtocol, token: token(), request: { action, id } });
  await send("other", "frame");
  await send("phone", "stop");
  await send("phone", "Runtime.evaluate");
  assert.equal(calls, 0);
  await send("phone", "frame");
  await send("phone", "text");
  assert.equal(calls, 1);
  assert.equal(replies, 0);
  host.close();
});
test("only one remote controller types into a tab until an explicit takeover", async () => {
  const who = [],
    responses = [];
  const host = tabStream({
    valid: () => true,
    allowed: () => true,
    send: async (_, p) => {
      responses.push(JSON.parse(p.body));
    },
    serve: async (peer, request) => {
      who.push([peer, request.action]);
      return { title: "ok" };
    },
  });
  const send = (peer, action, nonce = token()) =>
    host.receive(peer, { browser: tabProtocol, token: nonce, request: { action, id } });
  const nonce = token();
  await send("phone", "frame", nonce);
  await send("phone", "frame", nonce);
  await send("laptop", "text");
  assert.match(responses[1].error, /Another device/);
  await send("laptop", "take");
  await send("phone", "text");
  await send("laptop", "text");
  assert.deepEqual(who, [["phone", "frame"], ["laptop", "take"], ["laptop", "text"]]);
  host.close();
});
