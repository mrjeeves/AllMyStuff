import type { FleetIdentity } from "./fleet-order";
import type { MeshNode, Share } from "./types";
import type { DirectConnection, SessionSnapshot } from "./tauri";

type Canonical = (id: string) => string;
// Treat unknown formats exactly like an older peer. A display ID is
// never copied into an owner, grant recipient or signed roster.
function displayId(value?: string) {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : undefined;
}

type Profile = { id: string; fleetId?: string; owner: string; name: string; label: string; day: number };
type StorageAccess = Pick<Storage, "getItem" | "setItem">;
const maxProfiles = 256;
const retainDays = 30;
const today = () => Math.floor(Date.now() / 86_400_000);

// Keep only the last advertised details needed to follow a missing claimant.
// Never restore these into node.owner, the signed roster, or a grant.
export class FleetProfiles {
  private key = "";
  private entries = new Map<string, Profile>();
  private storage?: StorageAccess;

  get records(): ReadonlyMap<string, Profile> { return this.entries; }

  remember(local: string, peers: SessionSnapshot["peers"], canon: Canonical, storage?: StorageAccess) {
    const day = today();
    const key = "ams.fleetProfiles.v1." + canon(local);
    if (this.key !== key) {
      this.key = key;
      this.entries = new Map();
      try {
        this.storage = storage ?? localStorage;
        const rows = JSON.parse(this.storage.getItem(key) ?? "[]");
        if (Array.isArray(rows)) for (const row of rows.slice(-maxProfiles)) {
          if (row && typeof row.id === "string" && typeof row.owner === "string"
            && typeof row.name === "string" && typeof row.label === "string"
            && Number.isInteger(row.day) && day - row.day < retainDays && day >= row.day) this.entries.set(row.id, row);
        }
      } catch { /* Private storage may be disabled. */ }
    }
    // Publish a new map only on change. Most session snapshots repeat
    // the same profiles, so they incur neither storage writes nor re-rendering.
    let next: Map<string, Profile> | undefined;
    const edit = () => next ??= new Map(this.entries);
    for (const [id, profile] of this.entries) {
      if (day - profile.day >= retainDays) edit().delete(id);
    }
    for (const peer of peers?.slice(-maxProfiles) ?? []) {
      const id = canon(peer.node);
      const fleetId = displayId(peer.fleet_id);
      const owner = peer.owner ? canon(peer.owner) : "";
      const name = peer.fleet_owner?.trim() || peer.fleet_name?.trim() || "";
      const label = peer.label;
      const prev = (next ?? this.entries).get(id);
      if (!fleetId && !owner && !name) {
        if (prev) edit().delete(id);
      } else if (!prev || prev.fleetId !== fleetId || prev.owner !== owner || prev.name !== name || prev.label !== label || prev.day !== day) {
        edit().delete(id);
        edit().set(id, { id, fleetId, owner, name, label, day });
      }
    }
    if (next) this.save(next);
    return this.records;
  }

  forget(id: string) {
    if (!this.entries.has(id)) return;
    const next = new Map(this.entries);
    next.delete(id);
    this.save(next);
  }

  private save(next: Map<string, Profile>) {
    while (next.size > maxProfiles) next.delete(next.keys().next().value!);
    this.entries = next;
    try { this.storage?.setItem(this.key, JSON.stringify([...this.entries.values()])); }
    catch { /* Session only. */ }
  }
}

type Directory = {
  nodes: (Pick<MeshNode, "id" | "label" | "owner" | "fleetId" | "fleetName" | "fleetOwner">
    & Partial<Pick<MeshNode, "relationship">>)[];
  shares: Share[];
  links: DirectConnection[];
  mine: ReadonlySet<string>;
  local: string;
  profiles: FleetProfiles["records"];
};

/** One display identity per public key. None of this evidence grants access.
 * Names (including the owner's name) and KVM attachments are never keys. */
export function deviceFleetIndex({ nodes, shares, links, mine, local, profiles }: Directory, canon: Canonical) {
  const groups = new Map<string, FleetIdentity>();
  const stable = new Map<string, string>();
  const parents = new Map<string, string>();
  const names = new Map<string, string>();
  const labels = new Map<string, string>();
  const reserved = new Set([...mine, canon(local)]);
  for (const link of links) {
    const group = { key: "direct:" + link.id, label: link.remote.name + "’s fleet" };
    for (const device of link.remote.devices) {
      const id = canon(device.key);
      if (!reserved.has(id)) groups.set(id, group);
      reserved.add(id);
    }
  }

  // Only a full profile supersedes a cached one. A roster sighting can be
  // just a key, and the claimant may itself have been claimed by a manager.
  for (const [id, profile] of profiles) {
    if (reserved.has(id)) continue;
    const fleetId = displayId(profile.fleetId);
    if (fleetId) stable.set(id, fleetId);
    if (profile.owner && profile.owner !== id) parents.set(id, profile.owner);
    if (profile.name) names.set(id, profile.name);
    labels.set(id, profile.label);
  }
  const known = new Set<string>();
  for (const node of nodes) {
    const id = canon(node.id);
    if (reserved.has(id)) continue;
    if (!labels.has(id) || node.label !== id.slice(0, 10) + "…") labels.set(id, node.label);
    if (node.owner !== undefined || node.fleetId !== undefined) {
      const fleetId = displayId(node.fleetId);
      if (fleetId) stable.set(id, fleetId);
      else stable.delete(id);
      const owner = node.owner && canon(node.owner);
      if (owner && owner !== id) parents.set(id, owner);
      else parents.delete(id);
      known.add(id);
      names.delete(id);
    }
    const name = node.fleetOwner?.trim() || node.fleetName?.trim();
    if (name) names.set(id, name);
    if (node.relationship?.kind === "shared") {
      const person = node.relationship.person;
      if (person.id.startsWith("person:")) {
        const key = canon(person.id.slice(7));
        labels.set(key, person.name);
        if (key !== id && !stable.has(id) && !known.has(id) && !parents.has(id)) parents.set(id, key);
      }
    }
  }

  // Older peers saved a fleet-wide incoming set under one sender, then
  // repeated subsets under individual senders. Only infer from a bundle
  // including the sender itself. Outgoing recipients provide no such hint.
  const hints = new Map<string, string | null>();
  for (const share of shares) {
    if (!share.person.id.startsWith("person:")) continue;
    const sender = canon(share.person.id.slice(7));
    labels.set(sender, share.person.name);
    if (reserved.has(sender)) continue;
    const sources = new Set<string>();
    for (const grant of [...(share.in_grants ?? []), ...(share.dismissed_grants ?? [])]) {
      const cap = grant.capability ?? "";
      const colon = cap.indexOf(":");
      if (colon > 0) sources.add(canon(cap.slice(0, colon)));
    }
    if (!sources.has(sender)) continue;
    for (const id of sources) {
      if (id === sender || reserved.has(id) || stable.has(id) || known.has(id) || parents.has(id) || names.has(id)) continue;
      const previous = hints.get(id);
      hints.set(id, previous === undefined || previous === sender ? sender : null);
    }
  }
  for (const [id, sender] of hints) if (sender) parents.set(id, sender);

  // A member can retain its original claimant after that machine has
  // been replaced. Group explicit IDs first, even across disconnected
  // claimant chains. Prefer live names over old cached names on rename.
  const fleets = new Map<string, FleetIdentity>();
  const claimantHints = new Map<string, FleetIdentity | null>();
  for (const [id, fleetId] of stable) {
    let group = fleets.get(fleetId);
    if (!group) {
      group = { key: "fleet:id:" + fleetId, label: "Unnamed fleet" };
      fleets.set(fleetId, group);
    }
    const name = names.get(id);
    if (name && (known.has(id) || group.label === "Unnamed fleet")) group.label = name + "'s fleet";
    groups.set(id, group);

    // During rollout a member may be newer than its claimant. Bridge
    // only an unresolved legacy root with one consistent ID, never a
    // current membership, direct connection or explicitly unowned peer.
    const parent = parents.get(id);
    if (!parent || reserved.has(parent) || stable.has(parent) || parents.has(parent)
      || (known.has(parent) && !names.has(parent))) continue;
    const prev = claimantHints.get(parent);
    claimantHints.set(parent, prev === undefined || prev === group ? group : null);
  }
  for (const [id, group] of claimantHints) if (group) groups.set(id, group);

  // Resolve each chain once. A cycle, or an unsigned claim pointing at
  // our own or a directly connected roster, cannot confer membership.
  const unresolved = new Set<string>();
  for (const start of [...parents.keys(), ...names.keys()]) {
    if (reserved.has(start) || groups.has(start) || unresolved.has(start)) continue;
    const path = new Set<string>();
    let root = start;
    while (parents.has(root) && !path.has(root) && !reserved.has(root) && !groups.has(root) && !unresolved.has(root)) {
      path.add(root);
      root = parents.get(root)!;
    }
    if (path.has(root) || reserved.has(root) || unresolved.has(root)) {
      for (const id of path) unresolved.add(id);
      continue;
    }
    path.add(root);
    const group = groups.get(root) ?? {
      key: "fleet:person:" + root,
      label: (names.get(root) || names.get(start) || labels.get(root) || (root.length > 12 ? root.slice(0, 10) + "…" : root)) + "'s fleet",
    };
    for (const id of path) groups.set(id, group);
  }
  return groups;
}

// Public-claim review uses the same identity rules, but only peers
// currently visible on the reviewed meshes can contribute evidence.
export function visibleFleets(visible: Set<string>, peers: NonNullable<SessionSnapshot["peers"]>, canon: Canonical) {
  const nodes = peers.filter(p => visible.has(canon(p.node))).map(p => ({
    id: canon(p.node), label: p.label, owner: p.owner ?? null,
    fleetId: p.fleet_id, fleetName: p.fleet_name, fleetOwner: p.fleet_owner,
  }));
  const index = deviceFleetIndex({
    nodes, profiles: new Map(), links: [], mine: new Set(), local: "", shares: [],
  }, canon);
  const fleets = new Map<string, string>();
  for (const node of nodes) {
    const group = index.get(node.id);
    if (group) fleets.set(group.key, group.label.replace(/[’']s fleet$/, ""));
    else if (node.owner) fleets.set("unresolved:" + node.id, node.fleetName || node.fleetOwner || "Unnamed fleet");
  }
  return [...fleets.values()].sort((a,b) => a.localeCompare(b));
}
