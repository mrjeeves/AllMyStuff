import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { customIcon, type Installation, type Definition } from "./fleet-apps";
import type { CanvasMutation } from "./tauri";
import type { CanvasRecord } from "./files-canvas";

// Each part fits inside one 8 KiB preference, including JSON overhead.
// Content addresses make repeated installs and out-of-order delivery safe.
const prefix = ":launcher/art/";
const partSize = 7400;
const reference = /^asset:([a-f0-9]{64}):([1-6])$/;
const digest = (data: string) => bytesToHex(sha256(new TextEncoder().encode(data)));
const part = (hash: string, index: number) => prefix + hash + "/" + index;
const mutation = (id: string, value: object | null): CanvasMutation => ({
  kind: "preference",
  id,
  value,
  deleted: value === null,
});

// Only the root and direct companion definitions have an icon. Never
// substitute a reference in an unrelated field, e.g. a URL or label.
function mapIcons(entry: Installation, map: (icon: string) => string | undefined) {
  const mapOne = (app: Definition) => (typeof app.icon === "string" ? { ...app, icon: map(app.icon) } : app);
  const app = mapOne(entry.app);
  if (!app.setup) return { ...entry, app };
  return {
    ...entry,
    app: {
      ...app,
      setup: { ...app.setup, apps: app.setup.apps.map((item) => ({ ...item, app: mapOne(item.app) })) },
    },
  };
}

export function artworkReader(records: readonly CanvasRecord[]) {
  const pieces = new Map(
    records
      .filter((r) => !r.deleted && r.kind === "preference" && r.id.startsWith(prefix))
      .map((r) => [r.id, r.value])
  );
  const resolved = new Map<string, string | undefined>();
  function resolve(icon: string) {
    const match = reference.exec(icon);
    if (!match) return icon;
    if (resolved.has(icon)) return resolved.get(icon);
    const [, hash, count] = match;
    // Missing or damaged parts fall back to the app type. The next
    // committed event retries resolution without fetching anything.
    resolved.set(icon, undefined);
    let image = "";
    for (let i = 0; i < Number(count); i++) {
      const piece = pieces.get(part(hash, i)) as { data?: unknown } | undefined;
      if (typeof piece?.data !== "string" || piece.data.length > partSize) return;
      image += piece.data;
    }
    if (digest(image) !== hash || !customIcon(image)) return;
    resolved.set(icon, image);
    return image;
  }
  return (value: unknown) => mapIcons(value as Installation, resolve);
}

export function artworkEdits(
  changes: CanvasMutation[],
  current: Installation[],
  layout: ReadonlyMap<string, unknown>
) {
  if (!changes.some((m) => !m.id.includes(":"))) return changes;
  const parts = new Map<string, CanvasMutation>();
  const touched = new Set(changes.map((m) => m.id));
  function store(icon: string) {
    if (!customIcon(icon)) return icon;
    const hash = digest(icon);
    const count = Math.ceil(icon.length / partSize);
    for (let i = 0; i < count; i++) {
      const key = part(hash, i);
      const data = icon.slice(i * partSize, (i + 1) * partSize);
      if ((layout.get(key) as { data?: string } | undefined)?.data !== data)
        parts.set(key, mutation(key, { data }));
    }
    return "asset:" + hash + ":" + count;
  }
  const next = changes.map((m) =>
    m.deleted || m.id.includes(":") ? m : { ...m, value: mapIcons(m.value as Installation, store) }
  );
  // Only retire content we know was used by this edit. Other apps and
  // their embedded companions can still refer to the same artwork.
  const retire = new Map<string, number>(),
    keep = new Set<string>();
  for (const record of current) {
    mapIcons(record, (icon) => {
      if (customIcon(icon)) {
        if (touched.has(record.app.id)) retire.set(digest(icon), Math.ceil(icon.length / partSize));
        else keep.add(digest(icon));
      }
      return icon;
    });
  }
  for (const m of next)
    if (!m.deleted && !m.id.includes(":"))
      mapIcons(m.value as Installation, (icon) => {
        const match = reference.exec(icon);
        if (match) keep.add(match[1]);
        return icon;
      });
  for (const [hash, count] of retire)
    if (!keep.has(hash)) {
      for (let i = 0; i < count; i++) {
        const key = part(hash, i);
        parts.set(key, mutation(key, null));
      }
    }
  return [...parts.values(), ...next];
}
