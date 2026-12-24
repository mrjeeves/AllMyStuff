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
export function publicRelays(primary: string[], enabled?: boolean, deny: string[] = []) {
  const hosts = primary.map(url => new URL(url).href);
  if (!hosts.length || enabled === false ||
      (enabled !== true && !hosts.every(url => url === "wss://myownmesh.com/"))) return [];
  const allowed = pool.filter(url => !hosts.includes(url) &&
    !deny.some(value => {
      const entry = value.toLowerCase().trim();
      return entry === new URL(url).hostname || entry.replace(/\/$/, "") === url.slice(0,-1);
    }));
  try {
    const last = JSON.parse(localStorage.getItem(remembered) ?? "null");
    const age = Date.now() - last?.at;
    if (age >= 0 && age < lifetime && allowed.includes(last.url))
      return [last.url, ...allowed.filter(url => url !== last.url)];
  } catch { /* Never dial a URL supplied by storage. */ }
  return allowed;
}

// Only count a primary once a subscription is live. The transport supplies
// shutdown functions, so a healthy primary can retire every public socket.
export function standby(urls: string[], start: (url: string) => () => void, grace = 20_000) {
  const live = new Set<string>();
  const cancel = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  function retire() {
    clearTimeout(timer);
    timer = undefined;
    for (const stop of cancel) stop();
    cancel.clear();
  }
  function wait() {
    if (disposed || !urls.length || live.size || timer !== undefined || cancel.size) return;
    timer = setTimeout(() => {
      timer = undefined;
      urls.forEach((url,index) => {
        // Give the last working relay a head start, then ensure that peers
        // with different histories still meet on the common pool.
        const dial = setTimeout(() => {
          if (disposed || live.size) return;
          const stop = start(url);
          if (disposed || live.size) stop();
          else cancel.add(stop);
        },index * 350);
        cancel.add(() => clearTimeout(dial));
      });
    }, grace);
  }
  wait();
  return {
    available(url: string) { live.add(url); retire(); },
    lost(url: string) { live.delete(url); wait(); },
    stop() { disposed = true; retire(); },
  };
}
