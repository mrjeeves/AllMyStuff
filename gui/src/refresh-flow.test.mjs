import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as settle } from "node:timers/promises";
import { desktopProgress, newRefreshFlow, runRefresh, summarizeRefresh } from "./refresh-flow.ts";
import { WindowRefresh } from "./window-refresh.ts";
import { mockIPC, clearMocks } from "@tauri-apps/api/mocks";

const ok = async () => true;
const jobs = { scan: ok, inventory: ok, meshes: ok, devices: ok, updates: ok, alwaysOn: ok };

test("desktop startup waits for the local connection, device identity and settings in order",()=>{
  for(const [connected,identified,step] of [[false,false,0],[false,true,0],[true,false,1],[true,true,2]]){
    const progress=desktopProgress(connected,identified);
    assert.equal(progress.finished,step);
    assert.equal(progress.running,1);
    assert.equal(progress.failed,false);
    assert.equal(progress.checks[step].state,"running");
    assert.equal(progress.detail,progress.checks[step].detail);
  }
});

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

test("desktop Home sends one redraw to each open popout without echoing or repeating the network checks", async t => {
  globalThis.window = {crypto:globalThis.crypto};
  const listeners = new Map(), windows = new Set();
  mockIPC((cmd, args) => {
    if (cmd === "plugin:event|listen") {
      listeners.set(args.handler, args.event);
      return args.handler;
    }
    if (cmd === "plugin:event|unlisten") return listeners.delete(args.eventId);
    assert.equal(cmd, "plugin:event|emit");
    for (const [id,event] of listeners) {
      if (event === args.event) window.__TAURI_INTERNALS__.runCallback(id, args);
    }
  });
  t.after(async () => {
    for (const close of windows) close();
    await settle();
    clearMocks();
    delete globalThis.window;
  });
  const calls = [], errors = [];
  function open(name) {
    const view = new WindowRefresh();
    view.subscribe(() => calls.push(name));
    const close = view.connect(true, () => view.run(), e => errors.push(e));
    windows.add(close);
    return {view,close:() => { windows.delete(close); close(); }};
  }
  const home = open("home"), app = open("app"), files = open("files"), closed = open("closed");
  await import("@tauri-apps/api/event");
  await settle();
  closed.close();
  assert.equal(listeners.size, 3);
  await app.view.run();
  assert.deepEqual(calls, ["app"]);
  calls.length = 0;
  let checks = 0;
  const flow = newRefreshFlow(true);
  await runRefresh(flow, {...jobs, allWindows:true, meshes:async () => { checks++; },
    view:() => home.view.run(true)}, assert.fail, 0);
  await settle();
  assert.equal(flow.view.label, "All windows");
  assert.equal(checks, 1);
  assert.deepEqual(calls.sort(), ["app","files","home"]);
  assert.deepEqual(errors, []);
  files.close();
  calls.length = 0;
  home.view.subscribe(() => { throw Error("local hook failed"); });
  await assert.rejects(home.view.run(true), AggregateError);
  await settle();
  assert.deepEqual(calls.sort(), ["app","home"]);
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
