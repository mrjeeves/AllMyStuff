import test from "node:test";
import assert from "node:assert/strict";
import { chatChoices, fleetsOnMesh } from "./fleet-finder.ts";

const mesh = {key: "studio-34", label: "Studio"};
const networks = id => ({a:["Studio"], b:["studio-34","family"], c:["family"]})[id];
const chat = (key, peers, extra = {}) => ({
  kind:"fleet", key, peers:peers.map(id => ({ id, online:true })), ...extra,
});

test("find a fleet uses existing Chat routes, with desktop labels or web mesh IDs", () => {
  const direct = chat("fleet:friend", ["a","b"]);
  const visible = chat("fleet:mesh:other", ["b"]);
  const source = [direct, visible, chat("family", ["c"]), chat("unknown", ["d"])];
  assert.deepEqual(fleetsOnMesh(source, mesh, networks), [direct, visible]);
  assert.equal(fleetsOnMesh(source, mesh, networks)[0], direct);
});

test("finder excludes this fleet, groups, unavailable and offline contacts", () => {
  const mixed = chat("mixed", ["a","c"]);
  mixed.peers[0].online = false;
  const source = [mixed, chat("own", ["a"]), chat("group", ["a"], {kind:"group"}),
    chat("old", ["b"], {unavailable:"upgrade"}), chat("archived", ["a"], {inactive:true})];
  assert.deepEqual(fleetsOnMesh(chatChoices(source), mesh, networks), []);
});

test("Sharing keeps separate recipient IDs and hints even when names match", () => {
  const choice = (key, id, hint, online = true) => ({key, title:"Alex", hint, peers:[{ id, online }]});
  const source = [choice("direct:one","a","Office"), choice("fleet:two","b","Home"),
    choice("fleet:three","c","Studio"), choice("fleet:four","a","Laptop",false)];
  assert.deepEqual(fleetsOnMesh(source, mesh, networks), source.slice(0,2));
});
