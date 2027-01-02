import type { AppLibrary } from "./app-library.svelte";
import { appOptions } from "./app-options.svelte";
import { deviceLock } from "./device-lock.svelte";
import { appKey, offersBrowser, type Installation } from "./fleet-apps";
import { app } from "./store.svelte";
import { isTauri } from "./tauri";

// A widget can move between pages or be duplicated. All copies of the same
// installation on this device share one preference and one disposable image.
export const canPreview = (record: Installation) => !!record.app.page || offersBrowser(record);
export const snapshotKey = (r: Installation) =>
  JSON.stringify(["widget-snapshot", app.fleetNetworkId, app.localId, r.app.id, r.instance, r.receivedFrom]);
export const snapshotEnabled = (r: Installation) => appOptions.get(snapshotKey(r), "snapshot");
const revision = (r: Installation) =>
  JSON.stringify([r.app.version, r.app.page?.bundle?.sha256, r.binding, r.app.client?.url]);

type Snapshot = { image: string; at: number; revision: string };
const cache = "ams-widget-snapshots";
let database: Promise<IDBDatabase> | undefined;
function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(cache, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("images");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readSnapshot(record: Installation) {
  const key = snapshotKey(record);
  try {
    const db = await open();
    const shot = await new Promise<Snapshot | undefined>((resolve, reject) => {
      const request = db.transaction("images").objectStore("images").get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (shot?.revision === revision(record) && shot.image.startsWith("data:image/jpeg;base64,")) return shot;
  } catch { /* Storage is optional. */ }
  return undefined;
}

// The popout can update Home in another window. Never send pixels on the channel.
export function observeSnapshot(key: string, refresh: () => void) {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(cache);
  channel.onmessage = e => { if (e.data === key) refresh(); };
  return () => channel.close();
}

export async function setSnapshot(key: string, enabled: boolean) {
  appOptions.set(key, "snapshot", enabled);
  if (!enabled) await clearSnapshot(key);
  if (appOptions.error) throw Error(appOptions.error);
}

export function clearSnapshot(key: string) {
  return saveSnapshot(key).catch(() => {
    throw Error("Couldn’t clear the saved snapshot on this device.");
  });
}

async function saveSnapshot(key: string, shot?: Snapshot, current = () => true) {
  const db = await open();
  if (!current()) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("images", "readwrite");
    const store = tx.objectStore("images");
    if (shot) store.put(shot, key);
    else store.delete(key);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel(cache);
    channel.postMessage(key);
    channel.close();
  }
}

// Only accept pixels from the opaque sandbox. No image URLs, HTML or app API
// calls can cross this one-shot channel. The host bounds and re-encodes them.
function requestImage(target: Window): Promise<string | undefined> {
  return new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    const timeout = setTimeout(() => { port1.close(); resolve(undefined); }, 1800);
    port1.onmessage = ({data}) => {
      clearTimeout(timeout);
      port1.close();
      if (typeof ImageBitmap === "undefined" || !(data instanceof ImageBitmap)) return resolve(undefined);
      try {
        if (!data.width || !data.height || data.width * data.height > 4096 * 4096) return resolve(undefined);
        const scale = Math.min(1, 480 / Math.max(data.width, data.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(data.width * scale));
        canvas.height = Math.max(1, Math.round(data.height * scale));
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(data, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", .76));
      } catch { resolve(undefined); }
      finally { data.close(); }
    };
    target.postMessage({kind:"ams.widget-snapshot/v1"}, "*", [port2]);
  });
}

function visible(frame: HTMLIFrameElement) {
  if (document.hidden || deviceLock.locked || app.settingsOpen || !frame.isConnected ||
      frame.closest("[hidden],[inert]") || document.querySelector("dialog[open]") ||
      ("popover" in HTMLElement.prototype && document.querySelector(":popover-open:not([data-window-close])"))) return;
  const {x,y,width,height} = frame.getBoundingClientRect();
  if (width < 64 || height < 64 || x < 0 || y < 0 || x+width > innerWidth + 1 || y+height > innerHeight + 1) return;
  if (document.elementFromPoint(x+width/2, y+height/2) !== frame) return;
  return {x, y, width, height};
}

type Viewer = {record: Installation; library: AppLibrary};
// One-way for this document. A media frame or a sensitive page may still
// display private pixels after the microphone or camera has stopped.
const privateFrames = new WeakSet<HTMLIFrameElement>();
export function excludeWidgetFrame(frame:HTMLIFrameElement) {
  privateFrames.add(frame);
}
export function watchWidget(frame: HTMLIFrameElement, initial: Viewer) {
  let viewer = initial;
  let epoch = 0;
  let loads = 0;
  let timer: ReturnType<typeof setTimeout>;
  const native = isTauri() && navigator.platform.startsWith("Win");
  function schedule(delay: number) {
    clearTimeout(timer);
    timer = setTimeout(capture, delay);
  }
  async function capture() {
    const {record, library} = viewer;
    const key = snapshotKey(record);
    const generation = epoch;
    const pinned = () => !privateFrames.has(frame) && library.ready && library.installed.includes(record) &&
      library.widgets?.some(w => w.pin.key === appKey(record.app.id)) && snapshotEnabled(record);
    if (!pinned() || !frame.contentWindow || document.hidden || (record.app.page && loads > 1)) return;
    const rect = visible(frame);
    if (!rect || (native && (app.toasts.length || app.refreshProgress))) {
      schedule(3500);
      return;
    }
    const current = () => generation === epoch && key === snapshotKey(record) && !!pinned() &&
      (!native || (!app.toasts.length && !app.refreshProgress)) &&
      JSON.stringify(visible(frame)) === JSON.stringify(rect);
    try {
      let image: string | undefined;
      if (native) {
        const { invoke } = await import("@tauri-apps/api/core");
        if (!current()) return;
        const data = await invoke<string | null>("widget_snapshot", rect).catch(() => null);
        if (data) image = "data:image/jpeg;base64," + data;
      }
      if (!image && current()) image = await requestImage(frame.contentWindow);
      if (image && image.length <= 160_000 && current()) {
        await saveSnapshot(key, {image, at: Date.now(), revision: revision(record)}, current);
      }
    } catch { /* A preview must never interrupt the running app. */ }
    finally {
      if (generation === epoch && pinned() && !document.hidden) schedule(20_000);
    }
  }
  function start() { epoch++; schedule(1000); }
  // Like the page bridge, never attach to a replacement document in srcdoc.
  function loaded() { loads++; start(); }
  frame.addEventListener("load", loaded);
  document.addEventListener("visibilitychange", start);
  window.addEventListener("focus", start);
  return {
    update(next: Viewer) {
      if (viewer.record !== next.record) start();
      viewer = next;
    },
    destroy() {
      epoch++;
      clearTimeout(timer);
      frame.removeEventListener("load", loaded);
      document.removeEventListener("visibilitychange", start);
      window.removeEventListener("focus", start);
    },
  };
}
