import { onMount, untrack } from "svelte";
import { app } from "./store.svelte";
import { isMobile, isTauri, onToolboxHealthChanged, toolboxCachedHealth, toolboxHealth } from "./tauri";
import { readToolboxStatus, saveToolboxStatus, toolboxOverview, toolboxSchedule, type ToolboxStatus } from "./toolbox-status";

let latest = $state.raw<ToolboxStatus>();

// The main window owns scheduling even when the user is on Devices. Neither
// visiting Support nor opening another window should schedule a second scan.
export function monitorToolbox(mainWindow: boolean) {
  if (!mainWindow || !isTauri() || isMobile()) return;
  latest = readToolboxStatus();
  let active = true;
  let scanning = false;
  let revision = 0;

  function publish(value: ToolboxStatus) {
    if (!active || !value.checks.length) return;
    latest = value;
    saveToolboxStatus(value);
  }

  const schedule = toolboxSchedule(async () => {
    if (scanning) return;
    scanning = true;
    revision++;
    try {
      const result = await toolboxHealth("local");
      publish({ ...result, checkedAt: Date.now() });
    } catch (reason) {
      console.warn("Couldn't refresh local Toolbox status", reason);
    } finally {
      scanning = false;
    }
  });

  async function changed() {
    // A manual refresh, a repair, or a technician can update the node cache.
    if (scanning || !active) return;
    const request = ++revision;
    try {
      const { checks } = await toolboxCachedHealth();
      if (request === revision) publish({ checks, checkedAt: Date.now(), elevated: latest?.elevated ?? false });
    } catch { /* Keep the last successful check and its original timestamp. */ }
  }

  $effect(() => {
    const connected = app.backendConnected;
    untrack(() => schedule.setConnected(connected));
  });

  onMount(() => {
    let unsubscribe = () => {};
    void onToolboxHealthChanged(changed).then(stop => {
      if (active) unsubscribe = stop;
      else stop();
    }).catch(reason => console.warn("Can't listen for Toolbox updates", reason));
    window.addEventListener("focus", schedule.wake);
    window.addEventListener("pageshow", schedule.wake);
    document.addEventListener("visibilitychange", schedule.wake);
    return () => {
      active = false;
      schedule.setConnected(false);
      unsubscribe();
      window.removeEventListener("focus", schedule.wake);
      window.removeEventListener("pageshow", schedule.wake);
      document.removeEventListener("visibilitychange", schedule.wake);
    };
  });
}

export function useToolboxAlerts() {
  const priority = { issue: 0, attention: 1, unknown: 2, passed: 3 };
  const alerts = $derived(latest
    ? toolboxOverview(latest.checks, app.localNode?.summary?.os || navigator.platform).alerts
      .sort((a, b) => priority[a.state] - priority[b.state]) : []);
  const issue = $derived(alerts.some(check => check.state === "issue"));
  const description = $derived(alerts.map(check =>
    check.state === "unknown" ? `${check.title} unavailable` : check.title).join(", "));
  return {
    get alerts() { return alerts; },
    get issue() { return issue; },
    get description() { return description; },
    get checkedAt() { return latest?.checkedAt; },
  };
}
