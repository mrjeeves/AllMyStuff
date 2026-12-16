import { SvelteMap } from "svelte/reactivity";
import { canonicalNodeId } from "./device-presence";
import { defaultArt, readAppearance, type Appearance } from "./device-map";
import { app } from "./store.svelte";
import type { MeshNode } from "./types";

const changes = new SvelteMap<string, Appearance | null>();
// Cache persisted overrides separately. Missing preferences must still
// reflect better device details learned after the first presence update.
const saved = new Map<string, Appearance | undefined>();
const key = (node: MeshNode) => "ams.device-art.v1." + canonicalNodeId(node.id);
export function automatic(node: MeshNode) {
  return defaultArt([node.summary?.product, node.label, node.summary?.os].join(" "), app.isKvm(node));
}
export function deviceArt(node: MeshNode): Appearance {
  const id = key(node);
  if (changes.has(id)) return changes.get(id) ?? automatic(node);
  try {
    if (!saved.has(id)) saved.set(id, readAppearance(localStorage.getItem(id)));
    return saved.get(id) ?? automatic(node);
  }
  catch { return automatic(node); }
}
export const appearance = $state<{ editing: MeshNode | null }>({ editing: null });
export function saveAppearance(node: MeshNode, value: Appearance | null) {
  const id = key(node);
  if (value) localStorage.setItem(id, JSON.stringify(value));
  else localStorage.removeItem(id);
  changes.set(id, value);
  appearance.editing = null;
}
