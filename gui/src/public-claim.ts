import type { SessionSnapshot } from "./tauri";

type Profile = Pick<NonNullable<SessionSnapshot["peers"]>[number],
  "node" | "label" | "owner" | "fleet_name" | "fleet_owner">;

// Only count live peers on the reviewed meshes. A fleet owner can also be
// visible in person, or several members can advertise the same absent owner.
// Names are descriptive, never identifiers.
export function visibleFleets(
  visible: Set<string>, profiles: Profile[], canonical: (id: string) => string,
): string[] {
  const peers = new Map(profiles.map(p => [canonical(p.node), p]));
  const fleets = new Map<string, string>();
  for (const id of visible) {
    const peer = peers.get(id);
    if (!peer || !(peer.owner || peer.fleet_name || peer.fleet_owner)) continue;
    let root = id;
    const seen = new Set<string>();
    while (!seen.has(root)) {
      seen.add(root);
      const owner = peers.get(root)?.owner;
      if (!owner) break;
      root = canonical(owner);
    }
    const owner = peers.get(root);
    const name = owner?.fleet_name || peer.fleet_name || owner?.fleet_owner || peer.fleet_owner;
    if (name || !fleets.has(root)) fleets.set(root, name || owner?.label || "Unnamed fleet");
  }
  return [...fleets.values()].sort((a, b) => a.localeCompare(b));
}
