import assert from "node:assert/strict";
import test from "node:test";
import { incomingShares } from "./browser-incoming.ts";
import { meshChat } from "./browser-visible.ts";

const me = "a".repeat(52), sibling = "b".repeat(52), source = "c".repeat(52);

test("only live verified mesh sessions can carry chat, and leaving drops the route", () => {
  const routes = meshChat({ browser_chat_thread: () => "fleet:mesh:pair" });
  const makeBook = () => ({ me, mesh_id:"my-proof", peers:{} });
  const link = mesh => ({
    config: { mesh }, session: { sendChannel: () => true },
    peers: [{ id:source, name:"Studio", presence:{ node:source, chat_fleet:{} } }],
  });
  const regular = link("studio");
  const ignored = ["home", "ams-direct-id", "amsclaim-test", "cecsupport-clients", "cec-123456789"].map(link);
  const snapshot = (...links) => {
    const book = makeBook();
    routes.update(book, links, "home");
    return book.peers[source];
  };
  assert.equal(snapshot(...ignored), undefined);
  const { thread } = snapshot(...ignored, regular);
  assert.equal(routes.receive(source, regular.session), thread);
  for (const other of ignored) assert.equal(routes.receive(source, other.session), undefined);
  assert.equal(routes.send(source, thread, "chat", {}), true);
  assert.equal(snapshot({ ...regular, peers:[] }).online, false);
  assert.equal(routes.send(source, thread, "chat", {}), false);
  assert.equal(routes.receive(source, regular.session), undefined);
  assert.equal(snapshot(...ignored), undefined);
});

test("a restore beats stale dismissals and never recreates a revoked grant", t => {
  const saved = new Map();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable:true,
    value:{ getItem:k=>saved.get(k), setItem:(k,v)=>saved.set(k,v) } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  });
  const id = "1".repeat(64);
  const grants = [{ id:"display" }, { id:"input" }];
  const sent = [];
  const incoming = incomingShares({ browser_incoming_key:()=>id }, me,
    (peer, msg) => sent.push([peer,msg]), () => ({ [source]:{ grants } }), () => {});
  incoming.reconcile("signed", new Set([sibling]));
  const stale = { type:"incoming", request:false, changes:{
    [id]: { revision:1, writer:sibling, dismissed:true },
  }};
  incoming.receive(source, stale);
  assert.deepEqual(incoming.snapshot()[source].grants, grants);
  incoming.receive(sibling, stale);
  assert.deepEqual(incoming.snapshot()[source].dismissed_grants, grants);
  incoming.change([{source,id:"display"}],false);
  assert.deepEqual(sent.at(-1)[1].changes[id], { revision:2, writer:me, dismissed:false });
  incoming.receive(sibling, stale);
  assert.deepEqual(incoming.snapshot()[source].grants, grants);
  incoming.change([{source,id:"input"}],true);
  incoming.reconcile("different", new Set());
  assert.deepEqual(incoming.snapshot()[source].grants, grants);
  incoming.reconcile("signed", new Set());
  assert.deepEqual(incoming.snapshot()[source].dismissed_grants, grants);
  grants.length = 0;
  incoming.project();
  assert.equal(incoming.snapshot()[source], undefined);
  assert.throws(()=>incoming.change([{source,id:"display"}],false), /changed/);
});
