// A small common subset of the pinned MoM public pool. Keep a shared first
// choice for fresh installs. Only the built-in service opts in by default.
const pool = ["wss://nos.lol/", "wss://relay.primal.net/", "wss://relay.snort.social/"];
const remembered = "ams.signal.last-good.v1";
const lifetime = 6 * 60 * 60 * 1000;

export function rememberRelay(url: string) {
  if (!pool.includes(url)) return;
  try { localStorage.setItem(remembered, JSON.stringify({ url, at: Date.now() })); }
  catch { /* Private browsing can disable storage. */ }
}
// A Venue is a signaling surface at a specific connection point. STUN and
// TURN are ICE services, not additional discovery paths.
export function venueKey(surface: string, endpoint: string) {
  const input = endpoint.trim();
  try { return JSON.stringify([surface, new URL(input).href]); }
  catch { return JSON.stringify([surface, input]); }
}
export function defaultPublicFallback(servers: string[]) {
  return servers.length > 0 && servers.every(url =>
    venueKey("nostr", url) === venueKey("nostr", "wss://myownmesh.com"));
}
export function publicRelays(primary: string[], enabled?: boolean, deny: string[] = [], preferRecent = true) {
  const hosts = primary.map(url => new URL(url).href);
  if (!hosts.length || enabled === false ||
      (enabled !== true && !defaultPublicFallback(hosts))) return [];
  const allowed = pool.filter(url => !hosts.includes(url) &&
    !deny.some(value => {
      const entry = value.toLowerCase().trim();
      return entry === new URL(url).hostname || entry.replace(/\/$/, "") === url.slice(0,-1);
    }));
  if (!preferRecent) return allowed;
  try {
    const last = JSON.parse(localStorage.getItem(remembered) ?? "null");
    const age = Date.now() - last?.at;
    if (age >= 0 && age < lifetime && allowed.includes(last.url))
      return [last.url, ...allowed.filter(url => url !== last.url)];
  } catch { /* Never dial a URL supplied by storage. */ }
  return allowed;
}

// Browser meshes pass the shared MoM recovery machine. Short-lived room
// matching also runs in desktop WebViews without a browser WASM runtime.
interface Recovery {
  update(url: string, up: boolean, now: number): void;
  next_ms(active: boolean, now: number, grace?: number): number | undefined;
  free(): void;
}

export function standby(urls: string[], start: (url: string) => () => void, grace?: number, policy?: Recovery) {
  const live = new Set<string>();
  const cancel = new Set<() => void>();
  const epoch = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  function retire() {
    for (const stop of cancel) stop();
    cancel.clear();
  }
  function reconcile() {
    if (disposed || !urls.length) return;
    clearTimeout(timer);
    const active = cancel.size > 0;
    const delay = policy ? policy.next_ms(active, performance.now() - epoch, grace)
      : live.size ? (active ? 0 : undefined) : active ? undefined : grace ?? 20_000;
    if (delay === undefined) return;
    if (delay > 0) {
      timer = setTimeout(policy ? reconcile : activate, delay);
    } else if (active) retire();
    else activate();
  }
  function activate() {
    if (disposed || live.size || cancel.size) return;
    urls.forEach((url, index) => {
      const dial = setTimeout(() => {
        if (disposed || !cancel.size) return;
        const stop = start(url);
        if (disposed || !cancel.size) stop();
        else cancel.add(stop);
      }, index * 350);
      cancel.add(() => clearTimeout(dial));
    });
  }
  function update(url: string, up: boolean) {
    if (disposed || up === live.has(url)) return;
    if (up) live.add(url);
    else live.delete(url);
    policy?.update(url, up, performance.now() - epoch);
    reconcile();
  }
  reconcile();
  return {
    available(url: string) { update(url, true); },
    lost(url: string) { update(url, false); },
    stop() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      retire();
      policy?.free();
    },
  };
}
