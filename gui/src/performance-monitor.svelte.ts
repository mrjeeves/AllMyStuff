import {
  keepPerformanceReading, performancePreviewWindow, summarizePerformance,
  type PerformanceObservation, type PerformanceReading, type PerformanceScope, type PerformanceTemperature,
} from "./performance";
import { app } from "./store.svelte";
import { connectPerformanceSettings, performancePreferences } from "./performance-settings.svelte";
import { isMobile, isTauri, onPerformance, performanceHistory, performanceTemperatures, setPerformanceForeground } from "./tauri";

export type PerformanceMonitor = ReturnType<typeof usePerformanceMonitor>;

export function usePerformanceMonitor(mainWindow: boolean, selected: () => boolean, {
  popout = false,
  previewVisible = () => false,
}: { popout?: boolean; previewVisible?: () => boolean } = {}) {
  const enabled = (mainWindow || popout) && isTauri() && !isMobile();
  let listening = $state(false);
  let visible = $state(false);
  let scope = $state<PerformanceScope>("allmystuff");
  let history = $state.raw<PerformanceReading[]>([]);
  let latest = $state.raw<ReturnType<typeof summarizePerformance>>();
  let temperatures = $state.raw<PerformanceTemperature[]>([]);
  let frozen = $state.raw<{ history: readonly PerformanceReading[]; latest: typeof latest; temperatures: typeof temperatures }>();
  let previous: PerformanceObservation | undefined;
  let temperaturesReadAt = -Infinity;
  let temperatureRequest: Promise<void> | undefined;

  function readTemperatures(refreshCpu = false): Promise<void> {
    if (temperatureRequest) {
      return refreshCpu ? temperatureRequest.then(() => readTemperatures(true)) : temperatureRequest;
    }
    temperatureRequest = performanceTemperatures(refreshCpu).then((readings) => {
      temperatures = Array.isArray(readings) ? readings : [];
      if (refreshCpu && frozen) frozen = { ...frozen, temperatures };
    }).catch(() => {
      if (!refreshCpu) temperatures = [];
    }).finally(() => {
      temperaturesReadAt = performance.now();
      temperatureRequest = undefined;
    });
    return temperatureRequest;
  }

  function observe(observation: PerformanceObservation) {
    if (previous && observation.time <= previous.time) return;
    const reading = summarizePerformance(observation, previous);
    previous = observation;
    latest = reading;
    history = keepPerformanceReading(history, reading.point, performancePreviewWindow);
  }

  $effect(() => {
    if (!enabled) return;
    const disconnectSettings = connectPerformanceSettings(popout);
    const visibility = () => { visible = !document.hidden; };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    let current = true;
    let unlisten: (() => void) | undefined;
    let pending: PerformanceObservation[] | undefined = [];
    void onPerformance(popout, (observation) => {
      if (!current) return;
      // Subscribe first, then merge events sent while the native snapshot was in flight.
      if (pending) pending.push(observation);
      else observe(observation);
    }).then(async (unsubscribe) => {
      if (!current) {
        unsubscribe();
        return;
      }
      unlisten = unsubscribe;
      const snapshot = await performanceHistory().catch((error) => {
        console.warn("Can't load performance history", error);
        return [];
      });
      if (!current) return;
      for (const observation of [...snapshot, ...(pending ?? [])].sort((a, b) => a.time - b.time)) {
        observe(observation);
      }
      pending = undefined;
      listening = true;
    }).catch((error) => console.warn("Can't listen for performance readings", error));
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", visibility);
      unlisten?.();
      disconnectSettings();
    };
  });

  const foreground = $derived(popout || (selected() && visible && !frozen && !app.settingsOpen));
  const interval = $derived(foreground ? performancePreferences.current.foregroundMs : performancePreferences.current.backgroundMs);
  $effect(() => {
    if (!enabled || !visible || !(previewVisible() || (foreground && !frozen))) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const temperatureInterval = interval;

    function scheduleRead() {
      if (!active) return;
      const delay = Math.max(0, temperatureInterval - (performance.now() - temperaturesReadAt));
      timer = setTimeout(() => {
        if (performance.now() - temperaturesReadAt < temperatureInterval) {
          scheduleRead();
        } else {
          void readTemperatures().then(scheduleRead);
        }
      }, delay);
    }

    scheduleRead();
    return () => { active = false; clearTimeout(timer); };
  });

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
    get foreground() { return foreground; },
    get interval() { return interval; },
    get paused() { return !!frozen; },
    get scope() { return scope; },
    setScope(value: PerformanceScope) { scope = value; },
    togglePause() { frozen = frozen ? undefined : { history, latest, temperatures }; },
    refreshCpuTemperature() { return readTemperatures(true); },
  };
}
