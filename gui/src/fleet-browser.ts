import { invoke } from "@tauri-apps/api/core";
import { app, canonicalNodeId as key } from "./store.svelte";
import { deviceLock } from "./device-lock.svelte";
import { isMobile, isTauri, onBundle, openExternal, sendBundle } from "./tauri";
import { displayName } from "./types";
import type { AppLibrary } from "./app-library.svelte";
import { tabProtocol, tabStream, type TabAction, type TabReply } from "./browser-stream";

export const nativeBrowser = () => isTauri() && !isMobile();
export const deviceId = () => key(app.localId);
const scope = () => app.fleetNetworkId ?? "";
const storageKey = (kind: string) => JSON.stringify(["browser-v1", scope(), deviceId(), kind]);
const locked = () => deviceLock.locked || !app.localId || app.localId === "this";
function read(kind: string): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey(kind)) || "[]");
    return Array.isArray(data) ? data.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
function write(kind: string, data: string[]) {
  localStorage.setItem(storageKey(kind), JSON.stringify(data));
  window.dispatchEvent(new Event("ams-browser-settings"));
}
export function browserDevices() {
  return app.catalog.nodes
    .filter((n) => !app.isMe(n.id) && app.isFleetMember(n.id) && !n.kvm && !n.features?.includes("kvm"))
    .map((n) => ({
      id: key(n.id),
      name: displayName(n),
      online: n.online,
      // The browser can see the roster before a desktop advertises app capabilities.
      // Probe candidates over the fleet channel to confirm a usable engine.
      computer: !/browser|android|iphone|ipad|ios/i.test(n.summary?.os ?? ""),
    }))
    .filter((n, i, all) => all.findIndex((p) => p.id === n.id) === i);
}
export function syncEnabled() {
  return !!scope() && read("sync").includes("on");
}
export function setSync(on: boolean) {
  write("sync", on ? ["on"] : []);
}
export function preferred() {
  return read("preferred")[0] || "system";
}
export function setPreferred(id: string) {
  write("preferred", [id]);
}
export function address(value: string) {
  const raw = value.trim();
  if (!raw || raw.length > 4096 || raw.includes("\\") || /[\u0000-\u001f]/.test(raw))
    throw Error("Enter a web address.");
  let u: URL;
  try {
    u = new URL(/^[a-z]+:/i.test(raw) && !/^localhost:\d/i.test(raw) ? raw : "https://" + raw);
  } catch {
    throw Error("Enter a valid web address.");
  }
  if (!["http:", "https:"].includes(u.protocol) || !u.hostname || u.username || u.password)
    throw Error("Use HTTP or HTTPS without credentials.");
  return u.href;
}
// Never persist URL parameters, fragments, credentials, input or page contents.
export function clean(value: string) {
  const u = new URL(address(value));
  u.search = "";
  u.hash = "";
  if (u.href.length > 1024) throw Error("Choose a shorter web address.");
  return u.href;
}
export type Entry = {
  kind: "bookmark" | "history" | "tab";
  id: string;
  url: string;
  at: number;
  device: string;
  tab?: string;
};
export function entries(library: AppLibrary) {
  const rows: Entry[] = [];
  for (const r of library.browserRows) {
    const id = r.id.slice(9);
    const v = r.value as Entry;
    if (
      !v ||
      !["bookmark", "history", "tab"].includes(v.kind) ||
      typeof v.url !== "string" ||
      typeof v.device !== "string" ||
      typeof v.at !== "number" ||
      !Number.isSafeInteger(v.at) ||
      !/^[a-f0-9-]{36}$/.test(id) ||
      (v.kind === "tab" && (typeof v.tab !== "string" || !/^[0-9a-f]{32}$/i.test(v.tab)))
    )
      continue;
    try {
      if (clean(v.url) === v.url) rows.push({ ...v, id });
    } catch {
      /* invalid remote bookmark */
    }
  }
  return rows.sort((a, b) => b.at - a.at);
}
export async function saveEntry(library: AppLibrary, kind: Entry["kind"], value: string, tab?: string) {
  if (locked()) throw Error("Unlock AMS first.");
  const url = clean(value),
    device = deviceId();
  const records = entries(library).filter((r) => r.kind === kind);
  const previous = records.find((r) => (kind === "tab" ? r.device === device && r.tab === tab : r.url === url));
  if (previous?.url === url && (kind !== "history" || Date.now() - previous.at < 60000)) return;
  const id = previous?.id ?? crypto.randomUUID();
  const cap = kind === "history" ? 100 : kind === "bookmark" ? 128 : 48;
  if (kind === "bookmark" && !previous && records.length >= cap) throw Error("Remove an unused bookmark first.");
  const edits: [string, object | null][] = [[id, { kind, url, device, at: Date.now(), tab }]];
  for (const old of records.filter((r) => r.id !== id).slice(cap - 1)) edits.push([old.id, null]);
  await library.browserEdits(edits);
}
export async function forget(library: AppLibrary, kind: Entry["kind"], id?: string) {
  const rows = entries(library).filter((e) => e.kind === kind && (!id || id === e.id));
  if (id && !rows.length) throw Error("This entry changed.");
  if (rows.length) await library.browserEdits(rows.map((e) => [e.id, null]));
}
export async function remember(library: AppLibrary, value: string, tab?: string) {
  if (!value || !syncEnabled()) return;
  const link = clean(value);
  await saveEntry(library, "history", link);
  if (tab && syncEnabled()) await saveEntry(library, "tab", link, tab);
}

function current(fleet: string, local: string) {
  return !locked() && scope() === fleet && app.localId === local;
}
function native(mode: string, request: TabAction, viewer = deviceId()) {
  return invoke<TabReply>("browser_tab", { scope: scope(), mode, request, viewer });
}
function transport(fleet: string, local: string, host?: { library: AppLibrary; serve: (peer: string, request: TabAction) => Promise<TabReply> }) {
  const library = host?.library;
  const peerOK = (peer: string) =>
    !!fleet && current(fleet, local) && app.isFleetMember(local) && !app.isMe(peer) && app.isFleetMember(peer);
  const link = tabStream({
    valid: peerOK,
    allowed: () =>
      !!library &&
      library.ready &&
      !library.error &&
      library.securityScope === fleet &&
      library.policy === deviceLock.policy,
    send: (peer, packet) => sendBundle(fleet, peer, packet),
    serve: host?.serve,
  });
  const listener = onBundle<{ scope: string; peer: string; packet: Parameters<typeof link.receive>[1] }>(
    (message) => {
      if (message.scope === fleet && typeof message.peer === "string" && message.packet?.browser === tabProtocol)
        void link.receive(key(message.peer), message.packet);
    }
  );
  return {
    call: async (peer: string, req: TabAction) => {
      await listener;
      return link.call(peer, req);
    },
    close() {
      link.close();
      void listener.then(
        (stop) => stop(),
        () => {}
      );
    },
  };
}
// One responder in the unlocked main desktop window, also while the Browser
// task is closed. Secondary windows and PWAs can only initiate sessions.
export function listenForTabs(
  fleet: string,
  local: string,
  library: AppLibrary,
  serve?: (peer: string, request: TabAction) => Promise<TabReply>
) {
  if (!fleet || (!serve && !nativeBrowser())) return;
  const link = transport(fleet, local, { library, serve: serve ?? ((peer, req) => native("host", req, peer)) });
  return () => link.close();
}
export function browserClient() {
  const fleet = scope(),
    local = app.localId;
  let link: ReturnType<typeof transport> | undefined;
  let disposed = false;
  async function call(target: string, req: TabAction): Promise<TabReply> {
    if (disposed || !current(fleet, local)) throw Error("Browser session changed.");
    let reply: TabReply;
    if (["private", "local", "host"].includes(target)) {
      if (!nativeBrowser()) throw Error("Choose a fleet host or open the site in this browser.");
      if (target === "host" && (!fleet || !app.isFleetMember(local))) throw Error("Join a fleet to host tabs.");
      reply = await native(target, req);
    } else {
      link ??= transport(fleet, local);
      reply = await link.call(target, req);
    }
    if (disposed || !current(fleet, local)) throw Error("Browser session changed.");
    return reply;
  }
  return {
    call,
    async discover(devices: ReturnType<typeof browserDevices>, found?: (id: string, desktop: boolean) => void) {
      const candidates = devices.filter((d) => d.online && d.computer);
      const hosts: string[] = [];
      // Keep room in the transport for navigation while a large fleet responds.
      for (let i = 0; i < candidates.length && !disposed; i += 12) {
        await Promise.all(candidates.slice(i, i + 12).map(async ({ id }) => {
          const reply = await call(id, { action: "probe" }).catch(() => undefined);
          if (reply?.available && !disposed) {
            hosts.push(id);
            found?.(id, reply.desktop === true);
          }
        }));
      }
      return hosts;
    },
    close() {
      disposed = true;
      link?.close();
    },
  };
}

export function launchTab(target: string, id: string) {
  if (!/^[a-f0-9]{32}$/i.test(id)) throw Error("Choose an open tab.");
  app.openTask("browser", undefined, target + ":" + id);
}
export async function openWebsite(library: AppLibrary, url: string, installation?: string) {
  const target = preferred();
  if (target === "system") {
    await openExternal(address(url));
    return;
  }
  const client = browserClient();
  try {
    const value = address(url);
    const result = await client.call(target, { action: "new", url: value, installation });
    launchTab(target, result.id!);
    if (target === "local") void remember(library, value, result.id).catch(() => {});
  } finally {
    client.close();
  }
}
