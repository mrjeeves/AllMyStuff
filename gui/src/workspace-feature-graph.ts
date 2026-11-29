import { app } from "./store.svelte";
import { displayName, isAppNode, type MeshNode } from "./types";
import type { WorkspaceFeatureId } from "./workspace-features";

export type FeatureNode = {
  id: string;
  name: string;
  detail: string;
  state?: string;
  live?: boolean;
  open?: () => void;
};

type FeatureBranch = { name: string; nodes: FeatureNode[]; empty?: string };
type FeatureGraph = {
  hub: string;
  branches: FeatureBranch[];
  action?: { label: string; run: () => void };
};

function nodeLabel(id: string): string {
  const node = app.machineByAnyId(id);
  return node ? displayName(node) : id.split("-")[0].slice(0, 10);
}

function deviceNode(node: MeshNode, detail: string, open?: () => void): FeatureNode {
  return {
    id: node.id,
    name: displayName(node),
    detail,
    state: node.online ? "Online" : "Offline",
    live: node.online,
    open: node.online ? open : undefined,
  };
}

function settings(tab: Parameters<typeof app.openSettings>[0], label: string) {
  return { label, run: () => app.openSettings(tab) };
}

export function featureGraph(feature: WorkspaceFeatureId): FeatureGraph {
  const devices = app.catalog.nodes.filter((node) => isAppNode(node) && !app.isCecOnlyNode(node));
  const me = app.localNode?.label || "This device";
  switch (feature) {
    case "remote-control": {
      const reachable = devices.filter((node) => app.consoleAccess(node).remote);
      const streams = app.catalog.routes.flatMap((route) => {
        const from = app.capabilityForDisplay(route.from);
        const to = app.capabilityForDisplay(route.to);
        if (!from || !to || route.media !== "display" || !app.isMe(to.node)) return [];
        const device = reachable.find((node) => app.machineByAnyId(from.node)?.id === node.id);
        return device ? [{ ...deviceNode(device, from.label, () => app.openConsole(device.id)), id: route.id, state: "Streaming", live: true }] : [];
      });
      return { hub: me, branches: [
        { name: "Screen streams", nodes: streams, empty: "No screens are streaming here." },
        { name: "Available desktops", nodes: reachable.map((node) =>
          deviceNode(node, app.consoleAccess(node).control ? "View and control" : "View screen", () => app.openConsole(node.id)),
        ), empty: "Claim a device or get a screen share to open it here." },
      ] };
    }
    case "sites":
      return { hub: me, branches: [
        { name: "Local mappings", nodes: app.siteMappings.map((mapping) => ({
          id: mapping.node + ":" + mapping.site,
          name: mapping.label,
          detail: nodeLabel(mapping.node) + " → " + app.siteUrl(mapping),
          state: mapping.active === false ? "Reconnecting" : "Mapped",
          live: mapping.active !== false,
        })), empty: "Map a service to see its local address." },
        { name: "Reachable services", nodes: app.sitesByMachine.flatMap(({ node, sites }) =>
          sites.filter((site) => !app.siteMappingFor(node.id, site.id)).map((site) => ({
            id: node.id + ":" + site.id, name: site.label, detail: displayName(node) + " · port " + site.port,
            state: node.online ? "Map Site" : "Offline", open: node.online ? () => void app.mapSite(node.id, site) : undefined,
          })),
        ) },
        { name: "Exposed from this device", nodes: app.myExposedSites.map((site) => ({
          id: site.id, name: site.name, detail: "TCP port " + site.port, state: site.online ? "Listening" : "Offline", live: site.online,
        })), empty: "Expose a listening port in Sites to share it." },
      ] };
    case "mapped-drives":
      return { hub: me, action: { label: "Show devices", run: () => app.setUiMode("normal") }, branches: [
        { name: "Mounted here", nodes: app.driveMappings.filter((drive) => drive.direction === "in").map((drive) => ({
          id: drive.id, name: drive.drive, detail: drive.machine + (drive.mount ? " → " + drive.mount : ""),
          state: drive.status, live: drive.status === "mounted",
        })), empty: "No drives mapped here." },
        { name: "Shared from here", nodes: app.driveMappings.filter((drive) => drive.direction === "out").map((drive) => ({
          id: drive.id, name: drive.drive, detail: drive.machine, state: drive.status, live: drive.status === "shared" || drive.status === "mounted",
        })) },
        { name: "Available sources", nodes: app.driveSources.map((node) => deviceNode(node,
          app.filesAllowed(node) ? "Browse eligible folders" : app.sharedFoldersFrom(node).length + " shared folders")),
          empty: "Available folders and devices appear when you have access." },
      ] };
    case "files":
      return { hub: "Fleetfiles", action: { label: "Open Fleetfiles", run: () => (app.filesWorkspaceOpen = true) }, branches: [
        { name: "Shared workspace", nodes: [{ id: "fleetfiles", name: "Fleetfiles desktop", detail: "Shared files and version history", open: () => (app.filesWorkspaceOpen = true) }] },
        { name: "Browse by device", nodes: devices.filter((node) => !app.isMe(node.id) && app.filesAllowed(node))
          .map((node) => deviceNode(node, "Device files", () => app.openFiles(node.id))), empty: "Devices with file access appear here." },
      ] };
    case "terminal":
      return { hub: me, branches: [
        { name: "Local shell", nodes: devices.filter((node) => app.isMe(node.id) && app.consoleAccess(node).terminal)
          .map((node) => deviceNode(node, "Terminal on this device", () => app.openTerminal(node.id))) },
        { name: "Authorized hosts", nodes: devices.filter((node) => !app.isMe(node.id) && app.consoleAccess(node).terminal)
          .map((node) => deviceNode(node, "Open or join a shell", () => app.openTerminal(node.id))), empty: "Host consoles appear when you have terminal access." },
      ] };
    case "rooms":
      return { hub: me, action: { label: "Manage rooms", run: () => (app.roomsManagerOpen = true) },
        branches: app.rooms.map((room) => ({
          name: room.name,
          nodes: [
            { id: room.id, name: room.name, detail: app.isJoinedAnywhere(room.id) ? "Open room" : "Join room",
              state: app.isJoinedAnywhere(room.id) ? "Joined" : "Not joined", live: app.isJoinedAnywhere(room.id),
              open: () => app.joinRoom(room.id) },
            ...app.roomPresentDevices(room).filter((device) => !app.isMe(device.id))
              .map((device) => deviceNode(device, "Present in " + room.name)),
          ],
        })),
      };
    case "sharing":
      return { hub: me, action: settings("sharing", "Sharing settings"), branches: [
        { name: "Shared with you", nodes: app.sharePartners.filter((p) => p.sharedWithYou.length > 0).map((p) => ({
          id: p.person.id, name: p.person.name, detail: p.sharedWithYou.length + " incoming permissions",
          open: () => app.openSettings("sharing"),
        })), empty: "No incoming permissions." },
        { name: "Shared by you", nodes: app.sharePartners.filter((p) => p.sharedByYou.length > 0).map((p) => ({
          id: p.person.id, name: p.person.name, detail: p.sharedByYou.length + " outgoing permissions",
          open: () => app.openSettings("sharing"),
        })), empty: "No outgoing permissions." },
      ] };
    case "hardware-kvm":
      return { hub: me, branches: [
        { name: "Hardware and attached computers", nodes: devices.filter((node) => app.isKvm(node) && app.kvmDoors(node)).map((node) => {
          const computer = app.kvmTargetNode(node);
          return deviceNode(node, computer ? "Attached to " + displayName(computer) : "No computer attached",
            app.consoleAccess(node).remote ? () => app.openConsole(node.id) : undefined);
        }), empty: "Claim a compatible KVM to see its connection here." },
      ] };
    case "always-on": {
      const service = app.serviceInfo;
      const state = app.backendConnected ? service ? service.running ? "Running" : service.installed ? "Stopped" : "Off" : "Checking" : "Preview";
      return { hub: me, action: settings("always_on", "Always On settings"), branches: [
        { name: "Local service", nodes: [{
          id: "service", name: "AllMyStuff background service",
          detail: service?.enabled ? "Starts at " + (service.scope === "system" ? "boot" : "login") : "Keep this device available",
          state, live: service?.running === true, open: () => app.openSettings("always_on"),
        }] },
      ] };
    }
    case "support": {
      const supportSettings = () => app.openSettings("cec");
      const local = app.localNode;
      return { hub: me, branches: [
        { name: "Offer support", nodes: [{
          id: "connect", name: "Connect by support number",
          detail: "Request access to another device and wait for approval.",
          open: supportSettings,
        }] },
        { name: "Receive support", nodes: [
          ...(local ? [{
            id: "get-support", name: "Get support on this device",
            detail: "Show your number and review connection requests.",
            open: () => app.openSupport(local.id),
          }] : []),
          { id: "access", name: "Review support access",
            detail: app.cecGrantList.length ? `${app.cecGrantList.length} saved approvals` : "Manage who can connect to you.",
            open: supportSettings },
        ] },
        { name: "Saved devices", nodes: app.cecCustomersByRecent.map((device) => {
          const waiting = app.cecWaitPhase(device.node);
          return { id: device.number, name: app.cecCustomerName(device), detail: device.hostname || "Support connection",
            state: waiting === "approval" ? "Waiting for approval" : waiting ? "Connecting" : device.online ? "Online" : "Offline",
            live: device.online && !waiting,
            open: () => void app.reconnectCec(device.node) };
        }), empty: "Devices you support appear here after you connect." },
      ] };
    }
    case "device-setup":
      return { hub: me, action: settings("fleet", "Fleet settings"), branches: [
        { name: "Ready to claim", nodes: app.claimables.map((node) =>
          deviceNode(node, "Offering itself for adoption", () => app.openClaim())), empty: "Choose Make claimable on another device to find it here." },
        { name: "Your devices", nodes: devices.filter((node) => app.standingOf(node).mine).map((node) =>
          deviceNode(node, app.isMe(node.id) ? "This device" : "In your fleet")) },
      ] };
    case "private-networking":
      return { hub: me, action: settings("networks", "Mesh settings"), branches: [
        ...app.normalNetworks.map((network) => ({
          name: app.meshLabel(network),
          nodes: devices.filter((node) => !app.isMe(node.id) && node.networks?.includes(network.network_id))
            .map((node) => deviceNode(node, "On this mesh")),
          empty: "No peers visible on this mesh.",
        })),
        { name: "Disabled meshes", nodes: app.normalDisabledNets.map((network) => ({
          id: network.network_id, name: network.network_id, detail: "Membership retained", state: "Disabled",
          open: () => app.openSettings("networks"),
        })) },
      ] };
  }
}
