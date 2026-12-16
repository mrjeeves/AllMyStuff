import { onMount } from "svelte";
import { app } from "./store.svelte";
import { groupFilesMappedDrives, mappedDrivePath } from "./files-mapped-drives";
import { localFileMappedDrives, nativeDriveMounts, type NativeDriveInfo, type SystemMappedDrive } from "./tauri";

// The browser and the Drives tab share a single OS enumeration and timer.
// Standalone Files windows own a separate instance for their own lifetime.
export function useFilesDriveList() {
  let mounted = $state.raw<NativeDriveInfo[]>([]);
  let system = $state.raw<SystemMappedDrive[]>([]);
  let ready = $state(false);
  let active = false;
  let scanning = false;
  const groups = $derived(groupFilesMappedDrives(app.driveMappings, mounted, system));
  const roots = $derived(new Set([...groups.ams, ...groups.native].map(d => d.path)));

  function refresh() {
    if (!active || document.hidden || scanning) return;
    scanning = true;
    void Promise.allSettled([localFileMappedDrives(), nativeDriveMounts()]).then(([native, ams]) => {
      scanning = false;
      if (!active) return;
      if (native.status === "fulfilled") system = native.value ?? [];
      if (ams.status === "fulfilled") mounted = ams.value ?? [];
      ready = true;
    });
  }

  $effect(() => {
    void app.driveRelationships;
    refresh();
  });

  onMount(() => {
    if (app.browserWorkspace) { ready = true; return; }
    active = true;
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  });

  return {
    get groups() { return groups; },
    get ready() { return ready; },
    hasPath: (path: string) => roots.has(mappedDrivePath(path) ?? ""),
    refresh,
  };
}

export type FilesDriveList = ReturnType<typeof useFilesDriveList>;
