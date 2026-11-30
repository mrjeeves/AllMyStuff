import assert from "node:assert/strict";
import test from "node:test";
import { mediaRate, meshTrafficRate, processUsage } from "./performance.ts";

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
