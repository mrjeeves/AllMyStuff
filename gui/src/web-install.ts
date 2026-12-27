import { app } from "./store.svelte";
import { deviceLock } from "./device-lock.svelte";
import { webPage } from "./web-origin";
import { openWebsite } from "./fleet-browser";
import { appOptions } from "./app-options.svelte";
import type { AppLibrary } from "./app-library.svelte";
import { nextVersion, readInstallation, type Installation } from "./fleet-apps";
import { prepareFolder } from "./bundle-cache";
import { inspectWeb, offlineFiles, webDigest, readPublic } from "./web-import";
import type { WebSource } from "./web-origin";

export type WebMode = "online" | "offline";
export type WebReview = Awaited<ReturnType<typeof reviewWeb>>;
const scope = (library: AppLibrary) => [app.localId, app.fleetNetworkId, library.securityScope];
function valid(library: AppLibrary, initial: ReturnType<typeof scope>) {
  if (
    !library.ready ||
    library.error ||
    deviceLock.locked ||
    deviceLock.policy !== library.policy ||
    !scope(library).every((v, i) => v === initial[i])
  )
    throw Error("Your fleet changed. Review this app again.");
}

export async function reviewWeb(
  library: AppLibrary,
  input: string,
  mode: WebMode,
  updateId?: string,
  signal?: AbortSignal
) {
  const initial = scope(library);
  const deadline = Date.now() + 120000;
  const check = () => {
    signal?.throwIfAborted();
    if (Date.now() > deadline) throw Error("Download timed out. Retry or open the website online.");
    valid(library, initial);
  };
  const read = (url: string, limit: number) => {
    check();
    return readPublic(url, limit);
  };
  check();
  const previous = updateId ? library.installed.find((a) => a.app.id === updateId) : undefined;
  const source = updateId && library.webSources.get(updateId);
  if (updateId && (!previous || !source)) throw Error("Choose an app installed from the web.");
  const site = await inspectWeb(source ? source.url : input, read);
  check();
  if (
    previous &&
    (site.warning ||
      !source ||
      site.identity !== source.identity ||
      !!previous.app.page !== (mode === "offline"))
  )
    throw Error("Couldn’t verify the same web app. No update was made.");
  const existing = Array.from(library.webSources).find(
    ([, w]) => w.identity === site.identity || w.url === site.url
  );
  if (!previous && existing) throw Error("Already installed. Check for updates in App Library.");
  const id = previous?.app.id ?? "web." + (await webDigest(site.identity)).slice(0, 32);
  const files = mode === "offline" ? await offlineFiles(site, read) : undefined;
  check();
  const bundle = files ? await prepareFolder(files) : undefined;
  check();
  const digest = await webDigest([
    site.identity,
    site.start,
    site.name,
    site.description,
    site.icon,
    bundle?.sha256,
  ]);
  const entry = readInstallation({
    source: "own",
    mode: "hubs",
    instance: previous?.instance,
    app: {
      format: "ams.app/v1",
      id,
      name: previous?.app.name ?? site.name,
      description: site.description,
      version: previous ? nextVersion(previous.app.version) : "1.0.0",
      icon: site.icon ?? previous?.app.icon,
      visibility: previous?.app.visibility ?? "private",
      tags: previous?.app.tags,
      publisher: previous?.app.publisher ?? new URL(site.start).hostname.slice(0, 80),
      desktop: previous?.app.desktop ?? "main-if-open",
      ...(bundle
        ? { view: "page", page: { html: "", bundle, multiplayer: false } }
        : {
            view: "connection",
            client: { kind: "browser", server: false, external: true, url: site.start },
          }),
    },
  });
  const changed = !source || digest !== source.digest;
  const summary = {
    id,
    name: entry.app.name,
    mode,
    version: changed ? entry.app.version : previous?.app.version,
    url: site.url,
    start: site.start,
    manifest: site.manifest,
    offlineAvailable: site.manifest,
    warning: site.warning,
    bytes: bundle?.bytes,
    files: bundle?.files,
    updating: !!previous,
    changed,
    digest,
  };
  return {
    summary,
    entry,
    initial,
    previous,
    source: { url: site.url, start: site.start, identity: site.identity, digest },
  };
}

export async function installWeb(library: AppLibrary, review: WebReview, sync = false) {
  const { entry, initial, summary, previous, source } = review;
  valid(library, initial);
  if (!summary.changed) return summary;
  if (sync && (!entry.app.page || previous || !app.fleetNetworkId))
    throw Error("Use app settings to change sync for an existing offline app.");
  const instance = await library.install(entry, [], previous, source);
  let warning = "";
  if (sync) {
    try {
      valid(library, initial);
      const record = library.installed.find((r) => r.instance === instance && r.app.id === summary.id);
      if (!record) throw Error();
      await library.progress(record, app.fleetNetworkId, app.localId).configure(true);
      valid(library, initial);
      await library.data(record, app.fleetNetworkId, app.localId).sync(true);
    } catch {
      warning = "Installed. Review progress and file sync in App settings.";
    }
  }
  return { ...summary, instance, installed: true, warning };
}

// Never carry an online session in an installation. Resume the actual desktop
// only when the user asks and the ordinary fleet console is available.
export function resumeDevice(library: AppLibrary, record: Installation) {
  if (!record.app.client?.url || !library.webSources.has(record.app.id)) return;
  const device = library.webDevices.get(record.app.id);
  if (!device || app.isMe(device)) return;
  const node = app.machineByAnyId(device);
  if (
    node &&
    node.online &&
    app.isFleetMember(node.id) &&
    app.consoleSource(node, "remote") === "fleet" &&
    !app.supportRequestFor(node)
  )
    return node;
  return;
}
export function resumeWeb(library: AppLibrary, record: Installation, expected: string) {
  const node = resumeDevice(library, record);
  if (deviceLock.locked || !library.installed.includes(record) || !node || node.id !== expected)
    throw Error("This desktop is no longer available. Check Remote Control.");
  app.openConsole(node.id);
}

export async function openSavedPage(library: AppLibrary, record: Installation, expected: string) {
  if (
    deviceLock.locked ||
    !library.installed.includes(record) ||
    !library.webSources.has(record.app.id) ||
    !expected ||
    expected !== library.webPages.get(record.app.id)
  )
    throw Error("Review the saved page again.");
  await openWebsite(library,webPage(record, expected));
  await library.rememberBrowser(record, app.localId);
}

// Network access applies only to this device and the reviewed package digest.
export function accessKey(record: Installation, source: WebSource) {
  return [
    "web",
    app.fleetNetworkId,
    app.localId,
    record.instance,
    record.app.page?.bundle?.sha256,
    source.start,
    source.digest,
  ].join(":");
}
export function allowOrigin(library: AppLibrary, record: Installation, enabled?: boolean) {
  const source = library.webSources.get(record.app.id);
  if (!source || !record.app.page?.bundle || !library.installed.includes(record)) return "";
  const key = accessKey(record, source);
  if (enabled !== undefined) {
    appOptions.set(key, "webNetwork", enabled);
    if (appOptions.error) throw Error(appOptions.error);
  }
  return appOptions.get(key, "webNetwork", false) ? new URL(source.start).origin : "";
}
