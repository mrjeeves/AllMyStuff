import type { Route } from "./types";

export interface RouteCounter {
  id: string;
  generation: number;
  sent: number;
  received: number;
  unavailable?: boolean;
  // The browser has no native catalog for ephemeral viewing routes.
  route?: Route;
}

export interface TrafficReading {
  at: number;
  counters: Map<string, RouteCounter>;
}

export function reading(rows: RouteCounter[], at: number): TrafficReading {
  return { at, counters: new Map(rows.map(row => [row.id, row])) };
}

// Use one interval for every route. A new session (even with the same ID)
// needs a new baseline before it can contribute to the denominator.
export function rates(previous: TrafficReading | undefined, current: TrafficReading | undefined) {
  const result = new Map<string, { sent: number; received: number; total: number }>();
  if (!previous || !current || previous.at >= current.at) return result;
  const seconds = (current.at - previous.at) / 1000;
  for (const [id, row] of current.counters) {
    const old = previous.counters.get(id);
    if (!old || old.unavailable || row.unavailable || old.generation !== row.generation) continue;
    const sent = (row.sent - old.sent) / seconds;
    const received = (row.received - old.received) / seconds;
    if (sent < 0 || received < 0 || !Number.isFinite(sent + received)) continue;
    result.set(id, { sent, received, total: sent + received });
  }
  return result;
}

export function trafficShare(rate: number, total: number) {
  if (!total || !rate) return "Idle";
  const percent = rate / total * 100;
  return percent < 0.1 ? "<0.1%" : percent > 99.9 && rate < total ? ">99.9%" : +percent.toFixed(1) + "%";
}
