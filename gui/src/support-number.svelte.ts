import { onMount } from "svelte";
import { app } from "./store.svelte";
import { deviceSupport, isTauri, onBackendReady } from "./tauri";

// Read only the local status. Never arm or approve an incoming request.
export function useSupportNumber(visible: () => boolean = () => true) {
  let supportNumber = $state("");
  let error = $state("");
  let discoveryAttempt = $state(0);
  const desktop = isTauri();
  const number = $derived(supportNumber.replace(/(\d{3})(?=\d)/g, "$1 "));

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
    if (!desktop || !visible() || !app.backendConnected) return;
    let current = true;
    // The node makes the number reachable as part of reading device support.
    void deviceSupport("this").then((status) => {
      if (!current) return;
      if (status.enabled && status.supportId) supportNumber = status.supportId;
      else error = "Support couldn’t get a number for this device.";
    }).catch((reason) => {
      if (current) error = reason instanceof Error ? reason.message : String(reason);
    });
    return () => { current = false; };
  });
  return {
    get raw() { return supportNumber; },
    get formatted() { return number; },
    get error() { return error; },
    retry() { discoveryAttempt += 1; },
  };
}
