import type { sharingConnections } from "./device-shares";
import { sensitiveAccess } from "./share-access";

import type { Contact, Destination } from "./claim-destinations";

export interface Management {
  side: Direction;
  target: Destination;
  contact: Contact;
  include?: boolean;
  devices: {id:string; label:string}[];
}
export type Fleet = ReturnType<typeof sharingConnections>[number] & {
  management?: Partial<Record<Direction,Management>>;
  managementOnly?: boolean;
};

// Never infer authority from a label or turn a management route into an
// ordinary share recipient. Keep independent approvals in separate columns.
export function withManagement(connections: Fleet[], links: Management[]): Fleet[] {
  const groups = new Map<string,Management[]>();
  for (const link of links) {
    if (!link.contact.fleet || !link.contact.peer) continue;
    const id = "fleet:id:"+link.contact.fleet;
    groups.set(id,[...(groups.get(id)??[]),link]);
  }
  const rows = [...connections];
  for (const [id,group] of groups) {
    const management: Fleet["management"] = {};
    const members: Fleet["members"] = new Map();
    for (const link of group) {
      if (!management[link.side] || link.include) management[link.side] = link;
      for (const device of link.devices) members.set(device.id,device);
    }
    // A remote roster alone must never suppress a different recipient's warning.
    const keys = new Set(group.map(link=>link.contact.peer));
    let index = rows.findIndex(c=>c.id===id);
    if (index<0) {
      const matches = rows.filter(c=>c.id!=="mine" && c.id!=="unknown" && !c.id.startsWith("fleet:id:") &&
        !c.management && c.devices.some(d=>keys.has(d.id)));
      if (matches.length===1) index=rows.indexOf(matches[0]);
    }
    if (index<0) {
      const name = group[0].contact.name.trim() || "Fleet "+group[0].contact.fleet.slice(0,8);
      rows.push({id,name,audience:name,members,devices:[...members.values()],management,managementOnly:true,
        targets:[],partners:[],sent:[],received:[],hidden:[],incoming:[],outgoing:[],dismissed:[]});
    } else {
      const c = rows[index];
      for (const d of c.devices) members.set(d.id,d);
      rows[index] = {...c,management,members,devices:[...members.values()],
        ...(management.out ? {outgoing:[]} : {}),
        ...(management.inc ? {incoming:[],dismissed:[]} : {})};
    }
  }
  return rows;
}

export function managementLabel(link: Management) {
  return link.side==="out" ? "They manage us" : "We manage them";
}
export function managementDetail(link: Management) {
  return link.side==="out" ? (link.include ? "Their owners and managers" : "Their owners")+" can manage your devices"
    : (link.include === undefined ? "Your fleet" : link.include ? "Your owners and managers" : "Your owners")+" can manage their devices";
}
export type Group = Fleet["outgoing"][number];
export type Resource = Group["items"][number];
export type Direction = "out" | "inc";

// Work from the resource groups. A console may have four grants and a folder
// may have copies for several recipients. Neither should multiply the count.
function warning(item: Resource) {
  const grants = item.rows.map(r => r.grant);
  const access = grants.map(sensitiveAccess);
  if (access.includes("Terminal")) return "Can run commands";
  if (access.includes("Screens") && access.includes("Keyboard and mouse")) return "Has remote control";
  if (access.includes("Keyboard and mouse")) return "Can send keyboard and mouse input";
  if (access.includes("Screens")) return "Can view screens";
  if (access.includes("Clipboard")) return "Has clipboard access";
  if (access.includes("System audio")) return "Can hear system audio";
  // Folder grants contain an opaque ID, never a trustworthy root path.
  if (grants.some(g => g.capability?.replace(/^[^:]+:/, "") === "files")) return "Has broad file access";
  if (grants.some(g => g.capability?.replace(/^[^:]+:/, "") === "sites")) return "Can use all services";
  return "";
}

export function fleetOverview(fleet: Fleet, hint: string | undefined, color: string, dismissed: boolean) {
  const collect = (groups: Group[], direction: Direction) => groups.flatMap(group =>
    group.items.map(item => ({
      fleet, source: group.source, direction, item,
      warning: direction === "out" ? warning(item) : "",
    })));
  const out = collect(dismissed ? [] : fleet.outgoing, "out");
  const inc = collect(dismissed ? fleet.dismissed : fleet.incoming, "inc");
  const alerts = out.filter(row => row.warning);
  const management = dismissed ? undefined : fleet.management;
  return { fleet, hint, color, out, inc, alerts, management };
}

export type Overview = ReturnType<typeof fleetOverview>;
export type ShareRow = Overview["out"][number];

// Group only within a single fleet and direction. Each "Show more" belongs
// to one device in one pair, and sensitive shares are always visible.
export function shareHosts(view: Overview, direction: Direction, expanded: ReadonlySet<string>, crowded: boolean, linked?: (row:ShareRow)=>boolean) {
  const hosts = new Map<string, ShareRow[]>();
  for (const row of view[direction]) {
    const rows = hosts.get(row.source) ?? [];
    rows.push(row);
    hosts.set(row.source, rows);
  }
  return [...hosts].map(([source, rows]) => {
    const key = JSON.stringify([view.fleet.id, direction, source]);
    const ordinary = rows.filter(r => !r.warning);
    const canFold = ordinary.length > (crowded ? 1 : 4) && !(linked && ordinary.some(linked));
    const limit = canFold && !expanded.has(key) ? (crowded ? 0 : 2) : ordinary.length;
    const visible = [...rows.filter(r => r.warning), ...ordinary.slice(0, limit)];
    const ports = visible.map(row => ({row, count:1}));
    if (limit < ordinary.length) ports.push({row:ordinary[limit], count:ordinary.length-limit});
    return { key, source, ports, canFold };
  });
}
