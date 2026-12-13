import type { Grant } from "./types";

type Row = { grant: Grant; node: { id: string } };
export type ResourceKind = "remote" | "terminal" | "files" | "sites" | "sharing";
export interface Resource<T extends Row> {
  kind: ResourceKind;
  label: string;
  rows: T[];
}
export interface DeviceShare<T extends Row> {
  source: string;
  items: Resource<T>[];
}

/** The caller selects the receiving fleet and direction. The wire format
 * repeats grants per recipient and uses four grants for one console. */
export function deviceShares<T extends Row>(
  rows: T[], fallback: string | null, canonical: (id: string) => string,
): DeviceShare<T>[] {
  const groups = new Map<string, Map<string, Resource<T>>>();
  for (const row of rows) {
    const g = row.grant;
    const cap = g.capability ?? "";
    const at = cap.indexOf(":");
    const source = canonical(at > 0 ? cap.slice(0, at) : fallback ?? row.node.id);
    const scope = cap.slice(at + 1);
    const group = groups.get(source) ?? new Map<string, Resource<T>>();
    groups.set(source, group);
    const consolePart = (g.media === "display" && (scope === "screen" || scope.startsWith("screen:")))
      || (g.media === "input" && scope === "control")
      || (g.media === "audio" && scope === "system-audio")
      || (g.media === "clipboard" && scope === "clipboard");
    const kind: ResourceKind = consolePart ? "remote" : scope === "terminal" ? "terminal"
      : scope.startsWith("site:") || scope === "sites" ? "sites" : g.media === "storage" ? "files" : "sharing";
    const key = consolePart ? "console" : g.id;
    const label = kind === "remote" ? "Remote Control" : kind === "terminal" ? "Terminal"
      : (g.label || scope || g.media).replace(/^.*?: share /, "");
    const item = group.get(key) ?? {kind, label, rows: [] as T[]};
    if (!item.rows.some(r => r.grant.id === g.id)) item.rows.push(row);
    group.set(key, item);
  }
  return Array.from(groups, ([source, items]) => ({source, items: [...items.values()]}));
}
