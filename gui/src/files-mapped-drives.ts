import type { NativeDriveInfo, SystemMappedDrive } from "./tauri";

type AmsMapping = {
  direction: "in" | "out";
  drive: string;
  mount: string;
  status: "connecting" | "mounted" | "shared" | "unavailable";
};

export type FilesMappedDrive = SystemMappedDrive & { location: string; status?: string };

// The two ends of a mapping can choose independently. Only the mapping ID
// survives a reconnect without following a reused drive letter or route.
export const driveAlertsKey = "allmystuff.drives.offlineAlerts.v1";

export function readDriveAlerts(storage?: Pick<Storage, "getItem">): Set<string> {
  try {
    const ids = JSON.parse((storage ?? localStorage).getItem(driveAlertsKey) ?? "[]");
    if (Array.isArray(ids)) return new Set(ids.filter(id => typeof id === "string" && id.length));
  } catch { /* Unavailable or corrupt preferences default to no alerts. */ }
  return new Set();
}

export function writeDriveAlerts(storage: Pick<Storage, "setItem" | "removeItem">, ids: ReadonlySet<string>) {
  if (ids.size) storage.setItem(driveAlertsKey, JSON.stringify([...ids]));
  else storage.removeItem(driveAlertsKey);
}

export function mappedDrivePath(value: string): string | undefined {
  if (/^[a-z]:[\\/]?$/i.test(value)) return value.slice(0, 2).toUpperCase() + "\\";
  if (value.startsWith("/") && value !== "/") return value.replace(/\/+$/, "");
  return undefined;
}

function driveLocation(path: string): string {
  return /^[a-z]:[\\/]$/i.test(path) ? path.slice(0, 2) : path;
}

/** Only inbound AMS mounts have a local filesystem root. An exact mount
 * match wins over the system enumeration, which can see the same drive. */
export function groupFilesMappedDrives(
  mappings: readonly AmsMapping[],
  mountedAms: readonly NativeDriveInfo[],
  system: readonly SystemMappedDrive[],
): { ams: FilesMappedDrive[]; native: FilesMappedDrive[] } {
  const ams = new Map<string, FilesMappedDrive>();
  const owned = new Set<string>();
  for (const mapping of mappings) {
    const path = mappedDrivePath(mapping.mount);
    if (mapping.direction !== "in" || !path) continue;
    const available = mapping.status === "mounted";
    if (!available && ams.get(path)?.available) continue;
    ams.set(path, {
      path, label: mapping.drive, available, location: driveLocation(path),
      status: available ? undefined : mapping.status === "connecting" ? "Connecting" : "Unavailable",
    });
  }
  for (const mount of mountedAms) {
    const path = mappedDrivePath(mount.mount);
    if (!path) continue;
    owned.add(path);
    ams.set(path, {
      path, label: ams.get(path)?.label || mount.label || driveLocation(path),
      location: driveLocation(path), available: !mount.disconnected,
      status: mount.disconnected ? ams.get(path)?.status ?? "Disconnected" : undefined,
    });
  }
  const native = new Map<string, FilesMappedDrive>();
  for (const drive of system) {
    const path = mappedDrivePath(drive.path);
    if (!path) continue;
    const amsDrive = ams.get(path);
    if (owned.has(path) || (amsDrive && (amsDrive.available || !drive.available))) continue;
    native.set(path, {
      ...drive, path, location: driveLocation(path), status: drive.available ? undefined : "Disconnected",
    });
  }
  const sort = (entries: Map<string, FilesMappedDrive>) =>
    [...entries.values()].sort((left, right) => left.location.localeCompare(right.location));
  return { ams: sort(ams), native: sort(native) };
}
