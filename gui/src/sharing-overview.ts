import type { sharingConnections } from "./device-shares";
import { sensitiveAccess } from "./share-access";

export type Fleet = ReturnType<typeof sharingConnections>[number];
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
  return { fleet, hint, color, out, inc, alerts };
}

export type Overview = ReturnType<typeof fleetOverview>;
export type ShareRow = Overview["out"][number];

// Group a busy device separately for each recipient. A bundle can never hide
// sensitive access or point to a different fleet than the resources inside.
export function shareHosts(fleets: Overview[], direction: Direction, expanded: ReadonlySet<string>) {
  const hosts = new Map<string, Map<string, ShareRow[]>>();
  for (const view of fleets) {
    for (const row of view[direction]) {
      const groups = hosts.get(row.source) ?? new Map<string, ShareRow[]>();
      const rows = groups.get(row.fleet.id) ?? [];
      rows.push(row);
      groups.set(row.fleet.id, rows);
      hosts.set(row.source, groups);
    }
  }
  const crowded = fleets.length > 1 && fleets.reduce((n,v) => n + v.out.length + v.inc.length, 0) > 32;
  return [...hosts].map(([source, groups]) => {
    const key = JSON.stringify([direction, source]);
    const ports: { row: ShareRow; count: number }[] = [];
    const limit = crowded ? 0 : 2;
    let canFold = false;
    for (const matching of groups.values()) {
      const ordinary = matching.filter(r => !r.warning);
      const many = ordinary.length > (crowded ? 1 : 4);
      canFold ||= many;
      const folded = many && !expanded.has(key);
      for (const row of matching.filter(r => r.warning)) ports.push({row, count:1});
      for (const row of folded ? ordinary.slice(0,limit) : ordinary) ports.push({row, count:1});
      if (folded) ports.push({row:ordinary[limit], count:ordinary.length-limit});
    }
    return { key, source, ports, canFold };
  });
}
