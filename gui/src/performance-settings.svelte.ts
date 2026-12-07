import { defaultPerformanceSettings, type PerformanceSettings } from "./performance";
import { loadPerformanceSettings, onPerformanceSettings, onPerformanceSettingsSaved, setPerformanceSettings } from "./tauri";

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
  get fontUnit() { return `${current.fontScale / 100}rem`; },
  get popoutFontUnit() { return `${current.popoutFontScale / 100}rem`; },
  get ready() { return ready; },
  get error() { return applyError || saveError; },
  update(patch: Partial<PerformanceSettings>) {
    if (!ready) return;
    current = pending = { ...current, ...patch };
    // Keep one IPC call in flight and replace queued slider positions with the latest.
    if (!applying) void applyPending();
  },
};

export function connectPerformanceSettings(popout: boolean) {
  let active = true;
  let changed = false;
  let unlisten: (() => void) | undefined;
  const subscribe = popout
    ? onPerformanceSettings((settings) => {
      if (!active) return;
      changed = true;
      current = settings;
    })
    : onPerformanceSettingsSaved((error) => {
      if (active) saveError = error ?? "";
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
    if (active) applyError = `Couldn't load Performance settings: ${String(error)}`;
  });
  return () => {
    active = false;
    unlisten?.();
  };
}
