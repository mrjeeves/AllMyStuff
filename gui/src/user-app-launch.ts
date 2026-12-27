import { additionalServices, preparation, prepareConnections, prepared } from "./app-preparation";
import { app } from "./store.svelte";
import { isTauri, localClient, openExternal } from "./tauri";
import { openWebsite } from "./fleet-browser";
import { appOptions } from "./app-options.svelte";
import { setupScope } from "./app-setup";
import { deviceLock } from "./device-lock.svelte";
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
export const mapKey = (record: Installation) => setupScope(record, app.localId, app.fleetNetworkId);
export const programKey = (record: Installation) =>
  appOptions.programKey(record, app.localId, app.fleetNetworkId);

export function webAddress(record: Installation, resources: Item[], link?: string) {
  if (!offersBrowser(record)) return;
  const path = link ? readLink(link, record.app)?.path : undefined;
  if (link && !path) return;
  const endpoint = record.app.client?.server ? serviceEndpoint(record, resources) : undefined;
  const address =
    record.app.client?.url ?? (endpoint && endpoint.scheme !== "tcp" ? endpoint.address : undefined);
  return address && path ? address + "#" + path : address;
}

// Only explicit launches enter here. A refresh, setup change or restored
// workspace must never open a new tab or map a port on its own.
export async function launchUserApp(
  library: AppLibrary,
  record: Installation,
  resources: () => Item[],
  link?: string,
  command?: { current: () => boolean; connect: boolean }
) {
  const def = record.app;
  const key = programKey(record), scope = mapKey(record);
  const current = () =>
    (!command || command.current()) && !deviceLock.locked &&
    library.ready && library.installed.includes(record) &&
    key === programKey(record) && scope === mapKey(record);
  if (!current() || (link && !readLink(link, def))) {
    if (command) throw Error("The app or link changed. Inspect it again.");
    app.toast("warn", "The app or link changed. Reopen it from Apps.");
    return;
  }
  if (clientRestriction(record)) {
    app.showTask({ page: "userApp", selected: def.id, filter: link });
    return;
  }
  const map = !!record.instance && (command?.connect || appOptions.get(mapKey(record), "map", false));
  const mount =
    !!record.instance && !!record.attachments?.drives.length && (command?.connect || appOptions.get(mapKey(record), "mount", false));
  if (map || mount) {
    await prepareConnections(record, resources, current, map, mount);
    if (!current()) {
      if (command) throw Error("The app changed while connecting. Inspect it again.");
      app.toast("warn", "The app changed while connecting. Reopen it from Apps.");
      return;
    }
  }
  const ready =
    !def.setup ||
    (def.setup.launch === "client" && prepared(preparation(record, resources(), library.installed)));
  const oneClick = !!record.instance && appOptions.get(mapKey(record),"launch",false);
  if ((command || (oneClick && ready)) && prefersNative(record) && (def.setup?.launch ?? "client") === "client") {
    if (!ready) throw Error("Required connections are unavailable. Inspect the app before launching.");
    const program = await localClient({ subject: key, action: "read" });
    if (!program && command) throw Error("Choose a trusted installed program once in AMS on this computer.");
    const endpoint = def.client?.server ? serviceEndpoint(record, resources()) : undefined;
    if (!current()) throw Error("The app changed while opening it.");
    if (program && (!def.client?.server || endpoint) &&
        prepared(preparation(record, resources(), library.installed))) {
      await localClient({
        subject: key, action: "launch", expected: program.digest, port: endpoint?.port, scheme: endpoint?.scheme,
        services: additionalServices(record, resources()), route: link ? readLink(link, def)?.path : undefined,
      });
      return "program";
    }
    if (command)
      throw Error("Check the current program, device setup and connections.");
  }
  if (ready && !prefersNative(record) && externalBrowser(record)) {
    const address = webAddress(record, resources(), link);
    if (address) {
      try {
        if (library.webSources.has(def.id) && !link) {
          await openWebsite(library,address,record.instance);
        } else await openExternal(address);
        if(current()) void library.rememberBrowser(record,app.localId).catch(()=>app.toast("warn","Couldn’t save the last browser device."));
        return "browser";
      } catch {
        if (command) throw Error("Could not open the browser.");
        app.toast("warn", "Couldn’t open the browser. Try again from the app.");
      }
    }
  }
  app.openTask(
    "userApp", link, def.id,
    appOptions.get(appKey(def.id), "inline", def.desktop === "main-if-open")
  );
  if(current()) void library.rememberBrowser(record,app.localId).catch(()=>app.toast("warn","Couldn’t save the last browser device."));
  return "app";
}
