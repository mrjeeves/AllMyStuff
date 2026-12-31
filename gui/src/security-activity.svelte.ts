// Only summaries from the authenticated device itself. These records describe
// activity, never supply approval or authority. Nothing here uses fleet canvas.
import { app, canonicalNodeId } from "./store.svelte";
import { sendBundle } from "./tauri";
import { notify } from "./notifications";
import type { Operation } from "./owner-security";

export const groups = {
  failures: "Unsuccessful checks",
  protection: "PINs and passkeys",
  registration: "Device enrollment",
  decisions: "Approval decisions",
  requests: "New approval requests",
};
type Group = keyof typeof groups;
export const events = {
  ownerFailed: ["failures", "Owner PIN check failed"],
  managerFailed: ["failures", "Manager PIN check failed"],
  codeFailed: ["failures", "Authenticator code rejected"],
  recoveryFailed: ["failures", "Recovery file rejected"],
  fleetSet: ["protection", "Fleet PIN set"],
  fleetChanged: ["protection", "Fleet PIN changed"],
  fleetReset: ["protection", "Fleet PIN reset with a backup"],
  fleetRemoved: ["protection", "Fleet PIN removed"],
  lock: ["protection", "Lock settings changed"],
  access: ["protection", "Image requests changed"],
  ownerSet: ["protection", "Owner PIN set"],
  ownerChanged: ["protection", "Owner PIN changed"],
  ownerReset: ["protection", "Owner PIN reset with a backup"],
  passOn: ["protection", "Passkey enabled"],
  passOff: ["protection", "Passkey disabled"],
  rules: ["protection", "Approval rules changed"],
  authenticatorOn: ["registration", "Authenticator enabled"],
  authenticatorOff: ["registration", "Authenticator disabled"],
  managerAdded: ["registration", "Manager PIN registered"],
  managerRemoved: ["registration", "Manager PIN revoked"],
  enrolled: ["registration", "Owner device enrolled"],
  revoked: ["registration", "Owner device key revoked"],
  enrollDeclined: ["registration", "Enrollment declined"],
  approved: ["decisions", "Owner approval issued"],
  declined: ["decisions", "Owner declined"],
  confirmed: ["decisions", "Manager PIN confirmed"],
  code: ["decisions", "Code accepted"],
  requested: ["requests", "Approval requested"],
  managerRequested: ["requests", "Manager enrollment requested"],
  ownerRequested: ["requests", "Owner enrollment requested"],
} as const satisfies Record<string, readonly [Group, string]>;
type Kind = keyof typeof events;
export const operations: Record<Operation, string> = {
  owner: "Make owner",
  member: "Make member",
  controller: "Make manager",
  limited: "Limit access",
  admit: "Add member",
  remove: "Remove device",
  dissolve: "Dissolve fleet",
};
type Row = { id: string; at: number; kind: Kind; target?: string; action?: Operation; requester?: string };
const lifetime = 30 * 86400000,
  limit = 32;
const self = () => canonicalNodeId(app.localId);
function role(id: string) {
  const member = app.ownedFleet?.members.find((m) => canonicalNodeId(m.device) === id);
  return member ? app.fleetRoleOf(member.device) : null;
}
const slot = (scope: string, source: string) =>
  "ams.security.activity.v1." + JSON.stringify([scope, self(), source]);
const validated = (v: Row, now: number) => {
  const device = (s?: string) =>
    s === undefined || (typeof s === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(s));
  return (
    v &&
    typeof v.id === "string" &&
    /^[a-f0-9-]{36}$/.test(v.id) &&
    Number.isSafeInteger(v.at) &&
    v.at > now - lifetime &&
    v.at <= now + 60000 &&
    typeof v.kind === "string" &&
    Object.hasOwn(events, v.kind) &&
    device(v.target) &&
    device(v.requester) &&
    (v.action === undefined || (typeof v.action === "string" && Object.hasOwn(operations, v.action)))
  );
};
function read(key: string): Row[] {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter((r) => validated(r, Date.now())).slice(0, limit) : [];
  } catch {
    return [];
  }
}
const preferences = (scope: string) => "ams.security.alerts.v1." + JSON.stringify([scope, self()]);
const managerEvents = new Set<Kind>([
  "managerFailed",
  "confirmed",
  "managerRequested",
  "requested",
  "fleetSet",
  "fleetChanged",
  "fleetReset",
  "fleetRemoved",
  "lock",
  "access",
  "recoveryFailed",
]);
class Activity {
  version = $state(0);
  warning = $state(false);
  enabled(group: Group) {
    void this.version;
    try {
      return (
        JSON.parse(localStorage.getItem(preferences(app.fleetNetworkId ?? "")) ?? "{}")?.[group] !== false
      );
    } catch {
      return true;
    }
  }
  toggle(group: Group, value: boolean) {
    if (role(self()) !== "owner" || !app.fleetNetworkId) return;
    try {
      const key = preferences(app.fleetNetworkId);
      localStorage.setItem(
        key,
        JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), [group]: value }),
      );
      this.version++;
    } catch {
      this.warning = true;
    }
  }
  rows() {
    void this.version;
    const scope = app.fleetNetworkId;
    if (!scope || role(self()) !== "owner") return [];
    const prefix = "ams.security.activity.v1." + JSON.stringify([scope, self()]).slice(0, -1) + ",";
    try {
      return Object.keys(localStorage)
        .filter((k) => k.startsWith(prefix))
        .flatMap((k) => {
          const source: string = JSON.parse(k.substring("ams.security.activity.v1.".length))[2];
          return read(k).map((r) => ({ ...r, source }));
        })
        .sort((a, b) => b.at - a.at)
        .slice(0, 128);
    } catch {
      return [];
    }
  }
  record(
    kind: Kind,
    detail: Partial<Pick<Row, "target" | "action" | "requester">> = {},
    scope = app.fleetNetworkId,
  ) {
    const device = self(),
      r = role(device);
    if (
      !scope ||
      app.fleetNetworkId !== scope ||
      !(r === "owner" || (r === "manager" && managerEvents.has(kind)))
    )
      return;
    const row = { id: crypto.randomUUID(), at: Date.now(), kind, ...detail };
    if (!validated(row, row.at)) return;
    this.merge(scope, device, [row]);
    this.publish(scope);
  }
  private merge(scope: string, source: string, incoming: Row[]) {
    const key = slot(scope, source);
    const before = read(key);
    const ids = new Set(before.map((row) => row.id));
    const added = incoming.filter((row) => !ids.has(row.id) && ids.add(row.id));
    if (!added.length) return;
    const rows = added
      .concat(before)
      .sort((a, b) => b.at - a.at)
      .slice(0, limit);
    try {
      localStorage.setItem(key, JSON.stringify(rows));
      this.version++;
      return added.filter((r) => rows.includes(r));
    } catch {
      this.warning = true;
      return undefined;
    }
  }
  private sent = new Map<string, string>();
  private publish(scope: string) {
    if (!scope || scope !== app.fleetNetworkId || !["owner", "manager"].includes(role(self()) ?? "")) return;
    const rows = read(slot(scope, self()));
    if (!rows.length) return;
    for (const m of app.ownedFleet?.members ?? []) {
      const peer = canonicalNodeId(m.device);
      if (peer === self() || role(peer) !== "owner" || this.sent.get(peer) === rows[0].id) continue;
      void sendBundle(scope, peer, { kind: "owner/activity", body: JSON.stringify(rows) }).catch(() => {});
    }
  }
  receive(scope: string, peer: string, kind: string, body: string, main: boolean) {
    if (!main || !scope || scope !== app.fleetNetworkId || peer === self()) return;
    const source = role(peer);
    if (kind === "owner/activity-ack" && source === "owner") {
      if (read(slot(scope, self()))[0]?.id === body) this.sent.set(peer, body);
      return;
    }
    if (
      kind !== "owner/activity" ||
      role(self()) !== "owner" ||
      !["owner", "manager"].includes(source ?? "") ||
      body.length > 18000
    )
      return;
    let batch: Row[];
    try{batch=JSON.parse(body)}catch{return;}
    if (
      !Array.isArray(batch) ||
      !batch.length ||
      batch.length > limit ||
      !batch.every((r) => validated(r, Date.now()))
    )
      return;
    const allowed = batch.filter((r) => source === "owner" || managerEvents.has(r.kind));
    const rows = allowed.map(({ id, kind, at, target, action, requester }) => ({
      id,
      kind,
      at,
      target,
      action,
      requester: source === "owner" ? requester : undefined,
    }));
    const added = this.merge(scope, peer, rows);
    if (read(slot(scope, peer)).some((row) => row.id === batch[0].id))
      void sendBundle(scope, peer, { kind: "owner/activity-ack", body: batch[0].id }).catch(() => {});
    const alert = added?.find((r) => events[r.kind][0] !== "requests" && this.enabled(events[r.kind][0]));
    if (alert)
      notify({ kind: "security", activity: true, id: "activity-" + alert.id, sender: "Fleet", until: 0 });
  }
  connect(main: boolean) {
    const changed = (e: StorageEvent) => {
      if (e.key?.startsWith("ams.security.")) this.version++;
    };
    window.addEventListener("storage", changed);
    const timer = main ? setInterval(() => this.publish(app.fleetNetworkId ?? ""), 30000) : undefined;
    return () => {
      clearInterval(timer);
      window.removeEventListener("storage", changed);
      this.sent.clear();
    };
  }
}
export const activity = new Activity();
