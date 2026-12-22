import type { NetworkSummary } from "./types";

export const performanceSampleInterval = 2_000;
export const performanceMinInterval = 500;
export const performanceHistoryWindow = 60_000;
export const performancePreviewInterval = 30_000;
export const performanceMaxInterval = 60_000;
export const performanceIntervalPresets = [
  performanceMinInterval, 1_000, performanceSampleInterval, 3_000, 5_000,
  10_000, 15_000, performancePreviewInterval, performanceMaxInterval,
] as const;
export const performancePreviewWindow = 5 * 60_000;
export const performanceChartGrid = { divisions: 4, inset: 5 } as const;

export const performancePreviewMetrics = ["cpu", "gpu", "memory", "network"] as const;
export const performanceMetrics = ["cpu", "gpu", "memory", "fleetfiles", "network"] as const;
export type PerformanceMetric = typeof performanceMetrics[number];
export type PerformanceScope = "allmystuff" | "system";
export const performanceScopeKey = "allmystuff.performance.scope.v1";

export function readPerformanceScope(storage?: Pick<Storage, "getItem">): PerformanceScope {
  try {
    return (storage ?? localStorage).getItem(performanceScopeKey) === "allmystuff" ? "allmystuff" : "system";
  } catch {
    return "system";
  }
}

export interface PerformanceTemperature {
  label: string;
  celsius: number;
  kind: "cpu_package" | "cpu" | "gpu" | "storage" | "memory" | "other";
  source?: string;
}

export const temperatureMetrics = ["cpu", "gpu", "memory", "storage"] as const;
export type TemperatureMetric = typeof temperatureMetrics[number];
export type TemperatureRange = { cool: number; hot: number };
export function temperaturePlotBounds(range: TemperatureRange) {
  return { lower: range.cool - 10, upper: range.hot + 10 };
}
export const fontSizeLimits = { min: 80, max: 150, step: 5 } as const;
export type FontScaleKey = "overallFontScale" | "featureFontScale" | "graphFontScale" | "popoutFontScale" | "consoleFontScale";
export type PerformanceSampling = {
  foregroundMs: number;
  backgroundMs: number;
};
export type PerformanceSamplingSnapshot = PerformanceSampling & { revision: number };
export type PerformanceAppearance = Record<TemperatureMetric, TemperatureRange> & Record<FontScaleKey, number> & {
  opacity: number;
  alwaysOnTop: boolean;
};
export type PerformanceSettings = PerformanceAppearance & PerformanceSampling;

export const defaultPerformanceSettings: PerformanceSettings = {
  foregroundMs: performanceSampleInterval,
  backgroundMs: performancePreviewInterval,
  opacity: 100,
  alwaysOnTop: false,
  overallFontScale: 110,
  featureFontScale: 100,
  graphFontScale: 100,
  popoutFontScale: 100,
  consoleFontScale: 100,
  cpu: { cool: 45, hot: 95 },
  gpu: { cool: 40, hot: 85 },
  memory: { cool: 35, hot: 75 },
  storage: { cool: 30, hot: 70 },
};

export function temperatureColor(celsius: number, range: TemperatureRange): string {
  const fraction = Math.max(0, Math.min(1, (celsius - range.cool) / (range.hot - range.cool)));
  return `oklch(${0.8 - fraction * 0.08} ${0.14 + fraction * 0.04} ${145 - fraction * 120})`;
}

export function hottestPerformanceTemperature(
  readings: readonly PerformanceTemperature[],
  kind: PerformanceTemperature["kind"],
): PerformanceTemperature | undefined {
  return readings.reduce<PerformanceTemperature | undefined>((hottest, sensor) =>
    sensor.kind === kind && Number.isFinite(sensor.celsius) &&
    (!hottest || sensor.celsius > hottest.celsius) ? sensor : hottest, undefined);
}

export function performanceTemperature(
  readings: readonly PerformanceTemperature[],
  metric: TemperatureMetric,
): PerformanceTemperature | undefined {
  return (metric === "cpu" ? hottestPerformanceTemperature(readings, "cpu_package") : undefined)
    ?? hottestPerformanceTemperature(readings, metric);
}

export function temperatureMetric(sensor: PerformanceTemperature): TemperatureMetric | undefined {
  if (sensor.kind === "other") return undefined;
  return sensor.kind === "cpu_package" ? "cpu" : sensor.kind;
}

type TrendMetric = Exclude<PerformanceMetric, "fleetfiles">;

type ResourceValues = Record<TrendMetric, number | null>;
export type PerformanceReading = PerformancePreviewReading & {
  sampledAt: number;
  ams: ResourceValues;
  mesh: ResourceValues;
  applicationTraffic: number | null;
  backgroundTraffic: number | null;
  gpuAdapters: GpuAdapter[];
};
export type ChartPoint = { time: number; value: number | null };
export type TemperatureChartPoint = ChartPoint & { color?: string; sensor?: string };

export function nearestPerformanceSample(samples: readonly { time: number }[], time: number): number {
  if (!samples.length) return -1;
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (samples[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low > 0 && time - samples[low - 1].time <= samples[low].time - time ? low - 1 : low;
}

export interface CapturedTransfer {
  received: number;
  sent: number;
}

export interface CapturedMesh {
  config_id: string;
  network_id: string;
  label: string;
  totals: Record<"keepalive" | "control" | "gossip" | "app" | "other" | "presence" | "negotiation", CapturedTransfer> & {
    app_frames?: CapturedTransfer;
  };
}

export type TrafficCaptureStatus =
  | { status: "idle" }
  | { status: "running"; endsAt: number; partial: boolean; meshes: CapturedMesh[] }
  | { status: "complete"; elapsedMs: number; partial: boolean; meshes: CapturedMesh[] };

export function keepPerformanceReading<T extends { time: number }>(
  history: readonly T[], reading: T, span = performanceHistoryWindow, interval = performanceMinInterval,
): T[] {
  const earliest = reading.time - span;
  return [...history.filter(({ time }) => time >= earliest && time < reading.time), reading]
    .slice(-(1 + Math.ceil(span / interval)));
}

export function performanceChartCeiling(points: readonly ChartPoint[], minimum: number): number {
  const peak = points.reduce((max, { value }) => Math.max(max, value ?? 0), minimum);
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  return ([1, 2, 5, 10].find((step) => step * magnitude >= peak) ?? 10) * magnitude;
}

export function performanceTrendValue(reading: PerformancePreviewReading | undefined, metric: TrendMetric, scope: PerformanceScope): number | null {
  return (scope === "system" ? reading?.system[metric] : reading?.[metric]) ?? null;
}

export function performanceTrendCeiling(
  reading: PerformancePreviewReading | undefined, metric: TrendMetric, scope: PerformanceScope,
  points: readonly ChartPoint[], minimum: number,
): number {
  if (scope === "system") {
    if (metric === "cpu" || metric === "gpu") return 100;
    if (metric === "memory" && reading?.systemMemoryTotal) return reading.systemMemoryTotal;
  }
  return performanceChartCeiling(points, minimum);
}

export function transferTotal(transfer: TransferRate): number | null {
  return sumReadings([transfer.received, transfer.sent]);
}

export function performancePercent(value: number | null): string {
  if (value === null) return "—";
  if (value > 0 && value < 0.01) return "<0.01%";
  return `${Number(value.toFixed(2))}%`;
}

export interface FleetfilesCapacity {
  total_bytes: number | null;
  allocated_bytes: number | null;
  used_bytes: number | null;
  system_used_bytes?: number | null;
  recorded_only: boolean;
}

export function performanceStorageUsed(storage: FleetfilesCapacity | null | undefined, scope: PerformanceScope): number | null {
  return (scope === "system" ? storage?.system_used_bytes : storage?.used_bytes) ?? null;
}

export function fleetfilesBarPercentages(storage: FleetfilesCapacity | null, scope: PerformanceScope = "allmystuff") {
  const share = (bytes: number | null) => bytes === null || !storage?.total_bytes
    ? null : Math.min(100, Math.max(0, bytes * 100 / storage.total_bytes));
  return {
    allocated: scope === "system" ? null : share(storage?.allocated_bytes ?? null),
    used: share(performanceStorageUsed(storage, scope)),
  };
}

export const processRoles = {
  ams_desktop: "Desktop and webview",
  ams_support: "CEC Support and webview",
  ams_node: "Node and service",
  ams_tools: "Command-line tools",
  mesh_desktop: "Desktop and webview",
  mesh_daemon: "Daemon and tools",
} as const;

export type ProcessRole = keyof typeof processRoles;

interface ProcessCounters {
  pid: number;
  started_at: number;
  role: ProcessRole;
  cpu_ms: number;
  memory_bytes: number;
  private_resident_bytes?: number;
}

interface GpuEngine {
  id: string;
  name: string;
  percent: number;
}

interface GpuAdapter extends GpuEngine {
  engine?: string;
}

export interface PerformanceSample {
  elapsed_ms: number;
  node_pid: number;
  logical_cpus: number;
  host?: {
    cpu_percent: number | null;
    memory_used_bytes: number | null;
    memory_total_bytes: number;
    network_bytes_per_second: number | null;
  };
  fleetfiles_storage?: FleetfilesCapacity;
  process_io_includes_network: boolean;
  process_io?: {
    read_bytes_per_second: number | null;
    write_bytes_per_second: number | null;
  };
  processes: ProcessCounters[];
  gpu?: { adapters: GpuAdapter[]; processes: Record<string, GpuEngine[]> };
  media_sent_bytes: number;
  media_received_bytes: number;
}

export interface PerformanceObservation {
  streamId?: string;
  time: number;
  sampledAt: number;
  intervalMs?: number;
  previousTime?: number | null;
  sample: PerformanceSample | null;
  networks: NetworkSummary[] | null;
}

export interface TemperatureObservation {
  streamId?: string;
  time: number;
  readings: PerformanceTemperature[] | null;
}

export interface PerformanceHistory {
  observations: PerformanceObservation[];
  temperatures: TemperatureObservation[];
}

export interface PerformancePreviewReading {
  time: number;
  cpu: number | null;
  memory: number | null;
  fleetfiles: FleetfilesCapacity | null;
  network: number | null;
  gpu: number | null;
  system: ResourceValues;
  systemMemoryTotal: number;
  privateResidentMemory?: boolean;
}

type TrafficClass = "keepalive" | "control" | "gossip" | "app" | "other";
type Direction = "tx" | "rx";
export type MeshTrafficCounters = Partial<Record<`${TrafficClass}_${Direction}`, { bytes: number }>>;

export interface TransferRate {
  received: number | null;
  sent: number | null;
}

export interface ProcessUsage {
  count: number;
  cpu: number | null;
  memory: number | null;
  gpu: GpuEngine[] | null;
}

function perSecond(current: number | undefined, previous: number | undefined, seconds: number): number | null {
  if (current === undefined || previous === undefined || current < previous || seconds <= 0) return null;
  return (current - previous) / seconds;
}

export function sumReadings(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

function sumProcessMemory(rows: readonly ProcessUsage[], privateResident: boolean): number | null {
  // An unavailable private reading must not turn into a smaller total or
  // silently add a full working set to the private figure.
  if (privateResident && rows.some((row) => row.count > 0 && row.memory === null)) return null;
  return sumReadings(rows.map((row) => row.memory));
}

function hasPrivateResidentMemory(sample?: PerformanceSample | null): boolean {
  return sample?.processes.some((process) => process.private_resident_bytes != null) ?? false;
}

function sumUsage(rows: readonly ProcessUsage[], privateResident: boolean): ProcessUsage {
  return {
    count: rows.reduce((total, row) => total + row.count, 0),
    cpu: sumReadings(rows.map((row) => row.cpu)),
    memory: sumProcessMemory(rows, privateResident),
    gpu: combineGpuEngines(rows.map((row) => row.gpu)),
  };
}

function combineGpuEngines(readings: readonly (GpuEngine[] | null)[]): GpuEngine[] | null {
  if (readings.every((reading) => reading === null)) return null;
  const totals = new Map<string, GpuEngine>();
  for (const reading of readings) {
    for (const engine of reading ?? []) {
      const previous = totals.get(engine.id)?.percent ?? 0;
      totals.set(engine.id, { ...engine, percent: Math.min(100, previous + engine.percent) });
    }
  }
  return [...totals.values()];
}

export function busiestGpuEngine(engines: readonly GpuEngine[] | null) {
  return engines?.reduce<GpuEngine | undefined>((peak, engine) =>
    !peak || engine.percent > peak.percent ? engine : peak, undefined);
}

export function gpuPercent(engines: readonly GpuEngine[] | null): number | null {
  return engines === null ? null : busiestGpuEngine(engines)?.percent ?? 0;
}

function processKey(process: ProcessCounters): string {
  return `${process.pid}:${process.started_at}`;
}

function sampleSeconds(current: PerformanceSample, previous?: PerformanceSample): number {
  if (!previous || current.node_pid !== previous.node_pid) return 0;
  const node = current.processes.find((process) => process.pid === current.node_pid);
  const oldNode = previous.processes.find((process) => process.pid === previous.node_pid);
  if (!node || !oldNode || processKey(node) !== processKey(oldNode)) return 0;
  return (current.elapsed_ms - previous.elapsed_ms) / 1000;
}

export function processUsage(current: PerformanceSample, previous?: PerformanceSample) {
  const seconds = sampleSeconds(current, previous);
  const before = new Map(previous?.processes.map((process) => [processKey(process), process]));
  const rows = new Map<ProcessRole, ProcessUsage[]>();
  const privateResident = hasPrivateResidentMemory(current);
  for (const process of current.processes) {
    const old = before.get(processKey(process));
    const cpu = perSecond(process.cpu_ms, old?.cpu_ms, seconds);
    const group = rows.get(process.role) ?? [];
    group.push({
      count: 1,
      cpu: cpu === null ? null : cpu / (10 * Math.max(1, current.logical_cpus)),
      memory: privateResident ? process.private_resident_bytes ?? null : process.memory_bytes || null,
      gpu: current.gpu?.processes?.[process.pid] ?? null,
    });
    rows.set(process.role, group);
  }
  return (Object.keys(processRoles) as ProcessRole[]).flatMap((role) => {
    const group = rows.get(role);
    return group ? [{ role, ...sumUsage(group, privateResident) }] : [];
  });
}

export function mediaRate(current: PerformanceSample, previous?: PerformanceSample): TransferRate {
  const seconds = sampleSeconds(current, previous);
  return {
    received: perSecond(current.media_received_bytes, previous?.media_received_bytes, seconds),
    sent: perSecond(current.media_sent_bytes, previous?.media_sent_bytes, seconds),
  };
}

export function meshTrafficRate(
  current: MeshTrafficCounters | undefined,
  previous: MeshTrafficCounters | undefined,
  seconds: number,
) {
  const read = (classes: TrafficClass[], direction: Direction): number | null => {
    const rates = classes.map((trafficClass) => {
      const key = `${trafficClass}_${direction}` as const;
      return perSecond(current?.[key]?.bytes, previous?.[key]?.bytes, seconds);
    });
    return rates.includes(null) ? null : sumReadings(rates);
  };
  const background: TrafficClass[] = ["keepalive", "control", "gossip", "other"];
  return {
    app: { received: read(["app"], "rx"), sent: read(["app"], "tx") },
    background: { received: read(background, "rx"), sent: read(background, "tx") },
  };
}

export function summarizePerformance(current: PerformanceObservation, previous?: PerformanceObservation) {
  const sample = current.sample;
  const oldSample = previous?.sample ?? undefined;
  const processes = sample ? processUsage(sample, oldSample) : [];
  const allMyStuff = processes.filter((row) => row.role.startsWith("ams_"));
  const myOwnMesh = processes.filter((row) => row.role.startsWith("mesh_"));
  const liveMedia = sample ? mediaRate(sample, oldSample) : { received: null, sent: null };

  const meshSeconds = previous ? (current.time - previous.time) / 1000 : 0;
  const oldNetworks = new Map(previous?.networks?.map((network) => [network.config_id, network.traffic]));
  const networkRates = (current.networks ?? []).map((network) => ({
    network, ...meshTrafficRate(network.traffic, oldNetworks.get(network.config_id), meshSeconds),
  }));
  const sumTraffic = (kind: "app" | "background"): TransferRate => ({
    received: sumReadings(networkRates.map((row) => row[kind].received)),
    sent: sumReadings(networkRates.map((row) => row[kind].sent)),
  });
  const applications = sumTraffic("app");
  const background = sumTraffic("background");
  const amsTraffic = transferTotal(liveMedia);
  const applicationTraffic = transferTotal(applications);
  const backgroundTraffic = transferTotal(background);
  const meshTraffic = sumReadings([applicationTraffic, backgroundTraffic]);
  const privateResidentMemory = hasPrivateResidentMemory(sample);
  const ams = sumUsage(allMyStuff, privateResidentMemory);
  const mesh = sumUsage(myOwnMesh, privateResidentMemory);
  const gpuAdapters = sample?.gpu?.adapters ?? [];
  const point: PerformanceReading = {
    time: current.time,
    sampledAt: current.sampledAt,
    applicationTraffic, backgroundTraffic,
    ams: { cpu: ams.cpu, memory: ams.memory, gpu: gpuPercent(ams.gpu), network: amsTraffic },
    mesh: { cpu: mesh.cpu, memory: mesh.memory, gpu: gpuPercent(mesh.gpu), network: meshTraffic },
    cpu: sumReadings([ams.cpu, mesh.cpu]),
    memory: sumProcessMemory([ams, mesh], privateResidentMemory),
    privateResidentMemory,
    gpu: gpuPercent(combineGpuEngines([ams.gpu, mesh.gpu])),
    gpuAdapters,
    fleetfiles: sample?.fleetfiles_storage ?? null,
    network: sumReadings([amsTraffic, meshTraffic]),
    system: {
      cpu: sample?.host?.cpu_percent ?? null,
      memory: sample?.host?.memory_used_bytes ?? null,
      gpu: busiestGpuEngine(gpuAdapters)?.percent ?? null,
      network: sample?.host?.network_bytes_per_second ?? null,
    },
    systemMemoryTotal: sample?.host?.memory_total_bytes ?? 0,
  };
  return {
    point, sample, allMyStuff, myOwnMesh, liveMedia, networkRates, applications, background,
    processUnavailable: !sample, meshUnavailable: !current.networks,
    sampledAt: sample || current.networks ? new Date(current.sampledAt) : undefined,
  };
}
