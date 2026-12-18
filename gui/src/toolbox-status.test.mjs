import test from "node:test";
import assert from "node:assert/strict";
import { toolboxSchedule, readToolboxStatus, saveToolboxStatus, toolboxStatusKey, toolboxOverview } from "./toolbox-status.ts";

test("unmeasured Mac disk activity counts as neither an alert nor a pass", () => {
  const disk = { id: "disk_io", state: "unknown" };
  const memory = { id: "memory", state: "passed" };
  const healthy = { total: 1, passed: 1, alerts: [] };
  assert.deepEqual(toolboxOverview([memory, { ...disk, unsupported: true }], ""), healthy);
  for (const os of ["macOS 15", "MacIntel", "Darwin"]) {
    assert.deepEqual(toolboxOverview([memory, disk], os), healthy);
  }
  for (const os of ["Windows 11", "Linux", ""]) {
    assert.deepEqual(toolboxOverview([disk], os).alerts, [disk]);
  }
  const busy = { ...disk, state: "attention" };
  const missing = { ...memory, state: "unknown" };
  assert.deepEqual(toolboxOverview([busy, missing], "macOS"), { total: 2, passed: 0, alerts: [busy, missing] });
});

function scheduleAt(t, date) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: date.getTime() });
  const checks = [];
  const schedule = toolboxSchedule(() => checks.push(Date.now()));
  return { schedule, checks };
}

test("only the first connection and the local 3 am boundary trigger checks", t => {
  const start = new Date(2026, 2, 6, 2, 58);
  const { schedule, checks } = scheduleAt(t, start);
  schedule.wake();
  assert.equal(checks.length, 0);
  schedule.setConnected(true);
  schedule.setConnected(false);
  schedule.setConnected(true);
  schedule.wake();
  assert.deepEqual(checks, [start.getTime()]);
  t.mock.timers.tick(119999);
  assert.equal(checks.length, 1);
  t.mock.timers.tick(1);
  schedule.wake();
  assert.deepEqual(checks, [start.getTime(), new Date(2026, 2, 6, 3).getTime()]);
  schedule.setConnected(false);
  t.mock.timers.tick(86400000);
  assert.equal(checks.length, 2);
});

test("late wake or reconnect catches up only once and startup after 3 am is enough", t => {
  const { schedule, checks } = scheduleAt(t, new Date(2026, 6, 4, 8));
  schedule.setConnected(true);
  t.mock.timers.setTime(new Date(2026, 6, 7, 10).getTime());
  schedule.wake();
  schedule.wake();
  assert.equal(checks.length, 2);
  schedule.setConnected(false);
  t.mock.timers.tick(86400000);
  schedule.setConnected(true);
  schedule.setConnected(true);
  assert.equal(checks.length, 3);
});

test("the next 3 am follows the local calendar through daylight saving changes", t => {
  const start = new Date(2026, 2, 7, 3);
  const { schedule, checks } = scheduleAt(t, start);
  schedule.setConnected(true);
  const next = new Date(2026, 2, 8, 3);
  t.mock.timers.tick(next.getTime() - start.getTime() - 1);
  assert.equal(checks.length, 1);
  t.mock.timers.tick(1);
  assert.equal(checks[1], next.getTime());
  schedule.setConnected(false);
});

test("one local result with its completion time survives reload and unreadable storage", t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  });
  const result = { checkedAt: Date.now(), elevated: false, checks: [{ title: "Memory", state: "passed" }] };
  saveToolboxStatus(result);
  assert.deepEqual(readToolboxStatus(), result);
  saveToolboxStatus({ ...result, checkedAt: result.checkedAt + 1000 });
  assert.equal(readToolboxStatus().checkedAt, result.checkedAt + 1000);
  assert.equal(values.size, 1);
  values.set(toolboxStatusKey, "bad json");
  assert.equal(readToolboxStatus(), undefined);
  values.set(toolboxStatusKey, JSON.stringify({ ...result, checks: [null] }));
  assert.equal(readToolboxStatus(), undefined);
});
