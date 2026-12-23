import type { Grant, MeshNode, Person, Share } from "./types";
import type { DirectConnection } from "./tauri";
import type { ShareCap } from "./store.svelte";
import type { Choice } from "./sharing-grid";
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
    // The same resource may arrive under a personal ID and again through
    // the signed connection. Keep both records for search and revocation.
    const key = consolePart ? "console" : at > 0 ? JSON.stringify([g.media,g.role,scope]) : g.id;
    const label = kind === "remote" ? "Remote Control" : kind === "terminal" ? "Terminal"
      : scope === "sites" ? "All services" : scope === "files" ? "Files"
      : (g.label || scope || g.media).replace(/^.*?: share /, "");
    const item = group.get(key) ?? {kind, label, rows: [] as T[]};
    if (!item.rows.some(r => r.grant.id === g.id)) item.rows.push(row);
    group.set(key, item);
  }
  return Array.from(groups, ([source, items]) => {
    const console = items.get("console");
    if (console) {
      const has = (media: string) => console.rows.some(r => r.grant.media === media);
      if (!has("input") || !has("display")) {
        const labels = {display:"Screen view", input:"Input", audio:"Audio", clipboard:"Clipboard"};
        console.label = Object.entries(labels).filter(([key]) => has(key)).map(([,label]) => label).join(" + ");
      }
    }
    return {source, items: [...items.values()]};
  });
}

/** One checkbox can own multiple wire grants (including old monitor IDs).
 * Preserve every original grant when a different checkbox changes. */
export function choices(grants: Grant[], sender: string, canonical: (key: string) => string): Choice[] {
  const groups = deviceShares(grants.map(grant => ({grant,node:{id:sender}})),sender,canonical);
  return groups.flatMap(group => group.items.map(item => {
    const grants = item.rows.map(row => row.grant);
    const first = grants[0];
    const cap = first.capability ?? "";
    const scope = cap.slice(cap.indexOf(":")+1);
    let key = "other:" + first.id;
    if (group.source === canonical(sender)) {
      if (item.kind === "remote" && item.label === "Remote Control") key = "console";
      if (item.kind === "terminal") key = "terminal";
      if (scope.startsWith("site:") || scope.startsWith("folder:")) key = scope;
    }
    return {key, label:item.label,grants};
  }));
}

type SharingFleet = { key: string; name: string; labels: string[] };

/** Resolve duplicate display names before filtering, using both saved
 * connections and eligible recipients. These hints never select a recipient. */
export function sharingFleetHints(fleets: SharingFleet[]) {
  const normal = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const byName = new Map<string, Map<string, Set<string>>>();
  for (const { key, name, labels } of fleets) {
    const title = normal(name).replace(/[’']s fleet$/, "");
    const peers = byName.get(title) ?? new Map<string, Set<string>>();
    const devices = peers.get(key) ?? new Set<string>();
    for (const label of labels) {
      if (label.trim() && normal(label) !== title) devices.add(label.trim());
    }
    peers.set(key, devices);
    byName.set(title, peers);
  }

  const hints = new Map<string, string>();
  for (const peers of byName.values()) {
    if (peers.size < 2) continue;
    const counts = new Map<string, number>();
    const suffixes = new Map<string, string[]>();
    const suffix = (key: string) => key.split(":").pop()!.slice(-6);
    for (const key of [...peers.keys()].sort()) {
      const devices = peers.get(key)!;
      const tag = suffix(key);
      const matches = suffixes.get(tag) ?? [];
      matches.push(key);
      suffixes.set(tag, matches);
      for (const label of new Set([...devices].map(normal))) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    for (const [key, devices] of peers) {
      const labels = [...devices].sort();
      const unique = labels.find(label => counts.get(normal(label)) === 1);
      if (unique) {
        hints.set(key, unique);
        continue;
      }
      // No distinctive device name. Keep the reference short even when
      // identifiers share a prefix, without depending on row order or status.
      const matches = suffixes.get(suffix(key))!;
      const tag = "#" + suffix(key) + (matches.length > 1 ? "-" + (matches.indexOf(key) + 1) : "");
      hints.set(key, [labels[0], tag].filter(Boolean).join(" "));
    }
  }
  return hints;
}

type Item = {id: string; label: string};
type Selection = {caps: ShareCap[]; folders: Item[]; sites: Item[]};

/** Preview and save use the same comparison. Never compare display names or
 * turn an untouched older category into a newly issued permission. */
export function shareChanges(before: Selection, after: Selection) {
  function items(s: Selection) {
    const out = new Map<string, {cap: ShareCap; label: string}>();
    for (const cap of s.caps) {
      if (cap === "console" || cap === "terminal") {
        out.set(cap, {cap, label: cap === "console" ? "Remote Control" : "Terminal"});
      } else {
        for (const item of cap === "files" ? s.folders : s.sites) {
          out.set(cap + ":" + item.id, {cap, label:item.label});
        }
      }
    }
    return out;
  }
  const prev = items(before);
  const next = items(after);
  const edited = new Set<ShareCap>();
  function difference(a: typeof prev, b: typeof prev) {
    const labels: string[] = [];
    for (const [id, item] of a) if (!b.has(id)) {
      edited.add(item.cap);
      labels.push(item.label);
    }
    return labels;
  }
  const added = difference(next, prev);
  const removed = difference(prev, next);
  // An older all-sites permission can be present with no live services.
  for (const cap of [...before.caps, ...after.caps]) {
    if (before.caps.includes(cap) !== after.caps.includes(cap)) edited.add(cap);
  }
  return { added, removed, edited, count:next.size };
}

type Partner = {
  person: Person; nodes: MeshNode[]; bound?: string[];
  sharedByYou: Row[]; sharedWithYou: Row[]; dismissed?: Row[];
};

/** Graph nodes have one relationship slot. An offline sender may have none,
 * and a new direct connection takes priority over its older relationship.
 * Read every saved record without manufacturing a device or editing rights. */
export function sharingRecords(live: Partner[], saved: Share[], machine: (id: string) => MeshNode | undefined) {
  const records = new Map(live.map(p => [p.person.id, p]));
  for (const share of saved) {
    if (!share.out_grants || !share.in_grants) continue;
    const person = share.person;
    const previous = records.get(person.id);
    const key = person.id.replace(/^(person|direct):/, "");
    const nodes = previous?.nodes ?? [];
    // Legacy incoming grants without a capability use the saved sender
    // as their source, even if a sibling is the first device online.
    const sender = machine(key) ?? {id:key};
    const rows = (grants: Grant[], node: {id:string}) => grants.map(grant => ({grant,node}));
    records.set(person.id, { person, nodes, bound: share.nodes,
      sharedByYou: rows(share.out_grants, nodes[0] ?? sender),
      sharedWithYou: rows(share.in_grants, sender),
      dismissed: rows(share.dismissed_grants ?? [], sender) });
  }
  return [...records.values()];
}

export function itemCount(groups: DeviceShare<Row>[]) {
  return groups.reduce((n, group) => n + group.items.length, 0);
}

type Connection = {
  id: string; name: string; audience: string; link?: DirectConnection;
  members: Map<string, { id: string; label: string; node?: MeshNode }>;
  partners: Person[];
  targets: MeshNode[];
  sent: Row[]; received: Row[]; hidden: Row[];
};

/** Build the sidebar, both directions and the device list together. Never
 * use an inferred member as a recipient, or rewrite a row's grant holder. */
export function sharingConnections(
  partners: Partner[], links: DirectConnection[], local: string,
  identify: (person: Person) => FleetIdentity, machine: (id: string) => MeshNode | undefined,
  canonical: (id: string) => string,
  available: MeshNode[] = [],
  published: readonly {peer: string; grant: Grant}[] = [],
) {
  const groups = new Map<string, Connection>();
  function connection(group: FleetIdentity, link?: DirectConnection): Connection {
    const existing = groups.get(group.key);
    if (existing) return existing;
    const c: Connection = {
      id: group.key, name: group.label.replace(/[’']s fleet$/, ""), audience: group.label, link,
      members: new Map(), partners: [], targets: [], sent: [], received: [], hidden: [],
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
    const node = machine(anchor) ?? {id:anchor};
    c.sent = Object.entries(link.sources ?? {}).filter(([id]) => canonical(id) !== canonical(local))
      .flatMap(([, grants]) => grants.map(grant => ({node, grant})));
  }

  const byDevice = new Map<string, Connection>();
  for (const c of groups.values()) for (const id of c.members.keys()) byDevice.set(id,c);
  for (const node of available) {
    const key = canonical(node.id);
    if (byDevice.has(key)) continue;
    const c = connection(identify({id:"person:"+key,name:node.fleetOwner || node.label}));
    byDevice.set(key,c);
    member(c,key,node.label,node);
    c.targets.push(node);
  }
  for (const p of partners) {
    // A legacy partner can still list a device that has since moved.
    // Its current fleet gets the device and incoming sources. Existing
    // outbound permissions and revocation stay with the saved recipient.
    const recipient = connection(identify(p.person));
    if (!p.nodes.length && !p.person.id.startsWith("direct:")) {
      const key = p.person.id.replace(/^person:/,"");
      member(recipient,key,p.person.name);
    }
    recipient.partners.push(p.person);
    for (const node of p.nodes) {
      const id = canonical(node.id);
      const group = identify({ id: "person:" + id, name: node.label });
      const current = group.key.startsWith("device:") ? recipient : connection(group);
      byDevice.set(id, current);
      member(current, id, node.label, node);
      if (!current.targets.some(d => canonical(d.id) === id)) current.targets.push(node);
    }
    if (!recipient.link || !p.person.id.startsWith("direct:") || p.person.id === "direct:" + recipient.link.remote.anchor) {
      recipient.sent.push(...p.sharedByYou);
    }
  }

  // A source may have moved to another fleet since the bundled share.
  // Attribute every copy to its current device, even if the sender is offline.
  for (const p of partners) {
    for (const [rows, destination] of [[p.sharedWithYou, "received"], [p.dismissed ?? [], "hidden"]] as const) {
      for (const row of rows) {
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
        c[destination].push(row);
      }
    }
  }

  // Browser publications are tab-local and device-specific. Display them with
  // their recipient without adding a saved partner or a fleet-wide permission.
  for (const {peer, grant} of published) {
    const id = canonical(peer);
    const node = machine(peer);
    const name = node?.label || id.slice(0,12);
    const c = byDevice.get(id) ?? connection(identify({id:"person:"+id, name}));
    member(c,id,name,node);
    c.sent.push({grant,node:node ?? {id}});
  }
  return [...groups.values()].sort((a,b) =>
    Number(!!b.link) - Number(!!a.link) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  ).map(c => ({
    ...c,
    devices: [...c.members.values()],
    outgoing: deviceShares(c.sent, local, canonical),
    incoming: deviceShares(c.received, null, canonical),
    dismissed: deviceShares(c.hidden, null, canonical),
  }));
}
