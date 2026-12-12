import type { ServiceStatus } from "./tauri";

// The sign-in item launches the desktop UI. Only the service can keep the
// node running after Quit. Never turn an indeterminate probe into an outage.
export function alwaysOnStatus(service: ServiceStatus | null, startup: boolean | null) {
  const state = !service ? "unknown" : !service.supported ? "unsupported"
    : service.installed === false ? "missing" : service.running === true ? "running"
    : service.installed && service.running === false ? "stopped" : "unknown";
  const running = state === "running";
  const offline = state === "missing" || state === "stopped";
  const manual = service?.supported === true && service.installed === true && service.enabled === false;
  const automatic = service?.scope === "system" ? "boot" : "sign-in";
  const warning = offline
    ? (startup === false ? "The service and app startup are off." : "The service is off.")
      + " This PC becomes unreachable when you quit."
    : manual ? `The service won’t start automatically at ${automatic}.`
    : startup === false ? running
      ? "The service is running, but the app won’t open at sign-in."
      : "AllMyStuff won’t open automatically at sign-in."
    : null;
  // Reserve red for two confirmed failures, and green for confirmed readiness.
  const severity = offline && startup === false ? "off" : warning ? "partial"
    : running && startup === true ? "ready" : "unknown";
  return { state, running, offline, manual, automatic, warning, severity } as const;
}

export type AlwaysOnSeverity = ReturnType<typeof alwaysOnStatus>["severity"];
