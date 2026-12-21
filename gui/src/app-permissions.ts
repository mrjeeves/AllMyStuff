import type { Installation } from "./fleet-apps";
export const labels = {
  "fleet.name": "Fleet name",
  "device.name": "Device name",
  "fleet.mesh": "One private fleet mesh",
  "service.use": "Use this server",
  "binary.launch": "Launch a local program",
  "folder.use": "Open a shared folder",
  "room.connect": "Public room connections",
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
  ]);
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
      return false;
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
  if (declared(record, "binary.launch")) requests.push("binary.launch");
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
  switch (p) {
    case "device.name":
    case "fleet.name":
      return def.requests[p];
    case "fleet.mesh":
      return "Read and edit this checklist across your fleet. AMS keeps mesh credentials and other apps’ data private.";
    case "room.connect":
      return (
        "Connect through " +
        def.signal +
        (def.stun ? " and " + def.stun : "") +
        ". The coordinator and peers can learn network addresses. This grants no fleet access."
      );
    case "binary.launch":
      return (
        "Choose your own installed copy of " +
        def.client?.program +
        ". This runs outside AMS with your account’s normal access. No program is included."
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
        ". AMS checks the host’s grant before connecting."
      );
  }
}
