import { readable } from "svelte/store";
import { autoHideMousePreference, isMobile, isTauri, onAutoHideMouseChanged } from "./tauri";

const autoHideMouseKey = "ams.consoleAutoHideMouse";
const localChangeEvent = "allmystuff:auto-hide-mouse-changed";
const usesNativePreferences = () => isTauri() && !isMobile();

function readLocalAutoHideMouse(): boolean | undefined {
  try {
    const saved = localStorage.getItem(autoHideMouseKey);
    if (saved === "on" || saved === "off") return saved === "on";
  } catch {
    // Browser storage can be disabled.
  }
  return undefined;
}

let unsavedBrowserChoice: boolean | undefined;

export async function saveAutoHideMouse(enabled: boolean): Promise<void> {
  if (usesNativePreferences()) {
    await autoHideMousePreference(enabled);
  } else {
    try {
      localStorage.setItem(autoHideMouseKey, enabled ? "on" : "off");
      unsavedBrowserChoice = undefined;
    } catch {
      // The preference still applies to the current window.
      unsavedBrowserChoice = enabled;
    }
  }
  window.dispatchEvent(new Event(localChangeEvent));
}

/** One preference per app profile. Null while the desktop value is loading. */
export const autoHideMouse = readable<boolean | null>(null, (set) => {
  if (!usesNativePreferences()) {
    const refresh = () => set(unsavedBrowserChoice ?? readLocalAutoHideMouse() ?? false);
    const onStorage = (event: StorageEvent) => {
      if (event.key === autoHideMouseKey || event.key === null) {
        unsavedBrowserChoice = undefined;
        refresh();
      }
    };
    refresh();
    window.addEventListener(localChangeEvent, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(localChangeEvent, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }

  let disposed = false;
  let revision = 0;
  let unlisten: (() => void) | undefined;
  const refresh = async () => {
    const current = ++revision;
    try {
      const value = await autoHideMousePreference(undefined, readLocalAutoHideMouse());
      if (!disposed && current === revision) set(value);
    } catch (error) {
      console.warn("Could not read Auto-Hide Mouse:", error);
      if (!disposed && current === revision) set(false);
    }
  };
  set(null);
  window.addEventListener(localChangeEvent, refresh);
  // Subscribe before the first read so a change from another window cannot
  // be missed between fetching the stored value and listening for updates.
  void onAutoHideMouseChanged(refresh).then((cleanup) => {
    if (disposed) cleanup();
    else {
      unlisten = cleanup;
      void refresh();
    }
  }, () => {
    if (!disposed) void refresh();
  });
  return () => {
    disposed = true;
    window.removeEventListener(localChangeEvent, refresh);
    unlisten?.();
  };
});
