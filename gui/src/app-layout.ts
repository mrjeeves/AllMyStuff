import type { CanvasMutation } from "./tauri";
import type { Installation } from "./fleet-apps";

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
  return [...groups.values()].filter((g) => g.members.length >= 2);
}

export function editGroup(before: AppGroup | undefined, name: string, members: string[]): CanvasMutation[] {
  if (!validGroupName(name)) throw Error("Enter a group name up to 40 characters.");
  const next = new Set(members);
  if (!before && next.size < 2) throw Error("Choose at least two apps.");
  if (next.size < 2) next.clear();
  const previous = new Set(before?.members);
  const id = before?.id ?? crypto.randomUUID();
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

// A fresh fleet can render the starter folder offline without writing a
// preference on every device. Its stable ID also gives it a shared position.
const groupSetup = layoutPrefix + "groups-initialized";
const tools: AppGroup = {
  id: "ce4d44d9-9355-4699-b61e-5c95173fb390",
  name: "Tools",
  members: ["sites", "terminal", "performance", "sharing"],
};
function useStarterGroup(layout: ReadonlyMap<string, unknown>) {
  if (layout.has(groupSetup)) return false;
  // Leave existing custom groups and manually placed tools alone.
  for (const key of layout.keys()) if (key.startsWith(groupPrefix) || key.startsWith(memberPrefix)) return false;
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
  members: string[]
) {
  const mutations = editGroup(before, name, members);
  if (layout.has(groupSetup)) return mutations;
  // Save the initial membership along with the first edit. Explicit removal
  // must survive a reload even if there are no groups left.
  const initial = useStarterGroup(layout)
    ? [
        change(groupPrefix + tools.id, { name: tools.name }),
        ...tools.members.map((k) => change(memberPrefix + k, { group: tools.id })),
      ]
    : [];
  const edits = new Map([...initial, ...mutations].map((m) => [m.id, m]));
  return [change(groupSetup, { version: 1 }), ...edits.values()];
}

const starters = ["rooms", "devices", "settings", "support"];
// Resolve only current installation keys. A removed shortcut must never
// silently start a different installation of an app with the same name.
export function quickLaunch(layout: ReadonlyMap<string, unknown>, available: string[]) {
  const saved = (layout.get(dockKey) as { slots?: unknown } | undefined)?.slots;
  const valid = new Set(available);
  const slots = starters.map((_, i) => {
    const key = Array.isArray(saved) && saved[i];
    return typeof key === "string" && valid.delete(key) ? key : "";
  });
  return slots.map((key, i) => {
    if (key) return key;
    const fallback = valid.has(starters[i]) ? starters[i] : starters.find((k) => valid.has(k));
    if (fallback) valid.delete(fallback);
    return fallback ?? "";
  });
}

// Pinning changes presentation only. Keep membership so that an app can
// return to its folder. A lone unpinned member is shown directly in Apps.
export function gridGroups(groups: AppGroup[], shortcuts: string[]) {
  return groups
    .map((group) => ({ ...group, members: group.members.filter((key) => !shortcuts.includes(key)) }))
    .filter((group) => group.members.length >= 2);
}

export function pinShortcut(current: string[], index: number, key: string) {
  if (!Number.isInteger(index) || !current[index] || !key) throw Error("Choose an available shortcut.");
  const slots = [...current];
  const from = slots.indexOf(key);
  if (from !== -1) slots[from] = slots[index];
  slots[index] = key;
  return change(dockKey, { slots });
}

// Devices share one ordering. Each screen can fit a different number of icons.
export function pageLayout(width: number, height: number) {
  if (width < 500 || height < 550) {
    // Header, pager and dock stay in place, including in Arrange mode.
    // Account for them before fitting rows into the workspace.
    // A row fits a 58px icon and two lines, with extra room for narrow labels.
    const columns = width < 250 ? 2 : width < 360 ? 3 : Math.min(8, Math.max(4, Math.floor(width / 110)));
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
export function arrange<T extends Tile>(layout: ReadonlyMap<string, unknown>, items: T[], inside = false): T[] {
  if (autoArrange(layout))
    return [...items].sort(
      (a, b) => alphabetical.compare(a.title, b.title) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    );
  function rank(key: string) {
    const value = (layout.get(positionKey(key, inside)) as { rank?: unknown } | undefined)?.rank;
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  }
  // New folders initially take the place of their first member.
  const position = (t: Tile) => rank(t.key) ?? (t.group && rank(t.group.members[0])) ?? Infinity;
  return [...items].sort((a, b) => position(a) - position(b));
}

// Top-level and in-folder positions are independent. Keep the manual
// ranks intact while automatic sorting is on, even across installations.
export function moveTile(
  layout: ReadonlyMap<string, unknown>,
  keys: string[],
  from: string,
  to: string,
  inside = false
): CanvasMutation[] {
  const start = keys.indexOf(from),
    end = keys.indexOf(to);
  if (autoArrange(layout) || start < 0 || end < 0 || start === end) return [];
  const next = [...keys];
  next.splice(start, 1);
  next.splice(end, 0, from);
  return next.flatMap((key, rank) => {
    const id = positionKey(key, inside);
    return (layout.get(id) as { rank?: unknown } | undefined)?.rank === rank ? [] : [change(id, { rank })];
  });
}

export function forgetPosition(layout: ReadonlyMap<string, unknown>, key: string) {
  return [positionKey(key, false), positionKey(key, true)]
    .filter((id) => layout.has(id))
    .map((id) => change(id, null));
}

export const backgrounds = ["Default", "Aurora", "Sunset", "Lagoon", "Iris", "Midnight"] as const;
export type Background = { preset: (typeof backgrounds)[number] } | { photo: string };
const size = 3800,
  slots = 15;
export const photoLimit = size * slots;
export function readBackground(layout: ReadonlyMap<string, unknown>): Background {
  const fallback: Background = { preset: "Default" };
  const header = layout.get(backdropKey);
  const preset = backgrounds.find((p) => p === (header as { preset?: unknown } | undefined)?.preset);
  if (preset) return { preset };
  if (!header || typeof header !== "object") return fallback;
  const { id, count } = header as { id: string; count: number };
  if (typeof id !== "string" || !uuid.test(id) || !Number.isInteger(count) || count < 1 || count > slots)
    return fallback;
  let photo = "";
  for (let i = 0; i < count; i++) {
    const part = layout.get(partKey(i)) as { id: string; data: string } | undefined;
    if (!part || part.id !== id || typeof part.data !== "string" || !part.data.length || part.data.length > size)
      return fallback;
    photo += part.data;
  }
  return validPhoto(photo) ? { photo } : fallback;
}

// A fleet record never supplies a URL or CSS. Accept only the bounded JPEG
// that the picker emits. Inspect the frame size before giving it to a decoder.
function validPhoto(photo: string) {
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
  for (let i = 2; i + 4 < bytes.length; ) {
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
  const photo = "photo" in value ? value.photo : "";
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
  edits.push(change(backdropKey, "preset" in value ? { preset: value.preset } : { id, count }));
  return edits;
}

export async function preparePhoto(file: File): Promise<Background> {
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
