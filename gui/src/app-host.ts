// Only bundled AMS modules run here. Project the current definition into a
// fixed view-specific interface, without passing the store, a node, a grant,
// a path, a generic invoke function or a URL opener to the renderer.
import { appOptions } from "./app-options.svelte";
import { app, canonicalNodeId } from "./store.svelte";
import type { AppLibrary, Entry } from "./app-library.svelte";
import type { Item } from "./ui/tasks/catalog";
import type { Permission } from "./app-permissions";
import { usesServer, type Installation } from "./fleet-apps";
import { connectRoom, type Action, type RoomState } from "./app-room";

export function appServers(resources: Item[]) {
  return resources.filter(
    (r) => r.page === "sites" && (r.filter === "Hosted" || (r.site && r.node && app.isMyDevice(r.node.id)))
  );
}
export function serviceBinding(item: Item) {
  if (item.portId) return { host: canonicalNodeId(app.localId), site: item.portId };
  if (item.node && item.site) return { host: canonicalNodeId(item.node.id), site: item.site.id };
  return undefined;
}

export function resolveAppService(record: Installation, resources: Item[]) {
  const bound = record.binding;
  if (!usesServer(record.app) || !bound) return;
  return resources.find((item) => {
    if (item.page !== "sites") return false;
    if (app.isMe(bound.host)) return item.filter === "Hosted" && item.portId === bound.site;
    const { node, site, mapping } = item;
    if (
      !node ||
      !site ||
      canonicalNodeId(node.id) !== bound.host ||
      site.id !== bound.site ||
      "tcp:" + site.port !== bound.site ||
      !app.siteAllowed(node, site)
    )
      return false;
    return (
      !mapping ||
      (canonicalNodeId(mapping.node) === bound.host && mapping.site === bound.site && mapping.port === site.port)
    );
  });
}

export function serviceEndpoint(record: Installation, resources: Item[]) {
  const service = resolveAppService(record, resources);
  if (!service?.live) return;
  const local =
    service.portId &&
    app.myExposedSites.find((s) => s.id === service.portId && s.online && "tcp:" + s.port === service.portId);
  const port = local ? local.port : service.mapping?.localPort;
  const scheme = local ? local.scheme : service.mapping?.scheme;
  if (!port || !Number.isInteger(port) || port < 1 || port > 65535) return;
  const protocol = scheme === "https" || scheme === "http" ? scheme : "tcp";
  return { port, scheme: protocol, address: protocol + "://127.0.0.1:" + port };
}

function draftStore(key: string, check: () => void) {
  return {
    read() {
      check();
      try {
        return localStorage.getItem(key) ?? "";
      } catch {
        return "";
      }
    },
    write(value: string) {
      check();
      if (typeof value !== "string" || value.length > 65536) throw Error("Draft limit reached.");
      localStorage.setItem(key, value);
    },
    async copy() {
      check();
      await navigator.clipboard.writeText(this.read());
      app.toast("ok", "Draft copied");
    },
  };
}

export function appSurface(
  library: AppLibrary,
  record: Installation,
  resources: () => Item[],
  permitted: (p: Permission) => boolean
) {
  const def = record.app;
  const fleet = app.fleetNetworkId,
    local = app.localId;
  function check() {
    if (
      fleet !== app.fleetNetworkId ||
      local !== app.localId ||
      !library.ready ||
      !library.installed.includes(record)
    )
      throw Error("This app changed. Open it again.");
  }

  if (def.view === "checklist")
    return {
      kind: "checklist" as const,
      rows:
        !fleet || permitted("fleet.mesh")
          ? (library.lists.get(def.id) ?? []).filter(
              (row) => !row.done || appOptions.get("app:" + def.id, "completed")
            )
          : [],
      edit(id: string, value: Omit<Entry, "id"> | null) {
        check();
        if (fleet && !permitted("fleet.mesh")) throw Error("Fleet mesh access is blocked.");
        if (
          !/^[a-f0-9-]{36}$/.test(id) ||
          (value !== null &&
            (typeof value.text !== "string" ||
              !value.text.trim() ||
              value.text.length > 240 ||
              typeof value.done !== "boolean"))
        )
          throw Error("Invalid checklist entry.");
        return library.edit(def.id, id, value && { text: value.text, done: value.done });
      },
    };
  if (def.page) return {
    kind: "page" as const,
    start(action: Action, code: string, changed: (state: RoomState) => void, received: (peer:string, value:unknown)=>void) {
      check();
      if (!def.page?.multiplayer || !["join","host","match"].includes(action) ||
          (action==="join" && !/^\d{9}$/.test(code))) throw Error("Invalid app room.");
      return connectRoom(record, action, code, changed, received);
    },
  };
  if (def.view === "room")
    return {
      kind: "room" as const,
      start(action: Action, code: string, changed: (state: RoomState) => void) {
        check();
        if (!permitted("room.connect")) throw Error("Public connections are blocked.");
        if (!["join", "match", "host"].includes(action) || (action === "join" && !/^\d{9}$/.test(code))) {
          throw Error("Invalid room request.");
        }
        return connectRoom(record, action, code, changed);
      },
    };

  const service = resolveAppService(record, resources());
  const draft =
    def.client || record.source === "hosted"
      ? undefined
      : draftStore(
          "ams.app.draft.v1:" + JSON.stringify([local, fleet, def.id, def.publisher, record.binding]),
          check
        );
  const mode = service?.open
    ? "Open service ↗"
    : service?.mapping
      ? "Copy address"
      : app.browserWorkspace
        ? service?.site?.scheme === "http"
          ? "Check HTTP service"
          : undefined
        : service?.site
          ? "Map service"
          : undefined;
  return {
    kind: "service" as const,
    draft,
    available: !!service,
    service: service &&
      permitted("service.use") && {
        title: service.title,
        detail: service.detail,
        status: service.status,
        action: service.live ? mode : undefined,
        async use(signal: AbortSignal) {
          check();
          if (!permitted("service.use")) throw Error("Service use is blocked.");
          const current = resolveAppService(record, resources());
          // Recheck identity and grant at the click. Never silently change
          // actions if the service was remapped while the view was open.
          if (!mode || !current?.live || current !== service)
            throw Error("Service access changed. Review it again.");
          if (current.open) {
            current.open();
            return "";
          }
          if (current.mapping) {
            await app.copySite(current.mapping);
            return "";
          }
          if (!current.node || !current.site) throw Error("Service unavailable.");
          if (app.browserWorkspace) {
            if (!app.webSites || current.site.scheme !== "http") throw Error("HTTP preview unavailable.");
            const result = await app.webSites.read(
              canonicalNodeId(current.node.id),
              current.site,
              "home",
              signal
            );
            check();
            if (!permitted("service.use") || !resolveAppService(record, resources()))
              throw Error("Access ended.");
            return result.status + " · " + result.preview;
          }
          await app.mapSite(current.node.id, current.site, false, true, false);
          return "";
        },
      },
  };
}
export type AppSurface = ReturnType<typeof appSurface>;
