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
  /** Ordered mesh intersections in the filtered Devices graph. */
  regionRows?: string[][];
};

export const gridMargin = 16;
export function fleetColor(key: string, index: number) {
  if (key === "mine") return "#51e4c0";
  if (key === "claimable") return "var(--accent)";
  if (key === "unknown") return "#9498ab";
  return ["#8bc0fa", "#bd99ff", "#f2a0c0", "#f4bc7d"][index % 4];
}

const padding = 12;
const gap = 12;

function columns(width: number, minimum: number) {
  return Math.max(1, Math.floor((width - padding * 2 + gap) / (minimum + gap)));
}

export type StatusBand = { label: string; count: number; collapsible: boolean; collapsed: boolean };

// Resolve attachments within the visible fleet. A KVM follows an offline
// computer even when the KVM is online. An offline KVM on a live computer
// stays in Offline. Dangling or cyclic links always leave both cards visible.
function hostGroups<T extends { id: string }>(rows: T[], attachedTo?: (n: T) => string | undefined,
  online?: (n: T) => boolean): T[][] {
  const byId = new Map(rows.map(n => [n.id, n]));
  const parents = new Map(rows.map(n => [n, attachedTo?.(n)]));
  const children = new Map<T, T[]>();
  const hosts = rows.filter(n => {
    const id = parents.get(n);
    const host = id && byId.get(id);
    if (!host || parents.get(host) || (online?.(host) && !online(n))) return true;
    if (!children.has(host)) children.set(host, []);
    children.get(host)!.push(n);
    return false;
  });
  return hosts.map(host => [host, ...(children.get(host) ?? [])]);
}

type BandOptions<T> = {
  online: (node: T) => boolean;
  hasKvm?: (node: T) => boolean;
  attachedTo?: (node: T) => string | undefined;
  expanded?: boolean;
  searching?: boolean;
};

export function deviceBands<T extends { id: string }>(rows: T[], options: BandOptions<T>) {
  const { online, hasKvm, attachedTo, expanded, searching } = options;
  const groups = [
    { label: "Online", hosts: [] as T[][] },
    { label: "Offline · KVM attached", hosts: [] as T[][] },
    { label: "Offline", hosts: [] as T[][] },
  ];
  for (const cards of hostGroups(rows, attachedTo, online)) {
    const host = cards[0];
    const band = online(host) ? 0 : (cards.length > 1 || hasKvm?.(host)) ? 1 : 2;
    groups[band].hosts.push(cards);
  }
  return groups.flatMap(({ label, hosts }, index) => {
    if (!hosts.length) return [];
    const count = hosts.reduce((sum, cards) => sum + cards.length, 0);
    const collapsible = index === 2 && !searching;
    return [{ label, hosts, pairAcross: index === 1, count, collapsible, collapsed: collapsible && !expanded }];
  });
}

// Keep all placement in unscaled CSS pixels, including after graph zoom.
export function fleetGrid<T extends { id: string }>(groups: FleetGroup<T>[], options: GridOptions<T>) {
  const { width, cardWidth, minHeight, headerHeight, top, heights } = options;
  const placed: { node: T; x: number; y: number; top: number; width: number }[] = [];
  const sections: { key: string; label: string; x: number; y: number; w: number; h: number;
    count: number; online: number; bands: (StatusBand & { top: number })[] }[] = [];
  const full = Math.max(width - 2 * gridMargin, cardWidth + 2 * padding);
  const heightOf = (n: T) => Math.max(minHeight, heights.get(n.id) ?? 0);

  function measure(group: FleetGroup<T>) {
    const { key, rows } = group;
    const bands = options.collapsed?.has(key) ? [] : options.statusHeight && options.online
      ? deviceBands(rows, { online: options.online, hasKvm: options.hasKvm,
          attachedTo: options.attachedTo, expanded: options.expandedOffline?.has(key) })
      : [{ hosts: hostGroups(rows, options.attachedTo), pairAcross: false, label: "",
          count: rows.length, collapsed: false, collapsible: false }];
    // Size each fleet by the widest visible band. Leave room for the
    // name, settings and count even on a folded or single-device fleet.
    const slots = Math.max(1, ...bands.map(band => band.collapsed ? 0 : band.count));
    if (options.regionRows && bands[0]?.label === "Online") bands[0].label = "";
    const preferred = Math.max(1.5 * cardWidth, slots * cardWidth + (slots - 1) * gap) + 2 * padding;
    const basis = key === "mine" && bands.length ? full : Math.min(full, preferred);
    return { group, bands, basis, slots };
  }

  function place({ group: { key, label, rows }, bands }: ReturnType<typeof measure>, x: number, start: number, w: number) {
    let y = start + headerHeight;
    const section = { key, label, x, y: start, w, h: headerHeight, count: rows.length,
      bands: [] as (StatusBand & { top: number })[],
      online: options.online ? rows.filter(options.online).length : 0 };
    sections.push(section);
    if (!bands.length) return y;
    for (const { hosts, pairAcross, ...band } of bands) {
      if (band.label) {
        if (section.bands.length) y += gap;
        section.bands.push({ ...band, top: y - start });
        y += options.statusHeight!;
        if (band.collapsed) continue;
      }
      function stack(cards: T[], cx: number, size: number) {
        let edge = y;
        for (const node of cards) {
          const h = heightOf(node);
          placed.push({ node, x: cx, y: edge + h/2, top: edge, width: size });
          edge += h + gap;
        }
        return edge - gap;
      }
      // Ownership can be shared. A manager has the same place on the map
      // as a member, even when this computer happens to be the manager.
      const owners = hosts.filter(([host]) => options.isOwner?.(host));
      const others = hosts.filter(([host]) => !options.isOwner?.(host));
      const maxCols = columns(w, cardWidth);
      // A wide row can carry the whole band in order, including each
      // host's KVM. Keep multiple KVMs stacked beside an offline host.
      const fits = band.count <= maxCols && hosts.every(cards => cards.length <= 2);
      const tiers = fits ? [[...owners, ...others].flat().map(n => [n])] : [owners, others];
      for (const tier of tiers) {
        if (!tier.length) continue;
        // Reserve the pair together before wrapping, even at odd column counts.
        // Multiple KVMs on one host share its right-hand column.
        const paired = pairAcross && maxCols >= 2 && tier.some(cards => cards.length > 1);
        const span = paired ? 2 : 1;
        const perRow = Math.min(Math.floor(maxCols / span), tier.length);
        const cols = perRow * span;
        const cell = Math.min(cardWidth * 1.42, (w - 2 * padding - gap * (cols - 1)) / cols);
        for (let i = 0; i < tier.length; i += perRow) {
          if (i || (tier === others && owners.length)) y += gap;
          const row = tier.slice(i, i + perRow);
          const stacks = paired
            ? row.flatMap(([host, ...kvms]) => kvms.length ? [[host], kvms] : [[host]])
            : row;
          let bottom = y;
          for (const [c, cards] of stacks.entries()) {
            const cx = x + w/2 + (c - (stacks.length - 1)/2) * (cell + gap);
            bottom = Math.max(bottom, stack(cards, cx, cell));
          }
          y = bottom;
        }
      }
    }
    section.h = y + padding - start;
    return start + section.h;
  }

  // Pack in roster order. The graph needs the resulting coordinates for
  // the SVG routes and drop targets, including while every fleet is folded.
  const visible = groups.filter(g => g.rows.length).map(measure);
  let y = top;
  if (options.regionRows) {
    // Pack live cards with the same host/KVM, measurement and folding rules
    // as the fleet graph. Adjacent regions meet so their mesh outlines join.
    const cells = new Map(visible.map(cell => [cell.group.key, cell]));
    const minimum = cardWidth + 2 * padding;
    const capacity = Math.max(1, Math.floor(full / minimum));
    for (const row of options.regionRows) {
      const line = row.flatMap(key => cells.get(key) ?? []);
      if (!line.length) continue;
      // Stack the left, common and right sets in that order in narrow panes.
      const across = capacity === 2 && line.length === 3 ? 1
        : Math.ceil(line.length / Math.ceil(line.length / capacity));
      for (let start = 0; start < line.length; start += across) {
        const slice = line.slice(start, start + across);
        const widths = slice.map(() => minimum);
        let remaining = full - minimum * slice.length;
        // Give the next column to the tallest pile, so a seventeen-device
        // mesh can use most of the space next to a one-device intersection.
        const slots = slice.map(() => 1);
        while (remaining >= cardWidth + gap) {
          let best = -1;
          for (let i = 0; i < slice.length; i++) {
            if (slots[i] >= slice[i].slots) continue;
            if (best < 0 || slice[i].slots / slots[i] > slice[best].slots / slots[best]) best = i;
          }
          if (best < 0) break;
          slots[best]++;
          widths[best] += cardWidth + gap;
          remaining -= cardWidth + gap;
        }
        let x = gridMargin, bottom = y;
        const first = sections.length;
        for (const [i, cell] of slice.entries()) {
          const w = widths[i] + remaining / slice.length;
          bottom = Math.max(bottom, place(cell, x, y, w));
          x += w;
        }
        for (let i = first; i < sections.length; i++) sections[i].h = bottom - y;
        y = bottom;
      }
    }
    return { placed, sections, height: y + gridMargin };
  }
  for (let i = 0; i < visible.length;) {
    let end = i + 1;
    let used = visible[i].basis;
    while (end < visible.length && used + gap + visible[end].basis <= full) {
      used += gap + visible[end++].basis;
    }
    const extra = (full - used) / (end - i);
    let x = gridMargin, bottom = y;
    for (; i < end; i++) {
      const w = visible[i].basis + extra;
      bottom = Math.max(bottom, place(visible[i], x, y, w));
      x += w + gap;
    }
    y = bottom + gap;
  }
  return { placed, sections, height: y + gridMargin };
}
