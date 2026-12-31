import { app, canonicalNodeId } from "./store.svelte";
import { isAppNode, type MeshNode, type Person } from "./types";
import { sharingConnections, sharingFleetHints } from "./device-shares";
import { friendlyDeviceLabel } from "./device-presence";
import type { FleetIdentity } from "./fleet-order";
import type { PublishedFolder } from "./browser/browser-publisher";

export { groupFleetRows, type FleetIdentity, type FleetGroup } from "./fleet-order";

const unknownFleet: FleetIdentity = { key: "unknown", label: "Unknown fleet" };

export function ownFleet(): FleetIdentity {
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
  if (app.isLimitedRecipient(id)) return app.receiverFleet(id) ?? {key:"limited:"+canonicalNodeId(id),label:person.name+" (Limited)"};
  if (app.isFleetMember(id)) return ownFleet();
  return app.deviceFleets.get(canonicalNodeId(id)) ?? { key: "device:" + person.id, label: person.name };
}

/** Match the names in Sharing and the share dialog, including offline
 * connections that are absent from the dialog's available recipients. */
export function sharingDirectory(published: PublishedFolder[] = []) {
  const options = app.shareFleetOptions();
  const visible = new Set(options.map(f => f.key));
  const available = app.catalog.nodes.filter(n => app.canReceiveShare(n.id)
    && visible.has(app.receiverFleet(n.id)?.key ?? ""));
  const records = app.sharingRecords.filter(p => p.sharedByYou.length || p.sharedWithYou.length || p.dismissed?.length || p.nodes.length);
  const inventory = Object.entries(app.direct.meshSources ?? {}).flatMap(([source, entries]) =>
    !app.isMyDevice(source) ? [] : entries.flatMap(r => {
      const node = app.machineByAnyId(r.nodes[0]);
      if (app.directConnection(r.nodes[0])) return [];
      return [{person:r.person, nodes:node ? [node] : [], bound:r.nodes, sharedWithYou:[],
        sharedByYou:r.grants.map(grant => ({grant,node:node ?? {id:r.nodes[0]}}))}];
    }));
  const connections = sharingConnections(
    [...records,...inventory], app.direct.links, app.localId,
    sharingConnectionGroup, id => app.machineByAnyId(id), canonicalNodeId, available, published,
  );
  const hints = sharingFleetHints([...options, ...connections.map(c => ({
    key: c.id, name: c.audience,
    labels: c.devices.map(d => friendlyDeviceLabel(d.id, d.label, d.node?.label) ?? ""),
  }))]);
  const title = (key: string, name: string) => hints.has(key) ? name + " · " + hints.get(key) : name;
  const recipients = options.map(f => ({ ...f, name: title(f.key, f.name) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return { connections, hints, recipients, title };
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
