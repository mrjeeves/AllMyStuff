import { compareFleetDevices } from "./fleet-groups";
import { app } from "./store.svelte";
import { displayName, isAppNode, type MeshNode } from "./types";
import type { WorkspaceFeatureId } from "./workspace-features";

export type FeatureNode = {
  id: string;
  device: MeshNode;
  name: string;
  detail: string;
  state?: string;
  live?: boolean;
  open?: () => void;
};

type FeatureBranch = { id: "desktops" | "streams" | "hosts" | "local"; name: string; nodes: FeatureNode[]; empty?: string };
type FeatureGraph = {
  hub: string;
  branches: FeatureBranch[];
};

function deviceNode(node: MeshNode, detail: string, open?: () => void): FeatureNode {
  return {
    id: node.id,
    device: node,
    name: displayName(node),
    detail,
    state: node.online ? "Online" : "Offline",
    live: node.online,
    open: node.online ? open : undefined,
  };
}

export function featureGraph(feature: WorkspaceFeatureId): FeatureGraph | null {
  const devices = app.catalog.nodes.filter((node) => isAppNode(node) && !app.isCecOnlyNode(node)).sort(compareFleetDevices);
  const me = app.localNode?.label || "This device";
  switch (feature) {
    case "remote-control": {
      const reachable = devices.filter((node) => app.consoleAccess(node).remote);
      const hardwareControls = new Set(app.hardwareKvms.map((node) => node.id));
      const streams = app.catalog.routes.flatMap((route) => {
        const from = app.capabilityForDisplay(route.from);
        const to = app.capabilityForDisplay(route.to);
        if (!from || !to || route.media !== "display" || !app.isMe(to.node)) return [];
        const device = reachable.find((node) => app.machineByAnyId(from.node)?.id === node.id);
        return device ? [{ ...deviceNode(device, from.label, () => app.openConsole(device.id)), id: route.id, state: "Streaming", live: true }] : [];
      }).sort((a, b) => compareFleetDevices(a.device, b.device));
      return { hub: me, branches: [
        { id: "desktops", name: "Available desktops", nodes: reachable.filter((node) => !hardwareControls.has(node.id)).map((node) =>
          deviceNode(node, app.consoleAccess(node).control ? "View and control" : "View screen", () => app.openConsole(node.id)),
        ), empty: "Claim a device or get a screen share to open it here." },
        { id: "streams", name: "Screen streams", nodes: streams, empty: "No screens are streaming here." },
      ] };
    }
    case "terminal":
      return { hub: me, branches: [
        { id: "hosts", name: "Authorized hosts", nodes: devices.filter((node) => !app.isMe(node.id) && app.consoleAccess(node).terminal)
          .map((node) => deviceNode(node, "Open or join a shell", () => app.openTerminal(node.id))), empty: "Host consoles appear when you have terminal access." },
        { id: "local", name: "Local shell", nodes: devices.filter((node) => app.isMe(node.id) && app.consoleAccess(node).terminal)
          .map((node) => deviceNode(node, "Terminal on this device", () => app.openTerminal(node.id))) },
      ] };
    case "rooms":
    case "sites":
    case "sharing":
    case "performance":
    case "mapped-drives":
    case "files":
    case "private-networking":
    case "agents":
    case "always-on":
    case "support":
      return null;
  }
}
