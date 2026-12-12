import { app, canonicalNodeId, consoleVideoLayoutKey } from "../../store.svelte";
import { compareFleetDevices, fleetGroupForDevice, sharingConnectionGroup } from "../../fleet-groups";
import { inFleetOrder, type FleetIdentity } from "../../fleet-order";
import { mappedDrivePath } from "../../files-mapped-drives";
import { isMobile, isTauri, type LocalFileLocation } from "../../tauri";
import { displayName, humanBytes, isAppNode, MEDIA, siteIsWeb, type MeshNode, type SiteAdvert, type SiteMapping } from "../../types";
import { workspaceFeatures } from "../../workspace-features";
import { featureGraph } from "../../workspace-feature-graph";
import type { Shortcut } from "../../quick-access";

export const pages = {
  home: "Overview", remote: "Remote control", files: "Files & drives",
  sites: "Services", sharing: "Sharing", support: "Support", terminal: "Terminal", performance: "Performance",
};
export type Page = keyof typeof pages;
export const actions = {
  map: "Map a drive", share: "Share a folder", host: "Host a service",
  use: "Use a service", help: "Get help", offer: "Help someone",
};
export type Action = keyof typeof actions;
const actionPage: Record<Action, Page> = {
  map: "files", share: "sharing", host: "sites", use: "sites", help: "support", offer: "support",
};
export const kinds = ["Computers", "KVMs", "Folders", "Drives", "Services", "Shares", "Support", "Terminals", "Tasks"] as const;
export type Kind = typeof kinds[number];

export type Item = {
  key: string;
  title: string;
  kind: Kind;
  detail: string;
  page: Page;
  filter: string;
  group?: FleetIdentity;
  parent?: string;
  node?: MeshNode;
  status?: string;
  live?: boolean;
  warning?: string;
  open?: () => void;
  drive?: typeof app.driveMappings[number];
  directory?: string;
  capacity?: { total: number; used: number; summary: string };
  folderId?: string;
  site?: SiteAdvert;
  mapping?: SiteMapping;
  portId?: string;
  partner?: string;
  grant?: string;
  action?: Action;
};

// Always pass the displayed selection, even if the user never touched the
// primary picker. A console can already be open on a different monitor.
export function connectDisplay(node: MeshNode, source?: string, viewOnly = false) {
  const access = app.consoleAccess(node);
  if (!node.online || !access.remote) return;
  const screens = app.consoleVideoInputs(node.id).filter(c => c.media === "display");
  const selected = screens.find(c => consoleVideoLayoutKey(c.id) === source) ?? screens[0];
  app.openConsole(node.id, selected && consoleVideoLayoutKey(selected.id), viewOnly || !access.control);
}

export function matches(item: Item, query: string) {
  const text = [item.kind, item.title, item.detail, item.group?.label, item.filter, item.status, item.node?.label,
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
  const devices = app.catalog.nodes.filter(n => isAppNode(n) && !app.isCecOnlyNode(n) && !app.isMe(n.id))
    .sort(compareFleetDevices);
  const computers = devices.filter(n => !app.isKvm(n) && app.consoleAccess(n).remote);
  const hardware = [...app.hardwareKvms].sort(compareFleetDevices);
  const device = (node: MeshNode, parent?: Item): Item => {
    const kvm = app.isKvm(node);
    const kind = kvm ? "KVMs" : "Computers";
    const target = kvm && app.kvmTargetNode(node);
    return {
      key: "remote:" + canonicalNodeId(node.id), title: displayName(node), node, kind,
      page: "remote", filter: kind, group: parent?.group ?? fleetGroupForDevice(node), parent: parent?.key,
      detail: kvm ? target ? "Attached to " + displayName(target) : "Hardware KVM" : node.summary?.os || "Computer",
      status: node.online ? "Online" : "Offline", live: node.online,
    };
  };
  const remote: Item[] = [];
  const nested = new Set<string>();
  for (const node of computers) {
    const parent = device(node);
    remote.push(parent);
    for (const kvm of hardware) {
      if (app.kvmTargetNode(kvm)?.id !== node.id) continue;
      remote.push(device(kvm, parent));
      nested.add(kvm.id);
    }
  }
  for (const kvm of hardware) if (!nested.has(kvm.id)) remote.push(device(kvm));
  items.push(...inFleetOrder(remote));

  // Use the same authorized, fleet-sorted hosts as Features, including
  // terminal-only grants that don't appear in Remote control.
  for (const branch of featureGraph("terminal")?.branches ?? []) {
    const hosts = branch.nodes.map((host): Item => ({
      key: "terminal:" + canonicalNodeId(host.id), title: host.name, kind: "Terminals",
      page: "terminal", node: host.device, filter: branch.name, detail: host.detail,
      group: branch.id === "local" ? { key: "local", label: "This computer" } : fleetGroupForDevice(host.device),
      status: host.state, live: host.live, open: host.open,
    }));
    items.push(...inFleetOrder(hosts));
  }

  items.push({ key: "files", title: "Fleetfiles", kind: "Folders", page: "files", filter: "Folders",
    detail: "Fleetfiles desktop" });
  for (const drive of app.driveMappings) {
    const incoming = drive.direction === "in";
    const mount = incoming && drive.status === "mounted" && mappedDrivePath(drive.mount);
    const offline = drive.status === "unavailable";
    items.push({
      key: "mount:" + drive.id, title: drive.drive, kind: "Drives", page: "files", filter: incoming ? "Mounted" : "Shared",
      detail: [drive.machine, drive.mount].filter(Boolean).join(" · "), drive,
      status: offline ? "Disconnected" : drive.status[0].toUpperCase() + drive.status.slice(1),
      live: drive.status === "mounted" || drive.status === "shared",
      warning: offline ? "Check the connection to " + drive.machine : undefined,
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
    });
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
        warning: mapping && !active ? "Waiting for " + displayName(node) : undefined,
      });
    }
  }
  for (const mapping of app.siteMappings) {
    const key = serviceKey(mapping.node, mapping.site);
    if (!mapping.remembered || represented.has(key)) continue;
    items.push({ key, title: mapping.label, kind: "Services", page: "sites", filter: "Mapped",
      detail: app.siteUrl(mapping), status: "Waiting", warning: "Waiting for the host", mapping });
  }
  for (const site of app.myExposedSites) items.push({
    key: "host:" + site.id, title: site.name, kind: "Services", page: "sites", filter: "Hosted",
    detail: "This computer · " + site.port, status: site.online ? "Hosted" : "Offline", live: site.online,
    portId: site.id, warning: site.online ? undefined : "Local service is no longer listening",
    open: site.online ? () => app.openLocalSite(site) : undefined,
  });
  for (const port of app.myListening) {
    if (Object.hasOwn(app.exposedSites, port.id)) continue;
    items.push({ key: "host:" + port.id, title: app.defaultSiteName(port), kind: "Services", page: "sites",
      filter: "Local ports", detail: [port.process, port.port].filter(Boolean).join(" · "), portId: port.id });
  }
  const shares: Item[] = [];
  for (const { person, sharedByYou, sharedWithYou } of app.sharePartners) {
    const { group } = sharingConnectionGroup(person);
    for (const [filter, grants] of [["By you", sharedByYou], ["With you", sharedWithYou]] as const) {
      for (const { grant } of grants) shares.push({
        key: JSON.stringify(["share", person.id, filter, grant.id]), title: grant.label || MEDIA[grant.media].label,
        kind: "Shares", page: "sharing", filter, group,
        detail: person.name + " · " + MEDIA[grant.media].label, partner: person.id, grant: grant.id,
      });
    }
  }
  items.push(...inFleetOrder(shares));
  for (const action of Object.keys(actions) as Action[]) {
    const help = actionPage[action] === "support";
    items.push({ key: action, title: actions[action], action, kind: help ? "Support" : "Tasks",
      page: help ? "support" : "home", filter: "", detail: pages[actionPage[action]] });
  }
  if (isTauri() && !isMobile()) items.push({ key: "toolbox", title: "Local Toolbox", kind: "Support",
    page: "support", filter: "", detail: "Check this computer", open: () => app.openToolbox() });
  for (const feature of workspaceFeatures) {
    const id = feature.id;
    const task = id === "performance" || id === "terminal" || id === "files" || id === "mapped-drives";
    items.push({ key: "feature:" + id, title: feature.title,
      kind: "Tasks", page: "home", filter: "", detail: task ? "Tasks" : "Features",
      open: task ? undefined : () => app.openFeature(id) });
  }
  // Preserve saved shortcuts and recent entries from before the Settings move.
  items.push(
    { key: "feature:agents", title: "Agents", kind: "Tasks", page: "home",
      filter: "", detail: "Settings", open: () => app.openSettings("agents") },
    { key: "feature:private-networking", title: "Networking", kind: "Tasks", page: "home",
      filter: "", detail: "Settings", open: () => app.openSettings("networks") },
  );
  return items;
}

// Fill starter slots from actual resources. Suggestions are never written over
// a saved configuration, even when a pinned device disappears or loses access.
export function suggestions(items: Item[]): Shortcut[] {
  const order = ["Computers", "Folders", "Services", "Computers", "Drives", "KVMs"];
  const result: Shortcut[] = [];
  for (const [i, kind] of order.entries()) {
    const available = items.filter(item => !result.some(pin => pin.key === item.key));
    const pick = available.find(item => item.kind === kind && item.live && item.node?.relationship.kind === "mine")
      ?? available.find(item => item.kind === kind && item.live)
      ?? available.find(item => item.kind === kind && item.filter !== "Local ports")
      ?? available.find(item => item.key === ["map","share","use","offer","host","help"][i]);
    if (pick) result.push({ key: pick.key, title: pick.title });
  }
  return result;
}
