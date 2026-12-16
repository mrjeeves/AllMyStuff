// The desktop only translates signaling to MyOwnMesh mDNS. It never gets
// the browser key, claim frames, WebRTC data or a choice of network.
import { LOCAL_CLAIM_NETWORK_ID } from "../types";
import { base32, base32Bytes } from "./browser-identity.mjs";
import { recordSignal } from "./browser-traffic";

export function openLocalDiscovery({ identity, nearby, signal, onMessage, onClose }) {
  const host = nearby ? "allmystuff.local" : "127.0.0.1";
  const socket = new WebSocket("ws://" + host + ":47837/ams/local/v1");
  return new Promise((resolve, reject) => {
    let signed = false, ready = false, ended = false;
    function stop(reason) {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      socket.close();
      if (ready) onClose(reason);
      else reject(new Error(reason));
    }
    function send(frame) {
      if (socket.readyState !== WebSocket.OPEN || ended) return;
      socket.send(JSON.stringify(frame));
      recordSignal(LOCAL_CLAIM_NETWORK_ID, frame.kind === "announce", "sent");
    }
    const failure = "Couldn't reach AMS on " + host + ". Check the discovery command and the site's local network permission.";
    const timer = setTimeout(() => stop(failure), 20000);
    signal.addEventListener("abort", () => stop("Local discovery stopped."), { once: true });
    socket.addEventListener("close", () => stop(ready ? "Local discovery disconnected." : failure));
    socket.addEventListener("error", () => stop(failure));
    socket.addEventListener("message", async event => {
      if (ended || typeof event.data !== "string" || event.data.length > 65536) return;
      try {
        const frame = JSON.parse(event.data);
        if (!signed) {
          base32Bytes(frame.challenge, 32);
          signed = true;
          const bytes = new TextEncoder().encode("allmystuff/local-discovery/v1|" + frame.challenge + "|" + identity.id);
          const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", identity.privateKey, bytes));
          if (!ended) socket.send(JSON.stringify({ device: identity.id, signature: base32(signature) }));
        } else if (!ready) {
          if (frame.ready !== LOCAL_CLAIM_NETWORK_ID) throw new Error();
          clearTimeout(timer);
          ready = true;
          resolve({
            announce: () => send({ kind: "announce" }),
            direct: (to, kind, fields) => send({ ...fields, to, kind }),
          });
        } else {
          if (frame.from === identity.id || !["announce", "offer", "answer", "candidate"].includes(frame.kind)) return;
          if (frame.kind !== "announce" && frame.peer_id !== frame.from) return;
          try { base32Bytes(frame.from, 32); } catch { return; }
          recordSignal(LOCAL_CLAIM_NETWORK_ID, frame.kind === "announce", "received");
          onMessage(frame);
        }
      } catch {
        if (!ready) stop("AMS could not verify the local discovery connection.");
      }
    });
  });
}
