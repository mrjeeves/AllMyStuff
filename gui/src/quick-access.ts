export const layouts = { Spotlight: 3, Grid: 4, Compact: 6 } as const;
export type Layout = keyof typeof layouts;
export type Shortcut = { key: string; title: string; source?: string; pinned?: boolean };
export type Board = { layout: Layout; slots: (Shortcut | null)[] };
// 0.4.2 intentionally replaces every previous layout once, including custom boards.
const previousBoardKey = "allmystuff.tasks.quickAccess.v1";
export const boardKey = "allmystuff.tasks.quickAccess.v2";
export const starterKeys = ["help", "feature:performance", "feature:agents", "feature:remote-control", "files", "feature:sites"] as const;
export const recentKey = "allmystuff.tasks.recent.v1";

// Resolve the default at render time so changing layouts never saves an
// incidental warning over Agents. Explicit user choices always win.
export function overviewKey(pin: Shortcut, index: number, needsSetup: boolean, browser = false) {
  if (index !== 2 || pin.key !== "feature:agents" || pin.pinned) return pin.key;
  if (browser) return "feature:notifications";
  return needsSetup ? "feature:always-on" : pin.key;
}

// Only store catalog keys. Resolve names, availability and permissions again
// when rendering. Presence changes must never add or reorder entries.
export function recentKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const keys = new Set<string>();
  for (const key of value) {
    if (typeof key === "string" && key) keys.add(key);
    if (keys.size === 6) break;
  }
  return [...keys];
}

export function readRecent(storage?: Pick<Storage, "getItem">): string[] {
  try {
    return recentKeys(JSON.parse((storage ?? localStorage).getItem(recentKey) ?? "[]"));
  } catch {
    return [];
  }
}

// Never compact empty slots or truncate the tail when switching layouts.
// Only IDs and a display label survive. Always resolve actions from live data.
export function board(layout: Layout, slots: readonly (Shortcut | null)[]): Board {
  return { layout, slots: Array.from({ length: layouts.Compact }, (_, i) => {
    const pin = slots[i];
    return pin ? { key: pin.key, title: pin.title, source: pin.source, pinned: pin.pinned === true } : null;
  }) };
}

export function readBoard(storage: Pick<Storage, "getItem"> & Partial<Pick<Storage, "removeItem">>): Board | null {
  try {
    const saved = JSON.parse(storage.getItem(boardKey) ?? "null");
    if (storage.getItem(previousBoardKey) !== null) storage.removeItem?.(previousBoardKey);
    if (!saved || !Array.isArray(saved.slots) || typeof saved.layout !== "string"
      || !Object.hasOwn(layouts, saved.layout)) return null;
    return board(saved.layout, saved.slots.slice(0, layouts.Compact).map((pin: Shortcut | null) =>
      pin && typeof pin.key === "string" && pin.key && typeof pin.title === "string"
        ? { key: pin.key, title: pin.title, source: typeof pin.source === "string" ? pin.source : undefined, pinned: pin.pinned === true }
        : null));
  } catch {
    return null;
  }
}

export function writeBoard(storage: Pick<Storage, "setItem">, value: Board) {
  storage.setItem(boardKey, JSON.stringify(board(value.layout, value.slots)));
}

type Bounds = [number, number, number, number];

// Rectangles are signed desktop coordinates, including screens above or
// left of primary. Never invent a physical arrangement on older peers.
export function screenLayout(inputs: readonly { screen_bounds?: Bounds }[]) {
  const rectangles: Bounds[] = [];
  for (const { screen_bounds: box } of inputs) {
    if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) return null;
    // Mirrored outputs still need separate, selectable targets.
    if (rectangles.some(r => r[0] === box[0] && r[1] === box[1])) return null;
    rectangles.push(box);
  }
  if (!rectangles.length) return null;
  const x = Math.min(...rectangles.map(r => r[0]));
  const y = Math.min(...rectangles.map(r => r[1]));
  const width = Math.max(...rectangles.map(r => r[0] + r[2])) - x;
  const height = Math.max(...rectangles.map(r => r[1] + r[3])) - y;
  return {
    aspect: width / height,
    boxes: rectangles.map(([left, top, w, h]) => ({
      left: (left - x) / width, top: (top - y) / height, width: w / width, height: h / height,
    })),
  };
}
