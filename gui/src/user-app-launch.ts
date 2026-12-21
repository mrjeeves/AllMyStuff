import { preparation, prepareConnections, prepared } from "./app-preparation";
import { app } from "./store.svelte";
import { isTauri, openExternal } from "./tauri";
import { appOptions } from "./app-options.svelte";
import { permissions } from "./app-permissions.svelte";
import { decision, subject, type Permission } from "./app-permissions";
import { serviceEndpoint } from "./app-host";
import { appKey, offersBrowser, offersBinary, readLink, type Installation } from "./fleet-apps";
import { canChooseProgram, clientRestriction } from "./app-readiness";
import type { AppLibrary } from "./app-library.svelte";
import type { Item } from "./ui/tasks/catalog";

// Native Linux and Android cannot attribute iframe IPC to the subframe.
// Default unknown native platforms to the system browser as well.
export function canEmbedWebApp() {
  return (
    !isTauri() || (typeof navigator !== "undefined" && /^(Win|Mac|iPhone|iPad|iPod)/.test(navigator.platform))
  );
}

export function prefersNative(record: Installation) {
  return (
    offersBinary(record) &&
    (!offersBrowser(record) ||
      (canChooseProgram && appOptions.get(appKey(record.app.id), "native", record.app.client?.kind === "binary")))
  );
}

export function externalBrowser(record: Installation) {
  return !canEmbedWebApp() || appOptions.get(appKey(record.app.id), "external", !!record.app.client?.external);
}

// Never apply a previous installation's mapping choice to a different host.
export const mapKey = (record: Installation) =>
  JSON.stringify([
    app.localId,
    app.fleetNetworkId,
    appKey(record.app.id),
    record.instance,
    record.binding,
    ...(record.attachments ? [record.attachments] : []),
  ]);

export function webAddress(record: Installation, resources: Item[], permitted: boolean, link?: string) {
  if (!offersBrowser(record)) return;
  const path = link ? readLink(link, record.app)?.path : undefined;
  if (link && !path) return;
  const endpoint = permitted && record.app.client?.server ? serviceEndpoint(record, resources) : undefined;
  const address =
    record.app.client?.url ?? (endpoint && endpoint.scheme !== "tcp" ? endpoint.address : undefined);
  return address && path ? address + "#" + path : address;
}

// Only user gestures enter here. A refresh, permission change or restored
// workspace must never open a new tab or map a port on its own.
export async function launchUserApp(
  library: AppLibrary,
  record: Installation,
  resources: () => Item[],
  link?: string,
  session?: Partial<Record<Permission, boolean>>
) {
  const def = record.app;
  const key = subject(record, app.localId, app.fleetNetworkId);
  const revision = permissions.revision;
  const current = () =>
    library.ready &&
    library.installed.includes(record) &&
    revision === permissions.revision &&
    key === subject(record, app.localId, app.fleetNetworkId);
  const allowed = (p: Permission = "service.use") => {
    const state = decision(permissions.preferences, record, key, p);
    return state === "allow" || (state === "ask" && session?.[p] === true);
  };
  if (!current() || (link && !readLink(link, def))) {
    app.toast("warn", "The app or link changed. Reopen it from Apps.");
    return;
  }
  if (clientRestriction(record)) {
    app.showTask({ page: "userApp", selected: def.id, filter: link });
    return;
  }
  const map = !!record.instance && appOptions.get(mapKey(record), "map", false);
  const mount =
    !!record.instance && !!record.attachments?.drives.length && appOptions.get(mapKey(record), "mount", false);
  if (map || mount) {
    await prepareConnections(record, resources, allowed, current, map, mount);
    if (!current()) {
      app.toast("warn", "The app changed while connecting. Reopen it from Apps.");
      return;
    }
  }
  const ready =
    !def.setup ||
    (def.setup.launch === "client" && prepared(preparation(record, resources(), library.installed, allowed)));
  if (ready && !prefersNative(record) && externalBrowser(record)) {
    const address = webAddress(record, resources(), allowed(), link);
    if (address) {
      try {
        await openExternal(address);
        return;
      } catch {
        app.toast("warn", "Couldn’t open the browser. Try again from the app.");
      }
    }
  }
  if (session) {
    await permissions.openFirstSession(key, session, () =>
      app.showTask({ page: "userApp", selected: def.id, filter: link })
    );
  } else {
    app.openTask(
      "userApp",
      link,
      def.id,
      appOptions.get(appKey(def.id), "inline", def.desktop === "main-if-open")
    );
  }
}
