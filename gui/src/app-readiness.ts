import { preparation } from "./app-preparation";
import { app } from "./store.svelte";
import { isMobile, isTauri } from "./tauri";
import { acceptsServicePage, offersBinary, offersBrowser, usesServer, type Installation } from "./fleet-apps";
import { requiredAccess, type Permission } from "./app-permissions";
import { resolveAppService, serviceEndpoint } from "./app-host";
import { folderFor, sharedFolders } from "./app-folders";
import type { Item } from "./ui/tasks/catalog";

export const canChooseProgram = isTauri() && !isMobile();

// Hard client constraints travel with the invitation. Recheck them at
// launch as well as at install, including direct links to an existing app.
export function clientRestriction(record: Installation) {
  const client = record.app.client;
  if (client?.desktopOnly && isMobile()) return "The author requires a computer for this app.";
  if (client?.liveService && app.browserWorkspace)
    return "This web app needs a live connection to its fleet service. Open it in desktop AMS.";
  return undefined;
}

export function serviceReadiness(record: Installation, resources: Item[], mapping = false) {
  const binding = record.binding;
  if (!binding) return "Choose a server in App settings";
  const host = app.machineByAnyId(binding.host);
  if (!host && !app.isMe(binding.host)) return "Waiting for the host or a service share";
  if (host && !app.isMe(host.id) && !host.online) return "Server host offline";
  const service = resolveAppService(record, resources);
  if (!service)
    return app.isMyDevice(binding.host)
      ? "Check the host in Services"
      : "Waiting for service access from the host";
  if (!service.live) return service.mapping ? "Waiting for service connection" : "Service offline";
  if (!record.app.client) return;
  if (mapping)
    return service.site?.scheme === "http" || service.site?.scheme === "https" || offersBinary(record)
      ? undefined
      : "Choose an HTTP or HTTPS service";
  if (app.browserWorkspace) {
    if (acceptsServicePage(record.app.client) && service.site?.scheme === "http" && app.webSites) return;
    return "Open in desktop AMS to map this service";
  }
  const endpoint = serviceEndpoint(record, resources);
  if (!endpoint) return "Map the service to connect";
  if (endpoint.scheme === "tcp" && !offersBinary(record)) return "Choose an HTTP or HTTPS service";
  return undefined;
}

export function appReadiness(
  record: Installation,
  resources: Item[],
  allowed: (permission: Permission) => boolean,
  mapping = false,
  installed?: Installation[]
) {
  const blocker = clientRestriction(record);
  if (blocker) return [blocker];
  const issues: string[] = [];
  const required = requiredAccess(record, !!app.fleetNetworkId);
  if (required && !allowed(required))
    issues.push(required === "fleet.mesh" ? "Fleet mesh access off" : "Room connections off");
  if (
    offersBinary(record) &&
    !offersBrowser(record) &&
    !["manual", "link"].includes(record.app.setup?.launch ?? "")
  ) {
    if (!canChooseProgram) issues.push("Use desktop AMS to run " + record.app.client!.program);
    else if (!allowed("binary.launch")) issues.push("Local program access off");
    else if (!record.instance) issues.push("Choose a program after installing");
  }
  if (usesServer(record.app) && (record.binding || !record.app.setup || !installed)) {
    const problem = serviceReadiness(record, resources, mapping);
    if (problem) issues.push(problem);
    if (record.binding && !allowed("service.use")) issues.push("Service access off on this device");
  }
  const ref = record.folder;
  if (ref) {
    const folder = folderFor(ref);
    if (!allowed("folder.use")) issues.push("Folder access off on this device");
    else if (folder && !folder.node.online) issues.push("Folder host offline");
    else if (!folder && !sharedFolders().some((f) => f.ref.host === ref.host && f.ref.id === ref.id))
      issues.push("Waiting for folder access from the host");
  }
  if (record.app.setup && installed) {
    for (const step of preparation(record, resources, installed, allowed)) {
      if (!step.ready && !step.optional && (!step.action || (step.action === "install" && !!record.instance)))
        issues.push(step.name + " · " + step.status);
    }
  }
  return [...new Set(issues)];
}
