import type { Installation, Binding, FolderRef } from "./fleet-apps";
import type { Fleet, Direction } from "./sharing-overview";
import type { ShareTarget } from "./sharing-target";

export const directions = { inc: "Shared with me", out: "Shared by me", both: "Both ways" };
export type AppDirection = keyof typeof directions;
type Link = { label: string; target: ShareTarget };
type Party = { id: string; name: string; resources: Link[] };
export type AppSharing = {
  record: Installation;
  kind?: AppDirection;
  caption: string;
  inc: Party[];
  out: Party[];
};

// An invitation isn't a permission. Match the same device and resource as
// Sharing, even when multiple apps use it or only part of a setup is shared.
// This index is for display only. Grants always go through planAppShare.
export function appRelationships(
  records: { record: Installation; refs: (Binding | FolderRef)[] }[], fleets: Fleet[], title: (id: string, name: string) => string,
  canonical: (id: string) => string
) {
  type Match = Link & { id: string; name: string; side: Direction };
  const index = new Map<string, Match[]>();
  const key = (host: string, scope: string) => JSON.stringify([canonical(host), scope]);
  for (const fleet of fleets) {
    if (fleet.id === "mine") continue;
    for (const side of ["inc", "out"] as const) {
      const groups = side === "inc" ? fleet.incoming : fleet.outgoing;
      for (const group of groups) for (const item of group.items) {
        if (item.kind !== "sites" && item.kind !== "files") continue;
        const grant = item.rows[0]?.grant;
        const scope = grant?.capability?.replace(/^[^:]+:/, "");
        if (!scope) continue;
        const id = key(group.source, scope);
        const rows = index.get(id) ?? [];
        rows.push({ id: fleet.id, name: title(fleet.id, fleet.name), side, label: item.label,
          target: { fleet: fleet.id, direction: side, source: group.source, grant: grant.id } });
        index.set(id, rows);
      }
    }
  }
  const result = new Map<string, AppSharing>();
  for (const {record, refs} of records) {
    const parties = { inc: new Map<string, Party>(), out: new Map<string, Party>() };
    for (const ref of refs) {
      const scopes = "site" in ref ? ["site:" + ref.site, "sites"] : ["folder:" + ref.id];
      for (const scope of scopes) for (const row of index.get(key(ref.host, scope)) ?? []) {
        const { id, name, label, target, side } = row;
        const party: Party = parties[side].get(id) ?? { id, name, resources: [] };
        if (!party.resources.some(r => r.target.grant === target.grant && r.target.source === target.source))
          party.resources.push({ label, target });
        parties[side].set(id, party);
      }
    }
    const inc = [...parties.inc.values()], out = [...parties.out.values()];
    const kind = inc.length ? out.length ? "both" : "inc" : out.length ? "out" : undefined;
    const names = (people: Party[]) => people.length > 1 ? people.length + " fleets" : people[0]?.name;
    const caption = [inc.length && "From " + names(inc), out.length && (inc.length ? "To " : "Shared with ") + names(out)]
      .filter(Boolean).join(" · ");
    result.set(record.app.id, { record, kind, caption, inc, out });
  }
  return result;
}
