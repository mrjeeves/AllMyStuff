import { app, canonicalNodeId } from "./store.svelte";
import { isAppNode, type MeshNode, type Person } from "./types";
import type { FleetIdentity } from "./fleet-order";

export { groupFleetRows, type FleetIdentity, type FleetGroup } from "./fleet-order";

const unknownFleet: FleetIdentity = { key: "unknown", label: "Unknown fleet" };

function ownFleet(): FleetIdentity {
  return {
    key: "mine",
    label: app.fleetName ? `${app.fleetName}'s fleet` : app.inFleet ? "Your fleet" : "Your devices",
  };
}

export function graphFleetDevices(): MeshNode[] {
  return app.catalog.nodes.filter((node) => !app.isCecOnlyNode(node)
    && (node.kind === "this" || node.online || node.recentlyConnected || app.standingOf(node).ownedByMe || app.directConnection(node.id)));
}

export function sharingConnectionGroup(person: Person): FleetIdentity {
  const id = person.id.replace(/^(person|direct):/, "");
  if (app.isFleetMember(id)) return ownFleet();
  return app.deviceFleets.get(canonicalNodeId(id)) ?? { key: "device:" + person.id, label: person.name };
}

export function fleetGroupForDevice(node: MeshNode, visible?: readonly MeshNode[]): FleetIdentity {
  const standing = app.standingOf(node);
  if (node.kind === "this") {
    const others = (visible ?? graphFleetDevices()).filter((other) => other.id !== node.id);
    return standing.inFleet || others.some((other) => app.standingOf(other).ownedByMe) || !others.some(isAppNode)
      ? ownFleet() : unknownFleet;
  }
  if (standing.ownedByMe) return ownFleet();
  return app.deviceFleets.get(canonicalNodeId(node.id)) ?? unknownFleet;
}

export function fleetGroupForDeviceId(id: string): FleetIdentity {
  const node = app.machineByAnyId(id);
  if (node) return fleetGroupForDevice(node);
  return app.isFleetMember(id) ? ownFleet() : app.deviceFleets.get(canonicalNodeId(id)) ?? unknownFleet;
}

export function compareFleetDevices(a: MeshNode, b: MeshNode): number {
  return Number(b.kind === "this") - Number(a.kind === "this")
    || a.label.localeCompare(b.label)
    || a.id.localeCompare(b.id);
}
