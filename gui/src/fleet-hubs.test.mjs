import { test } from "node:test";
import assert from "node:assert/strict";
import { connectionType, hubHistoryLabel, initialModes, hubPlan, peerPlan, recommendHubs } from "./fleet-hubs.ts";

const observed = {
  observedHours: 86, confidence: .8, availability: .99, disconnects: 2,
  averageLatencyMs: 15, throughputMbps: 80, successes: 30, failures: 0, operationReliability: 1,
};
const device = (id, extra = {}) => ({ id, online: true, computer: true, mode: "auto", profile: observed, ...extra });

test("each Hub card distinguishes a real zero from missing measurements", () => {
  assert.equal(hubHistoryLabel(undefined), "Not yet measured · 0 h observed");
  assert.equal(hubHistoryLabel({observedHours:0, availability:.5}), "Not yet measured · 0 h observed");
  assert.equal(hubHistoryLabel(undefined,"Unavailable"), "Unavailable · 0 h observed");
  assert.equal(hubHistoryLabel({observedHours:101, availability:.981}), "98% available · 101 h observed");
  assert.equal(hubHistoryLabel({observedHours:.02, availability:0}), "0% available · <0.1 h observed");
  assert.equal(hubHistoryLabel(observed, undefined, true), "99% runtime · 86 h observed");
});

test("self uses the same reliability threshold after fleet observations arrive", () => {
  const self = profile => recommendHubs([device("self", {localService:true, profile})], 2);
  assert.deepEqual(self({...observed, availability:.5, observedHours:5}), ["self"]);
  assert.deepEqual(self({...observed, availability:.5, observedHours:6}), []);
  assert.deepEqual(self(observed), ["self"]);
  assert.deepEqual(recommendHubs([device("self", {localService:false})], 2), ["self"]);
});

test("the fleet overview and selector agree on signed and legacy policies", () => {
  assert.equal(connectionType(undefined).label, "Full Mesh");
  assert.equal(connectionType({kind:"ring"}).label, "Ring");
  assert.equal(connectionType({kind:"hubs"}).label, "Hub");
  assert.equal(connectionType({kind:"star"}).label, "Hub");
});

test("online link estimates count each pair once, including incoming Ring shortcuts", () => {
  const ids = Array.from({length:16}, (_, i) => String(i));
  assert.equal(peerPlan(ids).total, 120);
  assert.equal(peerPlan(ids, 3).total, 32);
  assert.equal(peerPlan(ids, 2).total, 16);
  assert.equal(peerPlan(ids.slice(0, 4), 3).total, 6);
  assert.equal(peerPlan(ids.slice(0, 4), 3).links.get("0"), 3);
  assert.equal(peerPlan(ids.slice(0, 5), 3).total, 10);
  assert.equal(peerPlan(ids.slice(0, 6), 3).total, 12);
  assert.equal(peerPlan(ids.slice(0, 6)).total, 15);
  assert.equal(peerPlan([]).total, 0);
  assert.equal(peerPlan(["solo"], 3).links.get("solo"), 0);
  assert.equal(hubPlan(ids, ids.slice(0, 4), 2).total, 30);
  assert.equal(hubPlan(ids, ["0"], 2).total, 15);
  assert.equal(hubPlan(ids, ids, 2).total, 120);
});

test("assign hubs before checking presence, never counting a missing endpoint", () => {
  const plan = hubPlan(["a","b","x","y","z","u"], ["a","b","c"], 2);
  assert.equal(plan.available, 2);
  assert.equal(plan.total, 8);
  assert.deepEqual(Object.fromEntries(plan.links), {a:5,b:4,x:1,y:2,z:2,u:2});
  const missing = hubPlan(["x","y"], ["c"], 1);
  assert.equal(missing.total, 0);
  assert.equal(missing.isolated, 2);
});

test("honor manual choices while keeping offline, unobserved and unsuitable peers out of Auto", () => {
  const options = [
    device("manual", {mode: "always", online: false}), device("banned", {mode: "never"}),
    device("offline", {online: false}), device("new", {profile: undefined}), device("phone", {computer: false}),
    device("sleepy", {profile: {...observed, availability:.2}}), device("local", {profile: undefined, localService:true}),
    device("short", {profile: {...observed, observedHours: .5}}), device("good"),
  ];
  assert.deepEqual(recommendHubs(options, 2), ["manual", "good", "local"]);
  assert.deepEqual(recommendHubs([device("new", {profile: undefined})], 2), []);
});

test("recommend a diverse set when drops recur together, without overreacting to one drop", () => {
  const a = device("a", {disconnectHours:[4, 8]});
  const b = device("b", {disconnectHours:[4, 8]});
  const c = device("c", {disconnectHours:[7, 9], profile:{...observed,availability:.96}});
  assert.deepEqual(recommendHubs([c,b,a], 2), ["a","c"]);
  assert.deepEqual(recommendHubs([c,{...b,disconnectHours:[4]},a], 2), ["a","b"]);
  assert.deepEqual(recommendHubs([c,b,{...a,mode:"always"}], 2), ["a","c"]);
  assert.equal(recommendHubs(Array.from({length:16}, (_, i) => device(String(i))), 2).length, 4);
});

test("a current signed hub overrides outdated local exclusions and removed devices are ignored", () => {
  const ids = ["a","b","c","d"];
  const saved = JSON.stringify({a:"auto",b:"never",c:"never",d:"always",stale:"always"});
  assert.deepEqual(initialModes(ids, ["a","b"], saved), {a:"auto",b:"always",c:"never",d:"auto"});
  assert.deepEqual(initialModes(["a"], ["a"], "bad data"), {a:"always"});
});
