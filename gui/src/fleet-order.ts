export type FleetIdentity = { key: string; label: string };
export type FleetGroup<T> = FleetIdentity & { rows: T[] };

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

// Tasks uses flat lists for search, selection and paging. Keep each fleet
// contiguous without disturbing the order of computers and their attached KVMs.
export function inFleetOrder<T extends { group?: FleetIdentity }>(rows: readonly T[]): T[] {
  const ungrouped = { key: "", label: "" };
  return groupFleetRows(rows, row => row.group ?? ungrouped).flatMap(group => group.rows);
}
