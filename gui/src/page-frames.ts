import { autoArrange, change, iconCell, launcherGroups, placeIcon, seedGroups, tileRanks, type AppGroup } from "./app-layout";
import { fleetWidgets, homePages, portableWidget, widgetEdits, type Widget } from "./widget-grid";
import { starterKeys } from "./quick-access";
import { projectHome, routeHome, savedLayouts } from "./saved-layouts";
import type { CanvasRecord } from "./files-canvas";
import type { CanvasMutation } from "./tauri";

// A frame occupies one stop in the horizontal pager regardless of screen size.
// Membership has its own registers so reordering an icon cannot re-add it.
const base = ":launcher/";
const header = base + "frame/";
export const appFrame = base + "frame-app/";
export const widgetFrame = base + "frame-widget/";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
type Layout = ReadonlyMap<string, unknown>;
type Card = { key: string; group?: AppGroup; local?: boolean };
export type Frame = { id: string; page: number; link: string };
export type PageSelection = {
  index: number;
  frame: string;
  apps: Card[];
  natural: Card[];
  widgets: Widget[];
  pins: Widget[];
};
export function frames(layout: Layout) {
  const entries = new Map<string, Frame>();
  for (const [key, raw] of layout) {
    if (!key.startsWith(header)) continue;
    const id = key.slice(header.length);
    const value = raw as Partial<Frame> | null;
    if (
      !uuid.test(id) ||
      typeof value?.page !== "number" ||
      !Number.isSafeInteger(value.page) ||
      value.page < 0 ||
      value.page > 1024
    )
      continue;
    const link = typeof value.link === "string" && uuid.test(value.link) ? value.link : "";
    entries.set(id, { id, page: value.page, link });
  }
  return entries;
}
export function frameOf(layout: Layout, key: string) {
  const id = (layout.get(key) as { id?: unknown } | undefined)?.id;
  return typeof id === "string" && uuid.test(id) && layout.has(header + id) ? id : "";
}
export function releaseFrame(layout: Layout, id: string) {
  if (!frames(layout).has(id)) throw Error("This page has changed.");
  return [
    change(header + id, null),
    ...[appFrame, widgetFrame].flatMap((prefix) =>
      members(layout, prefix, id).map((key) => change(prefix + key, null))
    ),
  ];
}
export function independentCopy(key: string, value: object) {
  return change(key, key.startsWith(header) ? { ...value, link: "" } : value);
}

export function framePages<T extends Card>(
  grid: { columns: number; size: number },
  cards: T[],
  pins: Widget[],
  starter: boolean,
  layout: Layout
) {
  const groups = [...frames(layout).values()].sort((a, b) => a.page - b.page || a.id.localeCompare(b.id));
  const sections = new Map(groups.map((f) => [f.id, { apps: [] as T[], widgets: [] as Widget[] }]));
  const regular = { apps: [] as T[], widgets: [] as Widget[] };
  for (const card of cards) {
    const key = card.group?.members[0] ?? card.key;
    (sections.get(frameOf(layout, appFrame + key)) ?? regular).apps.push(card);
  }
  for (const pin of pins) (sections.get(frameOf(layout, widgetFrame + pin.id)) ?? regular).widgets.push(pin);
  const automatic = autoArrange(layout);
  const preferred = (card: T) => automatic || card.local ? undefined : iconCell(layout, card.key);
  const normal = homePages(grid, regular.apps, regular.widgets, starter, preferred);
  const pages = normal.map((page, index) => ({
    ...page,
    normal: index,
    frame: "",
    rows: grid.size / grid.columns,
  }));
  // Widgets remember their original page number. Removing a whole page
  // from the normal flow must not leave an empty stop in front of a frame.
  for (let i = pages.length - 1; i >= 0; i--)
    if (!pages[i].apps.length && !pages[i].widgets.length && (groups.length || pages.length > 1))
      pages.splice(i, 1);
  let last = -1;
  for (const group of groups) {
    const { apps, widgets } = sections.get(group.id)!;
    // Reserve room for the widgets before trimming unused rows. A wide
    // desktop page can grow downwards on a narrow phone, never sideways.
    const columns = grid.columns;
    const rows = Math.max(
      grid.size / columns,
      Math.ceil(apps.length / columns),
      ...widgets.map((w) => w.row + 2)
    );
    const [page] = homePages(
      { columns, size: columns * (rows + 2 * widgets.length) },
      apps,
      widgets.map((w) => ({ ...w, page: 0 })),
      false,
      (card) => {
        const cell = preferred(card);
        return cell && { ...cell, page: 0, row: Math.min(cell.row, rows - 1) };
      }
    );
    const used = Math.max(
      ...Array.from(page.slots.values(), slot => Math.floor(slot / columns) + 1),
      ...page.widgets.map((w) => w.row + w.height)
    );
    last = Math.min(pages.length, Math.max(last + 1, group.page));
    pages.splice(last, 0, {
      ...page,
      frame: group.id,
      normal: -1,
      rows: Math.max(grid.size / columns, used),
    });
  }
  return pages;
}

function homes(records: CanvasRecord[]) {
  return [{ id: "", name: "Home" }, ...savedLayouts(records)].map((item) => {
    const rows = projectHome(records, item.id).filter(
      (r) => !r.deleted && r.kind === "preference" && r.id.startsWith(base)
    );
    const layout = new Map(rows.map((r) => [r.id, r.value]));
    return { ...item, layout, frames: frames(layout), rows };
  });
}
type Home = ReturnType<typeof homes>[number];
export function syncChoices(records: CanvasRecord[], active: string, id: string) {
  const all = homes(records);
  const link = all.find((h) => h.id === active)?.frames.get(id)?.link;
  return all
    .filter((h) => h.id !== active)
    .map((h) => {
      const other = h.frames.get(id)?.link;
      return {
        id: h.id,
        name: h.name,
        checked: !!link && other === link,
        busy: !!other && other !== link && all.some((o) => o !== h && o.frames.get(id)?.link === other),
      };
    });
}
function amended(layout: Layout, edits: CanvasMutation[]) {
  const next = new Map(layout);
  for (const m of edits)
    if (m.deleted) next.delete(m.id);
    else next.set(m.id, m.value);
  return next;
}
const members = (layout: Layout, prefix: string, id: string) =>
  [...layout.keys()]
    .filter((k) => k.startsWith(prefix) && frameOf(layout, k) === id)
    .map((k) => k.slice(prefix.length));

// Copy only placement fields owned by this frame. Dock, wallpaper, app
// definitions, grants and device-only recovery folders never take this path.
// Each layout retains a complete usable copy after a link is removed.
function mirror(from: Layout, target: Home, id: string, keys: string[], initial: boolean) {
  const edits = new Map<string, CanvasMutation>();
  const put = (key: string, value: unknown) => {
    const old = target.layout.get(key);
    if (JSON.stringify(old ?? null) === JSON.stringify(value ?? null)) edits.delete(key);
    else edits.set(key, change(key, (value ?? null) as object | null));
  };
  const copy = (key: string) => put(key, from.get(key));
  const apps = new Set(members(from, appFrame, id).filter((k) => keys.includes(k)));
  const pins = new Set(members(from, widgetFrame, id));
  const groups = launcherGroups(from, keys).filter((g) => g.members.some((k) => apps.has(k)));
  if (initial && apps.size) for (const m of seedGroups(target.layout)) edits.set(m.id, m);
  function movingBetweenFrames(key: string) {
    const dest = frameOf(from, key);
    if (!dest) return false;
    const link = target.frames.get(dest)?.link;
    return !!link && (from.get(header + dest) as Frame | undefined)?.link === link;
  }
  for (const key of members(target.layout, appFrame, id))
    if (!apps.has(key) && !movingBetweenFrames(appFrame + key)) put(appFrame + key, null);
  for (const key of apps) {
    copy(appFrame + key);
    for (const field of ["member/", "inside/", "position/", "hidden/"]) {
      const name = base + field + key;
      if (edits.has(name) && from.get(name) === undefined) edits.set(name, change(name, null));
      else copy(name);
    }
  }
  for (const group of groups) {
    copy(base + "group/" + group.id);
    copy(base + "position/" + group.id);
  }
  for (const key of members(target.layout, widgetFrame, id))
    if (!pins.has(key) && !movingBetweenFrames(widgetFrame + key)) {
      put(widgetFrame + key, null);
      for (const field of ["widget/", "widget-face/", "widget-cell/"]) put(base + field + key, null);
      if (key.startsWith("slot-")) put(base + "widget-dismissed/" + key, { removed: true });
    }
  if (pins.size && !fleetWidgets(target.rows)) {
    const defaults = starterKeys.map((key, i): Widget => ({
      id: "slot-" + i,
      page: 0,
      row: 0,
      column: i * 2,
      size: "small",
      pin: { key, title: "Widget" },
    }));
    for (const [name, value] of widgetEdits(null, defaults)) put(name, value);
  }
  for (const key of pins) {
    copy(widgetFrame + key);
    for (const field of ["widget/", "widget-face/", "widget-cell/", "widget-dismissed/"])
      copy(base + field + key);
  }
  return [...edits.values()];
}
export function syncPage(
  records: CanvasRecord[],
  active: string,
  keys: string[],
  page: PageSelection,
  selected: string[]
) {
  const all = homes(records);
  const source = all.find((h) => h.id === active);
  const old = source?.frames.get(page.frame);
  const choices = syncChoices(records, active, page.frame);
  if (!source || (page.frame && !old) || selected.some((id) => !choices.some((c) => c.id === id && !c.busy)))
    throw Error("Layouts changed. Reopen Sync Page.");
  const id = old?.id ?? crypto.randomUUID();
  const link = selected.length ? old?.link || crypto.randomUUID() : "";
  const current: CanvasMutation[] = [];
  if (!old && !link) return [];
  if (!old) {
    const cards = page.apps.filter((t) => !t.local);
    const widgets = page.widgets.filter((w) => portableWidget(w.pin.key));
    if (!cards.length && !widgets.length) throw Error("This page has no apps or widgets to sync.");
    current.push(...seedGroups(source.layout));
    // Keep existing manual ranks, including the implicit ranks of apps the
    // user has never moved. Releasing a later page should not send it to page 1.
    const ranks = tileRanks(source.layout, page.natural, false);
    for (const [index, card] of cards.entries()) {
      const order = autoArrange(source.layout) ? index * 1024 : ranks.get(card.key);
      if (order === undefined) throw Error("Page changed. Reopen Sync Page.");
      current.push(placeIcon(card.key, order, iconCell(source.layout, card.key)));
      for (const key of card.group?.members ?? [card.key]) {
        if (!keys.includes(key) || frameOf(source.layout, appFrame + key))
          throw Error("Page changed. Reopen Sync Page.");
        current.push(change(appFrame + key, { id }));
      }
    }
    if (widgets.length && !fleetWidgets(source.rows))
      current.push(...widgetEdits(null, page.pins).map(([name, value]) => change(name, value)));
    for (const widget of widgets) current.push(change(widgetFrame + widget.id, { id }));
  }
  if (!old || link !== old.link) current.push(change(header + id, { page: old?.page ?? page.index, link }));
  const after = amended(source.layout, current);
  const edits = routeHome(current, active);
  for (const target of all) {
    if (target === source) continue;
    const frame = target.frames.get(id);
    const checked = !!old?.link && old.link === frame?.link;
    const enabled = selected.includes(target.id);
    if (enabled === checked) continue;
    const changes = [change(header + id, { page: frame?.page ?? page.index, link: enabled ? link : "" })];
    if (enabled) {
      for (const prefix of [appFrame, widgetFrame])
        for (const key of members(after, prefix, id)) {
          const other = frameOf(target.layout, prefix + key);
          if (other && other !== id)
            throw Error(
              "An item is already on a different synced page in " +
                target.name +
                ". Move it off that page first."
            );
        }
      changes.push(...mirror(after, target, id, keys, true));
    }
    edits.push(...routeHome(changes, target.id));
  }
  return edits;
}

// Fan out at the origin, in the same CRDT transaction. Receiving a patch
// never writes it back or depends on the receiving device's viewport.
export function withFrameEdits(
  records: CanvasRecord[],
  active: string,
  layout: Layout,
  keys: string[],
  edits: CanvasMutation[]
) {
  const result = routeHome(edits, active);
  if (!edits.some((m) => m.id.startsWith(base))) return result;
  const linked = [...frames(layout).values()].filter((f) => f.link);
  if (!linked.length) return result;
  const next = amended(layout, edits);
  for (const target of homes(records)) {
    if (target.id === active) continue;
    for (const frame of linked) {
      if (target.frames.get(frame.id)?.link !== frame.link) continue;
      const before = mirror(layout, target, frame.id, keys, false);
      const unchanged = new Map(before.map((m) => [m.id, JSON.stringify(m.value)]));
      const diff = mirror(next, target, frame.id, keys, false).filter(
        (m) => unchanged.get(m.id) !== JSON.stringify(m.value)
      );
      for (const m of diff) {
        if (m.deleted || (!m.id.startsWith(appFrame) && !m.id.startsWith(widgetFrame))) continue;
        const prior = frameOf(target.layout, m.id);
        if (
          prior &&
          prior !== frame.id &&
          !linked.some((f) => f.id === prior && target.frames.get(prior)?.link === f.link)
        )
          throw Error("This item is already in a different frame in " + target.name + ".");
      }
      result.push(...routeHome(diff, target.id));
    }
  }
  return [...new Map(result.map((m) => [m.id, m])).values()];
}
