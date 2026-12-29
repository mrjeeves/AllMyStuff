import {
  defaultPerformanceSettings, type FontScaleKey, type PerformanceAppearance,
  type PerformanceSampling, type PerformanceSamplingSnapshot, type PerformanceSettings,
} from "./performance";
import {
  isMobile, isTauri, loadPerformanceSettings, onBackendReady, onPerformanceSampling,
  onPerformanceSettings, onPerformanceSettingsSaved, performanceSampling, setPerformanceSettings,
} from "./tauri";

const localSettingsKey = "ams.performanceSettings";
const useNativeSettings = () => isTauri() && !isMobile();
const { foregroundMs, backgroundMs, ...defaultAppearance } = defaultPerformanceSettings;
let appearance = $state.raw<PerformanceAppearance>(defaultAppearance);
let sampling = $state.raw<PerformanceSampling>({ foregroundMs, backgroundMs });
let ready = $state(false);
let samplingReady = $state(false);
let applyError = $state("");
let saveError = $state("");
let samplingError = $state("");
let applied = defaultAppearance;
let pending: PerformanceAppearance | undefined;
let applying = false;
let confirmedSampling: PerformanceSamplingSnapshot = { foregroundMs, backgroundMs, revision: -1 };
let pendingSampling: Partial<PerformanceSampling> | undefined;
let writingSampling: Partial<PerformanceSampling> | undefined;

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
      if (!pending) appearance = applied;
    }
  }
  applying = false;
}

function showSampling() {
  const { foregroundMs, backgroundMs } = confirmedSampling;
  sampling = { foregroundMs, backgroundMs, ...writingSampling, ...pendingSampling };
}

function acceptSampling(snapshot: PerformanceSamplingSnapshot) {
  if (snapshot.revision < confirmedSampling.revision) return;
  confirmedSampling = snapshot;
  samplingReady = true;
  showSampling();
}

async function applySampling() {
  while (pendingSampling) {
    const patch = pendingSampling;
    writingSampling = patch;
    pendingSampling = undefined;
    try {
      acceptSampling(await performanceSampling(patch));
      samplingError = "";
    } catch (error) {
      samplingError = String(error);
    } finally {
      writingSampling = undefined;
      showSampling();
    }
  }
}

function saveWebSettings() {
  try {
    localStorage.setItem(localSettingsKey, JSON.stringify({ ...appearance, ...sampling }));
    saveError = "";
  } catch {
    saveError = "Couldn’t save settings on this device.";
  }
}

export const performancePreferences = {
  get current(): PerformanceSettings { return { ...appearance, ...sampling }; },
  fontUnit(key: FontScaleKey) { return `${appearance[key] / 100}rem`; },
  get ready() { return ready; },
  get samplingReady() { return samplingReady; },
  get error() { return samplingError || applyError || saveError; },
  update(patch: Partial<PerformanceAppearance>) {
    if (!ready) return;
    if (!useNativeSettings()) {
      appearance = { ...appearance, ...patch };
      saveWebSettings();
      return;
    }
    appearance = pending = { ...appearance, ...patch };
    // Keep one IPC call in flight and replace queued slider positions with the latest.
    if (!applying) void applyPending();
  },
  updateSampling(patch: Partial<PerformanceSampling>) {
    if (!samplingReady) return;
    if (!useNativeSettings()) {
      sampling = { ...sampling, ...patch };
      saveWebSettings();
      return;
    }
    pendingSampling = { ...pendingSampling, ...patch };
    showSampling();
    if (!writingSampling) void applySampling();
  },
};

export function connectPerformanceSettings(mainWindow: boolean) {
  if (!useNativeSettings()) {
    function loadLocalSettings() {
      let settings = defaultPerformanceSettings;
      try {
        settings = { ...settings, ...JSON.parse(localStorage.getItem(localSettingsKey) ?? "{}") };
      } catch { /* Use defaults for unreadable browser settings. */ }
      const { foregroundMs, backgroundMs, ...localAppearance } = settings;
      appearance = localAppearance;
      sampling = { foregroundMs, backgroundMs };
    }
    function onStorage(event: StorageEvent) {
      if (event.key === localSettingsKey || event.key === null) loadLocalSettings();
    }
    loadLocalSettings();
    ready = true;
    samplingReady = true;
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }
  let active = true;
  let changed = false;
  const listeners: (() => void)[] = [];
  function register(unsubscribe: () => void) {
    if (active) listeners.push(unsubscribe);
    else unsubscribe();
  }
  async function loadSampling() {
    if (!active) return;
    try {
      const settings = await performanceSampling();
      if (!active) return;
      acceptSampling(settings);
      samplingError = "";
    } catch (error) {
      if (active) samplingError = `Couldn't load sampling settings: ${String(error)}`;
    }
  }
  void Promise.allSettled([
    onPerformanceSampling((settings) => { if (active) acceptSampling(settings); }).then(register),
    onBackendReady(() => {
      confirmedSampling = { ...confirmedSampling, revision: -1 };
      void loadSampling();
    }).then(register),
  ]).then(loadSampling);
  if (mainWindow) {
    void onPerformanceSettingsSaved((error) => {
      if (active) saveError = error ?? "";
    }).then(register);
  }
  const subscribe = onPerformanceSettings((settings) => {
    if (!active || pending || applying) return;
    changed = true;
    appearance = applied = settings;
  });

  void subscribe.then(async (unsubscribe) => {
    register(unsubscribe);
    if (!active) return;
    const saved = await loadPerformanceSettings();
    if (!active) return;
    if (!changed) appearance = applied = saved;
    ready = true;
  }).catch((error) => {
    if (active) applyError = `Couldn't load settings: ${String(error)}`;
  });
  return () => {
    active = false;
    for (const unsubscribe of listeners) unsubscribe();
  };
}
