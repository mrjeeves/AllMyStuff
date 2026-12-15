import type { MeshNode, OwnedMember } from "./types";

// Display metadata only. Never feed these records to authorization, endpoint
// selection, online state or the signed fleet roster.
export type DeviceNote = {
  id: string;
  label: string;
  hostname: string;
  os: string;
  model: string;
  version: string;
  networks: string[];
  seen: number;
};
type StorageAccess = Pick<Storage, "getItem" | "setItem">;
const limit = 256;
const lifetime = 30 * 86_400_000;
const interval = 5 * 60_000;
const field = (s: unknown) => typeof s === "string" ? s.trim().slice(0, 160) : "";
const meshes = (nets?: string[]) => Array.isArray(nets) ? nets.slice(0, 16).map(field).filter(Boolean) : [];

function deviceNames(id: string, n: Pick<MeshNode, "id" | "label" | "hostname">, previous?: DeviceNote) {
  const label = field(n.label);
  return {
    label: label && label !== n.id && label !== id && label !== id.slice(0, 10) + "…"
      ? label : previous?.label || "",
    hostname: field(n.hostname) || previous?.hostname || "",
  };
}

function note(id: string, n: MeshNode, previous: DeviceNote | undefined, now: number): DeviceNote {
  const networks = meshes(n.networks);
  return {
    id,
    ...deviceNames(id, n, previous),
    os: field(n.summary?.os) || previous?.os || "",
    model: field(n.summary?.product) || previous?.model || "",
    version: field(n.version) || previous?.version || "",
    networks: networks.length ? networks : previous?.networks ?? [],
    seen: now,
  };
}

export class DeviceHistory {
  private key = "";
  private storage?: StorageAccess;
  private rows = new Map<string, DeviceNote>();
  get records(): ReadonlyMap<string, DeviceNote> { return this.rows; }

  open(local: string, kept: Set<string>, now: number, storage?: StorageAccess) {
    const key = "ams.devices.history.v1." + local;
    if (this.key === key) return this.records;
    this.key = key;
    this.rows = new Map();
    try {
      this.storage = storage ?? localStorage;
      const stored = JSON.parse(this.storage.getItem(key) ?? "[]");
      if (Array.isArray(stored)) for (const row of stored.slice(-limit)) {
        if (!row || !field(row.id) || !Number.isSafeInteger(row.seen) || row.seen < 0 || row.seen > now) continue;
        const id = field(row.id);
        if (now - row.seen >= lifetime && !kept.has(id)) continue;
        this.rows.set(id, { id, label: field(row.label), hostname: field(row.hostname),
          os: field(row.os), model: field(row.model), version: field(row.version),
          networks: meshes(row.networks), seen: row.seen });
      }
    } catch { /* Storage is optional. */ }
    return this.records;
  }

  // Callers pass actual connected peers only. Re-reading an offline session
  // snapshot must never renew a device's last seen time.
  observe(nodes: Iterable<[string, MeshNode]>, kept: Set<string>, now: number) {
    let next: Map<string, DeviceNote> | undefined;
    const edit = () => next ??= new Map(this.rows);
    for (const [id, row] of this.rows) {
      if (now - row.seen >= lifetime && !kept.has(id)) edit().delete(id);
    }
    for (const [id, node] of nodes) {
      const old = this.rows.get(id);
      const fresh = note(id, node, old, now);
      if (old && now - old.seen < interval && fresh.label === old.label && fresh.hostname === old.hostname &&
        fresh.os === old.os && fresh.model === old.model && fresh.version === old.version &&
        fresh.networks.length === old.networks.length && fresh.networks.every((v,i) => v === old.networks[i])) continue;
      edit().delete(id);
      edit().set(id, fresh);
    }
    if (next) {
      for (const id of next.keys()) {
        if (next.size <= limit) break;
        if (!kept.has(id)) next.delete(id);
      }
      while (next.size > limit) next.delete(next.keys().next().value!);
      this.save(next);
    }
    return this.records;
  }

  // A profile can supply a name, never a new last-contact time.
  updateName(id: string, label: string, hostname?: string) {
    const old = this.rows.get(id);
    if (!old) return this.records;
    const names = deviceNames(id, { id, label, hostname }, old);
    if (names.label !== old.label || names.hostname !== old.hostname) {
      this.save(new Map(this.rows).set(id, { ...old, ...names }));
    }
    return this.records;
  }

  forget(id: string) {
    if (this.rows.has(id)) {
      const next = new Map(this.rows);
      next.delete(id);
      this.save(next);
    }
    return this.records;
  }

  private save(next: Map<string, DeviceNote>) {
    this.rows = next;
    try { this.storage?.setItem(this.key, JSON.stringify([...next.values()])); }
    catch { /* Keep in memory if persistent storage is full. */ }
  }
}

// Complete Settings even before the first graph poll. Pending IDs are only
// listed here. They never enter the catalog or the saved device list.
export function directoryNodes(nodes: MeshNode[], members: OwnedMember[], kept: string[],
  history: ReadonlyMap<string, DeviceNote>, canon: (id: string) => string,
  pending?: ReadonlyMap<string, string>) {
  const byId = new Map<string, MeshNode>();
  for (const node of nodes) {
    const id = canon(node.id);
    const prior = byId.get(id);
    if (!prior || node.kind === "this" || (prior.kind !== "this" && !prior.online && node.online)) byId.set(id, node);
  }
  function add(device: string, name = "") {
    const id = canon(device);
    if (!id || byId.has(id)) return;
    const saved = history.get(id);
    byId.set(id, {id, kind:"machine", label: saved?.label || name || saved?.hostname || id.slice(0, 10) + "…",
      relationship:{kind:"unclaimed"}, online:false, app:false});
  }
  for (const member of members) add(member.device, member.label);
  for (const id of kept) add(id);
  pending?.forEach((name, id) => add(id, name));
  return [...byId.values()];
}
