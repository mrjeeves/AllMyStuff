import { publicRelays, rememberRelay, standby } from "../relay-policy";
import { subscribeRoom } from "./browser-relay.mjs";
import { recordSignal } from "./browser-traffic";
import { loadBrowserCore } from "./browser-presence";

const seconds = () => Math.floor(Date.now() / 1000);

// The mesh owns the peer connections. A socket only owns a signaling
// subscription. Repair it in place, without recreating any RTC channels.
export async function openBrowserVenue({
  mesh, relay, relays, deviceId, signal, onMessage, onClose, discoveryOnly = false,
  onAdmitted, onRetry, hasPeers = () => false, publicFallback, denylist,
}) {
  const { BrowserVenue, BrowserRelayRetry } = await loadBrowserCore();
  signal.throwIfAborted();
  const addresses = [...new Set(relays?.length ? relays : [relay])];
  // All sockets publish the same signed event. One codec deduplicates
  // messages received through more than one relay.
  const codec = new BrowserVenue(mesh, deviceId);
  const sockets = new Set();
  const pending = new Set();
  const backup = publicRelays(addresses, publicFallback, denylist);
  let failover;
  let opened = false;
  let stopped = false;

  function stop() {
    if (stopped) return;
    stopped = true;
    failover?.stop();
    for (const cancel of pending) cancel();
    pending.clear();
    sockets.clear();
    codec.free();
  }

  function send(kind, to, fields = {}) {
    if (stopped || !sockets.size) return;
    const data = codec.publish(to, JSON.stringify({ ...fields, kind, peer_id: deviceId }), seconds());
    if (!data) return;
    for (const socket of sockets) socket.send({ text: data, announce: kind === "announce" });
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

    // Short foreground lookups and the receiving side of a support
    // request must have time to meet. Saved meshes use MoM's normal grace.
    failover = standby(backup, url => attach(url, true), onRetry ? 20_000 : 4_000);
    for (const url of addresses) attach(url, false);

    function attach(url, alternate) {
      const scope = new AbortController();
      let cancelled = false;
      let socket, timer, admitted, refusal;
      let attempted = false, checking = false;
      const retry = new BrowserRelayRetry(mesh, deviceId, url);
      const cancel = () => {
        if (cancelled) return;
        cancelled = true;
        scope.abort();
        pending.delete(cancel);
        sockets.delete(socket);
        clearTimeout(timer);
        socket?.close();
        retry.free();
      };
      pending.add(cancel);

      function lost() {
        if (stopped || cancelled) return;
        if (!alternate) failover.lost(url);
        clearTimeout(timer);
        sockets.delete(socket);
        socket = undefined;
        if (!alternate && !attempted) { attempted = true; initial--; }
        if (!initial && !sockets.size && !hasPeers()) {
          const reason = refusal || (opened ? "The venue disconnected." :
            "Couldn't open the venue. Check its address and TLS certificate.");
          // A saved mesh owns this retry state for its entire lifetime, even
          // before its first peer arrives. One-shot lookups still fail fast.
          if (!onRetry && !backup.length) {
            stop();
            if (!opened) reject(new Error(reason));
            else onClose(reason);
            return;
          }
          onRetry?.(reason);
          if (stopped) return;
        }
        const elapsed = admitted === undefined ? 0 : performance.now() - admitted;
        timer = setTimeout(connect, retry.retry_ms(elapsed));
      }
      function connect() {
        if (stopped || cancelled) return;
        admitted = undefined;
        checking = false;
        refusal = undefined;
        try {
          socket = subscribeRoom({
            url, device: deviceId, mesh, shared: !!onRetry && !discoveryOnly,
            subscriptions: () => codec.subscriptions(seconds(), discoveryOnly),
            opened(current) {
              if (stopped || socket !== current) return;
              if (!alternate && !attempted) { attempted = true; initial--; }
              sockets.add(current);
              // Presence replay may require a reply before EOSE.
              if (!opened) { opened = true; resolve(channel); }
            },
            sent: announce => recordSignal(mesh, announce, "sent"),
            lost, message,
          });
        } catch { lost(); return; }
        timer = setTimeout(() => socket?.close(), 10_000);
      }

      function message(frame) {
        if (stopped || cancelled || !socket) return;
        const [kind, sub] = frame;
        if (kind === "EOSE" && sub === "presence" && (admitted === undefined || checking)) {
          clearTimeout(timer);
          checking = false;
          admitted ??= performance.now();
          if (!alternate) failover.available(url);
          onAdmitted?.();
        } else if (kind === "CLOSED") {
          refusal = "The venue refused the mesh subscription.";
          socket.close();
        } else if (kind === "NOTICE" && sub === "too many connections from your address") {
          refusal = "The venue reached its connection limit for this network.";
        } else if (kind === "NOTICE" && typeof sub === "string" && sub.startsWith("rate limit exceeded")) {
          refusal = "The venue limited signaling traffic.";
        } else if (kind === "EVENT") {
          const raw = codec.receive(JSON.stringify(frame), seconds());
          if (!raw) return;
          const received = JSON.parse(raw);
          if (discoveryOnly && received.kind !== "announce") return;
          if (alternate && received.from !== deviceId) rememberRelay(url);
          recordSignal(mesh, received.kind === "announce", "received");
          onMessage(received);
        }
      }

      // A suspended Home Screen tab can resume with an apparently open
      // socket. Refresh presence in place and reuse the admission
      // deadline. Leave working RTC channels and any active backoff alone.
      if (onRetry) {
        const resume = () => {
          if (stopped || checking || document.hidden || !socket || admitted === undefined) return;
          checking = true;
          clearTimeout(timer);
          timer = setTimeout(() => socket?.close(), 10_000);
          socket.subscribe();
        };
        document.addEventListener("visibilitychange", resume, { signal: scope.signal });
        window.addEventListener("online", resume, { signal: scope.signal });
      }
      connect();
      return cancel;
    }
  });
}
