import { publicRelays, rememberRelay, standby } from "./relay-policy";
import { MYOWNMESH_SIGNALING } from "./tauri";

// The same signed venue and participant IDs span every socket. No separate
// relay account, directory extension or platform-specific relay API.
export function roomRelays(subscriptions: string[], connected: () => void,
  disconnected: () => void, receive: (frame: unknown[], source: string) => void) {
  const online = new Set<WebSocket>();
  const primary = MYOWNMESH_SIGNALING;
  let stopped = false;
  const failover = standby(publicRelays([primary]), url => dial(url, true), 4_000);
  const stopPrimary = dial(primary, false);

  function dial(url: string, alternate: boolean) {
    let cancelled = false, attempts = 0, socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function lost() {
      if (cancelled || stopped) return;
      clearTimeout(timer);
      const wasLive = socket && online.delete(socket);
      socket = undefined;
      if (!alternate) failover.lost(url);
      if (wasLive && online.size === 0) disconnected();
      if (!stopped) timer = setTimeout(open, Math.min(1000 * 2 ** Math.min(attempts++, 5), 30000));
    }
    function open() {
      if (cancelled || stopped) return;
      let ws: WebSocket;
      try { ws = socket = new WebSocket(url); }
      catch { lost(); return; }
      timer = setTimeout(() => ws.close(), 10000);
      ws.onclose = () => { if (ws === socket) lost(); };
      ws.onerror = () => ws.close();
      ws.onopen = () => {
        if (ws !== socket || cancelled || stopped) return;
        try { for (const sub of subscriptions) ws.send(sub); } catch { ws.close(); }
      };
      const replay: unknown[][] = [];
      ws.onmessage = event => {
        if (ws !== socket || stopped || cancelled || typeof event.data !== "string" || event.data.length > 65536) return;
        let frame;
        try { frame = JSON.parse(event.data); } catch { return; }
        if (!Array.isArray(frame)) return;
        if (frame[0] === "CLOSED") { ws.close(); return; }
        if (frame[0] === "EOSE" && frame[1] === "presence" && !online.has(ws)) {
          clearTimeout(timer);
          attempts = 0;
          online.add(ws);
          if (!alternate) failover.available(url);
          connected();
          for (const item of replay.splice(0)) receive(item,url);
        }
        if (frame[0] === "EVENT") {
          if (online.has(ws)) receive(frame, url);
          else if (replay.length < 64) replay.push(frame);
        }
      };
    }
    open();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (socket) { online.delete(socket); socket.close(); socket = undefined; }
    };
  }
  return {
    send(data: string) {
      for (const ws of online) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        try { ws.send(data); } catch { ws.close(); }
      }
    },
    received: rememberRelay,
    close() { stopped = true; failover.stop(); stopPrimary(); online.clear(); }
  };
}
