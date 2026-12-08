import { app } from "./store.svelte";
import { displayName, isAppNode, type MeshNode, type Person } from "./types";

export type FleetIdentity = { key: string; label: string };
export type FleetGroup<T> = FleetIdentity & { rows: T[] };

const unknownFleet: FleetIdentity = { key: "unknown", label: "Unknown fleet" };

function ownFleet(): FleetIdentity {
  return {
    key: "mine",
    label: app.fleetName ? `${app.fleetName}'s fleet` : app.inFleet ? "Your fleet" : "Your devices",
  };
}

export function graphFleetDevices(): MeshNode[] {
  return app.catalog.nodes.filter((node) => !app.isCecOnlyNode(node)
    && (node.kind === "this" || node.online || node.recentlyConnected || app.standingOf(node).ownedByMe));
}

export function fleetGroupForPerson(person: Person): FleetIdentity {
  return { key: `fleet:${person.id}`, label: `${person.name}'s fleet` };
}

export function sharingConnectionGroup(person: Person) {
  const personPrefix = "person:";
  const id = person.id.startsWith(personPrefix) ? person.id.slice(personPrefix.length) : "";
  const device = id ? app.machineByAnyId(id) : undefined;
  const standalone = {
    group: { key: `device:${person.id}`, label: device ? displayName(device) : person.name },
    device,
    deviceScoped: true,
  };
  if (!id) return standalone;
  if (app.isFleetMember(id) || (device && app.standingOf(device).inFleet)) {
    return { group: ownFleet(), device, deviceScoped: true };
  }

  // The advertised owner is the immediate claimant. A manager can claim
  // devices for the same fleet, so follow known claimants up to the fleet root.
  let claimant = device;
  const visited = new Set<string>();
  while (claimant?.owner && !app.isSameMachine(claimant.owner, claimant.id)) {
    if (visited.has(claimant.id)) return standalone;
    visited.add(claimant.id);
    const parent = app.machineByAnyId(claimant.owner);
    if (!parent) break;
    claimant = parent;
  }

  const owner = claimant ? app.personFor(claimant) : person;
  const deviceScoped = !app.isSameMachine(owner.id, person.id);
  const fleetName = claimant?.fleetOwner?.trim() || claimant?.fleetName?.trim()
    || device?.fleetOwner?.trim() || device?.fleetName?.trim();
  const hasMembers = app.catalog.nodes.some((node) => node.owner && app.isSameMachine(node.owner, id));
  if (!deviceScoped && !fleetName && !hasMembers) return standalone;
  return {
    group: fleetGroupForPerson({ ...owner, name: fleetName || owner.name }),
    device,
    deviceScoped,
  };
}

export function fleetGroupForDevice(node: MeshNode, visible?: readonly MeshNode[]): FleetIdentity {
  const standing = app.standingOf(node);
  if (node.kind === "this") {
    const others = (visible ?? graphFleetDevices()).filter((other) => other.id !== node.id);
    return standing.inFleet || others.some((other) => app.standingOf(other).ownedByMe) || !others.some(isAppNode)
      ? ownFleet() : unknownFleet;
  }
  if (standing.ownedByMe) return ownFleet();
  if (standing.shared) return fleetGroupForPerson(standing.shared);
  if (standing.ownedByOther) return fleetGroupForPerson(app.personFor(node));
  return unknownFleet;
}

export function fleetGroupForDeviceId(id: string): FleetIdentity {
  const node = app.machineByAnyId(id);
  if (node) return fleetGroupForDevice(node);
  return app.isFleetMember(id) ? ownFleet() : unknownFleet;
}

export function compareFleetDevices(a: MeshNode, b: MeshNode): number {
  return Number(b.kind === "this") - Number(a.kind === "this")
    || a.label.localeCompare(b.label)
    || a.id.localeCompare(b.id);
}

function fleetRank(group: FleetIdentity): number {
  return group.key === "mine" ? 0 : group.key === "unknown" ? 2 : 1;
}

export function groupFleetRows<T>(
  rows: readonly T[],
  identify: (row: T) => FleetIdentity,
  rank: (group: FleetIdentity) => number = fleetRank,
): FleetGroup<T>[] {
  const groups = new Map<string, FleetGroup<T>>();
  for (const row of rows) {
    const fleet = identify(row);
    const group = groups.get(fleet.key) ?? { ...fleet, rows: [] };
    group.rows.push(row);
    groups.set(fleet.key, group);
  }
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
}
