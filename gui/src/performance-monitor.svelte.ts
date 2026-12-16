import {
  keepPerformanceReading, performancePreviewWindow, performanceScopeKey, readPerformanceScope, summarizePerformance,
  type PerformanceObservation, type PerformanceReading, type PerformanceScope, type PerformanceTemperature,
  type PerformanceHistory, type TemperatureObservation,
} from "./performance";
import { untrack } from "svelte";
import { app } from "./store.svelte";
import { performancePreferences } from "./performance-settings.svelte";
import { isMobile, isTauri, onPerformance, onPerformanceTemperatures, performanceHistory, performanceTemperatures, setPerformanceForeground } from "./tauri";

export type PerformanceMonitor = ReturnType<typeof usePerformanceMonitor>;

export function usePerformanceMonitor(mainWindow: boolean, selected: () => boolean, { popout = false } = {}) {
  const enabled = (mainWindow || popout) && isTauri() && !isMobile();
  let listening = $state(false);
  let visible = $state(false);
  let scope = $state<PerformanceScope>(mainWindow || popout ? readPerformanceScope() : "system");
  // The dashboard, Overview tile and popout share the last choice on this device.
  $effect(() => {
    if (!mainWindow && !popout) return;
    function onStorage(event: StorageEvent) {
      if (event.key === performanceScopeKey || event.key === null) scope = readPerformanceScope();
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  });

  let actualInterval = $state<number>();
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
      if (previous && observation.streamId !== previous.streamId) {
        history = [];
        points.length = 0;
        previous = undefined;
      }
      if (previous && observation.time <= previous.time) continue;
      const reading = summarizePerformance(observation, previous);
      previous = observation;
      actualInterval = observation.intervalMs;
      latest = reading;
      points.push(reading.point);
    }
    const last = points.pop();
    if (last) history = keepPerformanceReading(
      points.length ? [...history, ...points] : history, last, performancePreviewWindow,
    );
  }

  function observeTemperatures(observations: readonly TemperatureObservation[]) {
    let lastReading = thermalHistory.at(-1);
    const samples: TemperatureObservation[] = [];
    for (const observation of observations) {
      if (lastReading && observation.streamId !== lastReading.streamId) {
        thermalHistory = [];
        samples.length = 0;
        lastReading = undefined;
      }
      if (lastReading && observation.time <= lastReading.time) continue;
      lastReading = observation;
      samples.push(observation);
    }
    const last = samples.pop();
    if (!last) return;
    thermalHistory = keepPerformanceReading(
      samples.length ? [...thermalHistory, ...samples] : thermalHistory, last, performancePreviewWindow,
    );
    temperatures = last.readings ?? [];
  }

  $effect(() => {
    if (!enabled) return;
    const visibility = () => { visible = !document.hidden; };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    let current = true;
    const listeners: Array<() => void> = [];
    let pending: PerformanceHistory | undefined = { observations: [], temperatures: [] };
    async function loadHistory() {
      const snapshot = await performanceHistory().catch(() => undefined);
      if (!current) return;
      const buffered = pending;
      pending = undefined;
      if (snapshot?.observations.length) {
        // Rebuild the same rate baselines as clients that got every event.
        previous = undefined;
        history = [];
        thermalHistory = [];
      }
      observe([...(snapshot?.observations ?? []), ...(buffered?.observations ?? [])].sort((a, b) => a.time - b.time));
      observeTemperatures([...(snapshot?.temperatures ?? []), ...(buffered?.temperatures ?? [])].sort((a, b) => a.time - b.time));
    }
    const readings = onPerformance(popout, (observation) => {
      if (!current) return;
      if (pending) {
        pending.observations.push(observation);
      } else if (previous && observation.previousTime !== undefined &&
        (observation.streamId !== previous.streamId ||
          (observation.time > previous.time && observation.previousTime !== previous.time))) {
        pending = { observations: [observation], temperatures: [] };
        void loadHistory();
      } else {
        observe([observation]);
      }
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
      await loadHistory();
      if (!current) return;
      listening = results[0].status === "fulfilled";
    }).catch((error) => console.warn("Can't listen for performance readings", error));
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", visibility);
      for (const unsubscribe of listeners) unsubscribe();
    };
  });

  const foreground = $derived(visible && !frozen && (popout || (selected() && !app.settingsOpen)));
  const requestedInterval = $derived(foreground ? performancePreferences.current.foregroundMs : performancePreferences.current.backgroundMs);
  const interval = $derived(actualInterval ?? requestedInterval);
  $effect(() => {
    const browser = app.browserWorkspace;
    if (!mainWindow || !browser) return;
    const delay = requestedInterval;
    const sample = () => observe([browser.observeTraffic(app.networks, delay)]);
    const visibility = () => { visible = !document.hidden; };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    untrack(sample);
    const timer = setInterval(sample, delay);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  });

  let heartbeatInFlight = Promise.resolve();
  $effect(() => {
    if (!listening) return;
    const mode = foreground;
    let current = true;
    const renew = () => {
      heartbeatInFlight = heartbeatInFlight.then(async () => {
        if (!current) return;
        try {
          await setPerformanceForeground(mode, previous?.time);
        } catch {
          // The next heartbeat can reacquire the lease after a node restart.
        }
      });
    };
    untrack(renew);
    const timer = mode ? setInterval(renew, 5_000) : undefined;
    return () => {
      current = false;
      clearInterval(timer);
    };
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
    setScope(value: PerformanceScope) {
      scope = value;
      try { localStorage.setItem(performanceScopeKey, value); } catch { /* Keep this session's choice. */ }
    },
    togglePause() { frozen = frozen ? undefined : { history, latest, temperatures, thermalHistory }; },
    async refreshCpuTemperature() {
      try {
        temperatures = await performanceTemperatures(true);
        if (frozen) frozen = { ...frozen, temperatures };
      } catch { /* The shared sampler will retry. */ }
    },
  };
}
