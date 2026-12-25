import type { FleetGroup } from "./fleet-order";
import type { MeshNode } from "./types";

type MeshRow = { key: string; label: string; on: boolean; fleet: boolean; local: boolean };
export type DeviceMesh = {
  key: string; label: string; color: string; kind: "Fleet" | "Local" | "Mesh";
  devices: Set<string>; on: boolean;
};

const colors = ["#50cffc", "#ffbf65", "#e3a1ff", "#a6df72", "#ff8894", "#97a6ff"];

// This index is display-only. Use the same fleet identity as the unfiltered
// graph, including external fleets. A route via a private management mesh
// is neither a public filter option nor evidence of local fleet membership.
export function deviceMeshes(
  groups: FleetGroup<MeshNode>[], rows: MeshRow[], inFleet: boolean,
  fleetColor: (key: string, index: number) => string,
): DeviceMesh[] {
  const result: DeviceMesh[] = [];
  const own = rows.find(row => row.fleet);
  const networks = new Map<string, DeviceMesh>();
  for (const row of rows) {
    if (row.fleet || row.key.startsWith("amsclaim-") || networks.has(row.key)) continue;
    networks.set(row.key, {
      key: "mesh:" + row.key, label: row.label || row.key, on: row.on,
      kind: row.local ? "Local" : "Mesh", color: colors[networks.size % colors.length], devices: new Set(),
    });
  }
  groups.forEach((group, i) => {
    if (group.key !== "unknown" && (group.key !== "mine" || inFleet || own)) {
      result.push({
        key: "fleet:" + group.key, label: group.key === "mine" && own ? own.label : group.label,
        kind: "Fleet", color: fleetColor(group.key, i), on: group.key !== "mine" || (own?.on ?? true),
        devices: new Set(group.rows.map(n => n.id)),
      });
    }
    for (const node of group.rows) {
      for (const id of node.networkIds ?? []) networks.get(id)?.devices.add(node.id);
    }
  });
  const options = [...result, ...networks.values()];
  // Friendly labels are editable. Disambiguate collisions without exposing
  // private network IDs on the device cards.
  const seen = new Map<string, number>();
  for (const item of options) {
    const n = (seen.get(item.label) ?? 0) + 1;
    seen.set(item.label, n);
    if (n > 1) item.label += " (" + n + ")";
  }
  return options;
}

export type MeshRegion = { key: string; meshes: DeviceMesh[]; count: number };
export type MeshFilter = ReturnType<typeof filterMeshes>;

// Keys are in selection order so the diagram never rotates during a poll.
// Group by actual memberships, without enumerating 2^n possible regions.
export function filterMeshes(options: DeviceMesh[], keys: string[], exact: string[] = []) {
  const byKey = new Map(options.map(m => [m.key, m]));
  const selected = [...new Set(keys)].flatMap(key => byKey.get(key) ?? []);
  const matches = new Map<string, DeviceMesh[]>();
  for (const mesh of selected) {
    for (const id of mesh.devices) {
      const list = matches.get(id);
      if (list) list.push(mesh);
      else matches.set(id, [mesh]);
    }
  }
  const regions = new Map<string, MeshRegion>();
  const byDevice = new Map<string, MeshRegion>();
  for (const [id, meshes] of matches) {
    const key = regionKey(meshes);
    const region = regions.get(key) ?? { key, meshes, count: 0 };
    region.count++;
    regions.set(key, region);
    byDevice.set(id, region);
  }
  // Keep a chosen intersection empty when its last device disappears.
  // Showing the entire union instead would silently widen the filter.
  const subset = selected.filter(m => exact.includes(m.key));
  const key = regionKey(subset);
  const region = selected.length === keys.length && subset.length && subset.length === exact.length
    ? regions.get(key) ?? { key, meshes: subset, count: 0 } : undefined;
  const includes = (id: string) => !selected.length ||
    (region ? byDevice.get(id)?.key === key : byDevice.has(id));
  return { selected, regions, byDevice, region, includes };
}

export function regionKey(meshes: DeviceMesh[]) {
  return JSON.stringify(meshes.map(m => m.key));
}

// A card occupies exactly one cell. In the three-set layout the first two
// meshes meet in the middle column and the third crosses both from below.
// Empty cells take no space. Larger sets walk adjacent combinations instead
// of reserving an exponential number of empty regions.
export function meshArrangement<T extends { id: string }>(nodes: T[], filter: MeshFilter, showAll = false) {
  const other: T[] = [];
  const cells = new Map<string, FleetGroup<T>>();
  for (const node of nodes) {
    const part = filter.byDevice.get(node.id);
    if (!part && showAll) other.push(node);
    if (!part || !filter.includes(node.id)) continue;
    let group = cells.get(part.key);
    if (!group) {
      group = { key: part.key, label: part.meshes.map(m => m.label).join(" + "), rows: [] };
      cells.set(part.key, group);
    }
    group.rows.push(node);
  }
  const { selected, regions } = filter;
  const lines: string[][] = [];
  if (selected.length <= 3) {
    const masks = selected.length === 3 && [...cells.keys()].some(k => regions.get(k)!.meshes.includes(selected[2])
      && regions.get(k)!.meshes.length > 1) ? [[1,3,2],[5,7,6],[4]] : [[1,3,2,4]];
    for (const row of masks) {
      const keys = row.filter(mask => mask < (1 << selected.length))
        .map(mask => regionKey(selected.filter((_,i) => mask & (1 << i))))
        .filter(k => cells.has(k));
      if (keys.length) lines.push(keys);
    }
  } else {
    // Start at the first selected mesh and keep related memberships
    // together. Prefer a one-mesh change over a disjoint combination.
    const remaining = [...cells.keys()].sort((a,b) => {
      const left = regions.get(a)!.meshes, right = regions.get(b)!.meshes;
      return selected.indexOf(left[0]) - selected.indexOf(right[0])
        || left.length - right.length || a.localeCompare(b);
    });
    const order: string[] = [];
    while (remaining.length) {
      const last = regions.get(order[order.length - 1])?.meshes;
      let best = 0, score = -1;
      if (last) {
        const previous = new Set(last);
        for (const [i,key] of remaining.entries()) {
          const next = regions.get(key)!.meshes;
          const shared = next.filter(mesh => previous.has(mesh)).length;
          const similarity = shared / (last.length + next.length - shared);
          if (similarity > score) { score = similarity; best = i; }
        }
      }
      order.push(...remaining.splice(best,1));
    }
    if (order.length) lines.push(order);
  }
  // Show all must also account for direct connections with no known mesh.
  // Keep them outside every colored area, without inventing a mesh.
  if (other.length) {
    cells.set("other", { key: "other", label: "Other devices", rows: other });
    lines.push(["other"]);
  }
  return { lines, groups: lines.flat().map(key => cells.get(key)!) };
}

type Box = { x: number; y: number; w: number; h: number };

// Merge adjoining cells into one footprint for each mesh. The short
// vertical bridges join only cells that actually share that mesh.
export function meshFootprints(sections: (Box & { key: string })[], filter: MeshFilter) {
  return filter.selected.flatMap((mesh, index) => {
    const spans: Box[] = [];
    for (const section of sections) {
      if (!filter.regions.get(section.key)?.meshes.includes(mesh)) continue;
      const prev = spans.at(-1);
      if (prev && section.y === prev.y && Math.abs(prev.x + prev.w - section.x) < .01)
        prev.w += section.w;
      else spans.push({ x: section.x, y: section.y, w: section.w, h: section.h });
    }
    if (!spans.length) return [];
    const inset = 2 + (index % 4) * 2.5;
    const boxes = spans.map(({x,y,w,h}) => ({
      x: x + inset, y: y + inset, w: w - 2 * inset, h: h - 2 * inset,
    }));
    for (const top of spans) {
      for (const bottom of spans) {
        if (Math.abs(top.y + top.h - bottom.y) > .01) continue;
        const x = Math.max(top.x, bottom.x) + inset;
        const w = Math.min(top.x + top.w, bottom.x + bottom.w) - inset - x;
        if (w < 32) continue;
        const half = Math.min(top.h / 2, bottom.h / 2, 40);
        boxes.push({ x, y: bottom.y - half, w, h: half * 2 });
      }
    }
    return [{ mesh, boxes }];
  });
}
