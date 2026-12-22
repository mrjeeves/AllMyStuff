import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { newRefreshFlow, runRefresh, summarizeRefresh } from "./refresh-flow.ts";
import { WindowRefresh } from "./window-refresh.ts";

const ok = async () => true;
const jobs = { scan: ok, inventory: ok, meshes: ok, devices: ok, updates: ok, alwaysOn: ok };

test("window hooks follow the device read even on partial failure and stay busy until settled", async () => {
  const view = new WindowRefresh();
  const otherWindow = new WindowRefresh();
  const devices = Promise.withResolvers();
  const cache = Promise.withResolvers();
  const calls = [];
  otherWindow.subscribe(() => calls.push("other"));
  view.subscribe(() => { calls.push("broken"); throw new Error("failed to redraw"); });
  view.subscribe(() => { calls.push("cache"); return cache.promise; });
  const flow = newRefreshFlow(true);
  const warnings = [];
  const run = runRefresh(flow, {
    ...jobs, scan: async () => { throw new Error("offline"); },
    devices: () => devices.promise, view: () => view.run(),
  }, label => warnings.push(label), 0);
  await settle();
  assert.deepEqual(calls, []);
  devices.resolve();
  await settle();
  assert.deepEqual(calls, ["broken", "cache"]);
  assert.equal(summarizeRefresh(flow).busy, true);
  cache.resolve();
  await run;
  assert.equal(summarizeRefresh(flow).busy, false);
  assert.equal(summarizeRefresh(flow).failed, true);
  assert.deepEqual(warnings, ["Device scan", "This window"]);
});

test("closing a view cancels its pending hook and prevents future calls", async () => {
  const view = new WindowRefresh();
  const cache = Promise.withResolvers();
  let signal;
  let calls = 0;
  const close = view.subscribe(s => { calls++; signal = s; return cache.promise; });
  const run = view.run();
  await settle();
  assert.equal(signal.aborted, false);
  close();
  await run;
  assert.equal(signal.aborted, true);
  cache.reject(new Error("late result"));
  await view.run();
  assert.equal(calls, 1);
});

test("parallel jobs report independently, then wait for both desktop checks", async () => {
  const flow = newRefreshFlow(true);
  const scan = Promise.withResolvers();
  const inventory = Promise.withResolvers();
  const devices = Promise.withResolvers();
  const updates = Promise.withResolvers();
  const alwaysOn = Promise.withResolvers();
  const work = runRefresh(flow, {
    ...jobs,
    scan: () => scan.promise,
    inventory: () => inventory.promise,
    devices: ({ report }) => {
      report("Reading devices · Mesh 2 of 6");
      return devices.promise;
    },
    updates: () => updates.promise,
    alwaysOn: () => alwaysOn.promise,
  }, assert.fail, 0);

  assert.equal(summarizeRefresh(flow).running, 4);
  await settle();
  assert.equal(flow.meshes.state, "done");
  assert.equal(flow.scan.state, "running");
  assert.equal(flow.devices.state, "queued");
  scan.resolve();
  await settle();
  assert.equal(flow.inventory.state, "running");
  assert.equal(flow.devices.state, "queued");
  inventory.resolve();
  await settle();
  assert.match(summarizeRefresh(flow).detail, /Mesh 2 of 6/);
  devices.resolve();
  await settle();
  assert.equal(summarizeRefresh(flow).running, 2);
  updates.resolve(true);
  await settle();
  assert.equal(summarizeRefresh(flow).finished, 5);
  assert.equal(summarizeRefresh(flow).busy, true);
  assert.equal(summarizeRefresh(flow).detail, flow.alwaysOn.detail);
  alwaysOn.resolve(true);
  await work;
  assert.equal(summarizeRefresh(flow).finished, 6);
  assert.equal(summarizeRefresh(flow).busy, false);
});

test("failed checks do not cancel the remaining reads or fill the ring", async () => {
  const flow = newRefreshFlow(true);
  const meshes = Promise.withResolvers();
  const warnings = [];
  const work = runRefresh(flow, {
    ...jobs,
    scan: async () => { throw new Error("scan failed"); },
    meshes: () => meshes.promise,
    alwaysOn: async () => false,
  }, label => warnings.push(label), 0);

  await settle();
  assert.equal(flow.inventory.state, "done");
  assert.equal(flow.devices.state, "queued");
  meshes.reject(new Error("mesh offline"));
  await work;
  assert.equal(flow.devices.state, "done");
  assert.deepEqual(warnings, ["Device scan", "Meshes"]);
  const result = summarizeRefresh(flow);
  assert.equal(result.finished, 3);
  assert.equal(result.busy, false);
  assert.equal(result.failed, true);
  assert.match(result.detail, /Always On/);
});

test("browser refresh checks the deployed app without querying native services", async () => {
  const flow = newRefreshFlow(false, true);
  let checks = 0;
  await runRefresh(flow, {
    ...jobs, alwaysOn: assert.fail, updates: async () => { checks++; },
  }, assert.fail, 0);
  assert.equal(checks, 1);
  assert.equal(flow.updates.state, "done");
  assert.equal(summarizeRefresh(flow).finished, 5);
});

test("mobile skips desktop checks and distinguishes pending connections from success", async () => {
  const flow = newRefreshFlow(false);
  await runRefresh(flow, {
    ...jobs,
    devices: async progress => { progress.connecting = true; },
    updates: assert.fail,
    alwaysOn: assert.fail,
  }, assert.fail, 0);
  const result = summarizeRefresh(flow);
  assert.equal(result.checks.length, 4);
  assert.equal(result.finished, 3);
  assert.equal(result.busy, false);
  assert.equal(result.connecting, true);
  assert.equal(result.failed, false);
});

test("instant results appear one at a time, 750 ms apart, without delaying work", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(performance, "now", () => Date.now());
  const flow = newRefreshFlow(true);
  const started = [];
  const work = runRefresh(flow, Object.fromEntries(Object.keys(jobs).map(key =>
    [key, async () => { started.push(key); }])), assert.fail);
  await settle();
  assert.equal(started.length, 6);
  for (let n = 0; n < 6; n++) {
    t.mock.timers.tick(749);
    await settle();
    assert.equal(summarizeRefresh(flow).finished, n);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(summarizeRefresh(flow).finished, n + 1);
  }
  await work;
  assert.equal(summarizeRefresh(flow).busy, false);
});
