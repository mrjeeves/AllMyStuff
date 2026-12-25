// Only short-lived, app-scoped session IDs belong here. A route is a hint
// for sorting players, never evidence of identity or approval.
export type PlayerSource = "local" | "nearby" | "online";
export type RoomPlayer = { id: string; source: PlayerSource };
const priority = { local: 0, nearby: 1, online: 2 };
const lifetime = 30_000; // Two missed 12s announcements plus a little jitter.

const colors = [
  ["Amber", 40], ["Coral", 14], ["Indigo", 240], ["Jade", 152],
  ["Lilac", 278], ["Mint", 172], ["Ruby", 345], ["Sky", 204],
] as const;
const animals = ["Fox","Falcon","Badger","Koala","Panda","Tiger","Otter","Robin"];

export function playerTag(id: string) {
  const n = parseInt(id.slice(0, 6), 16);
  const [color, hue] = colors[n % colors.length];
  const name = color + " " + animals[(n >> 3) % animals.length] + " " + String((n >> 6) % 100).padStart(2, "0");
  return {name, hue};
}

export function roomPlayers() {
  const peers = new Map<string, Partial<Record<PlayerSource, number>>>();
  function list(now = Date.now()): RoomPlayer[] {
    const result: RoomPlayer[] = [];
    for (const [id, seen] of peers) {
      const source = (["local", "nearby", "online"] as const).find(s => (seen[s] ?? 0) > now);
      if (source) result.push({ id, source });
      else peers.delete(id);
    }
    return result.sort((a, b) => priority[a.source] - priority[b.source]);
  }
  return {
    list,
    seen(id: string, source: PlayerSource, sent: number, now = Date.now()) {
      // Relays replay a presence history. Don't give an old announcement
      // a new lifetime, even if it arrives on another path.
      const until = Math.min(now, sent) + lifetime;
      if (!Number.isFinite(until) || until <= now) return;
      const paths = peers.get(id) ?? {};
      paths[source] = Math.max(paths[source] ?? 0, until);
      peers.set(id, paths);
    },
    remove(id: string) { peers.delete(id); },
    lost(path: "local" | "online") {
      for (const seen of peers.values()) {
        delete seen[path];
        if (path === "online") delete seen.nearby;
      }
    },
  };
}
