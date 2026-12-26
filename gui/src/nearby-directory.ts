import { readable } from "svelte/store";
import { isTauri, MYOWNMESH_SIGNALING } from "./tauri";
import { canonicalNodeId } from "./device-presence";
import { base32Bytes } from "./browser/browser-identity.mjs";

export type Candidate = { id: string; number: string };
type Reader = {
  subscriptions: string[];
  receive(raw: string): Promise<Candidate | null>;
  close(): void;
};
type Presence = {
  subscriptions(now: number, discovery: boolean): string[];
  receive(raw: string, now: number): string | undefined;
  free(): void;
};

const now = () => Math.floor(Date.now() / 1000);

// Use the normal Connect Number announcement, with no extra discovery
// broadcast, local socket, user mesh or peer connection. The codec verifies
// the signed event and room. A relay hint never authenticates the device.
async function openReader(): Promise<Reader> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return {
      subscriptions: await invoke<string[]>("nearby_directory", { value: null }),
      receive: value => invoke("nearby_directory", { value }),
      close() {},
    };
  }
  const { loadBrowserCore } = await import("./browser/browser-presence");
  const core = await loadBrowserCore();
  const { BrowserVenue } = core as typeof core & { BrowserVenue: new (room: string, id: string) => Presence };
  const venue = new BrowserVenue(core.browser_support_directory(), crypto.randomUUID());
  return {
    subscriptions: venue.subscriptions(now(), true),
    async receive(raw) {
      const message = JSON.parse(venue.receive(raw, now()) ?? "null");
      if (message?.kind !== "announce") return null;
      return { id: message.from, number: core.browser_support_number(message.from) };
    },
    close: () => venue.free(),
  };
}

// Only the first-party signaling server marks live announcements by
// network origin. Do not take this unsigned hint from fallback relays.
export const nearbyDirectory = readable<Candidate[]>([], set => {
  const seen = new Map<string, { number: string; at: number }>();
  let socket: WebSocket | undefined;
  let reader: Reader | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const fresh = (at: number) => Number.isSafeInteger(at) && at > now() - 90 && at <= now() + 10;
  function update() {
    const items: Candidate[] = [];
    for (const [id, item] of seen) {
      if (fresh(item.at)) items.push({ id, number: item.number });
      else seen.delete(id);
    }
    set(items);
  }
  function stop() {
    generation++;
    clearTimeout(retry);
    clearTimeout(timeout);
    socket?.close();
    socket = undefined;
    reader?.close();
    reader = undefined;
    seen.clear();
    set([]);
  }
  function retryLater() {
    stop();
    retry = setTimeout(start, 10_000);
  }
  async function start() {
    stop();
    if (document.hidden || !navigator.onLine) return;
    const token = generation;
    try {
      const codec = await openReader();
      if (token !== generation) return codec.close();
      reader = codec;
      const ws = socket = new WebSocket(MYOWNMESH_SIGNALING);
      timeout = setTimeout(() => ws.close(), 10000);
      let pending = 0;
      ws.onopen = () => {
        if (ws !== socket) return;
        clearTimeout(timeout);
        for (const sub of codec.subscriptions) ws.send(sub);
      };
      ws.onerror = () => ws.close();
      ws.onclose = () => { if (ws === socket) retryLater(); };
      ws.onmessage = async ({ data }) => {
        if (ws !== socket || typeof data !== "string" || data.length > 8192 || pending >= 64) return;
        pending++;
        try {
          const [op, sub, event] = JSON.parse(data);
          if (op === "CLOSED") return ws.close();
          if (op !== "EVENT" || sub !== "presence" || !fresh(event?.created_at)) return;
          // Skip unrelated traffic before invoking the native verifier.
          // Only a verified later event can remove a previous suggestion.
          if (event.mom_scope === "remote") {
            if (!seen.size || !seen.has(canonicalNodeId(JSON.parse(event.content).from))) return;
          } else if (event.mom_scope !== "nearby") return;
          const result = await codec.receive(data);
          if (ws !== socket || !result || !/^\d{9}$/.test(result.number)) return;
          const id = canonicalNodeId(result.id);
          base32Bytes(id, 32);
          const prior = seen.get(id);
          if (prior && prior.at >= event.created_at) return;
          if (event.mom_scope === "remote") {
            if (seen.delete(id)) update();
          } else if (prior || seen.size < 64) {
            seen.set(id, { number: result.number, at: event.created_at });
            if (!prior) update();
          }
        } catch { /* Ignore malformed or unrelated announcements. */ }
        finally { pending--; }
      };
    } catch {
      if (token === generation) retryLater();
    }
  }
  const expiry = setInterval(() => {
    if ([...seen.values()].some(item => !fresh(item.at))) update();
  }, 5000);
  document.addEventListener("visibilitychange", start);
  window.addEventListener("online", start);
  window.addEventListener("offline", stop);
  void start();
  return () => {
    document.removeEventListener("visibilitychange", start);
    window.removeEventListener("online", start);
    window.removeEventListener("offline", stop);
    clearInterval(expiry);
    stop();
  };
});
