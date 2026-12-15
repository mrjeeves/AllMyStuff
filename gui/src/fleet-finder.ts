import type { Conversation } from "./chat";

// The graph records the displayed mesh name, while the web app records its
// wire ID. Only filter existing Chat conversations, never synthesize a route.
export function fleetsOnMesh(
  fleets: Conversation[],
  mesh: { key: string; label: string },
  networks: (device: string) => readonly string[] | undefined,
): Conversation[] {
  return fleets.filter(t => t.kind === "fleet" && t.key !== "own" && !t.unavailable && !t.inactive &&
    t.peers.some(p => p.online && networks(p.id)?.some(name => name === mesh.key || name === mesh.label)));
}
