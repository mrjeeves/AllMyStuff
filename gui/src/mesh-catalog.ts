import type { Capability, InventorySummary } from "./types";

/** Browser capabilities_update can arrive after a full presence advert.
 * Keep the latest validated readings without losing the detailed storage
 * records that only travel in the full profile. Never mutate cached adverts. */
export function currentInventory(advert: InventorySummary, latest?: InventorySummary): InventorySummary {
  if (!latest) return advert;
  return { ...advert, ...latest, product: latest.product || advert.product };
}

/** Mesh snapshots arrive as fresh JSON objects even when the records match. */
export function sameMeshSnapshot(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left)) {
    return Array.isArray(right) && left.length === right.length
      && left.every((value, i) => sameMeshSnapshot(value, right[i]));
  }
  if (Array.isArray(right)) return false;

  const before = left as Record<string, unknown>;
  const after = right as Record<string, unknown>;
  for (const key in before) {
    if (Object.hasOwn(before, key)
      && (!Object.hasOwn(after, key) || !sameMeshSnapshot(before[key], after[key]))) return false;
  }
  for (const key in after) {
    if (Object.hasOwn(after, key) && !Object.hasOwn(before, key)) return false;
  }
  return true;
}

/** Keep the catalog array's identity on a poll that prunes nothing. */
export function retainCatalogEntries<T>(current: T[], keep: (entry: T) => boolean): T[] {
  let retained: T[] | undefined;
  for (let i = 0; i < current.length; i++) {
    const entry = current[i];
    if (keep(entry)) retained?.push(entry);
    else retained ??= current.slice(0, i);
  }
  return retained ?? current;
}

function sameCapability(before: Capability, after: Capability | undefined): boolean {
  return !!after
    && before.id === after.id
    && before.node === after.node
    && before.label === after.label
    && before.media === after.media
    && before.flow === after.flow
    && before.origin === after.origin
    && before.default === after.default
    && sameMeshSnapshot(before.screen_bounds, after.screen_bounds);
}

/** Reconcile polled endpoint lists by their advertised node ID. Presence and
 * local endpoints outside the reported device groups stay in the catalog. */
export function reconcileMeshCapabilities(
  current: Capability[],
  advertised: ReadonlyMap<string, readonly Capability[]>,
): Capability[] {
  if (!advertised.size) return current;

  // Compare each device's ordered endpoints against their existing entries
  // in one pass. An index of -1 records the first mismatch for that device.
  const matched = new Map<string, number>();
  for (const capability of current) {
    const incoming = advertised.get(capability.node);
    if (!incoming) continue;
    const index = matched.get(capability.node) ?? 0;
    if (index >= 0) {
      matched.set(capability.node, sameCapability(capability, incoming[index]) ? index + 1 : -1);
    }
  }

  let changed: Map<string, readonly Capability[]> | undefined;
  for (const [node, endpoints] of advertised) {
    if ((matched.get(node) ?? 0) !== endpoints.length) {
      (changed ??= new Map()).set(node, endpoints);
    }
  }
  if (!changed) return current;

  const next: Capability[] = [];
  const previousById = new Map<string, Capability>();
  for (const capability of current) {
    if (changed.has(capability.node)) previousById.set(capability.id, capability);
    else next.push(capability);
  }
  for (const endpoints of changed.values()) {
    for (const endpoint of endpoints) {
      const previous = previousById.get(endpoint.id);
      next.push(previous && sameCapability(previous, endpoint) ? previous : endpoint);
    }
  }
  return next;
}
