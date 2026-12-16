import type { CapturedMesh, CapturedTransfer, MeshTrafficCounters, PerformanceObservation, TrafficCaptureStatus } from "../performance";
import type { NetworkSummary } from "../types";

const transfer = (): CapturedTransfer => ({ received: 0, sent: 0 });
const rows = new Map<string, CapturedMesh>();
const listeners = new Set<(status: TrafficCaptureStatus) => void>();
const duration = 120_000;
let capture: TrafficCaptureStatus = { status: "idle" };
let started = 0;
let timer: ReturnType<typeof setInterval> | undefined;

function empty(mesh: string): CapturedMesh {
  return {
    config_id: mesh, network_id: mesh, label: mesh,
    totals: {
      app: transfer(), app_frames: transfer(), control: transfer(), keepalive: transfer(),
      gossip: transfer(), other: transfer(), presence: transfer(), negotiation: transfer(),
    },
  };
}

// Keep byte/event counts only. Don't retain frame contents, peer addresses,
// signaling URLs, session numbers or claim codes.
function count(mesh: string, kind: keyof CapturedMesh["totals"], direction: keyof CapturedTransfer, n: number) {
  const id = /^cec-/.test(mesh) ? "Support" : mesh.startsWith("amsclaim-") ? "Claiming" : mesh;
  let row = rows.get(id);
  if (!row) {
    if (rows.size >= 128) rows.delete(rows.keys().next().value!);
    row = empty(id);
    rows.set(id, row);
  }
  row.totals[kind]![direction] += n;
  if (capture.status === "running" && Date.now() < capture.endsAt) {
    let current = capture.meshes.find(m => m.config_id === id);
    if (!current) {
      current = empty(id);
      capture.meshes.push(current);
    }
    current.totals[kind]![direction] += n;
  }
}

export function recordSignal(mesh: string, announce: boolean, direction: keyof CapturedTransfer) {
  count(mesh, announce ? "presence" : "negotiation", direction, 1);
}

export function recordFrame(mesh: string, frame: { kind: string }, direction: keyof CapturedTransfer, bytes: number) {
  switch (frame.kind) {
    case "channel": case "rpc": case "rpc_response": case "ack":
      count(mesh, "app", direction, bytes);
      count(mesh, "app_frames", direction, 1);
      break;
    case "ping": case "pong": count(mesh, "keepalive", direction, bytes); break;
    case "roster_entries": case "roster_summary": case "roster_request": case "network_state":
      count(mesh, "gossip", direction, bytes); break;
    case "hello": case "approve": case "auth_response": case "capabilities_update":
      count(mesh, "control", direction, bytes); break;
    default: count(mesh, "other", direction, bytes);
  }
}

function emit() {
  const value = structuredClone(capture);
  for (const callback of listeners) callback(value);
  return value;
}

export function trafficCapture(action?: unknown): TrafficCaptureStatus {
  if (action === "start" && capture.status !== "running") {
    started = Date.now();
    capture = { status: "running", partial: false, endsAt: started + duration, meshes: [] };
    timer = setInterval(() => trafficCapture(), 3000);
  }
  if (capture.status === "running" && (action === "stop" || Date.now() >= capture.endsAt)) {
    clearInterval(timer);
    capture = { status: "complete", partial: false, elapsedMs: Math.min(duration, Date.now() - started), meshes: capture.meshes };
  }
  return emit();
}

export function onCapture(callback: (status: TrafficCaptureStatus) => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

export function observeTraffic(active: NetworkSummary[], intervalMs: number): PerformanceObservation {
  const current = new Map(active.map(net => [net.network_id, net]));
  const names = new Set([...current.keys(), ...rows.keys()]);
  const networks = Array.from(names, id => {
    const row = rows.get(id) ?? empty(id);
    const traffic: MeshTrafficCounters = {};
    for (const kind of ["app", "control", "keepalive", "gossip", "other"] as const) {
      traffic[`${kind}_rx`] = { bytes: row.totals[kind].received };
      traffic[`${kind}_tx`] = { bytes: row.totals[kind].sent };
    }
    const active = current.get(id);
    return { config_id: id, network_id: id, label: active?.label ?? row.label, traffic };
  });
  const time = Date.now();
  return { time, sampledAt: time, intervalMs, networks, sample: null };
}
