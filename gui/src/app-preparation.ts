import { isMobile } from "./tauri";
import { app, canonicalNodeId } from "./store.svelte";
import { resolveAppService, serviceEndpoint } from "./app-host";
import { drivePermission, servicePermission, type Permission } from "./app-permissions";
import {
  companionState,
  offersBrowser,
  setupNeedsRefs,
  type Binding,
  type FolderRef,
  type Installation,
} from "./fleet-apps";
import { folderFor, sharedFolders } from "./app-folders";
import type { Item } from "./ui/tasks/catalog";

type Access = (p: Permission) => boolean;
export type Step = {
  name: string;
  optional: boolean;
  status: string;
  ready: boolean;
  detail?: string;
  action?: "map" | "mount" | "install";
  index?: number;
};
const serviceRecord = (record: Installation, binding: Binding): Installation => ({
  ...record,
  binding,
  app: { ...record.app, view: "service" },
});

function driveFor(ref: FolderRef) {
  // Persistent drive relationships display a synthetic drive-map capability.
  // Match the active folder route behind it, never a friendly label or letter.
  const routes = new Set(
    app.catalog.routes
      .filter((route) => {
        const marker = route.from.indexOf(":folder:");
        return (
          route.media === "storage" &&
          marker > 0 &&
          canonicalNodeId(route.from.slice(0, marker)) === ref.host &&
          route.from.slice(marker + 8) === ref.id
        );
      })
      .map((route) => route.id)
  );
  return app.driveMappings.find(
    (d) =>
      d.direction === "in" && app.isMe(d.target) && canonicalNodeId(d.host) === ref.host && routes.has(d.route.id)
  );
}

// Preserve slot order. Optional endpoints disappear as soon as access or the mapping does.
export function additionalServices(record: Installation, resources: Item[], allowed: Access) {
  return record.attachments?.services.map((binding, i) => {
    if (!allowed(servicePermission(i))) return null;
    const row = serviceRecord(record, binding);
    if (!resolveAppService(row, resources)?.live) return null;
    const endpoint = serviceEndpoint(row, resources);
    return endpoint ? { port: endpoint.port, scheme: endpoint.scheme } : null;
  });
}

export function preparation(
  record: Installation,
  resources: Item[],
  installed: Installation[],
  allowed: Access
): Step[] {
  const setup = record.app.setup;
  if (!setup) return [];
  const steps: Step[] = [];
  function service(binding: Binding, permission: Permission, name: string, optional: boolean, index?: number) {
    const row = serviceRecord(record, binding);
    const target = resolveAppService(row, resources);
    const endpoint = serviceEndpoint(row, resources);
    const page =
      index === undefined &&
      offersBrowser(record) &&
      !record.app.client?.external &&
      app.browserWorkspace &&
      app.webSites &&
      target?.site?.scheme === "http";
    const reachable = target?.live && (endpoint || page);
    const status = !allowed(permission)
      ? "Access off"
      : !target
        ? "Waiting for share"
        : !target.live
          ? "Offline"
          : reachable
            ? "Connected"
            : app.browserWorkspace
              ? "Needs desktop"
              : "Map service";
    steps.push({
      name: name || target?.title || "Primary service",
      optional,
      status,
      ready: status === "Connected",
      detail: status === "Connected" ? endpoint?.address : app.machineByAnyId(binding.host)?.label,
      ...(status === "Map service" ? { action: "map", index } : {}),
    });
  }
  if (record.binding) service(record.binding, "service.use", "", false);
  else if (record.app.client?.server || record.app.view === "service")
    steps.push({ name: "Primary service", status: "Choose in Manage apps", ready: false, optional: false });
  if (!record.attachments && setupNeedsRefs(record.app))
    steps.push({ name: "Launch connections", status: "Choose in Manage apps", ready: false, optional: false });
  record.attachments?.services.forEach((ref, i) => {
    const slot = setup.services[i];
    service(ref, servicePermission(i), slot.name, slot.optional, i);
  });
  record.attachments?.drives.forEach((ref, i) => {
    const slot = setup.drives[i],
      source = folderFor(ref);
    const local =
      app.isMe(ref.host) && sharedFolders().some((d) => d.ref.host === ref.host && d.ref.id === ref.id);
    const drive = source && driveFor(ref);
    const status = !allowed(drivePermission(i))
      ? "Access off"
      : local
        ? "Local folder"
        : !source
          ? "Waiting for share"
          : !source.node.online
            ? "Offline"
            : app.browserWorkspace || isMobile()
              ? "Needs desktop"
              : drive?.status === "mounted"
                ? "Mounted"
                : drive?.status === "connecting"
                  ? "Connecting"
                  : "Map drive";
    steps.push({
      ...slot,
      status,
      ready: status === "Mounted" || status === "Local folder",
      detail: status === "Mounted" ? drive?.mount : source?.node.label,
      ...(status === "Map drive" ? { action: "mount", index: i } : {}),
    });
  });
  setup.apps.forEach((c, index) => {
    const state = companionState(installed, c.app);
    steps.push({
      name: c.app.name,
      optional: c.optional,
      ready: state === "installed",
      index,
      status: state === "installed" ? "Installed" : state === "missing" ? "Not installed" : "Different version",
      ...(state === "missing" ? { action: "install" } : {}),
    });
  });
  return steps;
}
export const prepared = (steps: Step[]) => steps.every((s) => s.ready || s.optional);

// User-initiated only. Re-read each capability immediately before using it,
// including after another host has replied or the app was replaced.
export async function prepareConnections(
  record: Installation,
  resources: () => Item[],
  allowed: Access,
  current: () => boolean,
  mapServices: boolean,
  mountDrives = true
) {
  if (app.browserWorkspace) return;
  const jobs: Array<() => Promise<void>> = [];
  function map(binding: Binding, p: Permission) {
    jobs.push(async () => {
      if (!current() || !allowed(p)) return;
      const item = resolveAppService(serviceRecord(record, binding), resources());
      if (item?.live && item.node && item.site && !item.mapping)
        await app.mapSite(item.node.id, item.site, false, true, false);
    });
  }
  if (mapServices && record.binding) map(record.binding, "service.use");
  if (mapServices) record.attachments?.services.forEach((ref, i) => map(ref, servicePermission(i)));
  if (mountDrives && !isMobile())
    record.attachments?.drives.forEach((ref, i) =>
      jobs.push(async () => {
        if (!current() || !allowed(drivePermission(i)) || app.isMe(ref.host)) return;
        const source = folderFor(ref);
        if (!source?.node.online || ["mounted", "connecting"].includes(driveFor(ref)?.status ?? "")) return;
        await app.mountSharedFolderFrom(source.node.id, source.folder);
      })
    );
  for (const job of jobs) {
    try {
      await job();
    } catch {
      app.toast("warn", "A connection failed. Retry from the app.");
    }
  }
}
