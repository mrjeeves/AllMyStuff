import type { Conversation } from "./chat";

// Each caller supplies its own directory and stable selection keys. Finding
// an existing fleet on a mesh doesn't create a chat, connection or grant.
export type FleetChoice = {
  key: string;
  title: string;
  hint?: string;
  peers: readonly { id: string; online: boolean }[];
};

export type FleetFinder = {
  destination: "Chat" | "Sharing";
  fleets: FleetChoice[];
  open: (key: string) => void;
};

export function chatChoices(threads: Conversation[]) {
  return threads.filter(t => t.kind === "fleet" && t.key !== "own" && !t.unavailable && !t.inactive);
}

// Desktop records the displayed mesh name, while the web app records its wire ID.
export function fleetsOnMesh(
  fleets: FleetChoice[],
  mesh: { key: string; label: string },
  networks: (device: string) => readonly string[] | undefined,
) {
  return fleets.filter(fleet => fleet.peers.some(p => p.online &&
    networks(p.id)?.some(name => name === mesh.key || name === mesh.label)));
}
