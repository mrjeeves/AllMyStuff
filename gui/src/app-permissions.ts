import type { Installation } from "./fleet-apps";
export const labels = {
  "fleet.name": "Fleet name",
  "device.name": "Device name",
  "fleet.mesh": "One private fleet mesh",
  "service.use": "Use this server",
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
  return JSON.stringify([device, fleet, record.instance, record.source, record.binding, record.app]);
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
      return record.app.view === "service" && !!record.binding;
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
