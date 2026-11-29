const autoHideMouseKey = "ams.consoleAutoHideMouse";

export function readAutoHideMouse(): boolean {
  try {
    return localStorage.getItem(autoHideMouseKey) === "on";
  } catch {
    return false;
  }
}

export function saveAutoHideMouse(enabled: boolean): void {
  try {
    localStorage.setItem(autoHideMouseKey, enabled ? "on" : "off");
  } catch {
    // The preference still applies to the current window.
  }
}

export function observeAutoHideMouse(onChange: (enabled: boolean) => void): () => void {
  function onStorage(event: StorageEvent) {
    if (event.key === autoHideMouseKey || event.key === null) onChange(readAutoHideMouse());
  }
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
