import { app } from "./store.svelte";
import { onToolboxHealthChanged, toolboxCachedHealth, type ToolboxCheck } from "./tauri";

export function useToolboxAlerts(enabled: () => boolean = () => true) {
  const priority = { issue: 0, attention: 1, unknown: 2, passed: 3 };
  let alerts = $state<ToolboxCheck[]>([]);
  const issue = $derived(alerts.some((check) => check.state === "issue"));
  const description = $derived(alerts.map((check) =>
    check.state === "unknown" ? `${check.title} unavailable` : check.title).join(", "));

  $effect(() => {
    if (!enabled() || !app.backendConnected) {
      alerts = [];
      return;
    }
    let active = true;
    let reading = false;
    let queued = false;
    let unsubscribe: (() => void) | undefined;

    async function refresh() {
      if (!active || document.hidden) return;
      if (reading) {
        queued = true;
        return;
      }
      reading = true;
      try {
        const { checks } = await toolboxCachedHealth();
        if (!active) return;
        alerts = checks.filter((check) => check.state !== "passed")
          .sort((a, b) => priority[a.state] - priority[b.state]);
      } catch {
        // A missed reading is not a Wizard result. Keep the last known status.
      } finally {
        reading = false;
        if (queued) {
          queued = false;
          void refresh();
        }
      }
    }

    // Subscribe before reading so a completed scan cannot leave a stale badge.
    void onToolboxHealthChanged(refresh).then((stop) => {
      if (active) unsubscribe = stop;
      else stop();
    }).catch(() => {}).finally(refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      unsubscribe?.();
      document.removeEventListener("visibilitychange", refresh);
    };
  });
  return { get alerts() { return alerts; }, get issue() { return issue; }, get description() { return description; } };
}
