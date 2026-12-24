// Only the local claiming mesh can be advertised here. Peer authentication
// still runs over the direct data channel and owns the lifetime of the link.
import { LOCAL_CLAIM_NETWORK_ID } from "../types";
import { base32, base32Bytes } from "./browser-identity.mjs";
import { recordSignal } from "./browser-traffic";

export function openLocalDiscovery({ identity, signal, onMessage, onRetry, onAdmitted }) {
  const error = "Can't reach ams.local. Check local network permission and keep an AMS computer on this network.";
  return new Promise((resolve, reject) => {
    let socket, timer, retry, connected = false, ready = false, attempts = 0;
    function send(frame) {
      if (!ready || socket?.readyState !== WebSocket.OPEN || signal.aborted) return;
      socket.send(JSON.stringify(frame));
      recordSignal(LOCAL_CLAIM_NETWORK_ID, frame.kind === "announce", "sent");
    }
    const venue = {
      announce: () => send({ kind: "announce" }),
      direct: (to, kind, fields) => send({ ...fields, to, kind }),
    };
    function stop() {
      clearTimeout(timer);
      clearTimeout(retry);
      socket?.close();
      socket = undefined;
      if (!connected) reject(new Error(error));
    }
    function connect() {
      if (signal.aborted) return stop();
      let ws;
      function lost() {
        if (signal.aborted || ws !== socket) return;
        socket = undefined;
        clearTimeout(timer);
        ws?.close();
        if (!connected && attempts >= 2) return stop();
        if (ready) onRetry?.("Reconnecting to ams.local…");
        ready = false;
        retry = setTimeout(connect, Math.min(1000 * 2 ** Math.min(attempts++, 4), 15000));
      }
      try { ws = socket = new WebSocket("ws://ams.local:47837/ams/local/v1"); }
      catch { return lost(); }
      timer = setTimeout(lost, 6500);
      ws.onclose = ws.onerror = lost;
      let stage = "challenge";
      ws.onmessage = async event => {
        if (signal.aborted || ws !== socket || typeof event.data !== "string" || event.data.length > 65536) return;
        try {
          const frame = JSON.parse(event.data);
          if (stage === "challenge") {
            base32Bytes(frame.challenge, 32);
            stage = "signing";
            const bytes = new TextEncoder().encode("allmystuff/local-discovery/v1|" + frame.challenge + "|" + identity.id);
            const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", identity.privateKey, bytes));
            if (ws !== socket || signal.aborted) return;
            ws.send(JSON.stringify({ device: identity.id, signature: base32(signature) }));
            stage = "admission";
          } else if (!ready) {
            if (stage !== "admission" || frame.ready !== LOCAL_CLAIM_NETWORK_ID) throw Error();
            clearTimeout(timer);
            attempts = 0;
            ready = true;
            if (connected) onAdmitted();
            else { connected = true; resolve(venue); }
          } else {
            if (frame.from === identity.id || !["announce", "offer", "answer", "candidate"].includes(frame.kind)) return;
            if (frame.kind !== "announce" && frame.peer_id !== frame.from) return;
            base32Bytes(frame.from, 32);
            recordSignal(LOCAL_CLAIM_NETWORK_ID, frame.kind === "announce", "received");
            onMessage(frame);
          }
        } catch { if (!ready) lost(); }
      };
    }
    signal.addEventListener("abort", stop, { once: true });
    connect();
  });
}
