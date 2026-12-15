export type StorageAction = "pin" | "unpin" | "download" | "free" | "retry";
export interface FileProgress { path:string; direction:"Download"|"Upload"; peer:string; sent:number; total:number }
export interface Availability {
  state: "online" | "local" | "pinned" | "stored" | "waiting" | "downloading" | "unavailable" | "changed" | "folder" | "unknown";
  pinned: boolean;
  copies?: number;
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
  queued:number;
  metadata:number;
  active: FileProgress[];
  issues: SyncRecord[];
  waiting: SyncRecord[];
  recent: SyncRecord[];
  mountError?: string;
}

export function availabilityLabel(item?: Availability): string {
  if (!item) return "Checking";
  if (item.state === "folder") {
    if (!item.files) return item.pinned ? "Keep offline" : "Empty folder";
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

export function syncLabel(item: Availability | undefined, goal: number): string {
  if (!item) return "Checking";
  if (item.issue) return "Needs attention";
  if (item.state === "folder") return item.files ? item.files + (item.files === 1 ? " file" : " files") : "";
  if (item.state === "changed") return "Review needed";
  if (item.pending) return "Sync pending";
  if (!item.copies) return "Unconfirmed";
  return item.copies >= goal ? "Synced" : item.copies + " of " + goal + " copies";
}
