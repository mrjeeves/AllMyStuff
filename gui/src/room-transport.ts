import { roomRelays } from "./room-relays";
import { isTauri, MYOWNMESH_SIGNALING } from "./tauri";
import type { PlayerSource } from "./room-players";

// One signed presence and one participant ID, even on a computer with
// both a local bridge and a public relay. A failed bridge is optional.
export function roomTransport(
  route: boolean | "browse", mesh: string, subscriptions: string[],
  connected: () => void, lost: (path: "local" | "online", offline: boolean) => void,
  receive: (frame: unknown[], source: PlayerSource, url?: string) => void,
) {
  let stopped = false, online = false;
  let lan: WebSocket | undefined;
  const local = () => lan?.readyState === WebSocket.OPEN;
  const relays = route === true ? undefined : roomRelays(subscriptions, () => {
    online = true;
    connected();
  }, () => {
    online = false;
    lost("online", !local());
  }, (frame, url) => {
    const hint = (frame[2] as { mom_scope?: unknown })?.mom_scope;
    receive(frame, url === MYOWNMESH_SIGNALING && hint === "nearby" ? "nearby" : "online", url);
  });

  if (route && isTauri()) {
    try {
      const ws = lan = new WebSocket("ws://ams.local:47837/ams/rooms/v1/" + mesh);
      ws.onopen = () => {
        if (stopped) return;
        for (const sub of subscriptions) ws.send(sub);
        connected();
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => { if (!stopped) lost("local", !online); };
      ws.onmessage = ({ data }) => {
        if (stopped || typeof data !== "string" || data.length > 65536) return;
        try {
          const frame = JSON.parse(data);
          if (frame?.[0] === "CLOSED") ws.close();
          else if (frame?.[0] === "EVENT") receive(frame, "local");
        } catch { /* Ignore malformed frames. */ }
      };
    } catch {
      if (!relays) throw Error("Local bridge unavailable.");
    }
  }
  return {
    send(data: string, path: "all" | "local" | "online") {
      if (path !== "local") relays?.send(data);
      if (path !== "online" && local()) lan?.send(data);
    },
    received(url: string) { relays?.received(url); },
    close() {
      stopped = true;
      lan?.close();
      relays?.close();
    },
  };
}
