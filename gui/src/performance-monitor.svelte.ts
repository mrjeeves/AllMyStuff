import {
  keepPerformanceReading, performancePreviewWindow, summarizePerformance,
  type PerformanceObservation, type PerformanceReading,
} from "./performance";
import { app } from "./store.svelte";
import { isMobile, isTauri, onPerformance, setPerformanceForeground } from "./tauri";

export type PerformanceMonitor = ReturnType<typeof usePerformanceMonitor>;

export function usePerformanceMonitor(mainWindow: boolean, selected: () => boolean) {
  const enabled = mainWindow && isTauri() && !isMobile();
  let listening = $state(false);
  let visible = $state(false);
  let history = $state.raw<PerformanceReading[]>([]);
  let latest = $state.raw<ReturnType<typeof summarizePerformance>>();
  let frozen = $state.raw<{ history: readonly PerformanceReading[]; latest: typeof latest }>();
  let previous: PerformanceObservation | undefined;

  $effect(() => {
    if (!enabled) return;
    const visibility = () => { visible = !document.hidden; };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    let current = true;
    let unlisten: (() => void) | undefined;
    void onPerformance((observation) => {
      if (!current || (previous && observation.time <= previous.time)) return;
      const reading = summarizePerformance(observation, previous);
      previous = observation;
      latest = reading;
      history = keepPerformanceReading(history, reading.point, performancePreviewWindow);
    }).then((unsubscribe) => {
      if (current) {
        unlisten = unsubscribe;
        listening = true;
      } else {
        unsubscribe();
      }
    }).catch((error) => console.warn("Can't listen for performance readings", error));
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", visibility);
      unlisten?.();
    };
  });

  const foreground = $derived(selected() && visible && !frozen && !app.settingsOpen);
  $effect(() => {
    if (!listening || !app.backendConnected) return;
    void setPerformanceForeground(foreground).catch((error) => {
      console.warn("Can't change the performance sampling rate", error);
    });
  });

  $effect(() => {
    if (!selected()) frozen = undefined;
  });

  return {
    get history() { return history; },
    get dashboardHistory() { return frozen?.history ?? history; },
    get dashboardLatest() { return frozen ? frozen.latest : latest; },
    get foreground() { return foreground; },
    get paused() { return !!frozen; },
    togglePause() { frozen = frozen ? undefined : { history, latest }; },
  };
}
