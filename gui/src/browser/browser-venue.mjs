import { recordSignal } from "./browser-traffic";
import { loadBrowserCore } from "./browser-presence";

const seconds = () => Math.floor(Date.now() / 1000);

// The mesh owns the peer connections. A socket only owns a signaling
// subscription. Repair it in place, without recreating any RTC channels.
export async function openBrowserVenue({
  mesh, relay, relays, deviceId, signal, onMessage, onClose, discoveryOnly = false,
  onAdmitted, onRetry, hasPeers = () => false,
}) {
  const { BrowserVenue, BrowserRelayRetry } = await loadBrowserCore();
  signal.throwIfAborted();
  const addresses = [...new Set(relays?.length ? relays : [relay])];
  // All sockets publish the same signed event. One codec deduplicates
  // messages received through more than one relay.
  const codec = new BrowserVenue(mesh, deviceId);
  const sockets = new Set();
  const pending = new Set();
  let opened = false;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    for (const cancel of pending) cancel();
    pending.clear();
    sockets.clear();
    codec.free();
  }

  function send(kind, to, fields = {}) {
    if (stopped || !sockets.size) return;
    const data = codec.publish(to, JSON.stringify({ ...fields, kind, peer_id: deviceId }), seconds());
    if (!data) return;
    for (const socket of sockets) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      try {
        socket.send(data);
        recordSignal(mesh, kind === "announce", "sent");
      } catch { socket.close(); }
    }
  }
  const channel = {
    announce: () => send("announce"),
    direct: (peer, kind, fields) => send(kind, peer, fields),
  };

  return new Promise((resolve, reject) => {
    let initial = addresses.length;
    signal.addEventListener("abort", () => {
      stop();
      reject(signal.reason);
    }, { once: true });

    for (const url of addresses) {
      let socket, timer, admitted, refusal;
      let attempted = false;
      const retry = new BrowserRelayRetry(mesh, deviceId, url);
      const cancel = () => {
        clearTimeout(timer);
        socket?.close();
        retry.free();
      };
      pending.add(cancel);

      function lost() {
        if (stopped) return;
        clearTimeout(timer);
        sockets.delete(socket);
        socket = undefined;
        if (!attempted) { attempted = true; initial--; }
        if (!initial && !sockets.size && !hasPeers()) {
          const reason = refusal || (opened ? "The venue disconnected." :
            "Couldn't open the venue. Check its address and TLS certificate.");
          // A saved mesh owns this retry state for its entire lifetime, even
          // before its first peer arrives. One-shot lookups still fail fast.
          if (!onRetry) {
            stop();
            if (!opened) reject(new Error(reason));
            else onClose(reason);
            return;
          }
          onRetry(reason);
          if (stopped) return;
        }
        const elapsed = admitted === undefined ? 0 : performance.now() - admitted;
        timer = setTimeout(connect, retry.retry_ms(elapsed));
      }
      function connect() {
        if (stopped) return;
        admitted = undefined;
        refusal = undefined;
        try { socket = new WebSocket(url); }
        catch { lost(); return; }
        const current = socket;
        timer = setTimeout(() => current.close(), 10_000);
        current.addEventListener("close", lost, { once: true });
        current.addEventListener("open", () => {
          if (stopped || socket !== current) return;
          try {
            for (const sub of codec.subscriptions(seconds(), discoveryOnly)) current.send(sub);
          } catch { current.close(); return; }
          if (!attempted) { attempted = true; initial--; }
          sockets.add(current);
          // Replayed presence may arrive before EOSE. Make the channel
          // available for replies, but don't report a successful join yet.
          if (!opened) { opened = true; resolve(channel); }
        }, { once: true });
        current.addEventListener("message", event => {
          if (stopped || socket !== current || typeof event.data !== "string" || event.data.length > 65_536) return;
          if (/^\s*\[\s*"(EOSE|NOTICE|CLOSED)"/.test(event.data)) {
            let frame;
            try { frame = JSON.parse(event.data); } catch { return; }
            const [kind, sub] = frame;
            if (kind === "EOSE" && sub === "presence" && admitted === undefined) {
              clearTimeout(timer);
              admitted = performance.now();
              onAdmitted?.();
            } else if (kind === "CLOSED" && (sub === "presence" || sub === "negotiation")) {
              refusal = "The venue refused the mesh subscription.";
              current.close();
            } else if (kind === "NOTICE" && sub === "too many connections from your address") {
              refusal = "The venue reached its connection limit for this network.";
            } else if (kind === "NOTICE" && typeof sub === "string" && sub.startsWith("rate limit exceeded")) {
              refusal = "The venue limited signaling traffic.";
            }
            return;
          }
          const raw = codec.receive(event.data, seconds());
          if (!raw) return;
          const message = JSON.parse(raw);
          if (discoveryOnly && message.kind !== "announce") return;
          recordSignal(mesh, message.kind === "announce", "received");
          onMessage(message);
        });
      }
      connect();
    }
  });
}
