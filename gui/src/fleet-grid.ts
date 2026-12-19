import type { FleetGroup } from "./fleet-order";

type GridOptions<T> = {
  width: number;
  cardWidth: number;
  minHeight: number;
  headerHeight: number;
  top: number;
  heights: ReadonlyMap<string, number>;
  isOwner?: (node: T) => boolean;
  attachedTo?: (node: T) => string | undefined;
  online?: (node: T) => boolean;
  collapsed?: ReadonlySet<string>;
  statusHeight?: number;
  expandedOffline?: ReadonlySet<string>;
  hasKvm?: (node: T) => boolean;
};

export const gridMargin = 16;
const padding = 12;
const gap = 12;

function columns(width: number, minimum: number) {
  return Math.max(1, Math.floor((width - padding * 2 + gap) / (minimum + gap)));
}

export type StatusBand = { label: string; count: number; collapsible: boolean; collapsed: boolean };

export function deviceBands<T>(rows: T[], online: (n: T) => boolean, hasKvm: (n: T) => boolean,
  expanded: boolean, searching = false) {
  const groups = [
    { label: "Online", rows: [] as T[] },
    { label: "Offline · KVM attached", rows: [] as T[] },
    { label: "Offline", rows: [] as T[] },
  ];
  for (const row of rows) groups[online(row) ? 0 : hasKvm(row) ? 1 : 2].rows.push(row);
  return groups.flatMap(({ label, rows }, index) => {
    if (!rows.length) return [];
    const collapsible = index === 2 && rows.length > 3 && !searching;
    return [{ label, rows, count: rows.length, collapsible, collapsed: collapsible && !expanded }];
  });
}

// Keep all placement in unscaled CSS pixels, including after graph zoom.
export function fleetGrid<T extends { id: string }>(groups: FleetGroup<T>[], options: GridOptions<T>) {
  const { width, cardWidth, minHeight, headerHeight, top, heights } = options;
  const placed: { node: T; x: number; y: number; top: number; width: number }[] = [];
  const sections: { key: string; label: string; x: number; y: number; w: number; h: number;
    count: number; online: number; bands: (StatusBand & { top: number })[] }[] = [];
  const full = Math.max(width - 2 * gridMargin, cardWidth + 2 * padding);
  const half = (full - gap) / 2;
  const heightOf = (n: T) => Math.max(minHeight, heights.get(n.id) ?? 0);

  function place({ key, label, rows }: FleetGroup<T>, x: number, start: number, w: number) {
    let y = start + headerHeight;
    const section = { key, label, x, y: start, w, h: headerHeight, count: rows.length,
      bands: [] as (StatusBand & { top: number })[],
      online: options.online ? rows.filter(options.online).length : 0 };
    sections.push(section);
    if (options.collapsed?.has(key)) return y;

    // A control appliance and its host can have different reachability.
    // Stack them only when both are in the same visible band.
    const bands = options.statusHeight && options.online
      ? deviceBands(rows, options.online, options.hasKvm ?? (() => false), !!options.expandedOffline?.has(key))
      : [{ rows, label: "", count: rows.length, collapsed: false, collapsible: false }];
    for (const { rows: members, ...band } of bands) {
      if (band.label) {
        if (section.bands.length) y += gap;
        section.bands.push({ ...band, top: y - start });
        y += options.statusHeight!;
        if (band.collapsed) continue;
      }
      // Only stack a KVM with an actual host in this group. Dangling,
      // cyclic or cross-fleet links must never hide a machine.
      const hosts = new Map<string, T[]>();
      const parents = new Map(members.map(n => [n.id, options.attachedTo?.(n)]));
      const peers = members.filter(n => {
        const parent = parents.get(n.id);
        if (!parent || !parents.has(parent) || parents.get(parent)) return true;
        if (!hosts.has(parent)) hosts.set(parent, []);
        hosts.get(parent)!.push(n);
        return false;
      });
      function stack(n: T, cx: number, size: number) {
        let edge = y;
        for (const node of [n, ...(hosts.get(n.id) ?? [])]) {
          const h = heightOf(node);
          placed.push({ node, x: cx, y: edge + h/2, top: edge, width: size });
          edge += h + gap;
        }
        return edge - gap;
      }
      // Ownership can be shared. A manager has the same place on the map
      // as a member, even when this computer happens to be the manager.
      const owners = peers.filter(n => options.isOwner?.(n));
      const others = peers.filter(n => !options.isOwner?.(n));
      const maxCols = columns(w, cardWidth);
      for (const tier of [owners, others]) {
        if (!tier.length) continue;
        const cols = Math.min(maxCols, tier.length);
        const cell = Math.min(cardWidth * 1.42, (w - 2 * padding - gap * (cols - 1)) / cols);
        for (let i = 0; i < tier.length; i += cols) {
          if (i || (tier === others && owners.length)) y += gap;
          const count = Math.min(cols, tier.length - i);
          let bottom = y;
          for (let c = 0; c < count; c++) {
            const cx = x + w/2 + (c - (count - 1)/2) * (cell + gap);
            bottom = Math.max(bottom, stack(tier[i+c], cx, cell));
          }
          y = bottom;
        }
      }
    }
    section.h = y + padding - start;
    return start + section.h;
  }

  const visible = groups.filter(g => g.rows.length);
  const pairable = (g: FleetGroup<T> | undefined) => g && g.key !== "mine" &&
    g.rows.length <= 4;
  let y = top;
  for (let i = 0; i < visible.length; i++) {
    const group = visible[i];
    if (half >= cardWidth + 2 * padding && pairable(group) && pairable(visible[i+1])) {
      const left = place(group, gridMargin, y, half);
      const right = place(visible[++i], gridMargin + half + gap, y, half);
      y = Math.max(left, right);
    } else {
      y = place(group, gridMargin, y, full);
    }
    y += gap;
  }
  return { placed, sections, height: y + gridMargin };
}
