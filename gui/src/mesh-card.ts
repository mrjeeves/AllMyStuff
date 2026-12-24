import type { Venue, ServerSet } from "./venues";

export type SharedVenue = ServerSet & { label: string };
export type MeshCard = { mesh: string; venues: ("public" | SharedVenue)[] };
const prefix = "AMS mesh · ";
const bytes = (value: string) => new TextEncoder().encode(value).length;

export function shareableMesh(key: string) {
  return /^[a-z0-9_-]{3,64}$/.test(key) &&
    !/^(?:ams-(?:mgr|use|direct|fleet)-|amsclaim-|amsapp-|cec-|cecsupport-|allmystuff-local-claim-v1$)/.test(key);
}
const safeText = (value: unknown, limit: number) =>
  typeof value === "string" && value.length <= limit && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
function relay(raw: string) {
  if (!safeText(raw, 512) || !/^wss?:\/\//i.test(raw)) return false;
  const url = new URL(raw);
  return !url.username && !url.password && !url.search && !url.hash &&
    (url.protocol === "wss:" || ["localhost","127.0.0.1","[::1]"].includes(url.hostname));
}
function ice(raw: string, turn: boolean) {
  return safeText(raw, 320) && (turn ? /^turns?:/ : /^stuns?:/).test(raw) &&
    /^[a-z]+:(?:[a-z0-9.-]+|\[[\da-f:]+\])(?::\d{1,5})?(?:\?transport=(?:tcp|udp))?$/i.test(raw);
}
function valid(v: SharedVenue) {
  return v && safeText(v.label, 90) && v.label.trim() &&
    Array.isArray(v.signaling) && v.signaling.length > 0 && v.signaling.length <= 16 && v.signaling.every(relay) &&
    Array.isArray(v.stun) && v.stun.length <= 16 && v.stun.every(url => ice(url, false)) &&
    Array.isArray(v.turn) && v.turn.length <= 16 && v.turn.every(t => t && ice(t.url, true) &&
      safeText(t.username, 200) && safeText(t.credential, 512));
}
export function readMeshCard(text: string): MeshCard | undefined {
  if (!text.startsWith(prefix) || text.length > 8192 || bytes(text) > 8192) return;
  try {
    const [line, wire, ...rest] = text.split("\n");
    const entry = JSON.parse(wire);
    if (rest.length || entry.kind !== "ams.mesh/v1" || typeof entry.mesh !== "string" ||
      !shareableMesh(entry.mesh) || line !== prefix + entry.mesh || (entry.venues !== undefined &&
      (!Array.isArray(entry.venues) || !entry.venues.length || entry.venues.length > 12 ||
       !entry.venues.every((v: SharedVenue | string) => v === "public" || (typeof v === "object" && valid(v)))))) return;
    return {mesh: entry.mesh, venues: entry.venues ?? []};
  } catch { return; }
}
// Share a snapshot. A chat message can never tell AMS to fetch a configuration
// URL or to silently trust changes made to that URL in future.
export function meshCardText(mesh: string, venues: Venue[] = [], includeLogin = false) {
  const payload = venues.map(v => v.builtin ? "public" : {
    label: v.label, signaling: v.signaling, stun: v.stun,
    turn: v.turn.filter(t => includeLogin || (!t.username && !t.credential))
      .map(t => ({url:t.url, username:t.username ?? "", credential:t.credential ?? ""}))
  });
  const text = prefix + mesh + "\n" + JSON.stringify({kind:"ams.mesh/v1", mesh, venues:payload.length ? payload : undefined});
  if (bytes(text) > 8192) throw Error("This mesh has too many servers for one Chat card.");
  if (!readMeshCard(text)) throw Error("Check the venue settings. Share only plain relay URLs without embedded logins or query strings.");
  return text;
}
export function sameVenue(local: ServerSet, shared: ServerSet) {
  const keys = (v: ServerSet) => JSON.stringify([
    v.signaling.map(url => new URL(url).href).sort(), [...v.stun].sort(),
    v.turn.map(t => JSON.stringify([t.url,t.username ?? "",t.credential ?? ""])).sort()
  ]);
  try {
    if (keys(local) === keys(shared)) return true;
    // A sender can deliberately leave out authenticated TURN. Preserve the
    // recipient's saved credentials for an otherwise identical venue.
    return keys({...local,turn:local.turn.filter(t=>!t.username && !t.credential)}) === keys(shared);
  } catch { return false; }
}
