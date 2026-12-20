import { sha256 } from "@noble/hashes/sha2.js";
import type { FleetServiceProfile } from "./tauri";
import type { OwnedRoster } from "./types";

export const connectionTypes = [
  { id: "full_mesh", label: "Full Mesh", color: "#66dbc4", summary: "Every device connects directly.",
    detail: "Each device keeps a direct link to every other device. This gives small fleets short paths, but adds more connections as the fleet grows." },
  { id: "ring", label: "Ring", color: "#b9a2ff", summary: "Neighbors pass traffic along.",
    detail: "Devices connect to their neighbors and take shortcuts across the ring. Each device helps pass messages along, so growing fleets can keep fewer links open." },
  { id: "hubs", label: "Hub", color: "#ff80c3", summary: "Hubs form a full mesh.",
    detail: "For larger fleets with dependable computers. Hubs connect to each other and forward traffic. Each user device connects to two hubs by default." },
] as const;
export type ConnectionMode = typeof connectionTypes[number]["id"];

export function connectionType(topology: OwnedRoster["topology"]) {
  if (topology?.kind === "ring") return connectionTypes[1];
  if (topology?.kind === "star" || topology?.kind === "hubs") return connectionTypes[2];
  return connectionTypes[0];
}

// Each link counts once across the fleet, but shows up at both ends.
export function ringCapacity(preferred: number) {
  return 2 * Math.ceil(Math.max(2, preferred) / 2);
}

export function hubHistoryLabel(profile: FleetServiceProfile | undefined, missing = "Not yet measured", runtime = false) {
  if (!profile || !Number.isFinite(profile.observedHours) || profile.observedHours <= 0) {
    return missing + " · 0 h observed";
  }
  const hours = profile.observedHours < .1 ? "<0.1" : String(+profile.observedHours.toFixed(1));
  const availability = Number.isFinite(profile.availability)
    ? Math.round(profile.availability * 100) + (runtime ? "% runtime" : "% available") : "Unavailable";
  return availability + " · " + hours + " h observed";
}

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

// Count planned pairs for the same set of online devices in every preview.
// Pinned sessions, failed links and temporary fallback routes can differ.
export function peerPlan(online: string[], ringPreferred?: number) {
  // MoM keeps a Ring shortcut when either endpoint prefers the other.
  // Three preferred neighbors therefore give up to four links per device.
  const max = Math.max(0, online.length - 1);
  const degree = ringPreferred === undefined ? max :
    Math.min(max, ringCapacity(ringPreferred));
  return { total: online.length * degree / 2, links: new Map(online.map(id => [id, degree])) };
}

const encoder = new TextEncoder();

// Same rendezvous order as myownmesh-protocol/topology/hubs.rs. Rank the
// configured hubs first. An offline choice is a missing link, not an automatic
// assignment to whichever hub is still online.
function assignedHubs(id: string, hubs: string[], count: number): string[] {
  if (count >= hubs.length) return hubs;
  return hubs.map(hub => {
    const hash = sha256(encoder.encode(id + ":" + hub));
    return { hub, score: new DataView(hash.buffer, hash.byteOffset).getBigUint64(0, true) };
  }).sort((a, b) => a.score === b.score ? (a.hub < b.hub ? -1 : 1) : a.score > b.score ? -1 : 1)
    .slice(0, count).map(item => item.hub);
}

export function hubPlan(online: string[], hubs: string[], perDevice: number) {
  const configured = new Set(hubs);
  const available = online.filter(id => configured.has(id));
  const links = new Map(available.map(id => [id, available.length - 1]));
  let total = available.length * (available.length - 1) / 2;
  let isolated = 0;
  for (const id of online) {
    if (configured.has(id)) continue;
    let degree = 0;
    for (const hub of assignedHubs(id, hubs, Math.max(1, perDevice))) {
      if (!links.has(hub)) continue;
      links.set(hub, links.get(hub)! + 1);
      degree++;
    }
    if (!degree) isolated++;
    links.set(id, degree);
    total += degree;
  }
  return { total, links, isolated, available: available.length };
}

// Always On is a prior while history is sparse. Once other devices have
// enough evidence, hold this machine to the same standard as every peer.
function score(candidate: HubCandidate): number {
  if (!candidate.online || !candidate.computer) return 0;
  const p = candidate.profile;
  if (!p || p.observedHours < 6) return candidate.localService ? .55 : 0;
  if (p.availability < .8) return 0;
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
