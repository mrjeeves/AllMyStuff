import { agentHarnesses, type AgentSkillIntegration } from "./agent-skills";
import { app } from "./store.svelte";
import type { PerformancePreviewReading, PerformanceTemperature } from "./performance";
import type { CecStatus } from "./tauri";
import { displayName, humanBytes, networkDisplayName, type MachineSpecs } from "./types";
import { featureGraph, type FeatureNode } from "./workspace-feature-graph";
import type { WorkspaceFeatureId } from "./workspace-features";

export const featurePreviewLimit = 5;

export const featurePreviewEmptyLabels: Partial<Record<WorkspaceFeatureId, string>> = {
  sites: "No Sites",
  "mapped-drives": "No Drives",
  terminal: "No Terminals",
  sharing: "No Shares",
  rooms: "No Rooms",
};

export type PreviewRow = {
  id: string;
  name: string;
  status: string;
  tone?: "ready" | "attention";
  detail?: string;
  usage?: { used: number; total: number };
};

function graphRow(node: FeatureNode, status = node.state ?? ""): PreviewRow {
  return { id: node.id, name: node.name, detail: node.detail, status, tone: node.live ? "ready" : undefined };
}

function supportPeerName(peer?: string): string | undefined {
  if (!peer) return;
  const customer = app.cecPeerFor(peer);
  if (customer) return app.cecCustomerName(customer);
  return app.cecGrantList.find((grant) => grant.technician === peer)?.agent_name
    || app.machineByAnyId(peer)?.label;
}

export type FeaturePreviewData = {
  disks?: Readonly<MachineSpecs["disks"]>;
  support?: CecStatus | null;
  agents?: readonly AgentSkillIntegration[];
  performance?: readonly PerformancePreviewReading[];
  performanceTemperatures?: readonly PerformanceTemperature[];
};

export function featurePreviewRows(
  feature: WorkspaceFeatureId,
  data: FeaturePreviewData,
): PreviewRow[] {
  switch (feature) {
    case "remote-control": {
      const branches = featureGraph(feature)?.branches ?? [];
      const streams = (branches.find((branch) => branch.id === "streams")?.nodes ?? [])
        .filter((node) => app.routeStates[node.id]?.state === "active");
      const streamingDevices = new Set(streams.map((node) => node.device.id));
      const available = (branches.find((branch) => branch.id === "desktops")?.nodes ?? [])
        .filter((node) => !streamingDevices.has(node.device.id));
      const kvms = app.hardwareKvms.filter((device) => !streamingDevices.has(device.id));
      return [
        ...streams.map((node) => graphRow(node)),
        ...available.map((node) => graphRow(node)),
        ...kvms.map((device): PreviewRow => ({
          id: device.id, name: displayName(device), detail: "Hardware KVM",
          status: device.online ? "Online" : "Offline", tone: device.online ? "ready" : undefined,
        })),
      ];
    }
    case "always-on": {
      const rows: PreviewRow[] = [];
      const service = app.serviceInfo;
      if (service?.supported && service.installed != null) {
        const status = !service.installed ? "Off" : service.running ? "Running" : service.running === false ? "Stopped" : "Unknown";
        rows.push({
          id: "service", name: "Background service", status,
          tone: service.running ? "ready" : status === "Stopped" ? "attention" : undefined,
        });
      }
      if (app.autostartEnabled != null) {
        rows.push({
          id: "startup", name: "Start with computer", status: app.autostartEnabled ? "On" : "Off",
          tone: app.autostartEnabled ? "ready" : undefined,
        });
      }
      return rows;
    }
    case "support": {
      const support = data.support;
      const sessions = app.cecSessions;
      const sessionById = new Map(sessions.map((session) => [session.sessionId, session]));
      const active = support?.active_sessions ?? sessions.filter((session) => session.state === "active")
        .map((session) => ({ session_id: session.sessionId, peer: session.node }));
      const activeIds = new Set(active.map((session) => session.session_id));
      const incoming = new Set(app.cecRequests.map((request) => request.session_id));
      const number = support?.number.replace(/(\d{3})(?=\d)/g, "$1 ");
      return [
        ...(number ? [{
          id: "support-number", name: number, status: "Your number",
          tone: "ready" as const,
        }] : []),
        ...app.cecRequests.filter((request) => {
          const state = sessionById.get(request.session_id)?.state;
          return !activeIds.has(request.session_id) && (!state || state === "requested");
        }).map((request): PreviewRow => ({
          id: `request:${request.session_id}`, name: request.agent_name || "Support request",
          status: "Awaiting approval", tone: "attention",
        })),
        ...sessions.filter((session) => session.state === "requested" && !incoming.has(session.sessionId) && !activeIds.has(session.sessionId))
          .map((session): PreviewRow => ({
            id: `request:${session.sessionId}`, name: supportPeerName(session.node) || "Support request",
            status: "Request sent", tone: "attention",
          })),
        ...active.map((session): PreviewRow => ({
          id: `session:${session.session_id}`,
          name: sessionById.get(session.session_id)?.name || supportPeerName(session.peer) || "Support session",
          status: "Active session", tone: "ready",
        })),
      ];
    }
    case "sites":
      return [
        ...app.siteMappings.map((mapping): PreviewRow => ({
          id: `mapped:${mapping.node}:${mapping.site}`, name: mapping.label,
          status: mapping.active === false ? "Reconnecting" : `:${mapping.localPort}`,
          tone: mapping.active === false ? "attention" : "ready",
          detail: app.siteUrl(mapping),
        })),
        ...app.myExposedSites.map((site): PreviewRow => ({
          id: `local:${site.id}`, name: site.name,
          status: site.online ? `:${site.port}` : "Offline", tone: site.online ? "ready" : undefined,
          detail: "Exposed from this device",
        })),
        ...app.sitesByMachine.flatMap(({ node, sites }) => sites
          .filter((site) => !app.siteMappingFor(node.id, site.id))
          .map((site): PreviewRow => ({
            id: `${node.id}:${site.id}`, name: `${site.label} · ${node.label}`,
            status: node.online ? `:${site.port}` : "Offline",
          }))),
      ];
    case "mapped-drives": {
      const mappings = app.driveMappings;
      const hosts = new Set(mappings.filter((drive) => drive.direction === "in").map((drive) => drive.host));
      return [
        ...mappings.map((drive): PreviewRow => ({
          id: `mapping:${drive.id}`,
          name: drive.direction === "in" && /^[a-z]:[\\/]?$/i.test(drive.mount)
            ? `${drive.mount.slice(0, 2)} ${drive.drive}` : drive.drive,
          status: drive.status[0].toUpperCase() + drive.status.slice(1),
          tone: drive.status === "mounted" || drive.status === "shared" ? "ready" : "attention",
          detail: [drive.machine, drive.mount].filter(Boolean).join(" · "),
        })),
        ...app.sharedDriveGrants.map(({ person, grant }): PreviewRow => ({
          id: JSON.stringify([person.id, grant.id]), name: grant.label || "Shared folder",
          detail: person.name, status: "Granted", tone: "ready",
        })),
        ...app.driveSources.filter((node) => !hosts.has(node.id)).map((node): PreviewRow => ({
          id: `source:${node.id}`, name: displayName(node), status: "Available",
        })),
      ];
    }
    case "files":
      return [...(data.disks ?? [])].sort((a, b) => Number(a.removable) - Number(b.removable)).map((disk) => {
        const mount = disk.mount || disk.name || "Drive";
        const name = /^[a-z]:[\\/]$/i.test(mount) ? mount.slice(0, 2) : mount;
        const total = disk.total_bytes;
        const used = Math.max(0, Math.min(total, total - disk.available_bytes));
        return {
          id: mount, name, detail: disk.name !== mount ? disk.name : undefined,
          status: total > 0 ? `${humanBytes(used)} / ${humanBytes(total)}` : "Unavailable",
          usage: total > 0 ? { used, total } : undefined,
        };
      });
    case "terminal":
      return (featureGraph(feature)?.branches ?? [])
        .flatMap((branch) => branch.nodes.map((node) => graphRow(node, branch.id === "local" ? "Local shell" : undefined)));
    case "sharing":
      return app.sharePartners.flatMap(({ person, sharedWithYou, sharedByYou }): PreviewRow[] => {
        const counts = [
          sharedWithYou.length ? `${sharedWithYou.length} in` : "",
          sharedByYou.length ? `${sharedByYou.length} out` : "",
        ].filter(Boolean);
        return counts.length ? [{ id: person.id, name: person.name, status: counts.join(" · ") }] : [];
      });
    case "rooms":
      return app.rooms.map((room) => ({ room, joined: app.isJoinedAnywhere(room.id) }))
        .sort((a, b) => Number(b.joined) - Number(a.joined)).slice(0, featurePreviewLimit)
        .map(({ room, joined }): PreviewRow => {
          const present = app.roomPresentDevices(room).length;
          return {
            id: room.id, name: room.name, status: joined ? "Joined" : present ? `${present} present` : "Available",
            tone: joined || present ? "ready" : undefined,
          };
        });
    case "private-networking":
      return [
        ...app.claimables.map((device): PreviewRow => ({
          id: `claim:${device.id}`, name: displayName(device), status: "Ready to claim", tone: "attention",
        })),
        ...(app.inFleet ? [{ id: "fleet", name: app.fleetName ? `${app.fleetName}’s fleet` : "Your fleet", status: "Joined", tone: "ready" as const }] : []),
        ...app.normalNetworks.filter((mesh) => !app.isFleetMesh(mesh)).map((mesh): PreviewRow => ({
          id: `mesh:${mesh.config_id}`, name: app.meshLabel(mesh), status: "Mesh on", tone: "ready",
        })),
        ...app.normalDisabledNets.filter((mesh) => !app.isFleetMesh(mesh)).map((mesh): PreviewRow => ({
          id: `parked-mesh:${mesh.id}`, name: app.isLocalClaimMesh(mesh) ? "Local" : networkDisplayName(mesh), status: "Mesh off",
        })),
        ...app.venues.map((venue): PreviewRow => {
          const active = app.isVenueActive(venue.id);
          return {
            id: `venue:${venue.id}`, name: venue.label,
            status: active ? "Venue on" : "Venue off", tone: active ? "ready" : undefined,
          };
        }),
      ];
    case "agents":
      return (data.agents ?? []).flatMap((agent): PreviewRow[] => {
        const harness = agentHarnesses.find((candidate) => candidate.id === agent.id);
        return harness && (agent.detected || agent.installed) ? [{
          id: agent.id, name: harness.name, status: agent.installed ? "Skill installed" : "Detected",
          tone: agent.installed ? "ready" : undefined,
        }] : [];
      });
    case "performance":
      return [];
  }
}
