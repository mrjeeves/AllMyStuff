import type { FleetStorageStatus } from "./tauri";

export const storagePages = {
  overview: "Storage", files: "Files & folders", attachments: "Chat attachments",
  apps: "Synced app data", packages: "Apps & downloads", devices: "Devices",
  policy: "Distribution",
} as const;
export type StoragePage = keyof typeof storagePages;

// Fleetfiles reports logical files once, including sent attachments. App
// replicas are a physical count on one host, and belong outside this bar.
export function storageUsage(used: number, capacity: number, attachments?: number) {
  const split = attachments != null && attachments >= 0 && attachments <= used;
  const scale = Math.max(used, capacity, 1);
  const files = split ? used - attachments : used;
  return {
    used, capacity, files, attachments: split ? attachments : undefined,
    remaining: Math.max(0, capacity - used), over: Math.max(0, used - capacity),
    filesPercent: 100 * files / scale, attachmentsPercent: 100 * (used-files) / scale,
  };
}

export function distribution(status: FleetStorageStatus, machine: (id: string) => string,
    online: (id: string) => boolean) {
  const devices = new Set<string>(), available = new Set<string>();
  let allocated = 0;
  for (const item of status.plan.allocations) {
    if (!item.enabled || !item.quotaBytes) continue;
    allocated += item.quotaBytes;
    const id = machine(item.device);
    devices.add(id);
    if (online(item.device)) available.add(id);
  }
  return {allocated, devices: devices.size, online: available.size};
}
