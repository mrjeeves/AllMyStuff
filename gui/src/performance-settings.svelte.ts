import { defaultPerformanceSettings, type PerformanceSettings } from "./performance";
import { loadPerformanceSettings, onPerformanceSettings, savePerformanceSettings } from "./tauri";

let current = $state.raw(defaultPerformanceSettings);

export const performancePreferences = {
  get current() { return current; },
  async save(settings: PerformanceSettings) {
    current = await savePerformanceSettings(settings);
  },
};

/** One listener per desktop webview, shared by every Performance surface in it. */
export function connectPerformanceSettings() {
  let active = true;
  let changed = false;
  let unlisten: (() => void) | undefined;
  void onPerformanceSettings((settings) => {
    if (!active) return;
    changed = true;
    current = settings;
  }).then(async (unsubscribe) => {
    if (!active) {
      unsubscribe();
      return;
    }
    unlisten = unsubscribe;
    const saved = await loadPerformanceSettings();
    if (active && !changed) current = saved;
  }).catch((error) => console.warn("Can't load Performance settings", error));
  return () => {
    active = false;
    unlisten?.();
  };
}
