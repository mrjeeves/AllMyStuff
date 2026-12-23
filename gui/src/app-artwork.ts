import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { customIcon, maxPageBytes, type Installation, type Definition } from "./fleet-apps";
import type { CanvasMutation } from "./tauri";
import type { CanvasRecord } from "./files-canvas";

// Each part fits inside one 8 KiB preference, including JSON overhead.
// Content addresses make repeated installs and out-of-order delivery safe.
const prefix = ":launcher/art/";
const partSize = 7400;
// Like icons, source belongs to the installation across every Home layout.
// Keep the original inline encoding for small apps and older clients.
const pageKey = (id: string) => prefix + "page/" + id + "/";
const maxParts = Math.ceil(maxPageBytes / 5550);
function storePage(entry: Installation, parts: Map<string, CanvasMutation>, layout: ReadonlyMap<string, unknown>) {
  const page = entry.app.page;
  const root = pageKey(entry.app.id);
  let count = 0;
  let result: unknown = entry;
  if (page && !page.bundle && new TextEncoder().encode(JSON.stringify(entry)).length > 8192) {
    const bytes = new TextEncoder().encode(page.html);
    if (bytes.length > maxPageBytes || new TextDecoder().decode(bytes) !== page.html)
      throw Error("Choose a UTF-8 page up to 1 MiB.");
    const hash = bytesToHex(sha256(bytes));
    for (let offset = 0; offset < bytes.length; offset += 5550) {
      const key = root + count++;
      const data = btoa(String.fromCharCode(...bytes.subarray(offset, offset + 5550)));
      if ((layout.get(key) as { data?: string } | undefined)?.data !== data)
        parts.set(key, mutation(key, { data }));
    }
    result = { ...entry, app: { ...entry.app, page: { ...page, html: { hash, count } } } };
  }
  retirePages(root, count, layout, parts);
  return result;
}

function retirePages(root: string, count: number, layout: ReadonlyMap<string, unknown>, parts: Map<string, CanvasMutation>) {
  for (let i = count; i < maxParts; i++) {
    const key = root + i;
    if (layout.has(key)) parts.set(key, mutation(key, null));
  }
}

function restorePage(entry: Installation, pieces: ReadonlyMap<string, unknown>) {
  const page = entry.app.page;
  if (!page || typeof page.html === "string") return entry;
  const { hash, count } = page.html as unknown as { hash: string; count: number };
  if (!Number.isInteger(count) || count < 1 || count > maxParts || typeof hash !== "string")
    throw Error("Invalid page reference.");
  const root = pageKey(entry.app.id);
  const bytes = new Uint8Array(count * 5550);
  let size = 0;
  for (let i = 0; i < count; i++) {
    const data = (pieces.get(root + i) as { data?: unknown } | undefined)?.data;
    if (typeof data !== "string" || !data || data.length > partSize) throw Error("Incomplete page.");
    const raw = atob(data);
    for (let j = 0; j < raw.length; j++) bytes[size++] = raw.charCodeAt(j);
  }
  const source = bytes.subarray(0, size);
  if (size > maxPageBytes || bytesToHex(sha256(source)) !== hash) throw Error("Incomplete page.");
  const html = new TextDecoder("utf-8", { fatal: true }).decode(source);
  return { ...entry, app: { ...entry.app, page: { ...page, html } } };
}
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
  return (value: unknown) => restorePage(mapIcons(value as Installation, resolve), pieces);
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
  const stored = next.map(m => {
    if (m.id.includes(":")) return m;
    if (m.deleted) {
      retirePages(pageKey(m.id), 0, layout, parts);
      return m;
    }
    return { ...m, value: storePage(m.value as Installation, parts, layout) };
  });
  return [...parts.values(), ...stored];
}
