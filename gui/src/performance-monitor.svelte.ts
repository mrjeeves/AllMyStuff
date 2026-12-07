import {
  keepPerformanceReading, performancePreviewWindow, summarizePerformance,
  type PerformanceObservation, type PerformanceReading, type PerformanceScope, type PerformanceTemperature,
  type PerformanceHistory, type TemperatureObservation,
} from "./performance";
import { app } from "./store.svelte";
import { connectPerformanceSettings, performancePreferences } from "./performance-settings.svelte";
import { isMobile, isTauri, onPerformance, onPerformanceTemperatures, performanceHistory, performanceTemperatures, setPerformanceForeground } from "./tauri";

export type PerformanceMonitor = ReturnType<typeof usePerformanceMonitor>;

export function usePerformanceMonitor(mainWindow: boolean, selected: () => boolean, { popout = false } = {}) {
  const enabled = (mainWindow || popout) && isTauri() && !isMobile();
  let listening = $state(false);
  let visible = $state(false);
  let scope = $state<PerformanceScope>("allmystuff");
  let history = $state.raw<PerformanceReading[]>([]);
  let latest = $state.raw<ReturnType<typeof summarizePerformance>>();
  let temperatures = $state.raw<PerformanceTemperature[]>([]);
  let thermalHistory = $state.raw<TemperatureObservation[]>([]);
  let frozen = $state.raw<{
    history: readonly PerformanceReading[];
    latest: typeof latest;
    temperatures: typeof temperatures;
    thermalHistory: typeof thermalHistory;
  }>();
  let previous: PerformanceObservation | undefined;

  function observe(observations: readonly PerformanceObservation[]) {
    const points: PerformanceReading[] = [];
    for (const observation of observations) {
      if (previous && observation.time <= previous.time) continue;
      const reading = summarizePerformance(observation, previous);
      previous = observation;
      latest = reading;
      points.push(reading.point);
    }
    const last = points.pop();
    if (last) history = keepPerformanceReading(
      points.length ? [...history, ...points] : history, last, performancePreviewWindow,
    );
  }

  function observeTemperatures(observations: readonly TemperatureObservation[]) {
    let lastTime = thermalHistory.at(-1)?.time ?? -1;
    const samples = observations.filter(({ time }) => {
      if (time <= lastTime) return false;
      lastTime = time;
      return true;
    });
    const last = samples.pop();
    if (!last) return;
    thermalHistory = keepPerformanceReading(
      samples.length ? [...thermalHistory, ...samples] : thermalHistory, last, performancePreviewWindow,
    );
    temperatures = last.readings ?? [];
  }

  $effect(() => {
    if (!enabled) return;
    const disconnectSettings = connectPerformanceSettings(popout);
    const visibility = () => { visible = !document.hidden; };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    let current = true;
    const listeners: Array<() => void> = [];
    let pending: PerformanceHistory | undefined = { observations: [], temperatures: [] };
    const readings = onPerformance(popout, (observation) => {
      if (!current) return;
      if (pending) pending.observations.push(observation);
      else observe([observation]);
    });
    const thermal = onPerformanceTemperatures(popout, (observation) => {
      if (!current) return;
      if (pending) pending.temperatures.push(observation);
      else observeTemperatures([observation]);
    });
    void Promise.allSettled([readings, thermal]).then(async (results) => {
      for (const result of results) {
        if (result.status === "rejected") console.warn("Can't listen for performance readings", result.reason);
        else if (current) listeners.push(result.value);
        else result.value();
      }
      if (!current) return;
      // Subscribe first, then merge events sent while the snapshot was in flight.
      const snapshot = await performanceHistory().catch((error) => {
        console.warn("Can't load performance history", error);
        return undefined;
      });
      if (!current) return;
      observe([...(snapshot?.observations ?? []), ...(pending?.observations ?? [])].sort((a, b) => a.time - b.time));
      observeTemperatures([...(snapshot?.temperatures ?? []), ...(pending?.temperatures ?? [])].sort((a, b) => a.time - b.time));
      pending = undefined;
      listening = results[0].status === "fulfilled";
    }).catch((error) => console.warn("Can't listen for performance readings", error));
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", visibility);
      for (const unsubscribe of listeners) unsubscribe();
      disconnectSettings();
    };
  });

  const foreground = $derived(popout || (selected() && visible && !frozen && !app.settingsOpen));
  const interval = $derived(foreground ? performancePreferences.current.foregroundMs : performancePreferences.current.backgroundMs);
  $effect(() => {
    if (!mainWindow || !listening || !app.backendConnected) return;
    void setPerformanceForeground(foreground).catch((error) => {
      console.warn("Can't change the performance sampling rate", error);
    });
  });

  $effect(() => {
    if (!popout && !selected()) frozen = undefined;
  });

  return {
    get history() { return history; },
    get dashboardHistory() { return frozen?.history ?? history; },
    get dashboardLatest() { return frozen ? frozen.latest : latest; },
    get temperatures() { return temperatures; },
    get dashboardTemperatures() { return frozen?.temperatures ?? temperatures; },
    get dashboardThermalHistory() { return frozen?.thermalHistory ?? thermalHistory; },
    get foreground() { return foreground; },
    get interval() { return interval; },
    get paused() { return !!frozen; },
    get scope() { return scope; },
    setScope(value: PerformanceScope) { scope = value; },
    togglePause() { frozen = frozen ? undefined : { history, latest, temperatures, thermalHistory }; },
    async refreshCpuTemperature() {
      try {
        temperatures = await performanceTemperatures(true);
        if (frozen) frozen = { ...frozen, temperatures };
      } catch { /* The shared sampler will retry. */ }
    },
  };
}
