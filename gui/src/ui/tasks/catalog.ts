import { deviceCategory, systemLabel } from "../../device-map";
import { app, canonicalNodeId, consoleVideoLayoutKey } from "../../store.svelte";
import { compareFleetDevices, fleetGroupForDevice, sharingConnectionGroup } from "../../fleet-groups";
import { inFleetOrder, type FleetIdentity } from "../../fleet-order";
import { mappedDrivePath } from "../../files-mapped-drives";
import { isMobile, isTauri, type LocalFileLocation } from "../../tauri";
import { displayName, humanBytes, isAppNode, MEDIA, siteIsWeb, type MeshNode, type SiteAdvert, type SiteMapping } from "../../types";
import { pages, shortcuts, type Page, type ShortcutTarget } from "../../task-navigation";
import type { Shortcut } from "../../quick-access";

export { pages, type Page };
export const actions = {
  map: "Map a drive", share: "Share a folder", host: "Host a service",
  use: "Use a service", help: "Get help", offer: "Help someone",
};
export type Action = keyof typeof actions;
const actionPage: Record<Action, Page> = {
  map: "files", share: "sharing", host: "sites", use: "sites", help: "support", offer: "support",
};
export const kinds = ["Computers", "Phones", "Browsers", "KVMs", "Folders", "Drives", "Services", "Shares", "Support", "Terminals", "Tasks", "Apps"] as const;
export type Kind = typeof kinds[number];

export type AppTile = {
  key: string;
  icon: string;
  title: string;
  detail?: string;
  run: () => void;
  badge?: number;
};

export type Item = {
  key: string;
  title: string;
  kind: Kind;
  detail: string;
  page: Page;
  filter: string;
  group?: FleetIdentity;
  parent?: string;
  subgroup?: Kind;
  node?: MeshNode;
  status?: string;
  live?: boolean;
  warning?: string;
  open?: () => void;
  drive?: typeof app.driveMappings[number];
  directory?: string;
  capacity?: { total: number; used: number; summary: string };
  folderId?: string;
  pin?: typeof app.browserDrivePins[number];
  site?: SiteAdvert;
  mapping?: SiteMapping;
  portId?: string;
  partner?: string;
  grant?: string;
  action?: Action;
  shortcut?: ShortcutTarget;
  icon?: string;
  userApp?: import("../../fleet-apps").Installation;
};

// Always pass the displayed selection, even if the user never touched the
// primary picker. A console can already be open on a different monitor.
export function displayChoice(node: MeshNode, source = app.lastDisplay(node.id)) {
  const inputs = app.consoleVideoInputs(node.id).filter(c => c.media === "display");
  const current = inputs.find(c => consoleVideoLayoutKey(c.id) === source) ?? inputs[0];
  const number = inputs.indexOf(current) + 1;
  const name = current?.id.endsWith(":screen") ? "Primary" : current?.label;
  return { inputs, current, number, name, source };
}

export function recentDescription(item: Item) {
  if (item.page !== "remote" || !item.node) return item.detail;
  const { current, number, name } = displayChoice(item.node);
  if (!current) return pages.remote + " · " + item.status;
  return [item.live ? "" : item.status, "Display " + number, name].filter(Boolean).join(" · ");
}

// Always pass the displayed selection, even if the user never touched the
// primary picker. A console can already be open on a different monitor.
export function connectDisplay(node: MeshNode, source?: string, viewOnly = false) {
  const access = app.consoleAccess(node);
  if (!node.online || !access.remote) return;
  const { current: selected } = displayChoice(node, source);
  app.openConsole(node.id, selected && consoleVideoLayoutKey(selected.id), viewOnly || !access.control);
}

export function matches(item: Item, query: string) {
  const text = [item.kind, item.title, item.detail, item.shortcut?.id.replaceAll("-", " "), item.group?.label, item.filter, item.status, item.node?.label,
    item.mapping && app.siteUrl(item.mapping)].join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every(word => text.includes(word));
}

// Custom folders open only in the Files browser, never in a shell. Neither a
// remote grant nor a service address can be constructed from a stored path.
export function folderShortcut(path: string): Item | undefined {
  if (!/^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(path) || path.includes("\0")) return;
  return {
    key: "directory:" + path, title: path.split(/[\\/]/).filter(Boolean).at(-1) || path,
    kind: "Folders", detail: path, page: "files", filter: "Local", directory: path,
  };
}

export function catalog(locations: LocalFileLocation[]): Item[] {
  const items: Item[] = [];
  const devices = app.catalog.nodes.filter(n => isAppNode(n) && !app.isCecOnlyNode(n)).sort(compareFleetDevices);
  const computers = devices.filter(n => !app.isMe(n.id) && !app.isKvm(n) && app.consoleAccess(n).remote);
  const hardware = [...app.hardwareKvms].sort(compareFleetDevices);
  const device = (node: MeshNode, parent?: Item): Item => {
    const kvm = app.isKvm(node);
    const kind = kvm ? "KVMs" : deviceCategory(node.summary?.os, node.summary?.product, node.label);
    const target = kvm && app.kvmTargetNode(node);
    return {
      key: "remote:" + canonicalNodeId(node.id), title: displayName(node), node, kind,
      page: "remote", filter: kind, subgroup: parent?.kind ?? kind, group: parent?.group ?? fleetGroupForDevice(node), parent: parent?.key,
      detail: kvm ? target ? "Attached to " + displayName(target) : "Hardware KVM" : systemLabel(node.summary?.os) || "Computer",
      status: node.online ? "Online" : "Offline", live: node.online,
    };
  };
  const remote: Item[] = [];
  const nested = new Set<string>();
  // Sort each fleet by form factor, keeping attached KVMs next to their host.
  const category = (n: MeshNode) => deviceCategory(n.summary?.os, n.summary?.product, n.label);
  computers.sort((a,b) => kinds.indexOf(category(a)) - kinds.indexOf(category(b)));
  for (const node of computers) {
    const parent = device(node);
    remote.push(parent);
    for (const kvm of hardware) {
      if (app.kvmTargetNode(kvm)?.id !== node.id) continue;
      // A cable can cross fleet boundaries. Preserve a known KVM fleet.
      const group = fleetGroupForDevice(kvm);
      if (group.key !== "unknown" && group.key !== parent.group?.key) continue;
      remote.push(device(kvm, parent));
      nested.add(kvm.id);
    }
  }
  for (const kvm of hardware) if (!nested.has(kvm.id)) remote.push(device(kvm));
  items.push(...inFleetOrder(remote));

  // A terminal-only grant does not require access to the remote desktop.
  const hosts: Item[] = [];
  for (const node of devices) {
    if (!app.consoleAccess(node).terminal) continue;
    const local = app.isMe(node.id);
    hosts.push({
      key: "terminal:" + canonicalNodeId(node.id), title: displayName(node), kind: "Terminals",
      page: "terminal", node, filter: local ? "Local shell" : "Authorized hosts",
      detail: local ? "Terminal on this device" : "Open or join a shell",
      group: local ? { key: "local", label: "This computer" } : fleetGroupForDevice(node),
      status: node.online ? "Online" : "Offline", live: node.online,
      open: node.online ? () => app.openTerminal(node.id) : undefined,
    });
  }
  items.push(...inFleetOrder(hosts));

  items.push({ key: "files", title: app.browserWorkspace && !app.inFleet ? "Browser files" : "Fleetfiles", kind: "Folders", page: "files", filter: "Folders",
    detail: app.browserWorkspace && !app.inFleet ? "Saved in this browser" : "Fleetfiles desktop" });
  for (const drive of app.driveMappings) {
    const incoming = drive.direction === "in";
    const mount = incoming && drive.status === "mounted" && mappedDrivePath(drive.mount);
    const offline = drive.status === "unavailable";
    items.push({
      key: "mount:" + drive.id, title: drive.drive, kind: "Drives", page: "files", filter: incoming ? "Mounted" : "Shared",
      detail: [drive.machine, drive.mount].filter(Boolean).join(" · "), drive,
      status: offline ? "Disconnected" : drive.status[0].toUpperCase() + drive.status.slice(1),
      live: drive.status === "mounted" || drive.status === "shared",
      warning: offline && app.offlineDriveAlerts.has(drive.id) ? "Disconnected from " + drive.machine : undefined,
      directory: mount || undefined,
    });
  }
  for (const place of locations) {
    const kind = place.kind === "volume" ? "Drives" : "Folders";
    // Volume IDs are enumeration indices. A newly attached drive can change
    // their order, so match the mount itself when resolving a saved shortcut.
    const key = place.kind === "volume" ? "volume:" + place.path : "local:" + place.id;
    const [total, free] = place.capacity ?? [0, 0];
    const capacity = total > 0 ? { total, used: Math.max(0, total-free), summary: `${humanBytes(free)} free of ${humanBytes(total)}` } : undefined;
    items.push({ key, title: place.label, kind, detail: place.path, capacity,
      page: "files", filter: "Local", directory: place.path });
  }
  for (const node of app.driveSources.sort(compareFleetDevices)) {
    const host = canonicalNodeId(node.id);
    if (app.filesAllowed(node)) items.push({
      key: "browse:" + host, title: displayName(node), kind: "Folders", page: "files",
      filter: "Available", detail: "Browse folders and drives", node, open: () => app.openFiles(node.id),
    });
    for (const folder of app.sharedFoldersFrom(node)) items.push({
      key: "folder:" + host + ":" + folder.id, title: folder.label, kind: "Folders", page: "files",
      filter: "Available", detail: displayName(node), node, folderId: folder.id,
      open: app.browserWorkspace ? () => app.openBrowserDrive(node.id, folder.id) : undefined,
    });
  }
  if (app.browserWorkspace) {
    for (const node of devices.filter(n => app.canManageBrowserSites(n))) {
      items.push({ key: "host-services:" + canonicalNodeId(node.id), node, title: displayName(node),
        page: "sites", kind: "Services", filter: "Fleet devices", detail: "Manage services on this device",
        live: node.online, status: node.online ? "Online" : "Offline" });
    }
  }
  const serviceKey = (id: string, site: string) => "service:" + canonicalNodeId(id) + ":" + site;
  const represented = new Set<string>();
  for (const { node, sites } of app.sitesByMachine) {
    for (const site of sites) {
      const key = serviceKey(node.id, site.id);
      represented.add(key);
      const mapping = app.siteMappingFor(node.id, site.id);
      const active = mapping && mapping.active !== false;
      items.push({
        key, node, site, mapping, title: site.label, kind: "Services", page: "sites", filter: mapping ? "Mapped" : "Available",
        detail: displayName(node) + " · " + site.port, live: active || (!mapping && node.online),
        status: active ? "Connected" : mapping ? "Waiting" : node.online ? "Available" : "Offline",
        open: mapping && active && siteIsWeb(mapping) ? () => app.openSite(mapping) : undefined,
      });
    }
  }
  for (const mapping of app.siteMappings) {
    const key = serviceKey(mapping.node, mapping.site);
    if (!mapping.remembered || represented.has(key)) continue;
    items.push({ key, title: mapping.label, kind: "Services", page: "sites", filter: "Mapped",
      detail: app.siteUrl(mapping), status: "Waiting", mapping });
  }
  const scanned = app.myListening !== null;
  for (const site of app.myExposedSites) items.push({
    key: "host:" + site.id, title: site.name, kind: "Services", page: "sites", filter: "Hosted",
    detail: "This computer · " + site.port, status: site.online ? "Hosted" : scanned ? "Offline" : "Checking", live: site.online,
    portId: site.id, warning: scanned && !site.online ? "Local service is no longer listening" : undefined,
    open: site.online ? () => app.openLocalSite(site) : undefined,
  });
  for (const port of app.myListening ?? []) {
    if (Object.hasOwn(app.exposedSites, port.id)) continue;
    items.push({ key: "host:" + port.id, title: app.defaultSiteName(port), kind: "Services", page: "sites",
      filter: "Local ports", detail: [port.process, port.port].filter(Boolean).join(" · "), portId: port.id });
  }
  const shares: Item[] = [];
  for (const { person, nodes, sharedByYou, sharedWithYou } of app.sharingRecords) {
    // The source sends the same outgoing set to each accepted recipient.
    // Keep one shortcut for it, and keep every device's own incoming items.
    const link = app.directConnection(nodes[0]?.id);
    const secondary = link && person.id.startsWith("direct:") && person.id !== "direct:" + link.remote.anchor;
    if (secondary && !sharedWithYou.length) continue;
    const group = sharingConnectionGroup(person);
    if (!sharedByYou.length && !sharedWithYou.length) shares.push({
      key: "connection:" + person.id, title: person.name, kind: "Shares", page: "sharing",
      filter: "Connections", group, detail: "No active grants", partner: person.id,
    });
    for (const [filter, grants] of [["By you", secondary ? [] : sharedByYou], ["With you", sharedWithYou]] as const) {
      for (const { grant } of grants) {
        const source = filter === "With you" && grant.capability?.split(":")[0];
        shares.push({
          key: JSON.stringify(["share", person.id, filter, grant.id]), title: grant.label || MEDIA[grant.media].label,
          kind: "Shares", page: "sharing", filter,
          group: source ? app.deviceFleets.get(canonicalNodeId(source)) ?? group : group,
          detail: person.name + " · " + MEDIA[grant.media].label, partner: person.id, grant: grant.id,
        });
      }
    }
  }
  items.push(...inFleetOrder(shares));
  for (const action of Object.keys(actions) as Action[]) {
    if (app.browserWorkspace && (action === "host" || action === "share" || action === "map" || action === "use")) continue;
    const help = actionPage[action] === "support";
    items.push({ key: action, title: actions[action], action, kind: help ? "Support" : "Tasks",
      page: help ? "support" : "home", filter: "", detail: pages[actionPage[action]] });
  }
  if (isTauri() && !isMobile()) items.push({ key: "toolbox", title: "Local Toolbox", kind: "Support",
    page: "support", filter: "", detail: "Check this computer", open: () => app.openToolbox() });
  if (app.browserWorkspace) items.push({ key: "feature:notifications", title: "Notifications",
    kind: "Tasks", page: "home", filter: "", icon: "bell", detail: "Chat alerts and notification senders",
    open: () => app.openSettings("notifications") });
  const browserDetails: Partial<Record<ShortcutTarget["id"], string>> = {
    "this-device": "Browser name, device ID and connections",
    sites: "Manage services on fleet devices",
    "mapped-drives": "Browse shared drives and folders",
    sharing: "Share files or review access",
    rooms: "Create a room or join a chat",
  };
  for (const shortcut of shortcuts) {
    if (shortcut.id === "always-on" && (isMobile() || app.browserWorkspace)) continue;
    items.push({ key: "feature:" + shortcut.id, title: shortcut.title, shortcut,
      kind: "Tasks", page: "home", filter: "",
      detail: app.browserWorkspace ? browserDetails[shortcut.id] ?? shortcut.detail : shortcut.detail,
      icon: "settings" in shortcut ? "settings" : shortcut.task === "drives" ? "Drives" : shortcut.task });
  }
  return items;
}

// Fill starter slots from actual resources. Suggestions are never written over
// a saved configuration, even when a pinned device disappears or loses access.
export function suggestions(items: Item[]): Shortcut[] {
  const order = ["Computers", "Folders", "Services", "Computers", "Drives", "KVMs"];
  const defaults = app.browserWorkspace
    ? ["feature:remote-control", "files", "feature:sites", "offer", "feature:terminal", "help"]
    : ["map", "share", "use", "offer", "host", "help"];
  const result: Shortcut[] = [];
  for (const [i, kind] of order.entries()) {
    const available = items.filter(item => !result.some(pin => pin.key === item.key));
    const pick = available.find(item => item.kind === kind && item.live && item.node?.relationship.kind === "mine")
      ?? available.find(item => item.kind === kind && item.live)
      ?? available.find(item => item.kind === kind && item.filter !== "Local ports")
      ?? available.find(item => item.key === defaults[i]);
    if (pick) result.push({ key: pick.key, title: pick.title });
  }
  return result;
}
