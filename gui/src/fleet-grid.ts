import type { FleetGroup } from "./fleet-order";

type GridOptions = {
  width: number;
  cardWidth: number;
  minHeight: number;
  headerHeight: number;
  top: number;
  heights: ReadonlyMap<string, number>;
};

export const gridMargin = 28;
const padding = 16;
const gap = 16;

// Use unscaled CSS pixels throughout. Cards align at the top of each row,
// while wires and marquee selection use the actual centre of each card.
export function fleetGrid<T extends { id: string }>(groups: FleetGroup<T>[], options: GridOptions) {
  const { width, cardWidth, minHeight, headerHeight, top, heights } = options;
  const placed: { node: T; x: number; y: number; top: number }[] = [];
  const sections: { key: string; label: string; x: number; y: number; w: number; h: number; count: number }[] = [];
  const available = width - 2 * (gridMargin + padding);
  const columns = Math.max(1, Math.floor((available + gap) / (cardWidth + gap)));
  let y = top;
  for (const { key, label, rows } of groups) {
    if (!rows.length) continue;
    const cols = Math.min(columns, rows.length);
    const w = 2 * padding + cols * cardWidth + (cols - 1) * gap;
    const x = (width - w) / 2;
    const start = y;
    y += headerHeight;
    for (let i = 0; i < rows.length; i += cols) {
      if (i > 0) y += gap;
      let rowHeight = minHeight;
      for (let col = 0; col < cols && i + col < rows.length; col++) {
        const node = rows[i + col];
        const height = Math.max(minHeight, heights.get(node.id) ?? 0);
        rowHeight = Math.max(rowHeight, height);
        placed.push({ node, x: x + padding + col * (cardWidth + gap) + cardWidth / 2, top: y, y: y + height / 2 });
      }
      y += rowHeight;
    }
    y += padding;
    sections.push({ key, label, x, y: start, w, h: y - start, count: rows.length });
    y += 26;
  }
  return { placed, sections, height: y + gridMargin };
}
