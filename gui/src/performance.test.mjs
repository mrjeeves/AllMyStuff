import assert from "node:assert/strict";
import test from "node:test";
import { keepPerformanceReading, mediaRate, meshTrafficRate, performanceChartCeiling, performanceSampleInterval, processUsage } from "./performance.ts";

function sample(elapsed, counters = {}) {
  return {
    elapsed_ms: elapsed, node_pid: 10, logical_cpus: 4,
    total_memory_bytes: 2048, available_memory_bytes: 1024, process_io_includes_network: false,
    media_sent_bytes: 500, media_received_bytes: 200, fleetfiles_budget_bytes: null,
    processes: [{
      pid: 10, started_at: 1, role: "ams_node", cpu_ms: 1000,
      memory_bytes: 200, read_bytes: 5000, written_bytes: 2000, ...counters,
    }],
  };
}

test("process rates use elapsed sample time and total CPU capacity", () => {
  const before = sample(0);
  const after = sample(30_000, { cpu_ms: 31_000, read_bytes: 8000, written_bytes: 2060 });
  assert.deepEqual(processUsage(after, before), [
    { role: "ams_node", count: 1, cpu: 25, memory: 200, read: 100, write: 2 },
  ]);
  assert.equal(processUsage(after)[0].cpu, null);
  assert.equal(processUsage(after, after)[0].read, null);
});

test("a restarted process or an unreadable counter has no misleading rate", () => {
  const before = sample(0);
  const restarted = sample(30_000, { started_at: 2, cpu_ms: 42_000 });
  assert.equal(processUsage(restarted, before)[0].cpu, null);
  assert.deepEqual(mediaRate(restarted, before), { received: null, sent: null });
  const unreadable = sample(0, { read_bytes: 0, written_bytes: 0 });
  assert.equal(processUsage(sample(30_000), unreadable)[0].read, null);
});

test("mesh app and background rates stay distinct and reset independently", () => {
  const lane = (bytes) => ({ bytes });
  const first = {
    app_rx: lane(100), app_tx: lane(1000), keepalive_rx: lane(20), keepalive_tx: lane(100),
    control_rx: lane(0), control_tx: lane(10), gossip_rx: lane(10), gossip_tx: lane(11),
    other_rx: lane(0), other_tx: lane(0),
  };
  const second = { ...first, app_rx: lane(400), app_tx: lane(9), keepalive_rx: lane(50) };
  assert.deepEqual(meshTrafficRate(second, first, 30), {
    app: { received: 10, sent: null }, background: { received: 1, sent: 0 },
  });
  assert.equal(meshTrafficRate(second, undefined, 30).app.received, null);
});

test("the chart keeps one minute of two-second readings and drops stale points after a pause", () => {
  const values = { cpu: 0, memory: 20, io: null, network: null };
  const reading = (time) => ({ time, ams: values, mesh: values });
  let history = [];
  for (let tick = 0; tick < 40; tick++) {
    history = keepPerformanceReading(history, reading(tick * performanceSampleInterval));
  }
  assert.equal(history.length, 31);
  assert.equal(history.at(-1).time - history[0].time, 60_000);
  assert.deepEqual(keepPerformanceReading(history, reading(200_000)), [reading(200_000)]);
});

test("chart scales retain headroom for small values and grow with traffic", () => {
  assert.equal(performanceChartCeiling([{ time: 0, value: null }], 0.2), 0.2);
  assert.equal(performanceChartCeiling([{ time: 1, value: 0.12 }], 0.2), 0.2);
  assert.equal(performanceChartCeiling([{ time: 2, value: 7500 }], 1024), 10_000);
});
