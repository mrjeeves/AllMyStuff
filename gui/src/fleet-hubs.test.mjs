import { test } from "node:test";
import assert from "node:assert/strict";
import { initialModes, plannedLinks, recommendHubs } from "./fleet-hubs.ts";

const observed = {
  observedHours: 86, confidence: .8, availability: .99, disconnects: 2,
  averageLatencyMs: 15, throughputMbps: 80, successes: 30, failures: 0, operationReliability: 1,
};
const device = (id, extra = {}) => ({ id, online: true, computer: true, mode: "auto", profile: observed, ...extra });

test("planned connections include every hub pair and clamp to available hubs", () => {
  assert.equal(plannedLinks(16, 4, 2), 30);
  assert.equal(plannedLinks(16, 1, 2), 15);
  assert.equal(plannedLinks(16, 16, 2), 120);
  assert.equal(plannedLinks(16, 0, 2), 0);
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
