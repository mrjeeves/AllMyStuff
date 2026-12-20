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
export interface Choice {
  subject: string;
  appId: string;
  name: string;
  permission: Permission;
  allowed: boolean;
}
export interface Preferences {
  mode: Policy;
  choices: Choice[];
  reset?: string;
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
  p: Permission
): "ask" | "allow" | "deny" {
  if (!declared(record, p) || prefs.mode === "block") return "deny";
  if (prefs.mode === "once" || !record.instance) return "ask";
  const stored = prefs.choices.find((choice) => choice.subject === key && choice.permission === p);
  return stored ? (stored.allowed === true ? "allow" : "deny") : "ask";
}
