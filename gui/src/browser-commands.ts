import { app } from "./store.svelte";
import { catalog } from "./ui/tasks/catalog";
import type { AppLibrary } from "./app-library.svelte";
import { siteIsWeb } from "./types";
import {
  browserClient,
  browserDevices,
  clean,
  entries,
  forget,
  launchTab,
  preferred,
  saveEntry,
  setPreferred,
  setSync,
  syncEnabled,
  deviceId,
  nativeBrowser,
  remember,
} from "./fleet-browser";

type Options = {
  action?: string;
  id?: string;
  device?: string;
  url?: string;
  mode?: string;
  yes?: boolean;
  "dry-run"?: boolean;
};
export async function browserCommand(library: AppLibrary, req: Options, active: () => boolean): Promise<unknown> {
  const action = String(req.action ?? "status"),
    target = req.device ?? "local",
    id = req.id;
  const devices = browserDevices(),
    preview = req["dry-run"] === true;
  const read = ["status", "tabs", "downloads", "bookmarks", "history", "services"].includes(action);
  const remote = devices.find((d) => d.id === target);
  if (!active()) throw Error("Unlock your current fleet.");
  if (!read && !preview && !req.yes) throw Error("Review with --dry-run and confirm with --yes.");
  if (action === "status") {
    const client = browserClient();
    try {
      const desktops: string[] = [];
      const hosts = await client.discover(devices, (id, desktop) => { if (desktop) desktops.push(id); });
      if (nativeBrowser() && app.fleetNetworkId &&
          (await client.call("host", { action:"probe" }).catch(() => null))?.desktop) desktops.unshift("host");
      if (!active()) throw Error("Fleet changed.");
      return {
        device: deviceId(),
        native: nativeBrowser(),
        devices,
        hosts,
        desktops,
        hosted: "Fleet devices share tabs and sign-ins until the last hosted tab closes.",
        sync: syncEnabled(),
        preferred: preferred(),
      };
    } finally {
      client.close();
    }
  }
  if (action === "open") {
    if (!preview) app.openTask("browser");
    return { opened: !preview };
  }
  if (action === "default") {
    if (!req.device || !(target === "system" || remote?.computer || (nativeBrowser() && (target === "local" || (target === "host" && app.fleetNetworkId)))))
      throw Error("Choose a browser or fleet computer.");
    if (!preview) setPreferred(target);
    return { device: target, applied: !preview };
  }
  if (action === "sync") {
    if (!app.fleetNetworkId || !["on", "off"].includes(String(req.mode)))
      throw Error("Choose on or off in a fleet.");
    if (!preview) setSync(req.mode === "on");
    return { applied: !preview, mode: req.mode, shares: "Addresses of visited pages in the fleet" };
  }
  if (action === "bookmarks" || action === "history")
    return entries(library).filter((r) => r.kind === (action === "bookmarks" ? "bookmark" : "history"));
  if (action === "clear-history" || action === "forget") {
    const entry = entries(library).find((r) => r.id === id);
    if (action === "forget" && !entry) throw Error("Choose a saved entry.");
    if (!preview)
      await forget(
        library,
        action === "clear-history" ? "history" : entry!.kind,
        action === "forget" ? id : undefined
      );
    return { action, entry, applied: !preview };
  }
  const url = req.url ? clean(req.url) : undefined;
  if (req.url && /[?#]/.test(req.url)) throw Error("Use an address without parameters or fragments.");
  if (action === "bookmark" && url) {
    if (!preview) await saveEntry(library, "bookmark", url);
    return { url, applied: !preview };
  }
  if (action === "services" || action === "service") {
    const sites = catalog([])
      .filter((r) => r.kind === "Services" && r.mapping && r.live && siteIsWeb(r.mapping))
      .map((r) => ({ id: r.key, name: r.title, url: app.siteUrl(r.mapping!) }));
    if (action === "services") return sites;
    const service = sites.find((r) => r.id === id);
    if (!service) throw Error("Choose a connected web service.");
    return browserCommand(
      library,
      { action: "new", url: service.url, yes: req.yes, "dry-run": preview },
      active
    ) as Promise<unknown>;
  }
  if (!["local", "host"].includes(target) && !(remote?.online && remote.computer))
    throw Error("Choose an online computer from apps browser.");
  if (target === "host" && !app.fleetNetworkId) throw Error("Join a fleet to host tabs.");
  if (!nativeBrowser() && !remote) throw Error("Choose a computer for a live browser session.");
  const client = browserClient();
  try {
    if (action === "desktop") {
      if (!req.device || target === "local") throw Error("Select a Chrome desktop from apps browser --action status.");
      const available = await client.call(target, { action:"probe" });
      if (!active() || !available.desktop) throw Error("Chrome desktop is unavailable on that computer.");
      if (!preview) app.openTask("browser", undefined, target + ":desktop");
      return { device: target, opened: !preview, scope: "Your fleet can resume this Chrome window until you close the last tab." };
    }
    if (action === "stop") {
      if (req.device) throw Error("Stop hosting on this computer only.");
      if (!preview) await client.call("host", { action: "stop" });
      return {
        closed: !preview,
        scope: "All fleet tabs, sign-ins and unsaved downloads on this computer. Fleet devices can start a fresh session.",
      };
    }
    if (
      !["tabs", "downloads", "new", "resume", "close", "navigate", "reload", "back", "forward", "save"].includes(
        action
      )
    )
      throw Error("Unknown browser command.");
    if ((action === "new" || action === "navigate") && !url) throw Error("Supply --url.");
    const state = action === "new" ? {} : await client.call(target, { action: "list" });
    if (!active()) throw Error("Fleet changed.");
    const tabs = state.tabs ?? [],
      downloads = Array.isArray(state.downloads) ? state.downloads : [];
    if (action === "tabs") return tabs;
    if (action === "downloads") return downloads;
    const item = action === "save" ? downloads.find((d) => d.id === id && d.ready) : tabs.find((t) => t.id === id);
    if (!item && action !== "new") throw Error("Review the current tabs or downloads first.");
    if (preview) return { action, device: target, url, item, applied: false };
    if (action === "resume" && id) {
      launchTab(target, id);
      return { id, device: target, opened: true };
    }
    const reply = await client.call(target, { action, id, url });
    if (!active()) throw Error("Fleet changed.");
    if (action === "new" && reply.id) launchTab(target, reply.id);
    if (target === "local" && url) await remember(library, url, reply.id ?? id);
    if (action === "close" && target === "local") {
      const old = entries(library).find((r) => r.kind === "tab" && r.tab === id && r.device === deviceId());
      if (old) await forget(library, "tab", old.id);
    }
    return { action, id: reply.id ?? id, device: target, saved: reply.saved, applied: true };
  } finally {
    client.close();
  }
}
