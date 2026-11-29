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
};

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

export function featureGraph(feature: WorkspaceFeatureId): FeatureGraph | null {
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
    case "terminal":
      return { hub: me, branches: [
        { name: "Local shell", nodes: devices.filter((node) => app.isMe(node.id) && app.consoleAccess(node).terminal)
          .map((node) => deviceNode(node, "Terminal on this device", () => app.openTerminal(node.id))) },
        { name: "Authorized hosts", nodes: devices.filter((node) => !app.isMe(node.id) && app.consoleAccess(node).terminal)
          .map((node) => deviceNode(node, "Open or join a shell", () => app.openTerminal(node.id))), empty: "Host consoles appear when you have terminal access." },
      ] };
    case "rooms":
    case "sites":
    case "sharing":
    case "hardware-kvm":
    case "mapped-drives":
    case "files":
    case "private-networking":
    case "agents":
    case "always-on":
    case "support":
      return null;
  }
}
