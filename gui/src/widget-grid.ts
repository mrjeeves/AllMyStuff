import type { Snippet } from "svelte";
import type { Board, Shortcut } from "./quick-access";

export type Cell = { page: number; row: number; column: number };
export type Widget = Cell & { id: string; pin: Shortcut; size: "small" | "large" };
export type WidgetBoard = {
  pins: Widget[];
  starter: boolean;
  name: (widget: Widget) => string;
  render: Snippet<[Widget, boolean]>;
  results: Snippet;
  configure: (widget: Widget | null, place: (widget: Widget) => void) => void;
  save: (pins: Widget[]) => void;
};
type Layout = { columns: number; size: number };
export const widgetKey = "allmystuff.home.widgets.v1";

// Pins may include local folders and monitor IDs. Never put these records
// in the fleet's app ordering, or persist resolved actions from the catalog.
export function readWidgets(raw: string | null): Widget[] | null {
  if (raw === null) return null;
  let list;
  try {
    list = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  const ids = new Set<string>();
  const result: Widget[] = [];
  for (const entry of list) {
    const { id, size, page, column, row, pin } = entry ?? {};
    if (
      typeof id !== "string" ||
      !id ||
      ids.has(id) ||
      (size !== "large" && size !== "small") ||
      ![page, row, column].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      page > 1024 ||
      !pin?.key ||
      typeof pin.key !== "string" ||
      typeof pin.title !== "string"
    )
      continue;
    ids.add(id);
    result.push({
      id,
      page,
      row,
      column,
      size,
      pin: {
        key: pin.key,
        title: pin.title,
        pinned: pin.pinned === true,
        source: typeof pin.source === "string" ? pin.source : undefined,
      },
    });
  }
  return result;
}

export function importWidgets(board: Board, visible: number): Widget[] {
  const spotlight = board.layout === "Spotlight";
  const pins: Widget[] = [];
  board.slots.forEach((pin, index) => {
    // Preserve deliberately pinned shortcuts beyond the old visible strip.
    if (!pin || (index >= visible && !pin.pinned)) return;
    const large = board.layout === "Grid" || (spotlight && !index);
    pins.push({
      id: "slot-" + index,
      pin,
      size: large ? "large" : "small",
      page: index >= visible ? 1 : 0,
      column: spotlight && index === 2 ? 2 : (index % 2) * 2,
      row: Math.floor(index / 2) * (large ? 2 : 1),
    });
  });
  return pins;
}

export function footprint(widget: Widget, layout: Layout) {
  const tall = widget.size === "large" && layout.size > layout.columns;
  // In landscape a one-row grid uses a wide version of the large widget.
  const wide = widget.size === "large" && !tall;
  return { width: Math.min(layout.columns, wide ? 4 : 2), height: tall ? 2 : 1 };
}

export function origin(widget: Widget, cell: Cell, layout: Layout): Cell {
  const { width, height } = footprint(widget, layout);
  return {
    page: cell.page,
    column: Math.min(cell.column, layout.columns - width),
    row: Math.min(cell.row, layout.size / layout.columns - height),
  };
}

export function placeWidget(pins: Widget[], widget: Widget, cell: Cell, layout: Layout) {
  // The most recent placement gets its exact spot. Other widgets reflow
  // around it without losing their preferred position on a larger screen.
  const { id, pin, size } = widget;
  return [{ id, pin, size, ...origin(widget, cell, layout) }, ...pins.filter((p) => p.id !== widget.id)];
}

export function homePages<T>(layout: Layout, apps: T[], pins: Widget[], starter = false) {
  const { columns, size } = layout;
  type Page = { apps: T[]; widgets: (Widget & { width: number; height: number })[]; occupied: Set<number> };
  const pages: Page[] = [];
  function pageAt(index: number) {
    while (pages.length <= index) pages.push({ apps: [], widgets: [], occupied: new Set() });
    return pages[index];
  }
  // Keep the launcher icons in reach on a fresh small screen. Explicit
  // edits have no reserved cells.
  const reserve = starter ? Math.min(4, apps.length) : 0;
  function fit(pin: Widget, exact: boolean) {
    const { width, height } = footprint(pin, layout);
    const start = origin(pin, pin, layout);
    const cells = Array.from({ length: width * height }, (_, i) => Math.floor(i / width) * columns + (i % width));
    const positions = exact ? [{ row: start.row, column: start.column, distance: 0 }] : [];
    if (!exact)
      for (let row = 0; row <= size / columns - height; row++)
        for (let column = 0; column <= columns - width; column++)
          positions.push({ row, column, distance: Math.abs(row - start.row) + Math.abs(column - start.column) });
    positions.sort((a, b) => a.distance - b.distance);
    for (let page = pin.page; !exact || page === pin.page; page++) {
      const { occupied, widgets } = pageAt(page);
      if (page === 0 && occupied.size + cells.length + reserve > size) continue;
      const spot = positions.find(({ row, column }) =>
        cells.every((i) => !occupied.has(row * columns + column + i))
      );
      if (!spot) continue;
      const { row, column } = spot;
      cells.forEach((i) => occupied.add(row * columns + column + i));
      widgets.push({ ...pin, page, row, column, width, height });
      return true;
    }
    return false;
  }
  // Reserve exact requests before finding the nearest spot for any
  // displaced widget. Otherwise a single edit can shift unrelated pins.
  const displaced: Widget[] = [];
  for (const pin of pins) if (!fit(pin, true)) displaced.push(pin);
  for (const pin of displaced) fit(pin, false);
  // CSS grid fills the unoccupied cells in the existing app order.
  let index = 0,
    page = pageAt(index);
  for (const app of apps) {
    while (page.apps.length + page.occupied.size === size) page = pageAt(++index);
    page.apps.push(app);
  }
  return pages;
}
