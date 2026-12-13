import type { FleetIdentity } from "./fleet-order";
import type { MeshNode, Share } from "./types";
import type { DirectConnection, SessionSnapshot } from "./tauri";

type Canonical = (id: string) => string;
type Profile = { id: string; owner: string; name: string; label: string; day: number };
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
      const owner = peer.owner ? canon(peer.owner) : "";
      const name = peer.fleet_owner?.trim() || peer.fleet_name?.trim() || "";
      const label = peer.label;
      const prev = (next ?? this.entries).get(id);
      if (!owner && !name) {
        if (prev) edit().delete(id);
      } else if (!prev || prev.owner !== owner || prev.name !== name || prev.label !== label || prev.day !== day) {
        edit().delete(id);
        edit().set(id, { id, owner, name, label, day });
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
  nodes: MeshNode[];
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
    if (profile.owner && profile.owner !== id) parents.set(id, profile.owner);
    if (profile.name) names.set(id, profile.name);
    labels.set(id, profile.label);
  }
  const known = new Set<string>();
  for (const node of nodes) {
    const id = canon(node.id);
    if (reserved.has(id)) continue;
    if (!labels.has(id) || node.label !== id.slice(0, 10) + "…") labels.set(id, node.label);
    if (node.owner !== undefined) {
      const owner = node.owner && canon(node.owner);
      if (owner && owner !== id) parents.set(id, owner);
      else parents.delete(id);
      known.add(id);
      names.delete(id);
    }
    const name = node.fleetOwner?.trim() || node.fleetName?.trim();
    if (name) names.set(id, name);
    if (node.relationship.kind === "shared") {
      const person = node.relationship.person;
      if (person.id.startsWith("person:")) {
        const key = canon(person.id.slice(7));
        labels.set(key, person.name);
        if (key !== id && !known.has(id) && !parents.has(id)) parents.set(id, key);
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
    for (const grant of share.in_grants ?? []) {
      const cap = grant.capability ?? "";
      const colon = cap.indexOf(":");
      if (colon > 0) sources.add(canon(cap.slice(0, colon)));
    }
    if (!sources.has(sender)) continue;
    for (const id of sources) {
      if (id === sender || reserved.has(id) || known.has(id) || parents.has(id) || names.has(id)) continue;
      const previous = hints.get(id);
      hints.set(id, previous === undefined || previous === sender ? sender : null);
    }
  }
  for (const [id, sender] of hints) if (sender) parents.set(id, sender);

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
