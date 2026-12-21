import type { CanvasRecord } from "./files-canvas";
import type { CanvasMutation } from "./tauri";

const prefix = ":layouts/";
const home = ":launcher/";
const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const layoutKey = (id: string) => prefix + id;
export const isPlacement = (key: string) => key.startsWith(home) && !key.startsWith(home + "art/");
export const validTitle = (s: unknown): s is string =>
  typeof s === "string" && !!s.trim() && s.length <= 40 && !/[\p{Cc}\p{Cf}]/u.test(s);
export function savedLayouts(records: CanvasRecord[]) {
  return records
    .flatMap((r) => {
      if (r.deleted || !r.id.startsWith(prefix)) return [];
      const id = r.id.slice(prefix.length);
      const name = (r.value as { name?: unknown } | null)?.name;
      return idPattern.test(id) && validTitle(name) ? [{ id, name: name.trim() }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

// Each saved layout is a live set of ordinary Home registers. Only the
// selection lives on this device. Installations, artwork and grants stay global.
export function projectHome(records: CanvasRecord[], active: string) {
  const namespace = layoutKey(active) + "/";
  return records.flatMap((r) => {
    if (r.id.startsWith(prefix)) {
      if (!active || !r.id.startsWith(namespace)) return [];
      const id = r.id.slice(namespace.length);
      return isPlacement(id) ? [{ ...r, id }] : [];
    }
    return active && isPlacement(r.id) ? [] : [r];
  });
}
export function routeHome(edits: CanvasMutation[], active: string) {
  if (!active) return edits;
  return edits.map((edit) =>
    isPlacement(edit.id) ? { ...edit, id: layoutKey(active) + "/" + edit.id } : edit
  );
}
export function selectionKey(device: string) {
  return "ams.layout.v1." + device;
}
export function readSelection(key: string, scope: string) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    return saved?.scope === scope && idPattern.test(saved.id) ? String(saved.id) : "";
  } catch {
    return "";
  }
}
