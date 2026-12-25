import { formatConnectNumber } from "./connect-number";
import { onMount } from "svelte";
import { app } from "./store.svelte";
import { deviceSupport, isTauri, onBackendReady } from "./tauri";

// Read only the local status. Never arm or approve an incoming request.
export function useSupportNumber(visible: () => boolean = () => true) {
  let supportNumber = $state("");
  let error = $state("");
  let discoveryAttempt = $state(0);
  const desktop = isTauri();
  const raw = $derived(app.browserWorkspace ? app.browserReceivingSupport.number ?? "" : supportNumber);
  const hint = $derived.by(() => {
    if (app.browserWorkspace) {
      const state = app.browserReceivingSupport;
      if (state.pending) return "A support request is waiting for your approval.";
      if (state.technician) return "Open your active support session.";
      if (state.starting) return "Connecting to Support…";
      if (state.error && !state.online) return "Open Support to reconnect.";
      if (state.number && !state.online) return "Requests paused. Open Support to resume.";
    }
    return raw ? "" : "Open Support to get your number.";
  });
  const number = $derived(formatConnectNumber(raw));

  onMount(() => {
    if (!desktop) return;
    let mounted = true;
    let stopWatching = () => {};
    void onBackendReady(() => { discoveryAttempt += 1; }).then((stop) => {
      if (mounted) stopWatching = stop;
      else stop();
    }).catch((reason) => console.warn("Could not watch the Support backend:", reason));
    return () => {
      mounted = false;
      stopWatching();
    };
  });

  $effect(() => {
    void discoveryAttempt;
    supportNumber = "";
    error = "";
    if (!visible()) return;
    if (app.browserWorkspace) {
      app.browserSupportReceiver?.ensureListening();
      return;
    }
    if (!desktop || !app.backendConnected) return;
    let current = true;
    // The node makes the number reachable as part of reading device support.
    void deviceSupport("this").then((status) => {
      if (!current) return;
      if (status.enabled && status.supportId) supportNumber = status.supportId;
      else error = "Couldn’t get this device’s Connect Number.";
    }).catch((reason) => {
      if (current) error = reason instanceof Error ? reason.message : String(reason);
    });
    return () => { current = false; };
  });
  return {
    get raw() { return raw; },
    get hint() { return hint; },
    get formatted() { return number; },
    get error() { return error; },
    retry() { discoveryAttempt += 1; },
  };
}
