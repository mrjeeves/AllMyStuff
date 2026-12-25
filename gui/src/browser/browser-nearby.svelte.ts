import type { LocalDiscovery } from "./browser-workspace";

// This browser's choice only. A grant lets us look for peers, never offer this
// device for claiming. Browsers without a query API still need one explicit tap.
const key = "allmystuff.nearby.v1";

export function nearbyDiscovery(current: () => LocalDiscovery, discover: (mode: "nearby" | null) => void) {
  let choice = $state<string | null>(null);
  let permission = $state<PermissionState | "unknown">("unknown");
  let asking = $state(false);
  let paused = $state(false);
  let watched: PermissionStatus | undefined;
  let generation = 0;
  let suspended = false;
  let sessionOnly = false;

  function save(value: "on" | "off") {
    choice = value;
    try { localStorage.setItem(key, value); } catch { sessionOnly = true; }
  }

  function watch(status?: PermissionStatus) {
    watched?.removeEventListener("change", changed);
    watched = status;
    watched?.addEventListener("change", changed);
  }

  function connect() {
    asking = false;
    if (current().phase === "idle") discover("nearby");
  }

  function changed() {
    const before = permission;
    permission = watched?.state ?? "unknown";
    if (permission === "denied" || (before === "granted" && permission !== "granted")) {
      if (current().phase !== "idle") discover(null);
    }
    if (suspended || document.hidden || paused || choice === "off") return;
    if (permission === "granted" || (permission === "unknown" && choice === "on")) connect();
    else asking = permission !== "denied" && current().phase === "idle";
  }

  async function check() {
    if (suspended) return;
    const request = ++generation;
    try { if (!sessionOnly) choice = localStorage.getItem(key); } catch { /* Keep the in-memory setting. */ }
    if (choice === "off") {
      watch();
      asking = false;
      if (current().phase !== "idle") discover(null);
      return;
    }
    if (document.hidden) return;
    let status: PermissionStatus | undefined;
    try {
      status = await navigator.permissions?.query({ name: "local-network" as PermissionName });
    } catch { /* Some browsers only ask when the user initiates a connection. */ }
    if (request !== generation) return;
    watch(status);
    changed();
  }

  function start() {
    ++generation;
    paused = false;
    save("on");
    connect();
    // If the OS prompt changes permission, keep following grant/revocation.
    if (!watched) void check();
  }

  function stop(remember = false) {
    ++generation;
    asking = false;
    paused = true;
    if (remember) {
      save("off");
      watch();
    }
    discover(null);
  }

  function listen() {
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    window.addEventListener("storage", event => {
      if (event.key !== key) return;
      paused = false;
      void check();
    });
    window.addEventListener("pagehide", () => {
      suspended = true;
      ++generation;
      watch();
      discover(null);
    });
    window.addEventListener("pageshow", event => {
      if (!event.persisted) return;
      // The workspace reconnects immediately after a page cache restore.
      suspended = false;
    });
    void check();
  }

  return {
    get asking() { return asking; },
    get blocked() { return permission === "denied"; },
    get off() { return choice === "off"; },
    get paused() { return paused; },
    start, stop, listen, check,
  };
}
