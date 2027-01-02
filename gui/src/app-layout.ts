import type { CanvasMutation } from "./tauri";
import type { Installation } from "./fleet-apps";
import type { Cell } from "./widget-grid";

// Leading ':' is outside both package IDs and checklist row IDs. Group names,
// individual placements and the background can be edited independently.
export const layoutPrefix = ":launcher/";
const groupPrefix = layoutPrefix + "group/";
const memberPrefix = layoutPrefix + "member/";
const backdropKey = layoutPrefix + "background";
const dockKey = layoutPrefix + "quick-launch";
const partKey = (index: number) => layoutPrefix + "photo/" + index;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const memberKey = (r: Installation) => "user:" + r.app.id + ":" + (r.instance ?? "");
export type AppGroup = { id: string; name: string; members: string[] };
// The native store requires every live preference value to be an object.
export const change = (id: string, value: object | null): CanvasMutation => ({
  kind: "preference",
  id,
  value,
  deleted: value === null,
});
export const validGroupName = (name: string) =>
  !!name.trim() && name.length <= 40 && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(name);

export function readGroups(layout: ReadonlyMap<string, unknown>, available: string[]): AppGroup[] {
  const groups = new Map<string, AppGroup>();
  // Only real launcher entries can join a group, and each has one placement.
  // Use launcher order even when records arrive out of order.
  for (const member of new Set(available)) {
    const id = (layout.get(memberPrefix + member) as { group?: unknown } | undefined)?.group;
    if (typeof id !== "string" || !uuid.test(id)) continue;
    const name = (layout.get(groupPrefix + id) as { name?: unknown } | undefined)?.name;
    if (typeof name !== "string" || !validGroupName(name)) continue;
    const group = groups.get(id) ?? { id, name: name.trim(), members: [] };
    group.members.push(member);
    groups.set(id, group);
  }
  return [...groups.values()];
}

export function editGroup(
  before: AppGroup | undefined,
  name: string,
  members: string[],
  id = before?.id ?? crypto.randomUUID()
): CanvasMutation[] {
  if (!validGroupName(name)) throw Error("Enter a group name up to 40 characters.");
  const next = new Set(members);
  if (!before && !next.size) throw Error("Choose at least one app.");
  if (next.size !== members.length) throw Error("Choose each app only once.");
  const previous = new Set(before?.members);
  const changes: CanvasMutation[] = [];
  if (!next.size || name.trim() !== before?.name)
    changes.push(change(groupPrefix + id, next.size ? { name: name.trim() } : null));
  for (const key of previous) if (!next.has(key)) changes.push(change(memberPrefix + key, null));
  for (const key of next) if (!previous.has(key)) changes.push(change(memberPrefix + key, { group: id }));
  return changes;
}

const autoKey = layoutPrefix + "auto";
const positionKey = (key: string, inside: boolean) => layoutPrefix + (inside ? "inside/" : "position/") + key;
export const autoArrange = (layout: ReadonlyMap<string, unknown>) =>
  (layout.get(autoKey) as { enabled?: unknown } | undefined)?.enabled === true;
export const setAutoArrange = (enabled: boolean) => change(autoKey, { enabled });

// Keep a free placement and its fallback rank in one register. An ordinary
// rank move replaces the register, releasing the icon back into the flow.
export function iconCell(layout: ReadonlyMap<string, unknown>, key: string): Cell | undefined {
  const cell = (layout.get(positionKey(key, false)) as { cell?: Cell } | undefined)?.cell;
  if (!cell || ![cell.page, cell.row, cell.column].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1024))
    return;
  return { page: cell.page, row: cell.row, column: cell.column };
}

export function placeIcon(key: string, order: number, cell?: Cell) {
  return change(positionKey(key, false), cell ? { order, cell } : { order });
}

// A fresh fleet can render the starter folder offline without writing a
// preference on every device. Its stable ID also gives it a shared position.
const groupSetup = layoutPrefix + "groups-initialized";
const tools: AppGroup = {
  id: "ce4d44d9-9355-4699-b61e-5c95173fb390",
  name: "Tools",
  members: ["sites", "terminal"],
};
function useStarterGroup(layout: ReadonlyMap<string, unknown>) {
  if (layout.has(groupSetup)) return false;
  // Leave existing custom groups and manually placed tools alone.
  for (const key of layout.keys())
    if (key.startsWith(groupPrefix) || key.startsWith(memberPrefix)) return false;
  return !tools.members.some((key) => layout.has(positionKey(key, false)));
}
export function launcherGroups(layout: ReadonlyMap<string, unknown>, available: string[]): AppGroup[] {
  if (useStarterGroup(layout) && tools.members.every((key) => available.includes(key)))
    return [{ ...tools, members: [...tools.members] }];
  return readGroups(layout, available);
}

export function editLauncherGroup(
  layout: ReadonlyMap<string, unknown>,
  before: AppGroup | undefined,
  name: string,
  members: string[],
  id?: string
) {
  const mutations = editGroup(before, name, members, id);
  return [...new Map([...seedGroups(layout), ...mutations].map((m) => [m.id, m])).values()];
}

export function seedGroups(layout: ReadonlyMap<string, unknown>) {
  if (layout.has(groupSetup)) return [];
  // Save the initial membership along with the first edit. Explicit removal
  // must survive a reload even if there are no groups left.
  const initial = useStarterGroup(layout)
    ? [
        change(groupPrefix + tools.id, { name: tools.name }),
        ...tools.members.map((k) => change(memberPrefix + k, { group: tools.id })),
      ]
    : [];
  return [change(groupSetup, { version: 1 }), ...initial];
}

const previousStarters = ["rooms", "devices", "settings", "remote", "support"];
// Named layouts introduced in 0.6.2 inherited this order until the first edit.
const savedStarters = ["settings", "files", "devices", "remote", "rooms"];
const starters = ["settings", "support", "files", "remote", "rooms"];
export const dockSize = starters.length;
const slotKey = (index: number) => layoutPrefix + "dock/" + index;
// Keep an explicit empty slot empty even after tombstone compaction.
const usedKey = (index: number) => layoutPrefix + "dock-edited/" + index;
function dockDefaults(layout: ReadonlyMap<string, unknown>, named: boolean) {
  if (hasDockEdits(layout)) return previousStarters;
  return named ? savedStarters : starters;
}

// Per-slot overrides (including intentional blanks) are copied separately.
// Give even an untouched copy a base order independent of future defaults.
export function snapshotQuickLaunch(layout: ReadonlyMap<string, unknown>, named: boolean) {
  return layout.has(dockKey) ? [] : [change(dockKey, { slots: dockDefaults(layout, named) })];
}

export function quickLaunch(layout: ReadonlyMap<string, unknown>, available: string[], named = false) {
  const old = (layout.get(dockKey) as { slots?: unknown } | undefined)?.slots;
  // Earlier builds only wrote changed slots. Keep the other slots of an
  // already customized dock anchored to the defaults it was created with.
  const initial = Array.isArray(old) ? old : dockDefaults(layout, named);
  const valid = new Set(available);
  const slots = starters.map((_, i) => {
    const saved = (layout.get(slotKey(i)) as { key?: unknown } | undefined)?.key;
    const key = saved ?? (layout.has(usedKey(i)) ? "" : initial[i]);
    return typeof key === "string" && valid.has(key) ? key : "";
  });
  // Concurrent pins can pick the same app. Prefer an explicit assignment
  // over a default, then use the lower slot. Never hide a displaced app.
  const seen = new Set<string>();
  for (const explicit of [true, false]) {
    slots.forEach((key, i) => {
      if (!key || layout.has(slotKey(i)) !== explicit) return;
      if (seen.has(key)) slots[i] = "";
      else seen.add(key);
    });
  }
  return slots;
}

// Pinning changes presentation only. Keep membership so that an app can
// return to its folder. Only hide a folder when no visible apps remain.
export function gridGroups(groups: AppGroup[], shortcuts: string[]) {
  return groups
    .map((group) => ({ ...group, members: group.members.filter((key) => !shortcuts.includes(key)) }))
    .filter((group) => group.members.length > 0);
}

function hasDockEdits(layout: ReadonlyMap<string, unknown>) {
  return starters.some((_, i) => layout.has(usedKey(i)) || layout.has(slotKey(i)));
}

export function pinShortcut(
  current: string[],
  index: number,
  key: string,
  layout?: ReadonlyMap<string, unknown>
) {
  if (!Number.isInteger(index) || index < 0 || index >= dockSize)
    throw Error("Choose an available shortcut.");
  const slots = [...current];
  const from = key ? slots.indexOf(key) : -1;
  if (from !== -1) slots[from] = slots[index];
  slots[index] = key;
  const edits = slots.flatMap((next, i) =>
    next === current[i]
      ? []
      : [change(usedKey(i), { edited: true }), change(slotKey(i), next ? { key: next } : null)]
  );
  if (edits.length && (!layout || (!layout.has(dockKey) && !hasDockEdits(layout))))
    edits.unshift(change(dockKey, { slots: layout ? current : starters }));
  return edits;
}

// Devices share one ordering. Each screen can fit a different number of icons.
export function pageLayout(width: number, height: number, gridHeight?: number) {
  if (width < 500 || height < 550) {
    // Header, pager and dock stay in place, including in Arrange mode.
    // Account for them before fitting rows into the workspace.
    // A row fits a 58px icon and two lines, with extra room for narrow labels.
    const columns = width < 250 ? 2 : width < 360 ? 3 : Math.min(8, Math.max(4, Math.floor(width / 110)));
    // Short, wide screens can hide the dock captions and use just one
    // label line. Use the measured space between Home and the page controls.
    if (width >= 500 && gridHeight !== undefined) {
      const available = gridHeight - 8; // 4px grid padding at each edge
      const rows = available >= 2 * 68 ? Math.max(2, Math.floor(available / 108)) : 1;
      return { columns, size: columns * rows };
    }
    const rowHeight = columns === 2 ? 120 : 108;
    const rows = Math.max(1, Math.floor((height - 204) / rowHeight));
    return { columns, size: columns * rows };
  }
  const columns = width < 670 ? 3 : width < 960 ? 4 : 6;
  const rows = height < 890 ? 3 : 4;
  return { columns, size: columns * rows };
}

type Tile = { key: string; title: string; group?: AppGroup };
const alphabetical = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

// Always start with the real tiles. Missing, stale or conflicting placements
// can affect order but can never invent, duplicate or hide an app.
export function arrange<T extends Tile>(
  layout: ReadonlyMap<string, unknown>,
  items: T[],
  inside = false
): T[] {
  if (autoArrange(layout))
    return [...items].sort(
      (a, b) => alphabetical.compare(a.title, b.title) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    );
  const rank = tileRanks(layout, items, inside);
  return [...items].sort(
    (a, b) => rank.get(a.key)! - rank.get(b.key)! || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

// Preserve 0.6.0 integer ranks. Unplaced apps follow them in their natural
// order. A move writes only its own fractional position, so moving two
// different apps offline does not replace the whole list on either peer.
export function tileRanks(
  layout: ReadonlyMap<string, unknown>,
  items: Pick<Tile, "key" | "group">[],
  inside: boolean
) {
  function explicit(key: string) {
    const value = layout.get(positionKey(key, inside)) as { rank?: number; order?: number } | undefined;
    if (typeof value?.order === "number" && Number.isFinite(value.order) && Math.abs(value.order) < 2 ** 51)
      return value.order;
    return typeof value?.rank === "number" && Number.isSafeInteger(value.rank) && value.rank >= 0
      ? value.rank
      : undefined;
  }
  return new Map(
    items.map((t, i) => [
      t.key,
      explicit(t.key) ?? (t.group && explicit(t.group.members[0])) ?? 2 ** 30 + i * 1024,
    ])
  );
}

export function moveTile(
  layout: ReadonlyMap<string, unknown>,
  keys: string[],
  from: string,
  to: string,
  inside = false,
  natural: Pick<Tile, "key" | "group">[] = keys.map((key) => ({ key })),
  side?: "before" | "after"
): CanvasMutation[] {
  const start = keys.indexOf(from);
  let end = keys.indexOf(to);
  if (autoArrange(layout) || start < 0 || end < 0 || start === end) return [];
  const next = [...keys];
  next.splice(start, 1);
  if (side) end = next.indexOf(to) + Number(side === "after");
  next.splice(end, 0, from);
  const ranks = tileRanks(layout, natural, inside);
  const left = ranks.get(next[end - 1]),
    right = ranks.get(next[end + 1]);
  const order = left === undefined ? right! - 1024 : right === undefined ? left + 1024 : (left + right) / 2;
  if (
    Number.isFinite(order) &&
    Math.abs(order) < 2 ** 51 &&
    (left === undefined || order > left) &&
    (right === undefined || order < right)
  )
    return [change(positionKey(from, inside), { order })];
  // Equal ranks after concurrent moves, or no representable midpoint.
  return next.map((key, i) => change(positionKey(key, inside), { order: i * 1024 }));
}

export function forgetPosition(layout: ReadonlyMap<string, unknown>, key: string) {
  return [positionKey(key, false), positionKey(key, true)]
    .filter((id) => layout.has(id))
    .map((id) => change(id, null));
}

export const classicScenes = ["Default", "Aurora", "Sunset", "Lagoon", "Iris", "Midnight"] as const;
export const artwork = ["Stillwater", "Tideline", "Badlands", "Sky Port", "Mosslight", "Blue Hour", "Prism", "Silk", "Orbit"] as const;
export const motionScenes = ["Caustic", "Beacon", "Lantern Tide", "Night Ferry", "Solar Wind", "First Snow"] as const;
export const liveScenes = motionScenes.map(scene=>`${scene} Live` as const);
export const backgrounds = [...classicScenes, ...artwork, ...motionScenes, ...liveScenes] as const;
export type Scene = typeof backgrounds[number];
// Read the earlier preview's preset names without adding duplicate tiles.
export function readScene(name: unknown): Scene | undefined {
  if (name === "Ebb") return "Beacon";
  if (name === "Ebb Live") return "Beacon Live";
  return backgrounds.find(p => p === name);
}
export function sceneArtwork(name: Scene) {
  const motion = motionScenes.find(scene=>scene===name || scene+" Live"===name);
  const title = motion ?? artwork.find(scene=>scene===name);
  if (!title) return;
  return {title, file:title.toLowerCase().replaceAll(" ","-"), live: title!==name, motion,
    motionStart: title === "Beacon" ? .65 : 0};
}
export type Still = { preset: (typeof backgrounds)[number] } | { photo: string; localMovie?: string };
export type Background = Still | { feed: string };
const size = 3800,
  slots = 15;
export const photoLimit = size * slots;
export function readBackground(layout: ReadonlyMap<string, unknown>): Background {
  // Unset is distinct from explicitly choosing the plain Default background.
  if (!layout.has(backdropKey)) return { preset: "Tideline" };
  const fallback: Background = { preset: "Default" };
  const header = layout.get(backdropKey);
  const preset = readScene((header as { preset?: unknown } | undefined)?.preset);
  if (preset) return { preset };
  if (!header || typeof header !== "object") return fallback;
  const { id, count } = header as { id: string; count: number };
  if (typeof id !== "string" || !uuid.test(id) || !Number.isInteger(count) || count < 1 || count > slots)
    return fallback;
  let photo = "";
  for (let i = 0; i < count; i++) {
    const part = layout.get(partKey(i)) as { id: string; data: string } | undefined;
    if (
      !part ||
      part.id !== id ||
      typeof part.data !== "string" ||
      !part.data.length ||
      part.data.length > size
    )
      return fallback;
    photo += part.data;
  }
  if ("format" in header && header.format === "wallpaper/v1") {
    try {
      const feed = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(photo), c => c.charCodeAt(0)));
      // This is opaque data. Only the feed reader can interpret it, after
      // validation and a local check for permission to contact its source.
      return feed ? { feed } : fallback;
    } catch { return fallback; }
  }
  if (!validPhoto(photo)) return fallback;
  if ("localMovie" in header && typeof header.localMovie === "string" && uuid.test(header.localMovie))
    return { photo, localMovie:header.localMovie };
  return { photo };
}

// Never put a fleet-supplied URL or CSS into an image. Accept only the bounded JPEG
// that the picker emits. Inspect the frame size before giving it to a decoder.
export function validPhoto(photo: string) {
  if (
    !photo.startsWith("/9j/") ||
    photo.length > photoLimit ||
    photo.length % 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(photo)
  )
    return false;
  const bytes = atob(photo);
  const word = (i: number) => bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1);
  if (word(bytes.length - 2) !== 0xffd9) return false;
  for (let i = 2; i + 4 < bytes.length;) {
    const tag = word(i),
      length = word(i + 2);
    if (length < 2 || i + 2 + length > bytes.length) return false;
    if (tag === 0xffc0 || tag === 0xffc2) {
      const h = word(i + 5),
        w = word(i + 7);
      return length >= 11 && w > 0 && h > 0 && w <= 1440 && h <= 1440;
    }
    if ((tag < 0xffe0 || tag > 0xffef) && tag !== 0xffdb && tag !== 0xffc4 && tag !== 0xfffe) return false;
    i += length + 2;
  }
  return false;
}

export function setBackground(value: Background, layout: ReadonlyMap<string, unknown>): CanvasMutation[] {
  if ("preset" in value && !backgrounds.includes(value.preset)) throw Error("Unknown background.");
  let photo = "photo" in value ? value.photo : "";
  if ("feed" in value) {
    const bytes = new TextEncoder().encode(value.feed);
    if (!bytes.length || bytes.length > photoLimit * 3 / 4)
      throw Error("For a longer feed, export the JSON and follow its published URL.");
    photo = btoa(String.fromCharCode(...bytes));
  }
  if ("photo" in value && !validPhoto(photo)) throw Error("Choose a different photo.");
  const id = crypto.randomUUID(),
    count = Math.ceil(photo.length / size);
  const edits: CanvasMutation[] = [];
  // Reuse a fixed set of slots. A partial snapshot or two concurrent edits
  // cannot display a mix of two people's photos.
  for (let i = 0; i < slots; i++) {
    if (i < count) edits.push(change(partKey(i), { id, data: photo.slice(i * size, (i + 1) * size) }));
    // All photo updates use the same record order/length. Concurrent
    // updates therefore give header and slots the same winner.
    else if (count || layout.has(partKey(i))) edits.push(change(partKey(i), null));
  }
  edits.push(change(backdropKey, "preset" in value ? { preset: value.preset }
    : "feed" in value ? { id, count, format: "wallpaper/v1" }
    : value.localMovie && uuid.test(value.localMovie) ? { id, count, localMovie:value.localMovie } : { id, count }));
  return edits;
}

export async function preparePhoto(file: File): Promise<Still> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 20 * 1024 * 1024)
    throw Error("Choose a JPEG, PNG or WebP up to 20 MB.");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("This device can’t prepare photos.");
    for (const edge of [1440, 1080, 800, 600, 400, 256]) {
      const scale = Math.min(1, edge / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      ctx.fillStyle = "#111124";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const photo = canvas.toDataURL("image/jpeg", 0.72).split(",")[1];
      if (photo && validPhoto(photo)) return { photo };
    }
    throw Error("Couldn’t resize that photo. Try another.");
  } finally {
    image.close();
  }
}
