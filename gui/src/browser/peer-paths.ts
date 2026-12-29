import type { BrowserMeshSession } from "./index.mjs";

type Lookup = (peer: string) => BrowserMeshSession | undefined;

// Only for peer-addressed traffic. Fleet administration, support, claiming
// and signed Chat packets bind their own authority or wire network.
export function peerPaths(canonical: (id: string) => string, home: Lookup, direct: Lookup,
  meshes: () => Iterable<BrowserMeshSession>) {
  function* live(peer: string) {
    const fleet = home(peer);
    if (fleet?.hasPeer(peer)) yield fleet;
    const link = direct(peer);
    if (link?.hasPeer(peer)) yield link;
    for (const mesh of meshes()) if (mesh.hasPeer(peer)) yield mesh;
  }
  return {
    first(id: string): BrowserMeshSession | undefined {
      const first = live(canonical(id)).next();
      return first.done ? undefined : first.value;
    },
    send(id: string, channel: string, payload: unknown) {
      const peer = canonical(id);
      for (const session of live(peer)) {
        if (session.sendChannel(peer, channel, payload)) return true;
      }
      return false;
    },
    async probe(id: string) {
      const peer = canonical(id);
      for (const session of live(peer)) {
        try { return await session.probe(peer); }
        catch { /* The session can disappear between lookup and probe. */ }
      }
      throw Error("Device offline");
    },
  };
}
