export type StorageAction = "pin" | "unpin" | "download" | "free" | "retry" | "trashed" | "dismissIssue";
export interface FileProgress { path:string; direction:"Download"|"Upload"; peer:string; sent:number; total:number }
export interface Availability {
  state: "online" | "local" | "pinned" | "stored" | "waiting" | "downloading" | "unavailable" | "changed" | "folder" | "unknown";
  pinned: boolean;
  copies?: number;
  // A web client can verify a listing but has no storage allocation or replica count.
  listing?: "checking" | "current" | "saved";
  pending?: boolean;
  issue?: string;
  blocked?: string;
  files?: number;
  known?: number;
  bytes?: number;
  transfer?: FileProgress;
}
type SyncRecord = {path:string; detail:string; time:number};
export interface FleetfilesActivity {
  items: Record<string, Availability>;
  goal:number;
  scanning?:boolean;
  scanned?:number;
  queued:number;
  metadata:number;
  active: FileProgress[];
  issues: SyncRecord[];
  waiting: SyncRecord[];
  recent: SyncRecord[];
  mountError?: string;
}

type ActivityRow<T> =
  | { kind: "operation"; operation: T; time: number }
  | { kind: "transfer"; progress: FileProgress; time: number }
  | { kind: "record"; record: SyncRecord; time: number };

// File operations use milliseconds. Fleetfiles stores Unix seconds.
export function fileActivity<T extends { phase: string; startedAt: number }>(
  operations: T[], sync: FleetfilesActivity | null,
) {
  const active: ActivityRow<T>[] = [];
  const issues: ActivityRow<T>[] = [];
  const waiting: ActivityRow<T>[] = [];
  const recent: ActivityRow<T>[] = [];
  for (const operation of operations) {
    const group = operation.phase === "failed" ? issues
      : ["complete", "cancelled"].includes(operation.phase) ? recent : active;
    group.push({ kind: "operation", operation, time: operation.startedAt });
  }
  for (const progress of sync?.active ?? []) active.push({ kind: "transfer", progress, time: 0 });
  for (const [group, records] of [[issues, sync?.issues], [waiting, sync?.waiting], [recent, sync?.recent]] as const) {
    for (const record of records ?? []) group.push({ kind: "record", record, time: record.time * 1000 });
  }
  recent.sort((a, b) => b.time - a.time);
  return { active, issues, waiting, recent };
}

export function availabilityLabel(item?: Availability): string {
  if (!item) return "Checking";
  if (item.listing && item.state === "unavailable") return "Offline";
  if (item.listing && item.state === "unknown") return item.listing === "checking" ? "Checking" : "Unknown";
  if (item.state === "folder") {
    if (!item.files) return item.pinned ? "Keep offline" : item.listing ? "Empty" : "Empty folder";
    if (item.known && item.known !== item.files) return "Mixed · "+item.known+"/"+item.files;
    if (item.files === item.known) return item.pinned ? "Keep offline" : "On this device";
    return item.pinned ? "Keep offline" : item.files + (item.files === 1 ? " file" : " files");
  }
  return {
    online: "Online only", local: "On this device", pinned: "Kept offline", stored: "In local storage",
    downloading: "Downloading", waiting: "Waiting to download", unavailable:"Unavailable",
    changed:"Check version", unknown:"Location unknown",
  }[item.state];
}

/** Explain the badge from this device's perspective, independently of fleet copies. */
export function availabilityHint(item?: Availability): string {
  if (!item) return "Checking whether this item is available on this device.";
  if (item.listing && item.state !== "folder") {
    if (item.state === "downloading") return "Downloading this file to your browser.";
    if (item.state === "unavailable") return "Connect a fleet computer to download this file.";
    if (item.listing === "checking") return "Checking the saved file list with your fleet.";
    if (item.listing === "saved") return "This version is in your saved list. Refresh to check which devices are online.";
    return "A fleet computer listed this version. Open it to request a download.";
  }
  switch (item.state) {
    case "folder": {
      const count = item.files ?? 0;
      const summary = !count ? "This folder has no files."
        : count === 1 ? (item.known ? "The file is up to date on this device." : "The file isn’t up to date on this device.")
        : `${item.known ?? 0} of ${count} files are up to date on this device.`;
      return item.pinned ? summary + " New files will be kept offline." : summary;
    }
    case "local": return "You can open this file offline. It isn’t pinned to this device.";
    case "pinned": return "This device keeps a copy for offline use and gets updates when connected.";
    case "stored": return "Fleetfiles can open this file from storage on this device, even offline.";
    case "online": return "Open this file to download it from another device in your fleet.";
    case "waiting": return "You chose to keep this file offline. The download hasn’t finished yet.";
    case "downloading": {
      const t = item.transfer;
      const progress = t?.total ? ` (${Math.min(100, Math.floor(100 * t.sent / t.total))}%)` : "";
      return `Downloading to this device${progress}.` + (item.pinned ? " It will be kept offline." : "");
    }
    case "unavailable": return "This device can’t get the file right now. Check Activity for details.";
    case "changed": return "The local file may differ from the fleet version. Check version history before replacing it.";
    case "unknown": return "No device has confirmed a copy recently. Try Download now to look for one.";
  }
}

export function syncLabel(item: Availability | undefined, goal: number): string {
  if (!item) return "Checking";
  if (item.issue) return "Needs attention";
  if (item.listing) return { checking: "Checking", current: "Listed", saved: "Saved list" }[item.listing];
  if (item.state === "folder") return item.files ? item.files + (item.files === 1 ? " file" : " files") : "";
  if (item.state === "changed") return "Review needed";
  if (item.pending) return "Sync pending";
  if (!item.copies) return "Unconfirmed";
  return item.copies >= goal ? "Synced" : item.copies + " of " + goal + " copies";
}
