import { ramUsage } from "./types.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  fleetfilesBarPercentages, keepPerformanceReading, mediaRate, meshTrafficRate, nearestPerformanceSample, performanceChartCeiling,
  performancePreviewInterval, performancePreviewWindow, performanceSampleInterval,
  performanceTrendCeiling, performanceTrendValue, processUsage, summarizePerformance, performanceScopeKey, readPerformanceScope,
} from "./performance.ts";

test("Performance defaults to System and restores the local scope across sessions", () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null };
  assert.equal(readPerformanceScope(storage), "system");
  for (const scope of ["allmystuff", "system"]) {
    values.set(performanceScopeKey, scope);
    assert.equal(readPerformanceScope(storage), scope);
  }
  values.set(performanceScopeKey, "obsolete");
  assert.equal(readPerformanceScope(storage), "system");
  assert.equal(readPerformanceScope({ getItem() { throw new Error("blocked"); } }), "system");
});

test("scrubbing selects the nearest recorded time across mixed sample intervals", () => {
  const samples = [0, 2_000, 32_000, 32_500].map((time) => ({ time }));
  assert.equal(nearestPerformanceSample([], 2_000), -1);
  assert.equal(nearestPerformanceSample(samples, -800), 0);
  assert.equal(nearestPerformanceSample(samples, 17_000), 1);
  assert.equal(nearestPerformanceSample(samples, 18_000), 2);
  assert.equal(nearestPerformanceSample(samples, 32_300), 3);
  assert.equal(nearestPerformanceSample(samples, 40_000), 3);
});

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
    { role: "ams_node", count: 1, cpu: 25, memory: 200, gpu: null },
  ]);
  assert.equal(processUsage(after)[0].cpu, null);
  assert.equal(processUsage(after, after)[0].cpu, null);
});

test("process charts prefer private resident memory without mixing it with working sets", () => {
  const current = sample(2_000, { private_resident_bytes: 80 });
  current.processes.push(
    { ...current.processes[0], pid: 11, role: "ams_desktop", memory_bytes: 900, private_resident_bytes: 120 },
    { ...current.processes[0], pid: 20, role: "mesh_daemon", memory_bytes: 400, private_resident_bytes: 50 },
  );
  const observation = { time: 2_000, sampledAt: 2_000, sample: current, networks: null };
  const privateReading = summarizePerformance(observation);
  assert.equal(privateReading.point.privateResidentMemory, true);
  assert.equal(privateReading.point.ams.memory, 200);
  assert.equal(privateReading.point.mesh.memory, 50);
  assert.equal(privateReading.point.memory, 250);

  delete current.processes[1].private_resident_bytes;
  const partialReading = summarizePerformance(observation);
  assert.equal(partialReading.point.privateResidentMemory, true);
  assert.equal(partialReading.allMyStuff.find(row => row.role === "ams_desktop").memory, null);
  assert.equal(partialReading.point.ams.memory, null);
  assert.equal(partialReading.point.mesh.memory, 50);
  assert.equal(partialReading.point.memory, null);

  for (const process of current.processes) delete process.private_resident_bytes;
  const legacyReading = summarizePerformance(observation);
  assert.equal(legacyReading.point.privateResidentMemory, false);
  assert.equal(legacyReading.point.memory, 1500);
});

test("a restarted process has no misleading rate", () => {
  const before = sample(0);
  const restarted = sample(30_000, { started_at: 2, cpu_ms: 42_000 });
  assert.equal(processUsage(restarted, before)[0].cpu, null);
  assert.deepEqual(mediaRate(restarted, before), { received: null, sent: null });
});

test("GPU usage groups shared engines and keeps system load separate", () => {
  const engine = (id, percent) => ({ id, name: id, percent });
  const current = sample(2_000);
  current.processes.push(
    { ...current.processes[0], pid: 12, role: "ams_desktop" },
    { ...current.processes[0], pid: 14, role: "mesh_daemon" },
  );
  current.gpu = {
    adapters: [engine("iGPU", 96), engine("dGPU", 82)],
    processes: {
      10: [engine("dGPU/encode", 35), engine("dGPU/3D", 50)],
      12: [engine("dGPU/encode", 45)],
      14: [],
    },
  };
  const observation = { time: 2_000, sampledAt: 2_000, sample: current, networks: null };
  const { point } = summarizePerformance(observation);
  assert.equal(point.gpu, 80);
  assert.equal(point.ams.gpu, 80);
  assert.equal(point.mesh.gpu, 0);
  assert.equal(point.system.gpu, 96);
  assert.equal(point.gpuAdapters.length, 2);
  const lowUsage = [{ time: 2_000, value: 0.3 }];
  assert.equal(performanceTrendCeiling(point, "gpu", "allmystuff", lowUsage, 0.2), 0.5);
  assert.equal(performanceTrendCeiling(point, "gpu", "system", lowUsage, 0.2), 100);
  assert.equal(summarizePerformance({ ...observation, sample: sample(2_000) }).point.gpu, null);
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
  const read = (time, traffic) => ({time,sampledAt:time,sample:null,networks:[{config_id:"a",traffic}]});
  const initial = read(0, first);
  const {point} = summarizePerformance(read(30_000, second), initial);
  assert.equal(summarizePerformance(initial).point.applicationTraffic, null);
  assert.equal(point.applicationTraffic, 10);
  assert.equal(point.backgroundTraffic, 1);
  assert.equal(point.ams.network, null);
  assert.equal(point.network, 11);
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

test("RAM readout includes physical capacity without inventing unknown totals", () => {
  const gib = 1024 ** 3;
  assert.equal(ramUsage(12.5*gib, 50*gib), "12.5/50.0 GB · 25%");
  assert.equal(ramUsage(gib/2, 64*gib), "512 MB/64.0 GB · <1%");
  assert.equal(ramUsage(null, 8*gib), "—");
  assert.equal(ramUsage(gib, 0), "1.0 GB");
});
