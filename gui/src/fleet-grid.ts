import type { FleetGroup } from "./fleet-order";

type GridOptions<T> = {
  width: number;
  cardWidth: number;
  minHeight: number;
  headerHeight: number;
  top: number;
  heights: ReadonlyMap<string, number>;
  selfId?: string;
  attachedTo?: (node: T) => string | undefined;
  online?: (node: T) => boolean;
  collapsed?: ReadonlySet<string>;
};

export const gridMargin = 16;
const padding = 12;
const gap = 12;

function columns(width: number, minimum: number) {
  return Math.max(1, Math.floor((width - padding * 2 + gap) / (minimum + gap)));
}

// Keep all placement in unscaled CSS pixels, including after graph zoom.
export function fleetGrid<T extends { id: string }>(groups: FleetGroup<T>[], options: GridOptions<T>) {
  const { width, cardWidth, minHeight, headerHeight, top, heights } = options;
  const placed: { node: T; x: number; y: number; top: number; width: number }[] = [];
  const sections: { key: string; label: string; x: number; y: number; w: number; h: number;
    count: number; online: number; branch: string }[] = [];
  const full = Math.max(width - 2 * gridMargin, cardWidth + 2 * padding);
  const half = (full - gap) / 2;
  const heightOf = (n: T) => Math.max(minHeight, heights.get(n.id) ?? 0);

  function place({ key, label, rows }: FleetGroup<T>, x: number, start: number, w: number) {
    let y = start + headerHeight;
    const section = { key, label, x, y: start, w, h: headerHeight, count: rows.length,
      online: options.online ? rows.filter(options.online).length : 0, branch: "" };
    sections.push(section);
    if (options.collapsed?.has(key)) return y;

    // Only stack a KVM with an actual host in this group. Dangling,
    // cyclic or cross-fleet links must never hide a machine.
    const root = rows.find(n => n.id === options.selfId);
    const hosts = new Map<string, T[]>();
    const parents = new Map(rows.map(n => [n.id, options.attachedTo?.(n)]));
    const peers = rows.filter(n => {
      if (n === root) return false;
      const parent = parents.get(n.id);
      if (!parent || !parents.has(parent) || parents.get(parent)) return true;
      if (!hosts.has(parent)) hosts.set(parent, []);
      hosts.get(parent)!.push(n);
      return false;
    });
    const cols = Math.min(columns(w, cardWidth), Math.max(peers.length, 1));
    const cell = Math.min(cardWidth * 1.42, (w - 2 * padding - gap * (cols - 1)) / cols);
    function stack(n: T, cx: number, size: number) {
      let edge = y;
      for (const node of [n, ...(hosts.get(n.id) ?? [])]) {
        const h = heightOf(node);
        placed.push({ node, x: cx, y: edge + h/2, top: edge, width: size });
        edge += h + gap;
      }
      return edge - gap;
    }
    if (root) {
      y = stack(root, x + w / 2, Math.min(w - 2 * padding, cardWidth * 1.3));
      if (peers.length) {
        const mid = y - start + 14;
        section.branch = `M${w/2} ${mid-14}v14`;
        for (let c = 0; c < cols; c++) {
          const cx = w / 2 + (c - (cols - 1) / 2) * (cell + gap);
          section.branch += `M${w/2} ${mid}H${cx}v14`;
        }
        y += 28;
      }
    }
    for (let i = 0; i < peers.length; i += cols) {
      if (i) y += gap;
      let bottom = y;
      for (let c = 0; c < cols && c + i < peers.length; c++) {
        const cx = x + w/2 + (c - (cols - 1)/2) * (cell + gap);
        bottom = Math.max(bottom, stack(peers[i+c], cx, cell));
      }
      y = bottom;
    }
    section.h = y + padding - start;
    return start + section.h;
  }

  const visible = groups.filter(g => g.rows.length);
  const pairable = (g: FleetGroup<T> | undefined) => g && g.key !== "mine" &&
    g.rows.length <= 4 && !g.rows.some(n => n.id === options.selfId);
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
