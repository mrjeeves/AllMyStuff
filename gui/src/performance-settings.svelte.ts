import { defaultPerformanceSettings, type FontScaleKey, type PerformanceSettings } from "./performance";
import { isMobile, isTauri, loadPerformanceSettings, onPerformanceSettings, onPerformanceSettingsSaved, setPerformanceSettings } from "./tauri";

const localSettingsKey = "ams.performanceSettings";
const useNativeSettings = () => isTauri() && !isMobile();
let current = $state.raw(defaultPerformanceSettings);
let ready = $state(false);
let applyError = $state("");
let saveError = $state("");
let applied = defaultPerformanceSettings;
let pending: PerformanceSettings | undefined;
let applying = false;

async function applyPending() {
  applying = true;
  while (pending) {
    const settings = pending;
    pending = undefined;
    try {
      applied = await setPerformanceSettings(settings);
      applyError = "";
    } catch (error) {
      applyError = String(error);
      if (!pending) current = applied;
    }
  }
  applying = false;
}

export const performancePreferences = {
  get current() { return current; },
  fontUnit(key: FontScaleKey) { return `${current[key] / 100}rem`; },
  get ready() { return ready; },
  get error() { return applyError || saveError; },
  update(patch: Partial<PerformanceSettings>) {
    if (!ready) return;
    if (!useNativeSettings()) {
      current = { ...current, ...patch };
      try {
        localStorage.setItem(localSettingsKey, JSON.stringify(current));
        saveError = "";
      } catch {
        saveError = "Couldn’t save settings on this device.";
      }
      return;
    }
    current = pending = { ...current, ...patch };
    // Keep one IPC call in flight and replace queued slider positions with the latest.
    if (!applying) void applyPending();
  },
};

export function connectPerformanceSettings(mainWindow: boolean) {
  if (!useNativeSettings()) {
    function loadLocalSettings() {
      try {
        current = { ...defaultPerformanceSettings, ...JSON.parse(localStorage.getItem(localSettingsKey) ?? "{}") };
      } catch {
        current = defaultPerformanceSettings;
      }
    }
    function onStorage(event: StorageEvent) {
      if (event.key === localSettingsKey || event.key === null) loadLocalSettings();
    }
    loadLocalSettings();
    ready = true;
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }
  let active = true;
  let changed = false;
  let unlisten: (() => void) | undefined;
  const subscribe = mainWindow
    ? onPerformanceSettingsSaved((error) => {
      if (active) saveError = error ?? "";
    })
    : onPerformanceSettings((settings) => {
      if (!active) return;
      changed = true;
      current = settings;
    });

  void subscribe.then(async (unsubscribe) => {
    if (!active) {
      unsubscribe();
      return;
    }
    unlisten = unsubscribe;
    const saved = await loadPerformanceSettings();
    if (!active) return;
    if (!changed) current = applied = saved;
    ready = true;
  }).catch((error) => {
    if (active) applyError = `Couldn't load settings: ${String(error)}`;
  });
  return () => {
    active = false;
    unlisten?.();
  };
}
