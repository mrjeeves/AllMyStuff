import assert from "node:assert/strict";
import test from "node:test";
import {
  fleetfilesBarPercentages, keepPerformanceReading, mediaRate, meshTrafficRate, performanceChartCeiling,
  performancePreviewInterval, performancePreviewWindow, performanceSampleInterval,
  performanceTrendCeiling, performanceTrendValue, processUsage, summarizePerformance,
} from "./performance.ts";

function sample(elapsed, counters = {}) {
  return {
    elapsed_ms: elapsed, node_pid: 10, logical_cpus: 4,
    process_io_includes_network: false, media_sent_bytes: 500, media_received_bytes: 200,
    processes: [{
      pid: 10, started_at: 1, role: "ams_node", cpu_ms: 1000,
      memory_bytes: 200, ...counters,
    }],
  };
}

test("process rates use elapsed sample time and total CPU capacity", () => {
  const before = sample(0);
  const after = sample(30_000, { cpu_ms: 31_000 });
  assert.deepEqual(processUsage(after, before), [
    { role: "ams_node", count: 1, cpu: 25, memory: 200 },
  ]);
  assert.equal(processUsage(after)[0].cpu, null);
  assert.equal(processUsage(after, after)[0].cpu, null);
});

test("a restarted process has no misleading rate", () => {
  const before = sample(0);
  const restarted = sample(30_000, { started_at: 2, cpu_ms: 42_000 });
  assert.equal(processUsage(restarted, before)[0].cpu, null);
  assert.deepEqual(mediaRate(restarted, before), { received: null, sent: null });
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

test("both performance views use combined app resource readings on the same timeline", () => {
  const storage = { total_bytes: 5000, allocated_bytes: 1200, used_bytes: 900, recorded_only: false };
  const read = (time) => ({
    time, sampledAt: time,
    sample: {
      ...sample(time, { cpu_ms: 1000 + time }),
      fleetfiles_storage: storage, media_sent_bytes: time / 25,
      processes: [
        ...sample(time, { cpu_ms: 1000 + time }).processes,
        { pid: 20, started_at: 1, role: "mesh_daemon", cpu_ms: time / 5, memory_bytes: 300 },
      ],
    },
    networks: [{ config_id: "local", traffic: { app_rx: { bytes: time / 50 } } }],
  });
  const times = [0, performancePreviewInterval, 32_000, 34_000, 64_000];
  let history = [];
  let previous;
  for (const time of times) {
    const current = read(time);
    const { point } = summarizePerformance(current, previous);
    history = keepPerformanceReading(history, point, performancePreviewWindow);
    previous = current;
  }
  assert.deepEqual(history.map(({ time }) => time), times);
  assert.deepEqual(history.map(({ cpu }) => cpu), [null, 30, 30, 30, 30]);
  assert.deepEqual(history.map(({ ams }) => ams.cpu), [null, 25, 25, 25, 25]);
  assert.deepEqual(history.map(({ network }) => network), [null, 60, 60, 60, 60]);
  assert.equal(history.at(-1).memory, 500);
  assert.deepEqual(history.at(-1).fleetfiles, storage);

  for (let time = 66_000; time <= 380_000; time += performanceSampleInterval) {
    history = keepPerformanceReading(history, summarizePerformance(read(time)).point, performancePreviewWindow);
  }
  assert.equal(history.length, 151);
  assert.equal(history[0].time, 80_000);
  assert.equal(history.at(-1).time, 380_000);
});

test("Fleetfiles markers and fill are measured against total local capacity", () => {
  const storage = { total_bytes: 2000, allocated_bytes: 400, used_bytes: 100, recorded_only: false };
  assert.deepEqual(fleetfilesBarPercentages(storage), { allocated: 20, used: 5 });
  assert.deepEqual(fleetfilesBarPercentages({ ...storage, used_bytes: 600 }), { allocated: 20, used: 30 });
  assert.deepEqual(fleetfilesBarPercentages({ ...storage, allocated_bytes: 3000 }), { allocated: 100, used: 5 });
  assert.deepEqual(fleetfilesBarPercentages({ ...storage, allocated_bytes: 0, used_bytes: 0 }), { allocated: 0, used: 0 });
  assert.deepEqual(fleetfilesBarPercentages({ ...storage, total_bytes: null }), { allocated: null, used: null });
});

test("system and app modes read distinct measurements from the same sample", () => {
  const { point } = summarizePerformance({
    time: 30_000,
    sampledAt: 30_000,
    sample: {
      ...sample(30_000),
      host: { cpu_percent: 27, memory_used_bytes: 1500, memory_total_bytes: 2000, network_bytes_per_second: 750 },
      fleetfiles_storage: { total_bytes: 4000, allocated_bytes: 500, used_bytes: 100, system_used_bytes: 2400, recorded_only: false },
    },
    networks: [],
  });
  assert.equal(performanceTrendValue(point, "memory", "allmystuff"), 200);
  assert.equal(performanceTrendValue(point, "cpu", "system"), 27);
  assert.equal(performanceTrendValue(point, "memory", "system"), 1500);
  assert.equal(performanceTrendValue(point, "network", "system"), 750);
  assert.equal(performanceTrendCeiling(point, "cpu", "system", [], 1), 100);
  assert.equal(performanceTrendCeiling(point, "memory", "system", [], 1), 2000);
  assert.deepEqual(fleetfilesBarPercentages(point.fleetfiles, "system"), { allocated: null, used: 60 });
});
