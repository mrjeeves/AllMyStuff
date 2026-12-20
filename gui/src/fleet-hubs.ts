import type { FleetServiceProfile } from "./tauri";

export type HubMode = "auto" | "always" | "never";
export type HubPreferences = Record<string, HubMode>;

export interface HubCandidate {
  id: string;
  mode: HubMode;
  online: boolean;
  computer: boolean;
  localService?: boolean;
  profile?: FleetServiceProfile;
  disconnectHours?: number[];
}

// A previously hand-picked hub starts pinned. Only keep saved automatic
// selections if they still agree with the owner's current signed list.
export function initialModes(ids: string[], current: string[], raw: string | null): HubPreferences {
  let saved: HubPreferences = {};
  try { saved = JSON.parse(raw || "{}") ?? {}; } catch { /* start with the signed plan */ }
  const live = new Set(current);
  return Object.fromEntries(ids.map(id => {
    if (live.has(id)) return [id, saved[id] === "auto" ? "auto" : "always"];
    return [id, saved[id] === "never" || (!live.size && saved[id] === "always") ? saved[id] : "auto"];
  }));
}

export function plannedLinks(devices: number, hubs: number, perDevice: number) {
  return hubs * (hubs - 1) / 2 + (devices - hubs) * Math.min(perDevice, hubs);
}

// Only rank observed peers. A local running service is a useful fallback
// because the observer has no peer measurements of itself.
function score(candidate: HubCandidate): number {
  if (!candidate.online || !candidate.computer) return 0;
  if (candidate.localService) return .55;
  const p = candidate.profile;
  if (!p || p.observedHours < 6 || p.availability < .8) return 0;
  const stability = p.observedHours / (p.observedHours + 6 * p.disconnects);
  const latency = p.averageLatencyMs == null ? .5 : 100 / (100 + p.averageLatencyMs);
  const throughput = p.throughputMbps == null ? .5 : Math.min(1, p.throughputMbps / 100);
  const operations = p.successes + p.failures ? p.operationReliability : .5;
  // No peer CPU headroom is advertised. Weight only what we can observe.
  const measured = (.35 * p.availability + .25 * stability + .15 * (latency + throughput) / 2
    + .15 * operations) / .9;
  return .5 + (measured - .5) * Math.sqrt(p.confidence);
}

// Hours with overlapping disconnects are a hint, never proof of common
// infrastructure. Ignore isolated overlaps and prefer diverse peers on ties.
function overlap(hours: number[] | undefined, picked: Set<number>) {
  if (!hours?.length) return 0;
  const shared = hours.filter(hour => picked.has(hour)).length;
  return shared < 2 ? 0 : shared / Math.max(hours.length, picked.size);
}

export function recommendHubs(candidates: HubCandidate[], perDevice: number): string[] {
  const target = Math.max(perDevice, Math.ceil(Math.sqrt(candidates.length)));
  const chosen = candidates.filter(c => c.mode === "always");
  const pool = candidates.filter(c => c.mode === "auto").map(c => ({c, quality: score(c), penalty: 0}))
    .filter(p => p.quality > 0).sort((a, b) => a.c.id.localeCompare(b.c.id));
  function accountFor(hub: HubCandidate) {
    if (!hub.disconnectHours?.length) return;
    const hours = new Set(hub.disconnectHours);
    for (const row of pool) row.penalty = Math.max(row.penalty, .15 * overlap(row.c.disconnectHours, hours));
  }
  for (const hub of chosen) accountFor(hub);
  while (chosen.length < target && pool.length) {
    const best = pool.reduce((a, b) => b.quality - b.penalty > a.quality - a.penalty ? b : a);
    pool.splice(pool.indexOf(best), 1);
    chosen.push(best.c);
    accountFor(best.c);
  }
  return chosen.map(c => c.id);
}
