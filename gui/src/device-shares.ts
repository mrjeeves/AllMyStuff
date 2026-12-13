import type { Grant, MeshNode, Person } from "./types";
import type { SharePartner } from "./store.svelte";
import type { DirectConnection } from "./tauri";
import type { FleetIdentity } from "./fleet-order";

type Row = { grant: Grant; node: { id: string } };
function grantSource(row: Row, fallback: string | null, canonical: (id: string) => string) {
  const cap = row.grant.capability ?? "";
  const at = cap.indexOf(":");
  return canonical(at > 0 ? cap.slice(0, at) : fallback ?? row.node.id);
}

export type ResourceKind = "remote" | "terminal" | "files" | "sites" | "sharing";
export interface Resource<T extends Row> {
  kind: ResourceKind;
  label: string;
  rows: T[];
}
export interface DeviceShare<T extends Row> {
  source: string;
  recipient?: Person;
  items: Resource<T>[];
}

/** The caller selects the receiving fleet and direction. The wire format
 * repeats grants per recipient and uses four grants for one console. */
export function deviceShares<T extends Row>(
  rows: T[], fallback: string | null, canonical: (id: string) => string,
): DeviceShare<T>[] {
  const groups = new Map<string, Map<string, Resource<T>>>();
  for (const row of rows) {
    const g = row.grant;
    const cap = g.capability ?? "";
    const at = cap.indexOf(":");
    const source = grantSource(row, fallback, canonical);
    const scope = cap.slice(at + 1);
    const group = groups.get(source) ?? new Map<string, Resource<T>>();
    groups.set(source, group);
    const consolePart = (g.media === "display" && (scope === "screen" || scope.startsWith("screen:")))
      || (g.media === "input" && scope === "control")
      || (g.media === "audio" && scope === "system-audio")
      || (g.media === "clipboard" && scope === "clipboard");
    const kind: ResourceKind = consolePart ? "remote" : scope === "terminal" ? "terminal"
      : scope.startsWith("site:") || scope === "sites" ? "sites" : g.media === "storage" ? "files" : "sharing";
    const key = consolePart ? "console" : g.id;
    const label = kind === "remote" ? "Remote Control" : kind === "terminal" ? "Terminal"
      : (g.label || scope || g.media).replace(/^.*?: share /, "");
    const item = group.get(key) ?? {kind, label, rows: [] as T[]};
    if (!item.rows.some(r => r.grant.id === g.id)) item.rows.push(row);
    group.set(key, item);
  }
  return Array.from(groups, ([source, items]) => ({source, items: [...items.values()]}));
}

type Connection = {
  id: string; name: string; audience: string; link?: DirectConnection;
  members: Map<string, { id: string; label: string; node?: MeshNode }>;
  partners: Person[];
  targets: MeshNode[];
  sent: SharePartner["grants"]; received: SharePartner["grants"];
};

/** Build the sidebar, both directions and the device list together. Never
 * use an inferred member as a recipient, or rewrite a row's grant holder. */
export function sharingConnections(
  partners: SharePartner[], links: DirectConnection[], local: string,
  identify: (person: Person) => FleetIdentity, machine: (id: string) => MeshNode | undefined,
  canonical: (id: string) => string,
) {
  const groups = new Map<string, Connection>();
  function connection(group: FleetIdentity, link?: DirectConnection): Connection {
    const existing = groups.get(group.key);
    if (existing) return existing;
    const c: Connection = {
      id: group.key, name: group.label.replace(/[’']s fleet$/, ""), audience: group.label, link,
      members: new Map(), partners: [], targets: [], sent: [], received: [],
    };
    groups.set(group.key, c);
    return c;
  }
  function member(c: Connection, key: string, label: string, node = machine(key)) {
    const id = canonical(key);
    if (!c.members.has(id)) c.members.set(id, { id, label, node });
  }
  for (const link of links) {
    const { name, devices, anchor } = link.remote;
    const c = connection({ key: "direct:" + link.id, label: name + "’s fleet" }, link);
    for (const d of devices) {
      const node = machine(d.key);
      member(c, d.key, d.label, node);
      if (node) c.targets.push(node);
    }
    const node = machine(anchor);
    if (node) c.sent = Object.values(link.sources ?? {}).flatMap(grants => grants.map(grant => ({node, grant})));
  }

  const byDevice = new Map<string, Connection>();
  const outbound = new Map(partners.map(p => [p.person.id, p.sharedByYou]));
  for (const p of partners) {
    // A legacy partner can still list a device that has since moved.
    // Its current fleet gets the device and incoming sources. Existing
    // outbound permissions and revocation stay with the saved recipient.
    const recipient = connection(identify(p.person));
    recipient.partners.push(p.person);
    for (const node of p.nodes) {
      const id = canonical(node.id);
      const group = identify({ id: "person:" + id, name: node.label });
      const current = group.key.startsWith("device:") ? recipient : connection(group);
      byDevice.set(id, current);
      member(current, id, node.label, node);
      if (!current.targets.some(d => canonical(d.id) === id)) current.targets.push(node);
    }
    for (const row of p.sharedByYou) {
      if (!recipient.sent.some(r => r.grant.id === row.grant.id)) recipient.sent.push(row);
    }
  }

  // A source may have moved to another fleet since the bundled share.
  // Attribute every copy to its current device, even if the sender is offline.
  for (const p of partners) {
    for (const row of p.sharedWithYou) {
      const source = grantSource(row, null, canonical);
      const label = row.grant.label?.split(": ")[0] || source;
      let c = byDevice.get(source);
      if (!c) {
        // Even when two bundles disagree about a missing device, show
        // that source once. Do not pick a fleet by iteration order.
        c = connection(identify({ id: "person:" + source, name: label }));
        byDevice.set(source, c);
      }
      member(c, source, label);
      c.received.push(row);
    }
  }

  return [...groups.values()].sort((a,b) =>
    Number(!!b.link) - Number(!!a.link) || a.name.localeCompare(b.name)
  ).map(c => ({
    ...c,
    devices: [...c.members.values()],
    // A legacy fleet can contain independently editable recipients. Keep
    // each Manage action paired with its actual outbound record.
    outgoing: !c.link && c.partners.length > 1
      ? c.partners.flatMap(person => deviceShares(
          outbound.get(person.id) ?? [], local, canonical,
        ).map(g => ({ ...g, recipient: person })))
      : deviceShares(c.sent, local, canonical),
    incoming: deviceShares(c.received, null, canonical),
  }));
}
