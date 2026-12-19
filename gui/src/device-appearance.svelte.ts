import { SvelteMap } from "svelte/reactivity";
import { canonicalNodeId } from "./device-presence";
import { browserProduct, defaultArt, normalizeAppearance, readAppearance, type Appearance } from "./device-map";
import { app } from "./store.svelte";
import { setDeviceStyle } from "./tauri";
import type { MeshNode } from "./types";

export const appearance = $state<{ editing: MeshNode | null }>({ editing: null });
const local = new SvelteMap<string, Appearance | null>();
const attempted = new Set<string>();
const deviceId = (node: MeshNode) => canonicalNodeId(node.kind === "this" ? app.localId : node.id);
const key = (node: MeshNode) => "ams.device-art.v1." + canonicalNodeId(node.id);

// Read the picker's reactive draft only while it is mounted. Keep it out of
// the saved styles and the fleet sync path until the user chooses Done.
let preview = $state.raw<{ id: string; scope?: string; read: () => Appearance }>();
export function previewAppearance(node: MeshNode, read: () => Appearance) {
  const current = { id: deviceId(node), scope: app.deviceStyles?.scope, read };
  preview = current;
  return () => {
    if (preview === current) preview = undefined;
  };
}

export function automatic(node: MeshNode) {
  const browser = node.kind === "this" && app.browserWorkspace ? browserProduct()
    : node.summary?.os === "Browser" ? node.summary.product : "";
  return defaultArt(browser || [node.summary?.product, node.label, node.summary?.os].join(" "), app.isKvm(node));
}

export function canStyle(node: MeshNode) {
  if (!app.deviceStyles) return true; // demo or an older local node
  const id = deviceId(node);
  return /^[a-z2-7]{52}$/.test(id) && (app.isMe(id) || app.isFleetMember(id));
}

function legacy(node: MeshNode) {
  const k = key(node);
  if (local.has(k)) return local.get(k);
  try { return readAppearance(localStorage.getItem(k)); }
  catch { return; }
}

export function deviceArt(node: MeshNode): Appearance {
  const id = deviceId(node);
  const styles = app.deviceStyles;
  if (preview?.id === id && preview.scope === styles?.scope && canStyle(node)) return preview.read();
  if (styles && canStyle(node) && Object.hasOwn(styles.items, id)) {
    // A versioned reset takes precedence over a stale peer advert.
    return normalizeAppearance(styles.items[id]) ?? automatic(node);
  }
  const connected = app.directConnection(id)?.remote.devices.find(d => d.key === id);
  if (connected && !node.online) return normalizeAppearance(connected.art) ?? automatic(node);
  if (node.art) return node.art;
  if (connected?.art) return normalizeAppearance(connected.art) ?? automatic(node);
  if (node.art === undefined) {
    const cached = normalizeAppearance(app.deviceNotes.get(id)?.art);
    if (cached) return cached;
  }
  return (canStyle(node) && legacy(node)) || automatic(node);
}

// Import the preview's per-viewer picks once, only for confirmed members.
// The node treats imports as lower priority than any explicit edit or reset.
export function importAppearance(node: MeshNode) {
  const styles = app.deviceStyles;
  if (!styles || !canStyle(node)) return;
  const device = deviceId(node);
  const attempt = styles.scope + ":" + device;
  if (attempted.has(attempt)) return;
  attempted.add(attempt);
  const art = legacy(node);
  if (!art) return;
  const k = key(node);
  const done = () => {
    local.delete(k);
    try { localStorage.removeItem(k); } catch { /* the synced copy wins */ }
  };
  if (Object.hasOwn(styles.items, device)) return done();
  void setDeviceStyle({scope: styles.scope, device, art, import: true})
    .then(done).catch(() => attempted.delete(attempt));
}

export async function saveAppearance(node: MeshNode, art: Appearance | null, scope?: string) {
  if (scope !== app.deviceStyles?.scope || !canStyle(node)) {
    throw new Error("Your fleet changed. Reopen the icon picker.");
  }
  const k = key(node);
  if (scope) {
    const previous = app.deviceStyles;
    const result = await setDeviceStyle({scope, device: deviceId(node), art});
    // A newer snapshot may already have arrived while we awaited the save.
    if (previous === app.deviceStyles && result?.scope === scope) app.deviceStyles = result;
    local.delete(k);
    try { localStorage.removeItem(k); } catch { /* the synced copy wins */ }
  } else {
    if (art) localStorage.setItem(k, JSON.stringify(art));
    else localStorage.removeItem(k);
    local.set(k, art);
  }
  if (appearance.editing === node) appearance.editing = null;
}
