import type { CanvasRecord } from "./files-canvas";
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
  configure: (widget: Widget | null, place: (widget: Widget) => void, pin?: Shortcut) => void;
  save: (pins: Widget[], placement?: { id: string; frame: string }) => Promise<boolean>;
};
type Layout = { columns: number; size: number };
export const widgetKey = "allmystuff.home.widgets.v1";

// The device cache can also include local-only folders and display choices.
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

export function homePages<T>(
  layout: Layout,
  apps: T[],
  pins: Widget[],
  starter = false,
  preferred?: (app: T) => Cell | undefined
) {
  const { columns, size } = layout;
  type Page = {
    apps: T[];
    widgets: (Widget & { width: number; height: number })[];
    occupied: Set<number>;
    slots: Map<T, number>;
  };
  const pages: Page[] = [];
  function pageAt(index: number) {
    while (pages.length <= index) pages.push({ apps: [], widgets: [], occupied: new Set(), slots: new Map() });
    return pages[index];
  }
  // Keep the launcher icons in reach on a fresh small screen. Explicit
  // edits have no reserved cells.
  const reserve = starter ? Math.min(4, apps.length) : 0;
  function fit(pin: Widget, exact: boolean) {
    const { width, height } = footprint(pin, layout);
    const start = origin(pin, pin, layout);
    const cells = Array.from(
      { length: width * height },
      (_, i) => Math.floor(i / width) * columns + (i % width)
    );
    const positions = exact ? [{ row: start.row, column: start.column, distance: 0 }] : [];
    if (!exact)
      for (let row = 0; row <= size / columns - height; row++)
        for (let column = 0; column <= columns - width; column++)
          positions.push({
            row,
            column,
            distance: Math.abs(row - start.row) + Math.abs(column - start.column),
          });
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
  // Widgets own their footprints. Reserve deliberate gaps before filling in
  // ranked icons. A smaller screen or competing edit never hides an app.
  function assign(page: Page, app: T, slot: number) {
    page.slots.set(app, slot);
    page.apps.push(app);
  }
  const reserved = new Set<T>();
  const taken = new Map<Page, Set<number>>();
  function free(page: Page, slot: number) {
    return !page.occupied.has(slot) && !taken.get(page)?.has(slot);
  }
  if (preferred) {
    for (const app of apps) {
      const cell = preferred(app);
      if (!cell) continue;
      const page = pageAt(cell.page);
      const slot = Math.min(cell.row, size / columns - 1) * columns + Math.min(cell.column, columns - 1);
      if (!free(page, slot)) continue;
      if (!taken.has(page)) taken.set(page, new Set());
      taken.get(page)!.add(slot);
      assign(page, app, slot);
      reserved.add(app);
    }
  }
  let index = 0, slot = 0;
  let page = pageAt(index);
  for (const app of apps) {
    if (reserved.has(app)) continue;
    while (slot >= size || !free(page, slot)) {
      if (++slot >= size) {
        page = pageAt(++index);
        slot = 0;
      }
    }
    assign(page, app, slot++);
  }
  for (const p of taken.keys()) p.apps.sort((a, b) => p.slots.get(a)! - p.slots.get(b)!);
  return pages;
}

// Membership, position and appearance are independent registers. A move
// cannot recreate membership after another device removed the widget.
export const widgetPrefix = ":launcher/widget/";
const position = ":launcher/widget-cell/";
const face = ":launcher/widget-face/";
// A legacy slot can be seeded independently by two devices before they
// meet. Remember a deliberate dismissal even if a later seed arrives
// after its tombstone is compacted. New pins always have fresh UUIDs.
const dismissed = ":launcher/widget-dismissed/";
const initialized = ":launcher/widgets-initialized";
type WidgetEdit = [string, object | null];

// Only portable catalog references cross the fleet boundary. Titles,
// directory paths, volume names and selected displays stay on this device.
export function portableWidget(key: string) {
  return (
    /^(?:help|offer|map|share|host|use|files|toolbox|feature:[a-z0-9-]+|app:[a-z0-9._-]+|(?:remote|terminal|browse|host-services):[a-zA-Z0-9._-]+|service:[a-zA-Z0-9._-]+:tcp:\d+|folder:[a-zA-Z0-9._-]+:[a-zA-Z0-9._-]+)$/.test(
      key
    ) && key.length <= 512
  );
}
const widgetId = /^(?:slot-\d+|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const cellOf = ({ page, row, column }: Cell) => ({ page, row, column });
const faceOf = ({ size, pin }: Widget) => ({ size, key: pin.key, pinned: !!pin.pinned });
export function widgetEdits(before: Widget[] | null, next: Widget[], starters?: Widget[]): WidgetEdit[] {
  if (before === null && starters) {
    // Seed the unedited defaults, then write the user's actual move or
    // resize separately. Two devices can make their first edit offline.
    const seed = widgetEdits(null, starters);
    const changes = widgetEdits(starters, next);
    return [...new Map([...seed, ...changes])];
  }
  const old = new Map((before ?? []).filter((w) => portableWidget(w.pin.key)).map((w) => [w.id, w]));
  const edits: WidgetEdit[] = before === null ? [[initialized, { version: 1 }]] : [];
  // The first item has placement priority. Write it last so all screens
  // use the same stable winner when two rectangles overlap.
  for (const w of [...next].reverse()) {
    if (!portableWidget(w.pin.key) || !widgetId.test(w.id)) continue;
    const prev = old.get(w.id);
    old.delete(w.id);
    if (!prev) edits.push([widgetPrefix + w.id, { ...cellOf(w), ...faceOf(w) }]);
    else {
      if (prev.page !== w.page || prev.row !== w.row || prev.column !== w.column)
        edits.push([position + w.id, cellOf(w)]);
      if (prev.size !== w.size || prev.pin.key !== w.pin.key || !!prev.pin.pinned !== !!w.pin.pinned)
        edits.push([face + w.id, faceOf(w)]);
    }
  }
  for (const id of old.keys()) {
    if (id.startsWith("slot-")) edits.push([dismissed + id, { removed: true }]);
    edits.push([widgetPrefix + id, null], [position + id, null], [face + id, null]);
  }
  return edits;
}

export function fleetWidgets(records: readonly CanvasRecord[]): Widget[] | null {
  const byId = new Map(records.filter((r) => r.kind === "preference" && !r.deleted).map((r) => [r.id, r]));
  const widgets: { widget: Widget; stamp: CanvasRecord["stamp"] }[] = [];
  for (const [name, base] of byId) {
    if (!name.startsWith(widgetPrefix)) continue;
    const id = name.slice(widgetPrefix.length);
    if (!widgetId.test(id) || byId.has(dismissed + id)) continue;
    const cell = byId.get(position + id) ?? base;
    const appearance = byId.get(face + id) ?? base;
    const item = appearance.value as Partial<ReturnType<typeof faceOf>> | null;
    const loc = cell.value as Partial<Cell> | null;
    if (
      !item ||
      !loc ||
      typeof item.key !== "string" ||
      !portableWidget(item.key) ||
      (item.size !== "small" && item.size !== "large") ||
      ![loc.page, loc.column, loc.row].every(
        (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1024
      )
    )
      continue;
    const pin = { key: item.key, title: "Widget", pinned: item.pinned === true };
    const stamp =
      cell.stamp.counter > appearance.stamp.counter ||
      (cell.stamp.counter === appearance.stamp.counter && cell.stamp.actor > appearance.stamp.actor)
        ? cell.stamp
        : appearance.stamp;
    widgets.push({
      widget: { id, pin, size: item.size, page: loc.page!, row: loc.row!, column: loc.column! },
      stamp,
    });
  }
  if (!widgets.length && !byId.has(initialized)) return null;
  widgets.sort(
    (a, b) =>
      b.stamp.counter - a.stamp.counter ||
      (a.stamp.actor < b.stamp.actor
        ? 1
        : a.stamp.actor > b.stamp.actor
          ? -1
          : a.widget.id < b.widget.id
            ? -1
            : 1)
  );
  return widgets.map((w) => w.widget);
}

export function overlayWidgets(shared: Widget[], local: Widget[]) {
  const ids = new Set(shared.map((w) => w.id));
  const privatePins = local.filter((w) => !ids.has(w.id) && !portableWidget(w.pin.key));
  return [
    ...privatePins,
    ...shared.map((w) => {
      const pin = local.find((p) => p.id === w.id && p.pin.key === w.pin.key)?.pin;
      return pin ? { ...w, pin: { ...w.pin, title: pin.title, source: pin.source } } : w;
    }),
  ];
}
