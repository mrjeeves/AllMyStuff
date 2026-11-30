export const performanceSampleInterval = 2_000;
export const performanceHistoryWindow = 60_000;
export const performancePreviewInterval = 30_000;
export const performancePreviewWindow = 5 * 60_000;

export const performanceMetrics = ["cpu", "memory", "io", "network"] as const;
export type PerformanceMetric = typeof performanceMetrics[number];

type ResourceValues = Record<PerformanceMetric, number | null>;
export type PerformanceReading = { time: number; ams: ResourceValues; mesh: ResourceValues };
export type ChartPoint = { time: number; value: number | null };

export function keepPerformanceReading<T extends { time: number }>(
  history: readonly T[], reading: T, span = performanceHistoryWindow, interval = performanceSampleInterval,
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

export function transferTotal(transfer: TransferRate): number | null {
  return sumReadings([transfer.received, transfer.sent]);
}

export const processRoles = {
  ams_desktop: "Desktop and webview",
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
  read_bytes: number;
  written_bytes: number;
}

export interface PerformanceSample {
  elapsed_ms: number;
  node_pid: number;
  logical_cpus: number;
  total_memory_bytes: number;
  available_memory_bytes: number;
  fleetfiles_budget_bytes: number | null;
  process_io_includes_network: boolean;
  processes: ProcessCounters[];
  media_sent_bytes: number;
  media_received_bytes: number;
}

export interface PerformancePreviewSample {
  cpu_percent: number;
  memory_used: number;
  memory_total: number;
  fleetfiles_local_bytes: number | null;
  fleetfiles_recorded_only?: boolean;
  node_pid: number;
  elapsed_ms: number;
  media_sent_bytes: number;
  media_received_bytes: number;
}

export interface PerformancePreviewCounters {
  time: number;
  host?: PerformancePreviewSample;
  networks?: readonly { config_id: string; traffic?: MeshTrafficCounters }[];
}

export interface PerformancePreviewReading {
  time: number;
  cpu: number | null;
  memory: number | null;
  memoryTotal: number;
  fleetfiles: number | null;
  fleetfilesRecordedOnly: boolean;
  network: number | null;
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
  read: number | null;
  write: number | null;
}

function perSecond(current: number | undefined, previous: number | undefined, seconds: number): number | null {
  if (current === undefined || previous === undefined || current < previous || seconds <= 0) return null;
  return (current - previous) / seconds;
}

export function sumReadings(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}

export function sumUsage(rows: readonly ProcessUsage[]): ProcessUsage {
  return {
    count: rows.reduce((total, row) => total + row.count, 0),
    cpu: sumReadings(rows.map((row) => row.cpu)),
    memory: sumReadings(rows.map((row) => row.memory)),
    read: sumReadings(rows.map((row) => row.read)),
    write: sumReadings(rows.map((row) => row.write)),
  };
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
  for (const process of current.processes) {
    const old = before.get(processKey(process));
    const cpu = perSecond(process.cpu_ms, old?.cpu_ms, seconds);
    // Some OS accounts cannot read another process's I/O counters. sysinfo
    // reports zero for both totals in that case, so show a missing reading.
    const io = old && (old.read_bytes > 0 || old.written_bytes > 0)
      && (process.read_bytes > 0 || process.written_bytes > 0);
    const group = rows.get(process.role) ?? [];
    group.push({
      count: 1,
      cpu: cpu === null ? null : cpu / (10 * Math.max(1, current.logical_cpus)),
      memory: process.memory_bytes || null,
      read: io ? perSecond(process.read_bytes, old?.read_bytes, seconds) : null,
      write: io ? perSecond(process.written_bytes, old?.written_bytes, seconds) : null,
    });
    rows.set(process.role, group);
  }
  return (Object.keys(processRoles) as ProcessRole[]).flatMap((role) => {
    const group = rows.get(role);
    return group ? [{ role, ...sumUsage(group) }] : [];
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

export function performancePreviewReading(
  current: PerformancePreviewCounters, previous?: PerformancePreviewCounters,
): PerformancePreviewReading {
  const host = current.host;
  const oldHost = previous?.host;
  const mediaSeconds = host && oldHost && host.node_pid === oldHost.node_pid
    ? (host.elapsed_ms - oldHost.elapsed_ms) / 1000 : 0;
  const meshSeconds = previous ? (current.time - previous.time) / 1000 : 0;
  const oldNetworks = new Map(previous?.networks?.map((network) => [network.config_id, network.traffic]));
  const meshRates = (current.networks ?? []).map((network) => {
    const { app, background } = meshTrafficRate(network.traffic, oldNetworks.get(network.config_id), meshSeconds);
    return sumReadings([transferTotal(app), transferTotal(background)]);
  });
  return {
    time: current.time,
    cpu: host?.cpu_percent ?? null,
    memory: host?.memory_total ? host.memory_used : null,
    memoryTotal: host?.memory_total ?? 0,
    fleetfiles: host?.fleetfiles_local_bytes ?? null,
    fleetfilesRecordedOnly: host?.fleetfiles_recorded_only === true,
    network: sumReadings([
      perSecond(host?.media_sent_bytes, oldHost?.media_sent_bytes, mediaSeconds),
      perSecond(host?.media_received_bytes, oldHost?.media_received_bytes, mediaSeconds),
      ...meshRates,
    ]),
  };
}
