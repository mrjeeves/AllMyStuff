import { app } from "./store.svelte";
import { agentSkillIntegrations, cecStatus, isMobile, isTauri, machineDisks } from "./tauri";
import type { FeaturePreviewData } from "./workspace-feature-previews";
import type { WorkspaceFeatureId } from "./workspace-features";

/** The grid and the open navigation preview share the same native data. */
export function useFeaturePreviewData(
  needed: (feature: WorkspaceFeatureId) => boolean,
  performanceHistory: () => FeaturePreviewData["performance"],
  performanceTemperatures: () => FeaturePreviewData["performanceTemperatures"],
): FeaturePreviewData {
  const data = $state<FeaturePreviewData>({
    get performance() { return performanceHistory(); },
    get performanceTemperatures() { return performanceTemperatures(); },
  });

  $effect(() => {
    if (!needed("support") || !isTauri() || !app.backendConnected) return;
    // A session transition invalidates the active-session snapshot.
    const sessions = app.cecSessions;
    let current = true;
    void cecStatus().then((status) => {
      if (current && app.cecSessions === sessions && status) data.support = status;
    });
    return () => { current = false; };
  });

  $effect(() => {
    if (!needed("agents") || !isTauri() || isMobile()) return;
    let current = true;
    void agentSkillIntegrations().then((items) => {
      if (current && items) data.agents = items;
    }).catch(() => { /* Older desktop builds may not have this command. */ });
    return () => { current = false; };
  });

  $effect(() => {
    if (!needed("always-on") || !isTauri() || isMobile() || !app.backendConnected) return;
    void app.loadServiceStatus();
    void app.loadAutostart();
  });

  let diskRequest: ReturnType<typeof machineDisks> | undefined;
  $effect(() => {
    if (!needed("files") || !isTauri() || isMobile()) return;
    let current = true;
    let reading = false;
    let timer: number | undefined;

    const refresh = async () => {
      if (document.hidden || reading) return;
      reading = true;
      window.clearTimeout(timer);
      diskRequest ??= machineDisks().finally(() => { diskRequest = undefined; });
      const volumes = await diskRequest;
      reading = false;
      if (!current) return;
      if (volumes) data.disks = volumes;
      if (!document.hidden) timer = window.setTimeout(refresh, 30_000);
    };

    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      current = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  });

  return data;
}
