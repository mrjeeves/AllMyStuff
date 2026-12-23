import type { Installation } from "./fleet-apps";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
export const labels = {
  "fleet.name": "Fleet name",
  "device.name": "Device name",
  "fleet.mesh": "One private fleet mesh",
  "service.use": "Use this server",
  "binary.launch": "Launch a local program",
  "folder.use": "Open a shared folder",
  "room.connect": "Public room connections",
  "service.0": "Additional service 1",
  "service.1": "Additional service 2",
  "service.2": "Additional service 3",
  "service.3": "Additional service 4",
  "drive.0": "Drive 1",
  "drive.1": "Drive 2",
  "drive.2": "Drive 3",
  "drive.3": "Drive 4",
} as const;
export type Permission = keyof typeof labels;
export type Policy = "ask" | "once" | "block";
export const durations = [
  [1, "1 month"],
  [3, "3 months"],
  [6, "6 months"],
  [12, "1 year"],
  [36, "3 years"],
  [60, "5 years"],
  [120, "10 years"],
  [0, "Never expires"],
] as const;
export type Duration = (typeof durations)[number][0];
export const identifying = (p: Permission) => p === "fleet.name" || p === "device.name";
export const durationOf = (value: unknown): Duration => durations.find(([months]) => months === value)?.[0] ?? 6;

// Clamp to the last day of the target month. January 31 plus one month
// ends in February, without rolling into March. Keep the UTC time of day.
export function expiration(months: Duration, now = Date.now()): number | null {
  if (months === 0) return null;
  const date = new Date(now);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + durationOf(months) + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getTime();
}
export function currentChoice(c: Choice, now = Date.now()) {
  if (c.duration === 0) return c.expires === null;
  return (
    typeof c.duration === "number" &&
    c.duration === durationOf(c.duration) &&
    typeof c.expires === "number" &&
    Number.isFinite(c.expires) &&
    now < c.expires
  );
}
export interface Choice {
  subject: string;
  appId: string;
  name: string;
  permission: Permission;
  allowed: boolean;
  duration?: Duration;
  expires?: number | null;
}
export interface Preferences {
  mode: Policy;
  choices: Choice[];
  reset?: string;
  duration?: Duration;
}

// Authorization stays on this device. Scope an answer to the exact release,
// its installation, source, network endpoints, permissions and binding.
// No choice is ever serialized into an invitation or fleet app document.
export function subject(record: Installation, device: string, fleet: string | null) {
  return JSON.stringify([
    device,
    fleet,
    record.instance,
    record.source,
    record.binding,
    record.app,
    ...(record.folder ? [record.folder] : []),
    ...(record.attachments ? [record.attachments] : []),
  ], (key, value) => typeof value === "string" && (key === "html" || (key === "icon" && value.startsWith("data:image/png;base64,")))
    ? "sha256:" + bytesToHex(sha256(new TextEncoder().encode(value))) : value);
}
export const servicePermission = (index: number) => ("service." + index) as Permission;
export const drivePermission = (index: number) => ("drive." + index) as Permission;
export function attachment(record: Installation, p: Permission) {
  const index = Number(p.split(".")[1]);
  const refs = record.attachments,
    setup = record.app.setup;
  if (!refs || !setup) return;
  if (p.startsWith("drive.") && refs.drives[index]) return { ref: refs.drives[index], ...setup.drives[index] };
  if (p.startsWith("service.") && refs.services[index])
    return { ref: refs.services[index], ...setup.services[index] };
  return undefined;
}
export function permissionTitle(record: Installation, p: Permission) {
  const slot = attachment(record, p);
  return slot ? ("site" in slot.ref ? "Connect to " : "Map ") + slot.name : labels[p];
}
export function declared(record: Installation, p: Permission) {
  switch (p) {
    case "fleet.name":
    case "device.name":
      return Object.hasOwn(record.app.requests, p);
    case "fleet.mesh":
      return record.app.view === "checklist";
    case "room.connect":
      return record.app.view === "room";
    case "service.use":
      return (record.app.view === "service" || !!record.app.client?.server) && !!record.binding;
    case "binary.launch":
      return !!record.app.client?.program && record.source !== "hosted";
    case "folder.use":
      return !!record.folder;
    default:
      return !!attachment(record, p);
  }
}
export function decision(
  prefs: Preferences,
  record: Installation,
  key: string,
  p: Permission,
  now = Date.now()
): "ask" | "allow" | "deny" {
  if (!declared(record, p) || prefs.mode === "block") return "deny";
  if (prefs.mode === "once" || !record.instance) return "ask";
  const stored = prefs.choices.find((choice) => choice.subject === key && choice.permission === p);
  return stored && currentChoice(stored, now) ? (stored.allowed === true ? "allow" : "deny") : "ask";
}

export type ReviewRow = {
  permission: Permission;
  answer: "Later" | "Block" | "Allow";
  duration: Duration | null;
};

// Validate the entire review against the latest local decisions before
// applying either the persistent or the session-only part.
export function reviewChoices(
  prefs: Preferences,
  record: Installation,
  key: string,
  rows: ReviewRow[],
  now = Date.now()
) {
  const temporary: Partial<Record<Permission, boolean>> = {};
  const saved: Choice[] = [];
  const seen = new Set<Permission>();
  for (const { permission, answer, duration } of rows) {
    if (answer === "Later") continue;
    if (seen.has(permission) || decision(prefs, record, key, permission, now) !== "ask") return;
    seen.add(permission);
    const allowed = answer === "Allow";
    if (!record.instance || prefs.mode === "once" || duration === null) {
      temporary[permission] = allowed;
      continue;
    }
    const months = durationOf(duration);
    saved.push({
      subject: key,
      appId: record.app.id,
      name: record.app.name,
      permission,
      allowed,
      duration: months,
      expires: expiration(months, now),
    });
  }
  return { temporary, saved };
}

// A native round trip may reorder the keys of the optional requests.
// Preserve the stored subject format while checking the reviewed content.
export function matchesReview(reviewed: Installation, installed: Installation, instance: string) {
  const comparable = (r: Installation) => {
    const { requests, ...rest } = r.app;
    return JSON.stringify([
      r.source,
      r.binding,
      r.folder,
      r.attachments,
      r.mode,
      rest,
      requests["fleet.name"],
      requests["device.name"],
    ]);
  };
  return installed.instance === instance && comparable(reviewed) === comparable(installed);
}

export function requiredAccess(record: Installation, inFleet: boolean): Permission | undefined {
  if (record.app.view === "room") return "room.connect";
  if (record.app.view === "checklist" && inFleet) return "fleet.mesh";
  return undefined;
}

export function appRequests(record: Installation, inFleet: boolean): Permission[] {
  const required = requiredAccess(record, inFleet);
  const requests: Permission[] = required ? [required] : [];
  if (declared(record, "service.use")) requests.push("service.use");
  record.attachments?.services.forEach((_, i) => requests.push(servicePermission(i)));
  record.attachments?.drives.forEach((_, i) => requests.push(drivePermission(i)));
  if (
    declared(record, "binary.launch") &&
    record.app.setup?.launch !== "manual" &&
    record.app.setup?.launch !== "link"
  )
    requests.push("binary.launch");
  if (declared(record, "folder.use")) requests.push("folder.use");
  if (declared(record, "fleet.name")) requests.push("fleet.name");
  if (declared(record, "device.name")) requests.push("device.name");
  return requests;
}

export function startReview(
  requests: Permission[],
  prefs: Preferences,
  remember: boolean,
  installing = false
): ReviewRow[] {
  return requests.map((permission) => ({
    permission,
    answer: installing && prefs.mode !== "block" ? "Allow" : "Later",
    duration: remember ? durationOf(prefs.duration) : null,
  }));
}

export function permissionReason(
  record: Installation,
  p: Permission,
  hostLabel: (id: string) => string = (id) => id
) {
  const def = record.app;
  const slot = attachment(record, p);
  if (slot)
    return "site" in slot.ref
      ? hostLabel(slot.ref.host) + " · port " + slot.ref.site.slice(4) + ". Connect when you open the app."
      : "Map “" + slot.ref.id + "” from " + hostLabel(slot.ref.host) + ". Other programs can use this drive.";
  switch (p) {
    default:
      return "This connection is unavailable.";
    case "device.name":
    case "fleet.name":
      return def.requests[p];
    case "fleet.mesh":
      return "Read and edit this checklist across your fleet. AMS keeps mesh credentials and other apps’ data private.";
    case "room.connect":
      if (!def.signal)
        return "Use MyOwnMesh for a temporary app room. Participants can see network addresses. No Support or fleet access.";
      return (
        "Connect through " +
        def.signal +
        (def.stun ? " and " + def.stun : "") +
        ". The coordinator and peers can learn network addresses. This grants no fleet access."
      );
    case "binary.launch":
      return (
        "Choose " + def.client?.program + " on this computer. It runs outside AMS with your account’s access."
      );
    case "folder.use":
      return (
        "Open folder “" +
        record.folder?.id +
        "” on " +
        hostLabel(record.folder?.host ?? "") +
        " in Files. AMS keeps the path private."
      );
    case "service.use":
      return (
        "Connect to " +
        hostLabel(record.binding?.host ?? "") +
        " on port " +
        record.binding?.site.slice(4) +
        ". The host must allow access."
      );
  }
}
