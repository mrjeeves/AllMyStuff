import { defaultPublicFallback } from "./relay-policy";
// Thin bridge to the Tauri backend. Everything here degrades gracefully
// when the app runs as a plain web page (no Tauri) — `pnpm dev` in a
// browser, this repo's CI build — so the graph is always interactive even
// without the Rust side or a running `myownmesh` daemon.

import type { AgentHarnessId, AgentSkillIntegration } from "./agent-skills";
import type {
  PerformanceHistory, PerformanceObservation, PerformanceTemperature, TemperatureObservation, TrafficCaptureStatus,
} from "./performance";
import type {
  Capability,
  CheckOutcome,
  ComponentStatus,
  DeviceSupportStatus,
  FileEvent,
  Grant,
  RoomWireMessage,
  IdentityInfo,
  InputAction,
  InventorySummary,
  HostWifi,
  KvmApiCallResult,
  KvmPowerControl,
  KvmPowerSignals,
  ListeningService,
  MachineSpecs,
  MediaKind,
  Person,
  Share,
  NetworkConfigFull,
  NetworkSummary,
  OwnedRoster,
  PeerInfo,
  RosterPeer,
  SharedEntry,
  SharedFileMeta,
  SiteAdvert,
  SiteService,
  TermEvent,
  TerminalSessionInfo,
  UpdatePrefs,
  UpdateStatus,
  VideoFrameMsg,
} from "./types";
import { makeVideoPollScheduler } from "./video-poll-scheduler";
import type { CanvasRecord } from "./files-canvas";
import { browserCommand } from "./browser/browser-backend";
import type { Appearance, DeviceStyles, StyleEdit } from "./device-map";
import { managedUnlisten } from "./event-lifecycle";

interface ScanResult {
  node_id: string;
  /** This machine's display name (hostname unless overridden). */
  label?: string;
  /** This machine's real hostname. */
  hostname?: string;
  summary: InventorySummary;
  capabilities: Capability[];
}

export interface ConnectionSide {
  anchor: string;
  name: string;
  fleet: boolean;
  devices: { key: string; label: string; art?: Appearance }[];
}
export interface DirectConnection {
  id: string;
  privateContact?: boolean;
  number: string;
  local: ConnectionSide;
  remote: ConnectionSide;
  sources?: Record<string, Grant[]> | null;
}
export interface ConnectionRequest {
  ticket: string;
  number: string;
  inbound: boolean;
  received?: boolean;
  code: string;
  expires: number;
  accepting: boolean;
  preview: { name: string; device?: string; fleet: boolean; count: number };
}
export interface DeviceRequest extends ConnectionRequest {
  preview: ConnectionRequest["preview"] & { intent: "claim" | "contact" | "ask" };
}

export interface ContactFile {
  kind: "ams-contact-v1";
  coordinator: string;
  token: string;
  expires: number;
}

export function createContactFile() {
  return requiredInvoke<ContactFile>("sharing_connection",{payload:{action:"create_contact"}});
}

export interface ConnectionState {
  deviceRequests?: DeviceRequest[];
  deviceNotice?: string;
  contactExpires?: number;
  meshSources?: Record<string, {person: {id:string; name:string}; nodes: string[]; grants: Grant[]}[]>;
  links: DirectConnection[];
  requests: ConnectionRequest[];
  notice: string;
}
export async function sharingConnection(payload:
  | { action: "invite"; number: string }
  | { action: "request_claim"; number: string; contact?: string }
  | { action: "ask_join"; number: string; signal: AbortSignal }
  | { action: "join_device"; ticket: string }
  | { action: "cancel_contact" }
  | { action: "accept" | "decline"; ticket: string }
  | { action: "replace"; id: string; source: string; grants: Grant[]; expected: string[] }
  | { action: "dismiss" | "restore"; items: { source: string; id: string }[] }
  | { action: "remove"; id: string }
) {
  const { invoke } = await import("@tauri-apps/api/core");
  const handler = browserCommand("sharing_connection");
  if (handler) return await handler({payload}) as ConnectionState;
  return invoke<ConnectionState>("sharing_connection", { payload });
}

export function setDeviceStyle(edit: StyleEdit) {
  return requiredInvoke<DeviceStyles>("sharing_connection", {payload: {action: "device_style", ...edit}});
}

/** Live peer presence, sharing state and routes from the node. */
export interface SessionSnapshot {
  local_claim_offers?: string[];
  device_styles?: DeviceStyles | null;
  direct?: ConnectionState;
  managed_devices?: string[];
  ready: boolean;
  me?: string;
  network?: string | null;
  site_state?: { exposed: Record<string, string>; mappings: SiteMappingInfo[] };
  peers?: Array<{
    art?: Appearance;
    node: string;
    label: string;
    boot?: number;
    hostname?: string;
    summary: InventorySummary;
    capabilities: Capability[];
    /** From the peer's presence advert (Task 4): who owns it, and whether
     *  it's currently offering itself for adoption. */
    owner?: string | null;
    claimable?: boolean;
    /** App features the peer advertises ("terminal", …). Absent from an
     *  older peer — same as empty. */
    features?: string[];
    /** Sites the peer exposes for reverse-proxying (from its presence
     *  advert). Absent — an older peer, or one exposing nothing — is empty. */
    sites?: SiteAdvert[];
    /** KVM-appliance binding (from the peer's `NodeProfile.kvm`), present
     *  only when it advertises `FEATURE_KVM`. The Rust struct's fields are
     *  snake_case on the wire — `attached_to` / `web` / `joining_mesh` /
     *  `meshes` — so the store maps them onto the camelCase `MeshNode.kvm`.
     *  Absent on an ordinary peer. */
    kvm?: {
      attached_to?: string;
      web?: string;
      joining_mesh?: string;
      meshes?: string[];
      host_power?: { on: boolean | null; revision: number; signals?: KvmPowerSignals };
      power_control?: KvmPowerControl;
      virtual_media?: { source: string; label: string; file: string };
    };
    /** The AllMyStuff version the peer is running, from its advert. Absent
     *  from an older peer — "unknown". */
    version?: string;
    /** The peer's fleet display name ("Casey"), from its presence advert —
     *  so the graph groups + labels its fleet without reconstructing the
     *  owner's name from the catalog. Absent (an older peer, or not in a
     *  fleet) — empty. */
    fleet_name?: string;
    /** Display only. Missing on older peers and when outside a fleet. */
    fleet_id?: string;
    /** The peer's fleet **owner** (person) name, from its presence advert —
     *  the human who owns the fleet, not the owner device's hostname. Absent
     *  (an older peer, or unknown) — empty. */
    fleet_owner?: string;
  }>;
  routes?: Array<{
    route: { id: string; from: string; to: string; media: MediaKind };
    peer: string;
    origin: "outbound" | "inbound";
    state: { state: string; reason?: string };
    /** For a terminal route: the resolved host-side shell session this route
     *  is attached to (multi-attach). Absent on non-terminal routes, and from
     *  an older peer. */
    term_session?: string | null;
    drive?: { label: string; mount: string } | null;
  }>;
  /** Durable share relationships (person + unioned grants) the node has on
   *  disk, so the GUI reclassifies a peer as *shared* with its grants across
   *  a restart. Absent — nothing shared yet — is empty. */
  shares?: Share[];
}

/** Networks the host computer can see. Used when a KVM cannot scan itself. */
export async function hostWifiScan(): Promise<HostWifi> {
  const out = await tryInvoke<HostWifi>("host_wifi_scan", {});
  return out ?? { supported: false, current: null, networks: [], note: null };
}

/** Call a KVM JSON endpoint through its mapped mesh site from Rust, avoiding
 * webview CORS and preflight restrictions. */
export async function kvmApiCall(
  port: number,
  path: string,
  opts?: { method?: string; body?: unknown; timeoutMs?: number },
): Promise<KvmApiCallResult> {
  if (!isTauri()) throw new Error("not available in the browser preview");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<KvmApiCallResult>("kvm_api", {
    port,
    path,
    method: opts?.method,
    body: opts?.body,
    timeoutMs: opts?.timeoutMs,
  });
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Whether this build is the phone/tablet shell. The bundle is byte-identical
 *  across desktop and mobile, so the split is a runtime check: mobile drives
 *  one-window layouts (panels default closed, in-page views instead of
 *  popout windows) while desktop keeps its multi-window habits. iPadOS
 *  masquerades as a Mac in WKWebView user agents — the touch-point probe
 *  catches it. */
export function isMobile(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return (
    /Android|iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 2)
  );
}

export interface LocalFileLocation {
  id: string;
  label: string;
  path: string;
  kind: "favorite" | "volume";
  /** Total and free bytes from the same enumeration as the volume. */
  capacity?: [number, number] | null;
}

export interface SystemMappedDrive {
  path: string;
  label: string;
  available: boolean;
}

export function localFileMappedDrives(): Promise<SystemMappedDrive[]> {
  return isTauri() ? requiredInvoke<SystemMappedDrive[]>("local_file_mapped_drives") : Promise.resolve([]);
}

export interface LocalFileEntry {
  id: string;
  name: string;
  path: string;
  dir: boolean;
  size: number;
  modified?: number | null;
  hidden: boolean;
  symlink: boolean;
  shellIcon?: string | null;
  virtualItem?: boolean;
}

export interface LocalFileListing {
  id: string;
  path: string;
  platform: string;
  entries: LocalFileEntry[];
  nextCursor?: string | null;
  complete: boolean;
}

export type LocalFilePreview =
  | { kind: "text"; text: string }
  | { kind: "image"; mime: string; data: string }
  | { kind: "unsupported" };

async function requiredInvoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const handler = browserCommand(cmd);
  if (handler) return await handler(args) as T;
  if (!isTauri()) throw new Error("this action needs the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function localFileLocations(): Promise<LocalFileLocation[]> {
  return isTauri() || browserCommand("local_file_locations")
    ? requiredInvoke<LocalFileLocation[]>("local_file_locations")
    : Promise.resolve([
        { id: "home", label: "Home", path: "/Users/you", kind: "favorite" },
        { id: "desktop", label: "Desktop", path: "/Users/you/Desktop", kind: "favorite" },
        { id: "documents", label: "Documents", path: "/Users/you/Documents", kind: "favorite" },
        { id: "downloads", label: "Downloads", path: "/Users/you/Downloads", kind: "favorite" },
      ]);
}
export function fleetfilesLocalDesktop(): Promise<{ path: string; namespace?: string }> {
  return requiredInvoke("fleetfiles_local_desktop");
}


export function localFileList(path: string, cursor?: string): Promise<LocalFileListing> {
  if (!isTauri() && !browserCommand("local_file_list")) {
    const now = Math.floor(Date.now() / 1000);
    return Promise.resolve({
      id: `demo-directory:${path}`,
      path,
      platform: navigator.platform.includes("Win") ? "windows" : "macos",
      entries: [
        { id: "demo-projects", name: "Projects", path: `${path}/Projects`, dir: true, size: 0, modified: now - 7200, hidden: false, symlink: false },
        { id: "demo-photos", name: "Photos", path: `${path}/Photos`, dir: true, size: 0, modified: now - 86400, hidden: false, symlink: false },
        { id: "demo-plan", name: "Fleet storage plan.md", path: `${path}/Fleet storage plan.md`, dir: false, size: 18432, modified: now - 900, hidden: false, symlink: false },
        { id: "demo-design", name: "Canvas design.png", path: `${path}/Canvas design.png`, dir: false, size: 2400000, modified: now - 3600, hidden: false, symlink: false },
        { id: "demo-budget", name: "Storage budget.xlsx", path: `${path}/Storage budget.xlsx`, dir: false, size: 89216, modified: now - 172800, hidden: false, symlink: false },
      ],
      nextCursor: null,
      complete: true,
    });
  }
  return requiredInvoke<LocalFileListing>("local_file_list", { path, cursor });
}

export interface LocalDirectoryChanged {
  token: number;
  seq: number;
  overflow: boolean;
}

export async function watchLocalDirectory(
  path: string,
  cb: (event: LocalDirectoryChanged) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const [{ listen }, { invoke }] = await Promise.all([
    import("@tauri-apps/api/event"),
    import("@tauri-apps/api/core"),
  ]);
  type Started = { token: number; leaseMs: number };
  let token: number | null = null;
  let expiresAt = 0;
  let renewTimer: number | null = null;
  let stopped = false;
  const unlisten = managedUnlisten(await listen<LocalDirectoryChanged>(
    "allmystuff://local-directory-changed",
    ({ payload }) => {
      if (payload.token === token) cb(payload);
    },
  ));

  const clearRenewal = () => {
    if (renewTimer !== null) window.clearTimeout(renewTimer);
    renewTimer = null;
  };
  const stopToken = (value: number | null) => {
    if (value !== null) void invoke("local_directory_unwatch", { token: value }).catch(() => {});
  };
  const install = async () => {
    const prior = token;
    const started = await invoke<Started>("local_directory_watch", { path });
    if (stopped) {
      stopToken(started.token);
      return;
    }
    token = started.token;
    expiresAt = Date.now() + started.leaseMs;
    stopToken(prior);
    scheduleRenewal(started.leaseMs * 0.8);
  };
  const scheduleRenewal = (delay: number) => {
    clearRenewal();
    if (stopped || document.visibilityState !== "visible") return;
    renewTimer = window.setTimeout(() => {
      renewTimer = null;
      void install().catch((error) => {
        console.info("Local directory watcher lease renewal failed:", error);
      });
    }, Math.max(1_000, delay));
  };
  const visibilityChanged = () => {
    if (document.visibilityState !== "visible") {
      clearRenewal();
      return;
    }
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      void install().catch((error) => {
        console.info("Local directory watcher could not resume:", error);
      });
    } else {
      scheduleRenewal(remaining * 0.8);
    }
  };
  document.addEventListener("visibilitychange", visibilityChanged);
  try {
    await install();
  } catch (error) {
    stopped = true;
    document.removeEventListener("visibilitychange", visibilityChanged);
    unlisten();
    throw error;
  }
  return () => {
    if (stopped) return;
    stopped = true;
    clearRenewal();
    document.removeEventListener("visibilitychange", visibilityChanged);
    unlisten();
    stopToken(token);
    token = null;
  };
}

export async function chatVideo(path: string, size: number, sha256: string) {
  const { convertFileSrc } = await import("@tauri-apps/api/core");
  const id = await requiredInvoke<string>("open_chat_video", {path, size, sha256});
  return {
    url: convertFileSrc(id, "ams-video"),
    read: async (start:number, end:number) =>
      new Uint8Array(await requiredInvoke<ArrayBuffer>("read_chat_video", {id, start, end})),
    release: () => void requiredInvoke("close_chat_video", {id}).catch(() => {}),
  };
}

export async function chatImage(path: string, size: number, sha256: string, id?: string): Promise<Blob> {
  const bytes = await requiredInvoke<ArrayBuffer>("chat_image", {path, size, sha256, id});
  return new Blob([bytes]);
}

export function chatDownloadExists(path: string, size: number): Promise<boolean> {
  return requiredInvoke("chat_download_exists", { path, size });
}

export function saveChatImage(id: string, file: { name: string; size: number; sha256: string },
  path: string | undefined, saveAs: boolean, folder?: string): Promise<string | null> {
  const { name, size, sha256 } = file;
  return requiredInvoke("save_chat_image", { id, file: { name, size, sha256 }, path, saveAs, folder });
}

export function localFilePreview(path: string): Promise<LocalFilePreview> {
  return isTauri() || browserCommand("local_file_preview")
    ? requiredInvoke<LocalFilePreview>("local_file_preview", { path })
    : Promise.resolve(path.endsWith(".md")
        ? { kind: "text", text: "# Fleet storage plan\n\nKeep file placement separate from the shared canvas metadata." }
        : { kind: "unsupported" });
}

export function localFileIcon(path: string): Promise<string | null> {
  return isTauri()
    ? requiredInvoke<string | null>("local_file_icon", { path })
    : Promise.resolve(null);
}

export function localFileOpen(path: string, reveal = false, application?: string): Promise<void> {
  return requiredInvoke("local_file_open", { path, reveal, application });
}

export function localFileContextMenu(path: string): Promise<void> {
  return requiredInvoke<void>("local_file_context_menu", { path });
}

export function localFileMkdir(parent: string, name: string, unique = false): Promise<LocalFileEntry> {
  return requiredInvoke("local_file_mkdir", { parent, name, unique });
}

export function localFileRename(path: string, name: string): Promise<LocalFileEntry> {
  return requiredInvoke("local_file_rename", { path, name });
}

export function localFileTrash(paths: string[]): Promise<void> {
  return requiredInvoke("local_file_trash", { paths });
}
export type LocalFileOperationKind = "copy" | "move";

export interface LocalFileOperationResult {
  operation: string;
  paths: string[];
  affected: number;
  canUndo: boolean;
  canRedo: boolean;
}

export type LocalFileConflictChoice = "replace" | "keepBoth";

export interface LocalFileConflict {
  source: string;
  target: string;
  name: string;
  replacementVersion: string | null;
}

export type LocalFileConflictResolution = Omit<LocalFileConflict, "name"> & {
  choice: LocalFileConflictChoice;
};

export function localFileOperationApply(
  paths: string[],
  destination: string,
  kind: LocalFileOperationKind,
  resolutions: LocalFileConflictResolution[] = [],
): Promise<LocalFileOperationResult | { conflicts: LocalFileConflict[] }> {
  return requiredInvoke("local_file_operation_apply", { paths, destination, kind, resolutions });
}

export function localFileOperationUndo(): Promise<LocalFileOperationResult> {
  return requiredInvoke("local_file_operation_undo");
}

export function localFileOperationRedo(): Promise<LocalFileOperationResult> {
  return requiredInvoke("local_file_operation_redo");
}

export function localFileOperationState(): Promise<LocalFileOperationResult> {
  return requiredInvoke("local_file_operation_state");
}

export function localFileClipboardSet(paths: string[]): Promise<void> {
  return requiredInvoke("local_file_clipboard_set", { paths });
}

export interface LocalFileClipboardData {
  paths: string[];
  prefersMove: boolean;
}

export function localFileClipboardGet(): Promise<LocalFileClipboardData> {
  return requiredInvoke("local_file_clipboard_get");
}

export interface LocalFileTransferImpact {
  files: number;
  folders: number;
  bytes: number;
  symlinks: number;
  unreadable: number;
  unreadable_examples: string[];
  top_level: string[];
  requires_confirmation: boolean;
}

export function localFileTransferScan(id: string, paths: string[]): Promise<LocalFileTransferImpact> {
  return requiredInvoke("local_file_transfer_scan", { id, paths });
}

export function localFileTransferStart(
  id: string,
  routeId: string,
  paths: string[],
  destination: string,
  targetLabel: string,
  impact: LocalFileTransferImpact,
): Promise<{ files: number; folders: number; bytes: number }> {
  return requiredInvoke("local_file_transfer_start", {
    id,
    routeId,
    paths,
    destination,
    expectedFiles: impact.files,
    targetLabel,
    expectedFolders: impact.folders,
    expectedBytes: impact.bytes,
  });
}

export function localFileTransferCancel(id: string): Promise<boolean> {
  return requiredInvoke("local_file_transfer_cancel", { id });
}

export function localFileOperationDismiss(id: string): Promise<boolean> {
  return requiredInvoke("local_file_operation_dismiss", { id });
}
export type LocalFileOperationPhase =
  | "scanning"
  | "awaiting-approval"
  | "staging"
  | "transferring"
  | "verifying"
  | "committing"
  | "materializing"
  | "cancelling"
  | "compensating"
  | "complete"
  | "failed"
  | "cancelled";

export interface LocalFileTransferOperation {
  id: string;
  phase: LocalFileOperationPhase;
  targetLabel: string;
  files: number;
  folders: number;
  bytes: number;
  progressBytes: number;
  error?: string | null;
  retryCondition?: string | null;
  verificationResult?: string | null;
  cancellationRequested?: boolean;
  startedAt: number;
}

export async function localFileTransferOperations(): Promise<{ operations: LocalFileTransferOperation[] }> {
  try {
    return await requiredInvoke("local_file_transfer_operations");
  } catch (error) {
    // During `tauri dev`, the frontend can hot-reload before a newly built
    // node sidecar has replaced the process that is already running. An older
    // node has no operations ledger to restore, which is equivalent to an
    // empty ledger; it must not take down the whole Files workspace.
    if (String(error).includes("unknown node command")) return { operations: [] };
    throw error;
  }
}

export async function onFileOperations(
  cb: (operations: LocalFileTransferOperation[]) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return managedUnlisten(await listen<{ operations: LocalFileTransferOperation[] }>(
    "allmystuff://file-operations",
    (event) => cb(event.payload.operations),
  ));
}


export interface FleetServiceProfile {
  peer: string;
  state: "online" | "offline" | "unknown";
  observedHours: number;
  availability: number;
  averageLatencyMs?: number | null;
  throughputMbps?: number | null;
  operationReliability: number;
  confidence: number;
  serviceScore: number;
  connections: number;
  disconnects: number;
  successes: number;
  failures: number;
}

export function lanBridgeStatus(): Promise<{
  disabled: boolean;
  links: {ip:string; host:boolean; leader:string; browsers:number|null; next:number}[];
}> {
  return requiredInvoke("lan_bridge_status");
}

export function fleetServiceProfiles(): Promise<{
  profiles: FleetServiceProfile[];
  disconnectHours?: Record<string, number[]>;
  /** Positive for fleet evidence, zero for sampled local AMS runtime. */
  selfObservers?: number | null;
}> {
  return isTauri()
    ? requiredInvoke("fleet_service_profiles")
    : Promise.resolve({ profiles: [] });
}

export interface FleetStorageVolume {
  id: string;
  name: string;
  path?: string | null;
  filesystem?: string | null;
  totalBytes: number;
  availableBytes: number;
  removable: boolean;
  kind: "ssd" | "hdd" | "removable" | "unknown";
}

export function fleetStorageLocalVolumes(): Promise<FleetStorageVolume[]> {
  return isTauri()
    ? requiredInvoke("fleet_storage_local_volumes")
    : Promise.resolve([]);
}


export interface FleetStoragePolicy {
  attachmentLimitBytes?: number | null;
  replicas: number;
  reservePercent: number;
  versionRetentionDays: number;
  rebalanceGibPerDay: number;
  pauseOnMetered: boolean;
}

export interface FleetStorageAllocation {
  id: string;
  device: string;
  volume: string;
  quotaBytes: number;
  enabled: boolean;
  stamp: { counter: number; actor: string };
}
export type FleetDeviceRole = "automatic" | "alwaysOn" | "personal";

export interface FleetDeviceIntent {
  device: string;
  role: FleetDeviceRole;
  stamp: { counter: number; actor: string };
}


export interface FleetStorageStatus {
  plan: {
    policy: {
      value: FleetStoragePolicy;
      stamp: { counter: number; actor: string };
    };
    allocations: FleetStorageAllocation[];
    deviceIntents: FleetDeviceIntent[];
  };
  profiles: FleetServiceProfile[];
  logicalUsedBytes: number;
  attachmentUsedBytes?: number;
  appReplicaBytes?: number;
  protectedCapacityBytes: number;
}

export interface FleetfilesLogicalEntry {
  path: string;
  name: string;
  kind: "file" | "directory";
  size: number;
  sha256?: string;
  modified: number;
  version: { counter: number; actor: string };
  materialized: boolean;
  contentAvailable: boolean;
}

export interface FleetfilesLogicalPage {
  parent: string;
  entries: FleetfilesLogicalEntry[];
  nextCursor?: string;
}

export interface FleetfilesSearchPage {
  query: string;
  entries: FleetfilesLogicalEntry[];
  nextCursor?: string;
}

export interface FleetfilesVersionEntry {
  path: string;
  version: { counter: number; actor: string };
  kind: "file" | "directory" | "delete";
  size: number;
  sha256?: string;
  tombstone: boolean;
  recordedAt: number;
  contentAvailable: boolean;
}

export interface FleetfilesVersionPage {
  path: string;
  entries: FleetfilesVersionEntry[];
  nextCursor?: string;
}

export function fleetfilesLogicalList(
  parent: string,
  cursor?: string,
  limit = 256,
): Promise<FleetfilesLogicalPage> {
  return requiredInvoke("fleetfiles_logical_list", { parent, cursor, limit });
}

export function fleetfilesLogicalSearch(
  query: string,
  cursor?: string,
  limit = 256,
): Promise<FleetfilesSearchPage> {
  return requiredInvoke("fleetfiles_logical_search", { query, cursor, limit });
}

export async function onFleetfilesChanged(cb: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return managedUnlisten(await listen("allmystuff://fleetfiles-changed", cb));
}

export function fleetfilesVersionHistory(
  path: string,
  cursor?: string,
  limit = 128,
): Promise<FleetfilesVersionPage> {
  return requiredInvoke("fleetfiles_version_history", { path, cursor, limit });
}

export function fleetfilesActivity(paths: string[]): Promise<import("./files-availability").FleetfilesActivity> {
  return requiredInvoke("fleetfiles_activity", { paths });
}

export function fleetfilesStorageAction(paths: string[], action: import("./files-availability").StorageAction): Promise<{completed?: number; failed?: string[]}> {
  return requiredInvoke("fleetfiles_storage_action", { paths, action });
}

export function fleetfilesMaterialize(path: string): Promise<{ path: string | null }> {
  return requiredInvoke("fleetfiles_materialize", { path });
}

export function fleetfilesRestoreVersion(
  path: string,
  version: { counter: number; actor: string },
): Promise<{ path: string }> {
  return requiredInvoke("fleetfiles_restore_version", { path, version });
}

export function fleetStorageStatus(): Promise<FleetStorageStatus> {
  return requiredInvoke("fleet_storage_status");
}

export function fleetStorageSetPolicy(policy: FleetStoragePolicy): Promise<unknown> {
  return requiredInvoke("fleet_storage_set_policy", { policy });
}

export function fleetStorageSetAllocation(
  device: string,
  volume: string,
  quotaBytes: number,
  enabled: boolean,
): Promise<unknown> {
  return requiredInvoke("fleet_storage_set_allocation", {
    device,
    volume,
    quotaBytes,
    enabled,
  });
}
export function fleetStorageSetDeviceRole(
  device: string,
  role: FleetDeviceRole,
): Promise<unknown> {
  return requiredInvoke("fleet_storage_set_device_role", { device, role });
}


export async function onFleetStorage(
  cb: (plan: FleetStorageStatus["plan"]) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ plan: FleetStorageStatus["plan"] }>(
    "allmystuff://fleet-storage",
    (event) => cb(event.payload.plan),
  );
}


export interface NamespaceObservation {
  provisionalId: string;
  priorEntryId?: string;
  sourceDevice: string;
  nativeId: string;
  name: string;
  nativePath: string;
  dir: boolean;
  hidden: boolean;
  size: number;
  modified: number;
}

export interface NamespaceAdoption {
  provisionalId: string;
  entryId: string;
  objectId: string;
  version: number;
}

export function filesNamespaceAdopt(
  parent: string,
  observations: NamespaceObservation[],
): Promise<NamespaceAdoption[]> {
  if (!isTauri()) {
    return Promise.resolve(
      observations.map((observation) => ({
        provisionalId: observation.provisionalId,
        entryId: observation.provisionalId,
        objectId: observation.nativeId,
        version: 1,
      })),
    );
  }
  return requiredInvoke<NamespaceAdoption[]>("files_namespace_adopt", {
    parent,
    observations,
  });
}

export type NamespaceMutationRequest = {
  operationId: string;
} & (
  | {
      action: "create";
      parentId: string;
      displayName: string;
      kind: "file" | "directory";
      expectedParentVersion?: number;
    }
  | {
      action: "rename";
      entryId: string;
      expectedVersion: number;
      displayName: string;
    }
  | {
      action: "move";
      entryId: string;
      expectedVersion: number;
      parentId: string;
      expectedParentVersion?: number;
    }
  | {
      action: "delete";
      entryId: string;
      expectedVersion: number;
    }
);

export interface NamespaceEntry {
  entryId: string;
  objectId: string;
  parentId: string;
  displayName: string;
  kind: "file" | "directory";
  hidden: boolean;
  size: number;
  modified: number;
  version: number;
  tombstone: boolean;
  conflictGroup?: string;
}

export interface NamespaceDirectoryVersion {
  parentId: string;
  version: number;
}

export interface NamespaceMutationResult {
  operationId: string;
  sequence: number;
  entry: NamespaceEntry;
  directoryVersions: NamespaceDirectoryVersion[];
}

export interface NamespacePage {
  parentId: string;
  directoryVersion: number;
  entries: NamespaceEntry[];
  nextCursor?: string;
}

export function filesNamespaceMutate(
  request: NamespaceMutationRequest,
): Promise<NamespaceMutationResult> {
  if (!isTauri()) return Promise.reject(new Error("Fleetfiles namespace requires the desktop app"));
  return requiredInvoke<NamespaceMutationResult>("files_namespace_mutate", { request });
}

export function filesNamespaceList(
  parent: string,
  cursor?: string,
  limit = 128,
  expectedDirectoryVersion?: number,
): Promise<NamespacePage> {
  if (!isTauri()) return Promise.reject(new Error("Fleetfiles namespace requires the desktop app"));
  return requiredInvoke<NamespacePage>("files_namespace_list", {
    parent,
    cursor,
    limit,
    expectedDirectoryVersion,
  });
}

export async function onFilesNamespace(
  cb: (result: NamespaceMutationResult) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<NamespaceMutationResult>("allmystuff://files-namespace", (event) =>
    cb(event.payload),
  );
}

export interface CanvasMutation {
  id: string;
  kind: CanvasRecord["kind"];
  value: unknown | null;
  deleted?: boolean;
}

export function filesCanvasSnapshot(): Promise<CanvasRecord[]> {
  return isTauri() || browserCommand("files_canvas_snapshot") ? requiredInvoke<CanvasRecord[]>("files_canvas_snapshot") : Promise.resolve([]);
}

export interface FilesCanvasStatus {
  liveRecords: number;
  tombstones: number;
  epoch: number;
  canPurge: boolean;
  purged?: number;
}

export function filesCanvasStatus(): Promise<FilesCanvasStatus> {
  return isTauri()
    ? requiredInvoke<FilesCanvasStatus>("files_canvas_status")
    : Promise.resolve({ liveRecords: 0, tombstones: 0, epoch: 0, canPurge: true });
}

export function filesCanvasPurgeTombstones(): Promise<FilesCanvasStatus> {
  return isTauri()
    ? requiredInvoke<FilesCanvasStatus>("files_canvas_purge_tombstones")
    : Promise.resolve({ liveRecords: 0, tombstones: 0, epoch: 0, canPurge: true, purged: 0 });
}

export function purgeAppTombstones(scope: string) {
  return requiredInvoke<number>("app_library_purge_tombstones", { scope });
}

export function appPinStatus() {
  return requiredInvoke<{scope: string; configured: boolean}>("app_pin_status");
}
export function savePinBackup(data: string) {
  return requiredInvoke<boolean>("save_pin_backup", { data });
}

export function sendBundle(scope:string,peer:string,packet:unknown) {
  return requiredInvoke<void>("app_bundle_send",{scope,peer,packet});
}
export async function onBundle<T>(receive:(message:T)=>void):Promise<()=>void>{
  if(!isTauri()) {
    const listener=(e:Event)=>receive((e as CustomEvent<T>).detail);
    window.addEventListener("ams-app-bundle",listener);
    return ()=>window.removeEventListener("ams-app-bundle",listener);
  }
  const {listen}=await import("@tauri-apps/api/event");
  return managedUnlisten(await listen<T>("allmystuff://app-bundle",e=>receive(e.payload)));
}

export function appRecords(scope:string, mutations?:CanvasMutation[]) {
  return requiredInvoke<CanvasRecord[]>(mutations ? "app_library_apply" : "app_library_snapshot", {scope,mutations});
}

export async function onApps(refresh:(scope:string)=>void):Promise<()=>void> {
  if (!isTauri()) {
    const listener = (event:Event)=>refresh((event as CustomEvent<string>).detail);
    window.addEventListener("ams-apps-changed",listener);
    return ()=>window.removeEventListener("ams-apps-changed",listener);
  }
  const { listen } = await import("@tauri-apps/api/event");
  return managedUnlisten(await listen<{scope:string}>("allmystuff://apps",event=>refresh(event.payload.scope)));
}

export function filesCanvasApply(mutations: CanvasMutation[]): Promise<CanvasRecord[]> {
  return isTauri() || browserCommand("files_canvas_apply")
    ? requiredInvoke<CanvasRecord[]>("files_canvas_apply", { mutations })
    : Promise.resolve(mutations.map((mutation, index) => ({
        ...mutation,
        stamp: { counter: Date.now() + index, actor: "web-preview" },
      })));
}

export async function onFilesCanvas(
  cb: (records: CanvasRecord[]) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return managedUnlisten(await listen<{ records: CanvasRecord[] }>(
    "allmystuff://files-canvas", (event) => cb(event.payload.records),
  ));
}

// ---- app metadata -----------------------------------------------------
//
// The running build's version, for showing in the UI like MyOwnMesh /
// MyOwnLLM do. Tauri's source of truth is `gui/src-tauri/Cargo.toml`
// (kept in sync with `gui/package.json` by `scripts/bump-version.sh`), so
// this stays correct after every `just release`. The browser uses the same
// package version without calling native APIs.
import { version as webVersion } from "../package.json";

/** The running build version, or null when native metadata is unavailable. */
export async function appVersion(): Promise<string | null> {
  if (!isTauri()) return webVersion;
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    return await getVersion();
  } catch (e) {
    console.warn("app version unavailable:", e);
    return null;
  }
}

/** Stamp the native window title so the running build is identifiable at a
 *  glance. No-op (and harmless) in web mode. */
export async function setWindowTitle(title: string): Promise<void> {
  if (!isTauri()) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setTitle(title);
    window.dispatchEvent(new CustomEvent("allmystuff:window-title", { detail: title }));
  } catch (e) {
    console.warn("set window title failed:", e);
  }
}

async function tryInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  const handler = browserCommand(cmd);
  if (handler) return await handler(args ?? {}) as T;
  if (!isTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return (await invoke(cmd, args)) as T;
  } catch (e) {
    console.warn(`backend command ${cmd} failed:`, e);
    return null;
  }
}

/** Mirror one diagnostic line into the backend's `tracing` log so a
 *  desktop session's *frontend* decisions land in the same capturable
 *  stream (`ALLMYSTUFF_GUI_LOG`) as the Rust side — no webview devtools to
 *  juggle. Always echoes to the webview console too, so the in-browser
 *  preview (no Tauri) still shows it. Fire-and-forget: a diagnostic must
 *  never change behaviour or throw. */
export function clientLog(line: string): void {
  console.info(line);
  void tryInvoke("client_log", { line });
}

/** Scan this machine. Returns null in web mode; the caller keeps its demo
 *  data. `node_id` is the mesh device id once the session is up. */
export function scanSelf(): Promise<ScanResult | null> {
  return tryInvoke<ScanResult>("scan_self");
}

/** The browser calls the same route and viewer APIs as the desktop UI. */
export interface BrowserRouteTransport {
  hasVideoTrack(route: string): boolean;
  connect(from: string, to: string, media: MediaKind, attach?: string, codec?: "auto" | "h264" | "mjpeg", room?: string): string | null;
  feedback(route: string, fps: number, fails: number, queued: number): void;
  disconnect(route: string, closeApplication?: boolean): void;
  input(route: string, action: InputAction): void;
  tune(route: string, tune: StreamTune): void;
  refresh(route: string): void;
  watchVideo(route: string, receive: (frame: VideoFrameMsg) => void): () => void;
  watchStatus(route: string, receive: (status: VideoHostStatus) => void): () => void;
  sendTerminal(route: string, event: TermEvent): void;
  watchTerminal(route: string, receive: (bytes: Uint8Array) => void): () => void;
  onTermExit(receive: (event: { route: string; code: number | null }) => void): () => void;
  onTermResize(receive: (event: { route: string; cols: number; rows: number }) => void): () => void;
  requestTerminalSessions(node: string): void;
  onTerminalSessions(receive: (event: { from: string; sessions: TerminalSessionInfo[] }) => void): () => void;
}

let browserRouteTransport: BrowserRouteTransport | undefined;

// Legacy channel-only sources have no encoder mode or bitrate controls.
export function channelVideoOnly(route: string): boolean {
  return !!browserRouteTransport && !browserRouteTransport.hasVideoTrack(route);
}

export function setBrowserRouteTransport(transport: BrowserRouteTransport | undefined) {
  browserRouteTransport = transport;
}

/** Offer a real connection over the mesh. Returns the route id, or null in
 *  web mode (the store falls back to a local route for the demo). A
 *  display or camera route advertises H.264 by default (the streaming
 *  side then uses the mesh's RTP track lane): decode is covered
 *  everywhere — WebCodecs where the webview has it, the backend's native
 *  openh264 decoder where it doesn't — and the backend still withholds
 *  the offer when the local daemon predates the track lane. MJPEG stays
 *  the floor both ends share, and `codec: "mjpeg"` forces it (the
 *  console's codec pill). */
export function connectRoute(
  from: string,
  to: string,
  media: MediaKind,
  codec?: "auto" | "h264" | "mjpeg",
  session?: string | null,
  room?: string | null,
): Promise<string | null> {
  if (browserRouteTransport) return Promise.resolve(browserRouteTransport.connect(from, to, media, session ?? undefined, codec, room ?? undefined));
  const video =
    (media === "display" || media === "video") && codec !== "mjpeg"
      ? ["h264"]
      : [];
  // `session` is the terminal multi-attach hook: a non-null id makes the
  // terminal Offer name an already-running host shell to attach to (shared,
  // tmux-style); null/undefined (and every non-terminal route) mints a fresh
  // one. Sent as null when absent so the backend's Option decodes cleanly.
  return tryInvoke<string>("connect_route", {
    from,
    to,
    media,
    video,
    session: session ?? null,
    room: room ?? null,
  });
}

/** The console's quality picks for a stream it's watching — each absent
 *  field means "automatic". The far end restarts its capture with these. */
export interface StreamTune {
  maxEdge?: number;
  bitrate?: number;
  fps?: number;
  /** Game mode: the latency-first posture (gradual intra-refresh instead
   *  of keyframe walls on capable streamers, 60 fps floor off-LAN, tight
   *  burst bounds). Absent/false = balanced. Kept for hosts that predate
   *  the named tri-state below. */
  game?: boolean;
  /** The stream posture by name. Balanced favors stability and quality;
   *  Game favors latency and instant recovery; Studio is the LAN
   *  fidelity mode — a high-bitrate quality-first encode for links with
   *  bandwidth to spend; Studio-Lossless is its top shelf — bit-exact
   *  HEVC on NVIDIA hardware, falling soft to Studio anywhere the rung
   *  can't run (old hosts read it as no named ask). */
  mode?: "balanced" | "game" | "experimental-game" | "studio" | "studio-lossless";
}

/** Ask the sender of `routeId` to stream with these picks. Best-effort:
 *  an old peer drops the ask and stays on automatic. */
export function tuneRoute(routeId: string, tune: StreamTune): Promise<null> {
  if (browserRouteTransport) {
    browserRouteTransport.tune(routeId, tune);
    return Promise.resolve(null);
  }
  return tryInvoke("tune_route", {
    routeId,
    maxEdge: tune.maxEdge ?? null,
    bitrate: tune.bitrate ?? null,
    fps: tune.fps ?? null,
    game: tune.game ?? null,
    mode: tune.mode ?? null,
  });
}

/** The *effective* encode dials for a route — what the streamer is actually
 *  doing right now, beside the requested {@link StreamTune}. The AIMD loop
 *  (Game posture) moves `targetBitrateBps` at runtime; `outW`/`outH` are the
 *  real output geometry; `codec`/`encoderLabel` name the wire codec and the
 *  encoder rung. Bitrates are bits/s, `""` means "not reported yet". */
export interface RouteDials {
  posture: "balanced" | "game" | "experimental-game" | "studio" | "studio-lossless";
  encoderLabel: string;
  codec: string;
  targetBitrateBps: number;
  ceilingBps: number;
  fpsTarget: number;
  edgeCap: number;
  outW: number;
  outH: number;
}

/** Poll the effective encode dials for `routeId`. Returns null when this
 *  machine isn't the route's streamer (the ordinary remote-view case — the
 *  viewer surfaces its own measured actuals instead) or in web mode. Cheap
 *  and read-only; call ~1 Hz only while a quality panel is open. */
export function routeDials(routeId: string): Promise<RouteDials | null> {
  return tryInvoke<RouteDials>("route_dials", { routeId });
}

/** Flip the Experimental (Labs) tier on this node — the Mode dropdown's
 *  toggle. Omit `feature` for the whole tier; pass one (e.g. "damage") to
 *  flip a single experiment. GUI-internal, never wire-visible; a no-op in
 *  web mode. Every future Labs feature reads this gate backend-side, so
 *  no new control is ever needed. */
export function labsSet(on: boolean, feature?: string): Promise<null> {
  return tryInvoke("labs_set", { on, feature: feature ?? null });
}

/** Ask the sender of `routeId` for a clean decode entry (IDR) now — call
 *  from a decode-error handler. Rate-limited backend-side. */
export function refreshRoute(routeId: string): Promise<null> {
  if (browserRouteTransport) {
    browserRouteTransport.refresh(routeId);
    return Promise.resolve(null);
  }
  return tryInvoke("video_refresh", { routeId });
}

/** Report this console's decode health for `routeId` back to its streamer
 *  (receiver → sender), so the streamer can adapt. Sent periodically;
 *  best-effort (an old streamer drops it). */
export function sendVideoFeedback(
  routeId: string,
  recvFps: number,
  decodeFails: number,
  queueDepth: number,
): Promise<null> {
  if (browserRouteTransport) {
    browserRouteTransport.feedback(routeId, recvFps, decodeFails, queueDepth);
    return Promise.resolve(null);
  }
  return tryInvoke("video_feedback", {
    routeId,
    recvFps,
    decodeFails,
    queueDepth,
  });
}

export function disconnectRoute(routeId: string, closeApplication = false): Promise<null> {
  if (browserRouteTransport) {
    browserRouteTransport.disconnect(routeId, closeApplication);
    return Promise.resolve(null);
  }
  return tryInvoke("disconnect_route", { routeId, closeApplication });
}

export function retainRoute(routeId: string): Promise<null> {
  return tryInvoke("retain_route", { routeId });
}

export async function mapNativeDrive(
  target: string,
  root: string,
  label: string,
  mount: string,
): Promise<string | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("drive_map", { target, root, label, mount });
}

export async function mapNativeDriveFrom(
  source: string,
  root: string,
  label: string,
  mount: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("drive_map_from", { source, root, label, mount });
}

export interface NativeDriveInfo {
  route: string;
  label: string;
  mount: string;
  port: number;
  disconnected?: boolean;
}

export async function nativeDriveMounts(): Promise<NativeDriveInfo[]> {
  if (!isTauri()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<NativeDriveInfo[]>("native_drives");
}

export interface DriveMappingState {
  mapping: string;
  source: string;
  target: string;
  label: string;
  mount: string;
  route: string;
  status: "mounted" | "connected" | "unavailable";
}

export async function nativeDriveMappings(): Promise<DriveMappingState[]> {
  if (!isTauri()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  const value = await invoke<{ mappings?: DriveMappingState[] }>("drive_mappings");
  return value.mappings ?? [];
}

export async function refreshNativeDrive(mapping: string): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("drive_refresh", { mapping });
}

export async function unmapNativeDrive(
  mapping: string,
  source: string,
  target: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("drive_unmap", { mapping, source, target });
}

/** Share a folder on `source` — whichever machine of mine holds it — and get
 *  back the id it minted. The share builder pins its grant to that id; the
 *  path never leaves the machine that owns the disk. */
export async function shareFolderFrom(
  source: string,
  path: string,
  label: string,
): Promise<{ id: string; label: string } | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke("folder_share_from", { source, path, label })) as {
    id: string;
    label: string;
  };
}

/** Open a folder someone shared with us as a native drive here. `mount` is
 *  ours to choose — it describes this desktop, not theirs. */
export async function openSharedFolder(
  source: string,
  folder: string,
  mount: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("folder_open", { source, folder, mount });
}

/** Ask `target`, one of our own fleet machines, to mount an opaque folder
 *  share directly from its original `source`. No source path crosses either
 *  fleet boundary and this computer does not proxy the drive. */
export async function openSharedFolderOn(
  target: string,
  source: string,
  folder: string,
  mount: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("folder_open_on", { target, source, folder, mount });
}

export async function stageKvmMedia(
  source: string,
  kvm: string,
  path: string,
  label: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("kvm_media_stage", { source, kvm, path, label });
}

export async function unmountKvmMedia(kvm: string): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("kvm_media_unmount", { kvm });
}

export async function pickKvmMediaImage(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const picked = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Bootable disk images", extensions: ["iso", "img"] }],
  });
  return typeof picked === "string" ? picked : null;
}

/** Claim a device as yours. The claim only takes if that device is in claim
 *  mode; its next presence advert (owner = us) confirms it. Throws when the
 *  backend couldn't deliver the ask (device dropped offline, no shared
 *  network) so the UI can say so instead of waiting forever. No-op in web
 *  mode (the store simulates the claim on the demo graph). */
export async function claimNode(node: string, publicOnce = false): Promise<"confirm_public" | null | void> {
  if (browserCommand("claim_node")) return requiredInvoke<"confirm_public" | void>("claim_node", { node, publicOnce });
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<"confirm_public" | null>("claim_node", { node, publicOnce });
}

/** Persist an outbound grant to a person so it survives a restart — what
 *  they may do with my stuff. The node is the durable source of truth; the
 *  next session snapshot reflects it. No-op in web mode (the store keeps the
 *  grant in its in-memory catalog). */
export async function shareGrant(
  person: Person,
  node: string,
  grant: Grant,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("share_grant", { person, node, grant });
}

/** Revoke a grant by its (content-derived) id from a person's durable share. */
export async function shareRevoke(
  person: string,
  grantId: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("share_revoke", { person, grantId });
}

/** Stop sharing with a person entirely — drop the whole durable record. */
export async function shareStop(person: string): Promise<void> {
  if (browserCommand("share_stop")) return requiredInvoke<void>("share_stop", { person });
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("share_stop", { person });
}

/** Ask one of your fleet machines to update its AllMyStuff to the channel's
 *  latest release and restart. The target enforces owner/fleet before acting;
 *  its next presence advert (the new version) confirms it landed. Throws when
 *  the backend couldn't deliver the ask (the machine dropped offline, no
 *  shared network). No-op in web mode. */
export async function upgradeNode(node: string): Promise<void> {
  if (!isTauri() && !browserCommand("upgrade_node")) return;
  await requiredInvoke("upgrade_node", { node });
}

/** Ask one of your fleet machines to restart its AllMyStuff app (relaunch onto
 *  the same build — no update). Owner/fleet enforced on the far side; its next
 *  presence advert confirms it came back. Throws when the ask couldn't be
 *  delivered (machine offline / no shared network). No-op in web mode. */
export async function restartNode(node: string): Promise<void> {
  if (!isTauri() && !browserCommand("restart_node")) return;
  await requiredInvoke("restart_node", { node });
}

/** Restart *this* machine's AllMyStuff app now (the local twin of
 *  {@link restartNode}). Never returns on the desktop — the app relaunches.
 *  No-op in web mode. */
export async function restartApp(): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("restart_app");
}

/** Reboot a machine's whole OS — the step past {@link restartNode} for the
 *  wedge an app relaunch can't clear. Your own device hands straight to the
 *  OS; a fleet machine is asked over the mesh (owner/fleet enforced there,
 *  the OS's own privilege rules after that). Its presence dropping and
 *  returning is the confirmation. No-op in web mode. */
export async function restartDevice(node: string): Promise<void> {
  if (!isTauri() && !browserCommand("restart_device")) return;
  await requiredInvoke("restart_device", { node });
}

/** Re-learn a node's details. `node` omitted = *this* device (re-scan its
 *  hardware + re-advertise); a peer id = nudge it to re-sync ownership/sites.
 *  The GUI follows up by re-pulling the daemon's view. No-op in web mode. */
export async function requestNodeRefresh(node?: string): Promise<void> {
  if (!isTauri() && !browserCommand("refresh_node")) return;
  await requiredInvoke("refresh_node", node ? { node } : {});
}

/** Put this device into / out of claim mode so another of your machines can
 *  adopt it. Returns whether it's now claimable (null in web mode). */
export function setClaimable(claimable: boolean, publicMeshes?: string[], privateId = false): Promise<boolean | null> {
  return isTauri() || browserCommand("set_claimable") ? requiredInvoke<boolean>("set_claimable", { claimable, publicMeshes, privateId }) : Promise.resolve(null);
}

/** Flip this device's claims-over-the-public-mesh setting. Strictly
 *  device-local (never fleet-synced; no remote peer can flip it). Returns
 *  the new value (null in web mode). */
export function setPublicClaims(on: boolean): Promise<boolean | null> {
  return isTauri() || browserCommand("set_public_claims") ? requiredInvoke<boolean>("set_public_claims", { on }) : Promise.resolve(null);
}

// One short-lived phone invitation. Poll only while its QR is visible.
export async function reviewDesktopPhone(code: string,
  changed: (phone?: import("./phone-setup").PhoneRequest) => void,
  failed: (reason: string) => void): Promise<import("./phone-setup").PhoneReview> {
  const call = <T>(action: string, peer?: string) => requiredInvoke<T>("phone_pairing", {action,code,peer});
  const { number } = await call<{ number:string }>("open");
  let active = true;
  let timer: ReturnType<typeof setTimeout>;
  let selected: string | undefined;
  function close() {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    void call("cancel").catch(()=>{});
  }
  async function poll() {
    try {
      const phone = await call<import("./phone-setup").PhoneRequest | null>("poll");
      if (!active) return;
      if (selected && phone?.id !== selected) throw Error("The phone changed or disconnected. Scan a new code.");
      if (phone && !selected) { selected = phone.id; changed(phone); }
      timer = setTimeout(poll, 800);
    } catch (e) {
      if (active) { close(); failed(String(e)); }
    }
  }
  void poll();
  return {number, close, async approve(peer) {
    if (!active || !selected || peer !== selected) throw Error("Start pairing again.");
    active = false;
    clearTimeout(timer);
    await call("approve",peer);
  }};
}

/** Claim a remote device by the claim code shown on it. Joins the code's
 *  randomized rendezvous network, claims the device, and leaves again —
 *  throws with an actionable message when nothing answered or the device
 *  declined. No-op in web mode. */
export async function claimViaCode(code: string, publicOnce = false): Promise<void> {
  if (browserCommand("claim_via_code")) return requiredInvoke<void>("claim_via_code", { code, publicOnce });
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("claim_via_code", { code, publicOnce });
}

/** Point a KVM appliance at the machine it controls — binds `node` (the KVM)
 *  to `target` (the graph node it's wired into). The KVM enforces owner/fleet
 *  before applying, then re-advertises presence with the new binding (the
 *  authoritative confirmation, exactly as a claim confirms). Throws when the
 *  backend couldn't deliver the ask so the UI can say so. No-op in web mode
 *  (the store simulates the binding on the demo graph). */
export async function kvmAttach(node: string, target: string): Promise<void> {
  if (!isTauri() && !browserCommand("kvm_attach")) return;
  await requiredInvoke("kvm_attach", { node, target });
}

/** Clear a KVM appliance's binding — it no longer represents any machine.
 *  Same delivery/confirmation model as {@link kvmAttach}. No-op in web mode. */
export async function kvmDetach(node: string): Promise<void> {
  if (!isTauri() && !browserCommand("kvm_detach")) return;
  await requiredInvoke("kvm_detach", { node });
}

/** Walk a KVM appliance onto another mesh — the fleet owner's membership
 *  tool. The KVM validates the id, refuses its own fleet mesh, joins, and
 *  re-advertises its membership list (`kvm.meshes`) — the authoritative
 *  confirmation, same model as {@link kvmAttach}. No-op in web mode. */
export async function kvmMeshAdd(
  node: string,
  networkId: string,
): Promise<void> {
  if (!isTauri() && !browserCommand("kvm_mesh_add")) return;
  await requiredInvoke("kvm_mesh_add", { node, networkId });
}

/** Take a KVM appliance off a mesh (never its fleet mesh). Same
 *  delivery/confirmation model as {@link kvmMeshAdd}. No-op in web mode. */
export async function kvmMeshRemove(
  node: string,
  networkId: string,
): Promise<void> {
  if (!isTauri() && !browserCommand("kvm_mesh_remove")) return;
  await requiredInvoke("kvm_mesh_remove", { node, networkId });
}

export async function onMeshesChanged(refresh: (change: { key: string; deleted?: boolean; enabled?: boolean }) => void) {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return managedUnlisten(await listen<Parameters<typeof refresh>[0]>("allmystuff://meshes", event => refresh(event.payload)));
}

/** Ownership feedback from the mesh — a `claimed` / `declined` reply to a
 *  claim we sent. No-op listener in web mode. */
export async function onOwnership(
  cb: (o: { from: string; message: { kind: string; reason?: string } }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ from: string; message: { kind: string; reason?: string } }>(
    "allmystuff://ownership",
    (e) => cb(e.payload),
  );
}

/** Share negotiation from a peer — someone invited us into a share, accepted
 *  one we sent, declined, or revoked a grant. The session snapshot carries the
 *  resulting grant set; this event is just the nudge to surface it (a toast).
 *  No-op listener in web mode. */
export async function onShare(
  cb: (s: { from: string; kind: string; person?: string }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ from: string; kind: string; person?: string }>(
    "allmystuff://share",
    (e) => cb(e.payload),
  );
}

export function routeTraffic() {
  return tryInvoke<import("./route-traffic").RouteCounter[]>("route_traffic");
}

export function sessionSnapshot(): Promise<SessionSnapshot | null> {
  return tryInvoke<SessionSnapshot>("session_snapshot");
}

// ---- remote console (per-machine windows + the media plane) ------------

/** Open (or focus) the dedicated console window for `node`. Desktop only —
 *  the web preview keeps its in-page console. */
export async function openConsoleWindow(node: string, source?: string, viewOnly = false): Promise<void> {
  if (!isTauri()) return;
  // A launch failure must reach the graph's toast instead of becoming a
  // successful-looking null result (and a button that appears to do nothing).
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("open_console_window", { node, source, viewOnly });
}

/** Which machine this window is a console for, when the window was opened
 *  by `openConsoleWindow` (`?console=<node id>`). Null in the main window. */
export function appWindowTarget(): string | null {
  return isTauri() && !isMobile() ? new URLSearchParams(window.location.search).get("ams-app") : null;
}

export type AppProgram = { path: string; digest: string };
export function localClient(request: {
  subject: string; action: "choose" | "read" | "forget" | "launch";
  port?: number; scheme?: string; route?: string; expected?: string;
  services?: ({port: number; scheme: string} | null)[];
}) {
  return requiredInvoke<AppProgram | null>("local_client", request);
}

export function launchAppView(page: string, filter?: string, selected?: string, inline = false) {
  return requiredInvoke<void>("launch_app_view", { page, filter, selected, inline });
}

export function consoleWindowTarget(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("console");
}

/** Forward one keyboard/mouse event down an active outbound input route. */
export function sendInput(routeId: string, action: InputAction): Promise<null> {
  if (browserRouteTransport) {
    browserRouteTransport.input(routeId, action);
    return Promise.resolve(null);
  }
  return tryInvoke("send_input", { routeId, action });
}

/** Read this machine's clipboard and push it down an active outbound
 *  clipboard route — the console calls this the instant it forwards a paste,
 *  so the far side writes our content (text, an image, or files) to its
 *  clipboard before the paste keystroke (right behind it on the same ordered
 *  channel) lands. The read happens in the backend: it's the only side that
 *  can see file references on the OS clipboard. */
export async function clipboardPaste(routeId: string): Promise<void> {
  if (browserRouteTransport) return requiredInvoke("clipboard_paste", { routeId });
  if (!isTauri()) throw new Error("Clipboard passthrough needs the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("clipboard_paste", { routeId });
}

/** Stream native local file paths down the active clipboard route. Unlike a
 * browser `<input>`, Tauri's OS drag event supplies real paths, so the backend
 * can open and chunk the files without loading them into the webview. Errors
 * deliberately propagate: a drop needs a visible success/failure result. */
export async function clipboardDrop(routeId: string, paths: string[] | File[]): Promise<void> {
  if (browserRouteTransport) return requiredInvoke("clipboard_drop", { routeId, files: paths });
  if (!isTauri()) throw new Error("File drops need the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("clipboard_drop", { routeId, paths });
}

export type NativeFileDragEvent =
  | { type: "enter" | "drop"; paths: string[]; x: number; y: number }
  | { type: "over"; x: number; y: number }
  | { type: "leave" };

/** Follow OS-native file drags over this webview. Positions from Tauri are
 * physical pixels; DOM hit testing is logical pixels, so normalize them here
 * once and keep the console component platform-agnostic. */
export async function onNativeFileDrag(
  cb: (event: NativeFileDragEvent) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const [{ getCurrentWebview }, { getCurrentWindow }] = await Promise.all([
    import("@tauri-apps/api/webview"),
    import("@tauri-apps/api/window"),
  ]);
  const scale = await getCurrentWindow().scaleFactor();
  return getCurrentWebview().onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === "leave") {
      cb({ type: "leave" });
      return;
    }
    const x = payload.position.x / scale;
    const y = payload.position.y / scale;
    if (payload.type === "over") cb({ type: "over", x, y });
    else cb({ type: payload.type, paths: payload.paths, x, y });
  });
}

/** Copy/cut *from* the remote: ask the far side to read its clipboard and send
 *  it back down this route, so the selection it just copied lands on this
 *  machine. The console calls this right after forwarding the copy/cut
 *  keystroke (so the remote has copied into its own clipboard first). The
 *  read happens on the remote; the backend gates the reply onto our clipboard
 *  to the window this pull opens. */
export function clipboardPull(routeId: string): Promise<null> {
  if (browserRouteTransport) return requiredInvoke("clipboard_pull", { routeId });
  return tryInvoke("clipboard_pull", { routeId });
}

/** Decode one wire packet (28-byte little-endian header + payload) out
 *  of a poll batch. Returns null for shapes we don't recognize. */
function parseVideoPacket(
  buf: ArrayBuffer,
  offset: number,
  len: number,
): VideoFrameMsg | null {
  if (len < 28) return null;
  const head = new DataView(buf, offset, 28);
  const kindByte = head.getUint8(0);
  if (kindByte !== 1 && kindByte !== 2 && kindByte !== 3) return null;
  return {
    kind: kindByte === 3 ? "raw" : kindByte === 2 ? "h264" : "jpeg",
    key: (head.getUint8(1) & 1) === 1,
    width: head.getUint32(4, true),
    height: head.getUint32(8, true),
    sourceWidth: head.getUint32(12, true),
    sourceHeight: head.getUint32(16, true),
    seq: Number(head.getBigUint64(20, true)),
    data: new Uint8Array(buf.slice(offset + 28, offset + len)),
  };
}

/** Stream one route's inbound video into this window by *pulling*: the
 *  backend queues raw packets per route and this drains them every
 *  display tick (`video_poll` → `[u32 len][packet]…`). A failed poll
 *  costs one tick and the next one recovers — unlike a push channel,
 *  where ordered delivery means one lost message silently freezes the
 *  stream while the backend keeps sending. `opts.decode` asks the backend
 *  to decode H.264 natively and deliver ready-to-paint RGBA (`raw`)
 *  packets — for webviews without WebCodecs, and the bottom rung of the
 *  console's decode ladder. Returns an unwatch fn (a no-op in web mode,
 *  where no frames can arrive anyway). */
export type NativeDecoderPreference = "automatic" | "software";

export async function watchVideo(
  routeId: string,
  cb: (f: VideoFrameMsg) => void,
  opts?: { decode?: boolean; decoder?: NativeDecoderPreference },
): Promise<() => void> {
  if (browserRouteTransport) return browserRouteTransport.watchVideo(routeId, cb);
  if (!isTauri()) return () => {};
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const token = (await invoke("video_watch", {
    routeId,
    decode: opts?.decode ?? false,
    decoder: opts?.decoder ?? "automatic",
  })) as number;
  let stopped = false;
  const scheduler = makeVideoPollScheduler(async () => {
    const batch = (await invoke("video_poll", { routeId })) as ArrayBuffer;
    if (stopped || !(batch instanceof ArrayBuffer)) return;
    const view = new DataView(batch);
    let offset = 0;
    while (offset + 4 <= batch.byteLength) {
      const len = view.getUint32(offset, true);
      offset += 4;
      if (len === 0 || offset + len > batch.byteLength) break;
      const packet = parseVideoPacket(batch, offset, len);
      offset += len;
      if (packet) cb(packet);
    }
  });
  // Drain on the backend's "queue went non-empty" poke — event delivery
  // isn't timer-throttled, so an occluded (non-maximized) console keeps
  // painting at full rate, and arrival-driven pulls beat the interval's
  // worst-case 16 ms. The interval stays as the safety net.
  const unlisten = await listen<string>("allmystuff://video-ready", (e) => {
    if (e.payload === routeId) scheduler.request();
  });
  const timer = setInterval(scheduler.request, 16);
  return () => {
    stopped = true;
    scheduler.stop();
    clearInterval(timer);
    unlisten();
    void invoke("video_unwatch", { routeId, token }).catch(() => {});
  };
}

/** A display-route host explaining its capture state in-band (`vstat`
 *  media frames): why frames aren't flowing — consent dialog pending on
 *  the host, display asleep, no monitor, grabs failing — or `ok` when
 *  they are (again). */
export type VideoHostStatus = {
  route: string;
  state:
    | "ok"
    | "waiting_consent"
    | "display_asleep"
    | "no_monitor"
    | "grab_failed"
    | "application_closed"
    | "no_camera"
    | "camera_failed";
  detail?: string | null;
};

/** Listen for the host's capture-status reports on `routeId`, so the
 *  console can explain a black stage instead of just showing one. No-op
 *  in web mode. */
export async function watchVideoStatus(
  routeId: string,
  cb: (s: VideoHostStatus) => void,
): Promise<() => void> {
  if (browserRouteTransport) return browserRouteTransport.watchStatus(routeId, cb);
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  const unlisten = await listen<VideoHostStatus>(
    "allmystuff://video-status",
    (e) => {
      if (e.payload.route === routeId) cb(e.payload);
    },
  );
  return () => unlisten();
}

export async function watchControlPanelApplets(
  routeId: string,
  open: (key: string, title: string) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ route: string; key: string; title: string }>(
    "allmystuff://control-panel-applet",
    ({ payload }) => {
      if (payload.route === routeId) open(payload.key, payload.title);
    },
  );
}

// ---- terminal (the mesh-native shell) ----------------------------------

/** Open (or focus) the dedicated terminal window for `node` — one window
 *  per machine, holding its terminal tabs. With `attach` set, opens a
 *  *popped-out* window whose first tab joins that shared session (its own
 *  window, keyed by the session). Desktop only; the web preview keeps its
 *  in-page terminal. */
export async function openTerminalWindow(
  node: string,
  attach?: string,
): Promise<void> {
  if (!isTauri()) return;
  // A terminal is an explicit user action. Do not use `tryInvoke` here: its
  // null fallback is useful for optional web-preview data, but it used to turn
  // a native window-creation failure into a button that simply did nothing.
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("open_terminal_window", { node, attach: attach ?? null });
}

/** Which machine this window is a terminal for, when the window was opened
 *  by `openTerminalWindow` (`?terminal=<node id>`). Null in the main window. */
export function terminalWindowTarget(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("terminal");
}

/** The shared session this terminal window should attach its first tab to,
 *  when it was opened as a popped-out tab (`?attach=<session id>`). Null for an
 *  ordinary terminal window (its first tab mints a fresh shell). */
export function terminalAttachTarget(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("attach");
}

/** Send keystrokes or a resize down an active terminal route (this window
 *  is the viewer; the far end feeds the PTY). Throws when the backend
 *  refuses, so a dead tab is told apart from a slow one. */
export async function termSend(
  routeId: string,
  event: TermEvent,
): Promise<void> {
  if (browserRouteTransport) return browserRouteTransport.sendTerminal(routeId, event);
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("term_send", { routeId, event });
}

/** Stream one terminal route's output into this window by *pulling* —
 *  the exact shape `watchVideo` uses (the backend buffers from
 *  route-activation, pokes `allmystuff://term-ready` when the queue goes
 *  non-empty, and a safety interval catches lost pokes). The callback gets
 *  raw PTY bytes ready for `Terminal.write`. Returns an unwatch fn. */
export async function watchTerminal(
  routeId: string,
  cb: (bytes: Uint8Array) => void,
): Promise<() => void> {
  if (browserRouteTransport) return browserRouteTransport.watchTerminal(routeId, cb);
  if (!isTauri()) return () => {};
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const token = (await invoke("term_watch", { routeId })) as number;
  let stopped = false;
  let inFlight = false;
  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const batch = (await invoke("term_poll", { routeId })) as ArrayBuffer;
      if (stopped || !(batch instanceof ArrayBuffer)) return;
      const view = new DataView(batch);
      let offset = 0;
      while (offset + 4 <= batch.byteLength) {
        const len = view.getUint32(offset, true);
        offset += 4;
        if (offset + len > batch.byteLength) break;
        if (len > 0) cb(new Uint8Array(batch.slice(offset, offset + len)));
        offset += len;
      }
    } catch {
      // One missed poll; the next tick drains everything queued.
    } finally {
      inFlight = false;
    }
  };
  const unlisten = await listen<string>("allmystuff://term-ready", (e) => {
    if (e.payload === routeId) void tick();
  });
  const timer = setInterval(() => void tick(), 50);
  void tick(); // drain whatever buffered before this window subscribed
  return () => {
    stopped = true;
    clearInterval(timer);
    unlisten();
    void invoke("term_unwatch", { routeId, token }).catch(() => {});
  };
}

/** The far shell ended (`allmystuff://term-exit`): which route, and the
 *  exit code when there was one (null = killed / no status). */
export async function onTermExit(
  cb: (e: { route: string; code: number | null }) => void,
): Promise<() => void> {
  if (browserRouteTransport) return browserRouteTransport.onTermExit(cb);
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ route: string; code: number | null }>(
    "allmystuff://term-exit",
    (e) => cb(e.payload),
  );
}

/** The host's authoritative shared-PTY size (`allmystuff://term-resize`):
 *  which route, and the cols/rows every attacher renders at so a shared shell
 *  wraps identically for all of them (a bigger window letterboxes to it). */
export async function onTermResize(
  cb: (e: { route: string; cols: number; rows: number }) => void,
): Promise<() => void> {
  if (browserRouteTransport) return browserRouteTransport.onTermResize(cb);
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ route: string; cols: number; rows: number }>(
    "allmystuff://term-resize",
    (e) => cb(e.payload),
  );
}

/** Ask `node` for its open terminal sessions — the picker's "attach to an
 *  existing shell" list (multi-attach). The **local** machine answers
 *  synchronously, returning the list here; a **remote** host answers
 *  asynchronously, returning null while the reply arrives via
 *  {@link onTerminalSessions}. Owner/fleet gated both ends; empty/null in
 *  web mode (no backend). */
export async function terminalSessions(
  node: string,
): Promise<TerminalSessionInfo[] | null> {
  if (browserRouteTransport) {
    browserRouteTransport.requestTerminalSessions(node);
    return null;
  }
  return tryInvoke<TerminalSessionInfo[] | null>("terminal_sessions", { node });
}

/** A host's answer to {@link terminalSessions} for a remote machine: its open
 *  terminal sessions, tagged with which host they came from. No-op in web
 *  mode. */
export async function onTerminalSessions(
  cb: (e: { from: string; sessions: TerminalSessionInfo[] }) => void,
): Promise<() => void> {
  if (browserRouteTransport) return browserRouteTransport.onTerminalSessions(cb);
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ from: string; sessions: TerminalSessionInfo[] }>(
    "allmystuff://terminal-sessions",
    (e) => cb(e.payload),
  );
}

// ---- files (the mesh-native file manager) -------------------------------

/** Open (or focus) the dedicated files window for `node` — one window per
 *  machine, the finder-like view of its disk. Desktop only; the web
 *  preview keeps an in-page popover. */
export async function openFilesWindow(node: string): Promise<void> {
  if (!isTauri()) return;
  await tryInvoke("open_files_window", { node });
}

/** Which machine this window is a file manager for, when the window was
 *  opened by `openFilesWindow` (`?files=<node id>`). Null in the main
 *  window. */
export function filesWindowTarget(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("files");
}

export async function openFilesWorkspaceWindow(target: string, title: string): Promise<void> {
  if (!isTauri()) return;
  const instance = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await requiredInvoke("open_files_workspace_window", { target, title, instance });
}

export function filesWorkspaceWindowTarget(): string | null {
  if (typeof window === "undefined") return null;
  const encoded = new URLSearchParams(window.location.search).get("files-workspace");
  if (!encoded) return null;
  try {
    const standard = encoded.replaceAll("-", "+").replaceAll("_", "/");
    const padded = standard + "=".repeat((4 - standard.length % 4) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function connectFilesRoute(from: string, to: string): Promise<string> {
  if (browserRouteTransport) {
    const route = browserRouteTransport.connect(from, to, "generic");
    return route ? Promise.resolve(route) : Promise.reject(new Error("File access requires an authorized fleet device."));
  }
  return requiredInvoke<string>("connect_route", { from, to, media: "generic" });
}

let browserFiles: import("./browser/browser-files").BrowserFiles | undefined;

export function setBrowserFilesTransport(transport: import("./browser/browser-files").BrowserFiles) {
  browserFiles = transport;
}

/** Send one file request down an active files route (this window is the
 *  viewer; the far end owns the disk). Throws when the backend refuses. */
export async function fileSend(
  routeId: string,
  event: FileEvent,
): Promise<void> {
  if (browserFiles) return browserFiles.sendEvent(routeId, event);
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("file_send", { routeId, event });
}

/** Stream one files route's responses into this window by *pulling* —
 *  the exact shape `watchTerminal` uses (the backend buffers from
 *  route-activation, pokes `allmystuff://file-ready` when the queue goes
 *  non-empty, and a safety interval catches lost pokes). Each buffered
 *  chunk is one JSON `FileEvent` frame; the callback gets it parsed.
 *  Returns an unwatch fn. */
export async function watchFiles(
  routeId: string,
  cb: (event: FileEvent) => void,
): Promise<() => void> {
  if (browserFiles) return browserFiles.watch(routeId, cb);
  if (!isTauri()) return () => {};
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  const token = (await invoke("file_watch", { routeId })) as number;
  const decoder = new TextDecoder();
  let stopped = false;
  let inFlight = false;
  const tick = async () => {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      const batch = (await invoke("file_poll", { routeId })) as ArrayBuffer;
      if (stopped || !(batch instanceof ArrayBuffer)) return;
      const view = new DataView(batch);
      let offset = 0;
      while (offset + 4 <= batch.byteLength) {
        const len = view.getUint32(offset, true);
        offset += 4;
        if (len === 0 || offset + len > batch.byteLength) break;
        try {
          cb(
            JSON.parse(
              decoder.decode(new Uint8Array(batch, offset, len)),
            ) as FileEvent,
          );
        } catch {
          // One unparseable frame; the stream's surviving frames stand.
        }
        offset += len;
      }
    } catch {
      // One missed poll; the next tick drains everything queued.
    } finally {
      inFlight = false;
    }
  };
  const unlisten = await listen<string>("allmystuff://file-ready", (e) => {
    if (e.payload === routeId) void tick();
  });
  const timer = setInterval(() => void tick(), 100);
  void tick(); // drain whatever buffered before this window subscribed
  return managedUnlisten(() => {
    stopped = true;
    clearInterval(timer);
    const result = unlisten();
    void invoke("file_unwatch", { routeId, token }).catch(() => {});
    return result;
  });
}

export function chatAttachmentSources(id: string): Promise<string[]> {
  return requiredInvoke("chat_action", {payload:{action:"attachment_sources", id}});
}

/** Route the coming `read` request's chunks straight into this machine's
 *  Downloads folder. Returns the destination path; completion lands as
 *  `allmystuff://file-saved`. Call *before* `fileSend`-ing the read so
 *  the first chunk can't race the registration. */
export function cachedChatPhoto(id: string, save: boolean, folder?: string): Promise<{cached: boolean; path?: string} | null> {
  return requiredInvoke("chat_action", {payload:{action:"photo_cache", id, save, folder}});
}

export async function fileDownload(
  routeId: string,
  req: number,
  name: string,
  folder?: string,
): Promise<string> {
  if (!isTauri()) throw new Error("Downloads need the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke("file_download", { routeId, req, name, folder })) as string;
}

export async function fileOpenCache(
  routeId: string,
  req: number,
  name: string,
  cacheKey: string,
  expectedSize: number,
): Promise<{ path: string; cached: boolean }> {
  if (!isTauri()) throw new Error("Opening a fleet file needs the desktop app");
  return requiredInvoke("file_open_cache", {
    routeId,
    req,
    name,
    cacheKey,
    expectedSize,
  });
}

/** A registered download finished (`allmystuff://file-saved`): where it
 *  landed, or the error that stopped it. */
export async function fileDownloadCancel(
  routeId: string,
  req: number,
): Promise<boolean> {
  if (!isTauri()) return false;
  return requiredInvoke<boolean>("file_download_cancel", { routeId, req });
}

export async function onFileSaved(
  cb: (e: {
    route: string;
    req: number;
    path: string | null;
    error: string | null;
  }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return managedUnlisten(await listen<{
    route: string;
    req: number;
    path: string | null;
    error: string | null;
  }>("allmystuff://file-saved", (e) => cb(e.payload)));
}

/** This machine refused an inbound input/clipboard event
 *  (`allmystuff://control-refused`): the route was live but the sender isn't
 *  an authorized controller (or the route wasn't live here at all). Rate
 *  limited backend-side; the store toasts it so the refusal is visible on
 *  the refusing machine too, not just in its log. */
export async function onControlRefused(
  cb: (e: {
    route: string;
    from: string;
    plane: string;
    reason: string;
  }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ route: string; from: string; plane: string; reason: string }>(
    "allmystuff://control-refused",
    (e) => cb(e.payload),
  );
}

/** The passive clock-skew verdict changed (`allmystuff://clock-skew`):
 *  this machine's wall clock drifted well out of line with its peers'
 *  (state "warn"), or came back (state "clear"). Estimated entirely from
 *  traffic that was already flowing — presence stamps node-side, heartbeat
 *  pings daemon-side — never from extra calls to other nodes. */
export interface ClockSkewEvent {
  state: "warn" | "clear";
  skew_ms: number | null;
  peers: number | null;
  message: string | null;
  source: string;
}
export async function onClockSkew(
  cb: (e: ClockSkewEvent) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<ClockSkewEvent>("allmystuff://clock-skew", (e) =>
    cb(e.payload),
  );
}

/** A fleet peer asked this machine to reboot (`allmystuff://device-restart`)
 *  — the heads-up shown to whoever is sitting here just before the OS goes
 *  down. */
export async function onDeviceRestart(
  cb: (e: { from: string }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ from: string }>("allmystuff://device-restart", (e) =>
    cb(e.payload),
  );
}

export async function onUpgradeStatus(cb: (e: { from: string; phase: string; error?: string | null }) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ from: string; phase: string; error?: string | null }>("allmystuff://upgrade-status", (e) => cb(e.payload));
}

export interface DriveMountEvent {
  route: string;
  from: string;
  mount?: string;
  label?: string;
  requested?: boolean;
  error?: string | null;
}
export async function onDriveState(
  cb: (mappings: DriveMappingState[]) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ mappings?: DriveMappingState[] }>("allmystuff://drive-state", (e) =>
    cb(e.payload.mappings ?? []),
  );
}
export async function onDriveMount(
  cb: (e: DriveMountEvent) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<DriveMountEvent>("allmystuff://drive-mount", (e) =>
    cb(e.payload),
  );
}

export interface KvmMediaEvent {
  from: string;
  kvm: string;
  label: string;
  error?: string | null;
}
export async function onKvmMedia(
  cb: (e: KvmMediaEvent) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<KvmMediaEvent>("allmystuff://kvm-media", (e) =>
    cb(e.payload),
  );
}

/** Progress of a registered download (`allmystuff://file-progress`),
 *  throttled backend-side. */
export async function onFileProgress(
  cb: (e: {
    route: string;
    req: number;
    written: number;
    total: number;
  }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ route: string; req: number; written: number; total: number }>(
    "allmystuff://file-progress",
    (e) => cb(e.payload),
  );
}

// ---- Shared Files (the call's "Shared Files" area) ----------------------
//
// A call's file sharing is deliberately *not* the file manager: you offer
// specific files into a room-scoped area members can download, never a
// window onto your disk. The bytes ride the files plane peer-to-peer
// (uploader → downloader, by opaque token); the room's host only carries
// the list. All of these no-op (empty) in web mode — sharing needs the
// desktop app on a live mesh.

/** Offer `paths` into a room's Shared Files area, allowing `members`
 *  (canonical node ids) to fetch them. Returns one `{ token, name, size }`
 *  per file that could be read — the caller hands these to the room's host
 *  for its shared list. Empty in web mode. */
export async function roomShareFiles(
  members: string[],
  paths: string[],
): Promise<SharedFileMeta[]> {
  const r = await tryInvoke<SharedFileMeta[]>("room_share_files", {
    members,
    paths,
  });
  return r ?? [];
}

/** Refresh which members may fetch a set of shared tokens (the room's
 *  roster changed while the files were on offer). No-op in web mode. */
export function roomSetSharePeers(
  tokens: string[],
  members: string[],
): Promise<null> {
  return tryInvoke("room_set_share_peers", { tokens, members });
}

/** Stop offering a set of shared files (the uploader removed them or left
 *  the room). No-op in web mode. */
export function roomUnshare(tokens: string[]): Promise<null> {
  return tryInvoke("room_unshare", { tokens });
}

/** Register/refresh this window's short-lived joined-room authorization. */
export function roomScopeSet(room: string, members: string[]): Promise<null> {
  return tryInvoke("room_scope_set", { room, members });
}

/** Revoke a joined-room authorization and its live scoped routes. */
export function roomScopeLeave(room: string): Promise<null> {
  return tryInvoke("room_scope_leave", { room });
}

/** Pick local files to share, via the OS open dialog (multi-select).
 *  Returns the chosen absolute paths (empty if cancelled, or in web mode
 *  where there's no native picker). */
export async function pickFilesToShare(title = "Share files with the call"): Promise<string[]> {
  if (!isTauri()) return [];
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      multiple: true,
      directory: false,
      title,
    });
    if (picked == null) return [];
    return Array.isArray(picked) ? picked : [picked];
  } catch (e) {
    console.warn("file picker failed:", e);
    return [];
  }
}

/** Pick one local drive or folder to expose as a native remote drive. */
export async function pickDriveFolder(title = "Choose a drive or folder to map"): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({
      multiple: false,
      directory: true,
      title,
    });
    return typeof picked === "string" ? picked : null;
  } catch (error) {
    console.warn("drive folder picker failed:", error);
    return null;
  }
}

/** Clipboard for the terminal: WebKitGTK's async clipboard API is flaky,
 *  so under Tauri these ride the clipboard-manager plugin; the web preview
 *  falls back to `navigator.clipboard`. */
export async function clipboardWrite(text: string): Promise<void> {
  if (isTauri()) {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    await writeText(text);
    return;
  }
  await navigator.clipboard.writeText(text);
}

export async function clipboardRead(): Promise<string> {
  if (isTauri()) {
    const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
    return (await readText()) ?? "";
  }
  return navigator.clipboard.readText();
}

/** Open a link in the system browser (terminal web-links). Tauri routes it
 *  through the shell plugin; the web preview just opens a tab. */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    const { open } = await import("@tauri-apps/plugin-shell");
    await open(url);
    return;
  }
  window.open(url, "_blank", "noopener");
}

/** Tear this window down (a console window's "End session"). Uses
 *  `destroy` rather than `close` so it never re-fires the close-requested
 *  handler — route teardown has already run by the time this is called. */
export async function closeThisWindow(): Promise<void> {
  if (!isTauri()) return;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().destroy();
}

/** Run `cb` when the user closes this window via the OS chrome. The close
 *  is *held* (preventDefault) so the console can tear its routes down
 *  first and then finish the job with `closeThisWindow`. Returns an
 *  unlisten fn. */
export async function onThisWindowClose(cb: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().onCloseRequested((event) => {
    event.preventDefault();
    cb();
  });
}

// ---- owned fleet (the "Owned" roster) ---------------------------------

/** The current owned-fleet roster (shared key + members). Null in web mode —
 *  the store simulates a fleet on the demo graph. */
export function ownedRoster(): Promise<OwnedRoster | null> {
  return tryInvoke<OwnedRoster>("owned_roster");
}

/** Subscribe to live fleet-roster updates (after a claim, or when gossip
 *  converges). Returns an unlisten fn (no-op in web mode). */
export async function onOwned(
  cb: (r: OwnedRoster) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<OwnedRoster>("allmystuff://owned", (e) => cb(e.payload));
}

/** Leave the fleet this device belongs to (also releases its owner).
 *  Throws with the backend's reason when refused. No-op in web mode —
 *  the store simulates it on the demo roster. */
export async function fleetLeave(): Promise<void> {
  if (browserCommand("fleet_leave")) return requiredInvoke<void>("fleet_leave");
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("fleet_leave");
}

/** Danger Zone: leave the fleet and forget every network the daemon holds,
 *  keeping the device identity. The daemon exits so it reloads clean — pair
 *  with `restartApp()`. No-op in web mode. */
export async function resetNetworking(): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("reset_networking");
}

/** Danger Zone: factory reset — wipe this device's entire state (identity,
 *  config, all networks, fleet ownership) for a brand-new start. The daemon
 *  wipes `~/.myownmesh` and exits — pair with `restartApp()`. No-op in web. */
export async function factoryReset(): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("factory_reset");
}

/** Evict a device from the fleet (owner-only; the backend enforces it).
 *  `code` is the owner's custody second factor when fleet MFA is enrolled.
 *  Throws with the reason when refused. */
export async function fleetKick(device: string, code?: string): Promise<void> {
  if (browserCommand("fleet_kick")) return requiredInvoke<void>("fleet_kick", { device });
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("fleet_kick", { device, code: code ?? null });
}

export function fleetStart(name: string): Promise<void> {
  return requiredInvoke("fleet_start", { name });
}

/** Name (or rename) the fleet (members only). Throws with the reason when
 *  refused; the renamed roster arrives back via `allmystuff://owned`. */
export async function fleetSetName(name: string): Promise<void> {
  if (browserCommand("fleet_set_name")) return requiredInvoke<void>("fleet_set_name", { name });
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("fleet_set_name", { name });
}

export function fleetManagement<T>(input: Record<string, unknown>): Promise<T> {
  return requiredInvoke<T>("fleet_management", { input });
}

/** Grant a fleet member a role: "manager" (a controller — can admit members)
 *  or "owner" (full authority). The daemon enforces the quorum and
 *  throws with the reason when refused. `code` is the custody second factor
 *  when fleet MFA is enrolled. */
export async function fleetGrantRole(
  device: string,
  role: "manager" | "owner" | "limited",
  code?: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("fleet_grant_role", { device, role, code: code ?? null });
}

/** Withdraw a fleet member's role — back to a plain member. Throws
 *  with the reason when refused. `code` is the custody second factor when
 *  fleet MFA is enrolled. */
export async function fleetRevokeRole(
  device: string,
  code?: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("fleet_revoke_role", { device, code: code ?? null });
}

/** Designate the fleet's infra hubs — the owner-signed, network-wide shape
 *  every member's daemon converges onto (daemon ≥ 0.2.36). Pass the FULL hub
 *  set each call (it replaces, not merges); an empty set returns the fleet to
 *  full mesh. Owner-only; throws with the reason when refused — including the
 *  "daemon needs 0.2.36+" hint from members whose daemon predates the op.
 *  `code` is the custody second factor when fleet MFA is enrolled. */
export async function fleetSetTopology(
  ring: boolean,
  hubs: string[],
  redundancy?: number,
  code?: string,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("fleet_set_hubs", {
    ring,
    hubs,
    redundancy: redundancy ?? null,
    code: code ?? null,
  });
}

/** Whether this device has enrolled a custody authenticator for the fleet's
 *  closed network. `no_fleet` is true when there's no fleet to enroll yet. */
export interface FleetMfaStatus {
  enrolled: boolean;
  externally_managed?: boolean | null;
  no_fleet?: boolean;
}
export async function fleetMfaStatus(): Promise<FleetMfaStatus> {
  if (!isTauri()) return { enrolled: false, no_fleet: true };
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke("fleet_mfa_status")) as FleetMfaStatus;
}

export function ownerPolicy<T>(input:unknown){return requiredInvoke<T>("owner_policy",{input})}
export function answerOwner(answer: {nonce:string; signer?:string; signature?:string}) {
  return requiredInvoke<void>("owner_answer",{answer});
}
export async function onOwnerRequest(receive:(body:string)=>void):Promise<()=>void>{
  if(!isTauri()) {
    const listener=(e:Event)=>receive((e as CustomEvent<{body:string}>).detail.body);
    window.addEventListener("ams-owner-request",listener);
    return ()=>window.removeEventListener("ams-owner-request",listener);
  }
  const {listen}=await import("@tauri-apps/api/event");
  return managedUnlisten(await listen<{body:string}>("allmystuff://owner-request",e=>receive(e.payload.body)));
}

/** Remove the fleet's custody authenticator. Requires a valid current code. */
export async function fleetMfaDisable(code: string): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("fleet_mfa_disable", { code });
}

// ---- CEC Support (the technician-side remote help desk) -----------------
//
// CEC Support is AnyDesk-like remote support riding the same mesh engine.
// This app is the *technician*: after revealing the secret settings tab an
// agent enters their name and a customer's number, dials them onto the graph
// (as an ordinary peer — the CEC mesh is Silent, so there is no fleet group),
// and drives the normal screen/control features — gated by the customer's live
// consent grant. All of
// these degrade to null/empty/no-op in web mode (no backend). The `cec://*`
// events flow through the ordinary Tauri event bus (the node's event pump
// forwards every emit by name).

/** This node's CEC snapshot — its own support number (a display label, from
 *  the device key), its role, and the support area it's on. Null in web mode. */
export interface CecStatus {
  number: string;
  online?: boolean;
  /** Public directory; actual sessions use a private room for the customer. */
  network_id: string;
  role: "client" | "technician";
  active_sessions?: { session_id: string; peer: string }[];
}

/** One inbound technician connect-request awaiting the customer's 3-choice
 *  prompt (the shape of `cec_pending` rows and the `cec://request` event). */
export interface CecPending {
  tech: string;
  agent_name: string;
  want_control: boolean;
  session_id: string;
  verification_code: string;
}

/** A customer a technician has dialed onto the graph (the `cec_dial` result +
 *  the `cec://peer` event). */
export interface CecPeer {
  node: string;
  number: string;
  label: string;
  /** The machine's hostname — shown beside the name so the technician's card
   *  and the customer's own app spell the same identity. Absent from an older
   *  node. */
  hostname?: string;
  online: boolean;
  /** Epoch **seconds** of the last time this connection was actively used (a
   *  fresh dial, or the console session going active). The CEC tab renders it
   *  as time-since so a technician can prune stale connections. */
  last_used: number;
}

/** One standing consent grant a customer holds (the `cec_grants` rows + the
 *  `cec://grants` event). */
export interface CecGrant {
  technician: string;
  agent_name: string;
  scope: CecScope;
  granted_at: number;
  expires_at: number | null;
  control: boolean;
}

/** The customer's three choices in the "*so-and-so* is trying to connect"
 *  prompt. */
export type CecScope = "once" | "three_hours" | "forever";

/** This node's CEC status. Null in web mode. */
export function cecStatus(): Promise<CecStatus | null> {
  return tryInvoke<CecStatus>("cec_status");
}

export function agentSkillIntegrations(): Promise<AgentSkillIntegration[]> {
  return requiredInvoke("agent_skill_integrations");
}

export function installAgentSkill(harness: AgentHarnessId): Promise<AgentSkillIntegration> {
  return requiredInvoke("agent_skill_install", { harness });
}

export function machineSpecs(): Promise<MachineSpecs | null> {
  return tryInvoke<MachineSpecs>("machine_specs");
}

export function machineDisks(): Promise<MachineSpecs["disks"] | null> {
  return tryInvoke<MachineSpecs["disks"]>("machine_disks");
}

/** Read or approve support on the selected device, including a remote PC. */
export function deviceSupport(
  node: string,
  action: "status" | "arm" | "approve" | "deny" = "status",
  technician?: string,
  sessionId?: string,
): Promise<DeviceSupportStatus> {
  return requiredInvoke<DeviceSupportStatus>("device_support", { node, action, technician, sessionId });
}

export interface CecDialResult {
  node: string;
  session_id?: string;
}

/** Resolve the customer's support number in the public directory, then request access. */
export async function cecDial(
  number: string,
  agentName: string,
): Promise<CecDialResult | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<CecDialResult>("cec_dial", { number, agentName });
}

/** Reconnect to a customer already saved in the technician's directory. */
export async function cecDialNode(
  node: string,
  agentName: string,
): Promise<CecDialResult | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<CecDialResult>("cec_dial_node", { node, agentName });
}

/** Customer: take up residence on the shared support area — called at bring-up
 *  so technicians can see and dial this device. Returns the support number to
 *  read out (a display label). Null in web mode. */
export function cecOnline(): Promise<{ number: string } | null> {
  return tryInvoke<{ number: string }>("cec_online");
}

/** Customer: the inbound technician connect-requests awaiting a choice.
 *  `null` = couldn't fetch (web mode, or a transient RPC failure while the
 *  node socket is busy) — callers keep their last snapshot rather than wiping. */
export async function cecPending(): Promise<CecPending[] | null> {
  const r = await tryInvoke<CecPending[]>("cec_pending");
  return Array.isArray(r) ? r : null;
}

/** Customer: approve a technician at a scope (once / three hours / forever),
 *  driving the session Active. Throws with the reason when refused (e.g. a
 *  durable grant that couldn't be saved). */
export async function cecApprove(
  tech: string,
  scope: CecScope,
  sessionId: string,
  wantControl: boolean,
): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("cec_approve", { tech, scope, sessionId, wantControl });
}

/** Customer: decline a pending connect-request. No-op in web mode. */
export async function cecDeny(tech: string, sessionId: string): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("cec_deny", { tech, sessionId });
}

/** Customer: "Forget this technician" — revoke every grant and tear down. The
 *  revoke bites the next privileged frame even if the wire End is lost. */
export async function cecRevoke(tech: string): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("cec_revoke", { tech });
}

/** Customer: the live consent grants. `null` = couldn't fetch — keep the
 *  last snapshot. */
export async function cecGrants(): Promise<CecGrant[] | null> {
  const r = await tryInvoke<CecGrant[]>("cec_grants");
  return Array.isArray(r) ? r : null;
}

/** Technician: the customers this node has dialed — the CEC tab's "Active
 *  connections" list. These are ordinary graph peers; the list comes from CEC
 *  state, not from any graph grouping. Empty in web mode. */
export async function cecDialed(): Promise<CecPeer[] | null> {
  const r = await tryInvoke<CecPeer[]>("cec_dialed");
  return Array.isArray(r) ? r : null;
}

/** Technician: stop whatever the in-flight dial is trying — the connect-request
 *  re-sends quit at the node's cancel flag. No-op in web mode or when nothing
 *  is in flight. */
export async function cecCancelDial(): Promise<void> {
  await tryInvoke("cec_cancel_dial");
}

/** "Forget this node" — an app-wide action on every node's gear: drop it from
 *  the graph + roster and tear its session down (also ends a CEC session when
 *  the node happens to be a CEC peer). No-op in web mode. */
export async function forgetNode(node: string): Promise<void> {
  if (!isTauri() && !browserCommand("forget_node")) return;
  await requiredInvoke("forget_node", { node });
}

/** Customer: a technician is trying to connect (`cec://request`) — the nudge
 *  that drives the 3-choice prompt. No-op listener in web mode. */
export async function onCecRequest(
  cb: (r: CecPending) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<CecPending>("cec://request", (e) => cb(e.payload));
}

/** Technician: a dialed customer's graph node updated (`cec://peer`). No-op in
 *  web mode. */
export async function onCecPeer(cb: (p: CecPeer) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<CecPeer>("cec://peer", (e) => cb(e.payload));
}

/** A CEC session changed state (`cec://session`). No-op in web mode. */
export interface CecSessionEvent {
  session_id: string;
  state: string;
  peer?: string;
  tech?: string;
  agent_name?: string;
}

export async function onCecSession(
  cb: (session: CecSessionEvent) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<CecSessionEvent>("cec://session", (e) => cb(e.payload));
}

/** Customer: the grant list changed (`cec://grants`). No-op in web mode. */
export async function onCecGrants(
  cb: (grants: CecGrant[]) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ grants: CecGrant[] }>("cec://grants", (e) =>
    cb(e.payload.grants),
  );
}

// ---- CEC customer chat (the technician ↔ customer thread) ---------------

/** One line in a CEC customer chat thread. `from` is who wrote it (the dialed
 *  customer vs this technician); `ts` is the node-assigned epoch-ms timestamp;
 *  `id` is the node-assigned line id the whole plane dedupes on. */
export interface CecChatMsg {
  id: string;
  from: "client" | "technician";
  text: string;
  ts: number;
}

/** Technician → customer: send a chat line to a dialed customer (`peer` is
 *  their node id). The node persists it, returns the assigned `{ id, ts }`,
 *  and *also* echoes it back over `cec://chat` — so the sender dedupes by id
 *  rather than double-showing its own line. Null in web mode. */
export async function cecChatSend(
  peer: string,
  text: string,
): Promise<{ id: string; ts: number } | null> {
  return tryInvoke<{ id: string; ts: number }>("cec_chat_send", { peer, text });
}

/** The stored chat history with one customer, oldest-first. `null` = couldn't
 *  fetch (web mode, or a transient RPC failure) — callers keep their last
 *  snapshot rather than blanking the thread, the same discipline as
 *  {@link cecDialed}. */
export async function cecChatHistory(
  peer: string,
): Promise<CecChatMsg[] | null> {
  const r = await tryInvoke<{ messages: CecChatMsg[] }>("cec_chat_history", {
    peer,
  });
  return r && Array.isArray(r.messages) ? r.messages : null;
}

/** A chat line landed for some customer (`cec://chat`) — an inbound line from
 *  the customer, or this technician's own line echoed back. Carries the
 *  customer's node id so a listener can file it under the right thread. No-op
 *  listener in web mode. */
export async function onCecChat(
  cb: (e: { peer: string; message: CecChatMsg }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ peer: string; message: CecChatMsg }>("cec://chat", (e) =>
    cb(e.payload),
  );
}

// ---- Chat call signaling ------------------------------------

/** Fan one room-plane message out to `members` (canonical or display node
 *  ids; self is skipped backend-side). Resolves to how many members the
 *  daemon actually dispatched to — 0 in web mode, where nothing can flow
 *  and the room is local-only. */
export async function roomSend(
  members: string[],
  message: RoomWireMessage,
): Promise<number> {
  const n = await tryInvoke<number>("room_send", { members, message });
  return n ?? 0;
}

/** Inbound room-plane traffic (an invite, a join/leave, a chat line).
 *  No-op listener in web mode. */
export async function onRoom(
  cb: (e: { from: string; message: RoomWireMessage }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ from: string; message: RoomWireMessage }>(
    "allmystuff://room",
    (e) => cb(e.payload),
  );
}

/** Open (or focus) the dedicated window for one room — the call in its
 *  own OS window, full-screenable like a console. Desktop only; the web
 *  preview keeps the in-page panel. */
export async function openRoomWindow(roomId: string): Promise<void> {
  if (!isTauri()) return;
  await requiredInvoke("open_room_window", { room: roomId });
}

/** Which room this window is the call for, when the window was opened by
 *  `openRoomWindow` (`?room=<room id>`). Null in the main window. */
export function roomWindowTarget(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("room");
}

/** The main window hands a live call to its dedicated window over the
 *  local event bus. No roster is written to disk or shared between profiles. */
export type RoomLocalEvent = { token: string } & (
  | { kind: "request" | "join" | "leave"; room: string }
  | { kind: "session"; call: import("./types").CallSession; target: string }
  | { kind: "members"; room: string; members: string[] }
  | { kind: "share-list"; room: string; files: SharedFileMeta[] }
  | { kind: "share-catalog"; room: string; files: SharedEntry[]; handoff?: boolean }
);

export async function emitRoomLocal(event: RoomLocalEvent): Promise<void> {
  if (!isTauri()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit("allmystuff://room-local", event);
}

export async function onRoomLocal(
  cb: (e: RoomLocalEvent) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<RoomLocalEvent>("allmystuff://room-local", (e) =>
    cb(e.payload),
  );
}

/** Claim OS focus for this window — the KVM rule for control surfaces:
 *  with remote control active, the window under the mouse is the one
 *  your keyboard should reach, with no click in between (a click would
 *  go to the *remote* anyway). Callers gate this on control being live;
 *  web mode is a no-op (one window). */
export async function focusThisWindow(): Promise<void> {
  if (!isTauri()) return;
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setFocus();
  } catch (e) {
    console.warn("window focus failed:", e);
  }
}

/** Native fallback for relative mouse capture in macOS WKWebView.
 *
 * WebKit's Pointer Lock request can be refused even when the DOM document is
 * focused. Tauri's macOS window layer can still disassociate the physical
 * mouse from the cursor, which keeps delivering NSEvent deltas without a
 * desktop edge. Move the cursor onto the remote surface before grabbing so
 * its buttons and wheel continue to target that surface. Other platforms keep
 * using the browser Pointer Lock implementation and report `false` here. */
export async function setMacRelativePointerCapture(
  captured: boolean,
  point?: { x: number; y: number },
): Promise<boolean> {
  if (
    !isTauri() ||
    typeof navigator === "undefined" ||
    !/Macintosh|Mac OS X/.test(navigator.userAgent) ||
    navigator.maxTouchPoints > 2
  ) {
    return false;
  }

  try {
    const { getCurrentWindow, LogicalPosition } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    if (captured) {
      await win.setFocus();
      if (point) {
        await win.setCursorPosition(new LogicalPosition(point.x, point.y));
      }
      await win.setCursorGrab(true);
      try {
        await win.setCursorVisible(false);
      } catch (error) {
        await win.setCursorGrab(false);
        throw error;
      }
    } else {
      // Reassociate first: a hidden but still-disassociated cursor is much
      // worse than one briefly visible during release.
      await win.setCursorGrab(false);
      await win.setCursorVisible(true);
    }
    return true;
  } catch (error) {
    console.warn(`native macOS pointer ${captured ? "capture" : "release"} failed:`, error);
    return false;
  }
}

/** Flip this OS window in or out of fullscreen (a room window's
 *  fullscreen control). Resolves to the new state; web mode is a no-op
 *  (the browser owns fullscreen there). */
export async function toggleWindowFullscreen(): Promise<boolean> {
  if (!isTauri()) return false;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  const next = !(await win.isFullscreen());
  await win.setFullscreen(next);
  if (consoleWindowTarget() || videoWindowTarget()?.startsWith("cap:")) {
    void tryInvoke("record_console_window");
  }
  window.dispatchEvent(new Event("allmystuff:window-fullscreen"));
  return next;
}

/** Actual OS fullscreen, separate from a maximized window or expanded stage.
 *  Web mode reports the browser Fullscreen API instead. */
export async function isWindowFullscreen(): Promise<boolean> {
  if (!isTauri()) return document.fullscreenElement != null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().isFullscreen();
}

/** Observe actual fullscreen, including exits outside the console controls.
 *  Ignore old replies when native queries overlap during a transition. */
export function observeWindowFullscreen(onChange: (fullscreen: boolean) => void): () => void {
  let disposed = false;
  let revision = 0;
  const sync = () => {
    const current = ++revision;
    void isWindowFullscreen().then(
      (fullscreen) => { if (!disposed && current === revision) onChange(fullscreen); },
      () => { if (!disposed && current === revision) onChange(false); },
    );
  };
  window.addEventListener("resize", sync);
  window.addEventListener("focus", sync);
  window.addEventListener("allmystuff:window-fullscreen", sync);
  document.addEventListener("fullscreenchange", sync);
  sync();
  return () => {
    disposed = true;
    revision++;
    window.removeEventListener("resize", sync);
    window.removeEventListener("focus", sync);
    window.removeEventListener("allmystuff:window-fullscreen", sync);
    document.removeEventListener("fullscreenchange", sync);
  };
}

// ---- video popouts (one stream in its own OS window) -------------------

/** Open (or focus) the dedicated popout window for one video stream.
 *  `key` names the stream (`cap:<capability id>` for a console input the
 *  popout wires itself, `share:<route id>` for a room share it merely
 *  watches); `title` seeds the OS window title. Desktop only — the web
 *  preview has no windows to pop into. */
export async function openVideoWindow(
  key: string,
  title: string,
  decoder: NativeDecoderPreference = "automatic",
  console?: { node: string; restore: boolean },
): Promise<boolean> {
  return (await tryInvoke<boolean>("open_video_window", { key, title, decoder, console })) === true;
}

export interface SavedConsolePopout {
  source: string;
  decoder: NativeDecoderPreference;
}

export async function savedConsolePopouts(node: string): Promise<SavedConsolePopout[]> {
  return (await tryInvoke<SavedConsolePopout[]>("saved_console_popouts", { node })) ?? [];
}

/** Which stream this window is a popout for, when it was opened by
 *  `openVideoWindow` (`?video=<key>`). Null everywhere else. */
export function videoWindowTarget(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("video");
}

/** Native decoder choice carried into a dedicated video popout. This query
 *  belongs to the local window only and never enters route negotiation. */
export function videoWindowDecoderPreference(): NativeDecoderPreference {
  if (typeof window === "undefined") return "automatic";
  return new URLSearchParams(window.location.search).get("decoder") === "software"
    ? "software"
    : "automatic";
}

/** Open this device's Toolbox, optionally with its support chat. */
export function openToolboxWindow(peer: string, support = false): Promise<void> {
  return requiredInvoke("open_toolbox_window", { peer, support });
}

export async function onToolboxOpened(callback: () => void): Promise<() => void> {
  const [{ listen }, { getCurrentWindow }] = await Promise.all([
    import("@tauri-apps/api/event"), import("@tauri-apps/api/window"),
  ]);
  return managedUnlisten(await listen("allmystuff://toolbox-opened", () => callback(), {
    target: getCurrentWindow().label,
  }));
}

export interface ToolboxTool {
  id: string;
  title: string;
  description: string;
  group: "checks" | "repairs" | "desktop" | "advanced";
  open: boolean;
  elevated: boolean;
  remote_window: boolean;
  report?: boolean;
}

export interface ToolboxRun {
  run: string;
  tool: string;
  elapsed_ms?: number;
  output?: string | null;
  result: { success: boolean; output: string } | null;
}

export interface ToolboxFixAll {
  id: string;
  running: boolean;
  message: string;
  runs: string[];
}

export interface ToolboxHealthAction {
  tool: string;
  label: string;
  automatic?: boolean;
}

export interface ToolboxCheck {
  id: string;
  title: string;
  state: "passed" | "attention" | "issue" | "unknown";
  unsupported?: boolean;
  summary: string;
  checked_at: number | null;
  last_update_at?: number;
  action?: ToolboxHealthAction;
  fix?: ToolboxHealthAction;
  meter?: { percent: number; label: string };
  details?: Array<{ label: string; value: string; state: ToolboxCheck["state"] }>;
  graphics?: Array<{
    name: string;
    integrated: boolean | null;
    current_link_width: number | null;
    maximum_link_width: number | null;
    owns_primary_monitor: boolean;
  }>;
}

export interface ToolboxEvent {
  record: number;
  log: string;
  source: string;
  id: number;
  at: number;
  message: string;
}

export interface ToolboxEventHistory {
  system: ToolboxEvent[] | null;
  reliability: ToolboxEvent[] | null;
}

export const toolboxCatalog = (node: string) =>
  requiredInvoke<{ tools: ToolboxTool[]; wizard?: boolean; recent_events?: boolean; fix_all?: boolean }>("toolbox", { node, operation: { kind: "catalog" } });
export const toolboxHealth = (node: string) =>
  requiredInvoke<{ checks: ToolboxCheck[]; elevated: boolean }>("toolbox", { node, operation: { kind: "health" } });
export const toolboxCachedHealth = () =>
  requiredInvoke<{ checks: ToolboxCheck[] }>("toolbox", { node: "local", operation: { kind: "cached_health" } });
export const toolboxFixAll = (node: string) =>
  requiredInvoke<ToolboxFixAll>("toolbox", { node, operation: { kind: "fix_all" } });
export const toolboxFixAllStatus = (node: string) =>
  requiredInvoke<ToolboxFixAll | null>("toolbox", { node, operation: { kind: "fix_all_status" } });
export const toolboxRecentEvents = (node: string) =>
  requiredInvoke<ToolboxEventHistory>("toolbox", { node, operation: { kind: "recent_events" } });
export async function onToolboxHealthChanged(callback: () => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen("allmystuff://toolbox-health", () => callback());
}
export const toolboxStart = (node: string, tool: string) =>
  requiredInvoke<ToolboxRun>("toolbox", { node, operation: { kind: "start", tool } });
export const toolboxStatus = (node: string, run: string) =>
  requiredInvoke<ToolboxRun>("toolbox", { node, operation: { kind: "status", run } });
export interface FixedApplicationSize {
  width: number;
  height: number;
  scale_milli: number;
}

export async function setApplicationWindowSize(fixed: FixedApplicationSize | null) {
  await requiredInvoke<void>("set_application_window_size", { fixed });
  window.dispatchEvent(new Event("allmystuff:window-resizable"));
}

export const toolboxResizeWindow = (
  node: string, tool: string, width: number, height: number, viewerScaleMilli?: number,
) =>
  requiredInvoke<{ fixed_window?: FixedApplicationSize | null }>("toolbox", {
    node, operation: {
      kind: "resize_window", tool, width, height,
      logical: viewerScaleMilli === undefined,
      viewer_scale_milli: viewerScaleMilli,
    },
  });

/** Native resize wakes the webview during a drag. Measure its drawable area separately. */
export async function onThisWindowResize(onResize: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow().onResized(onResize);
}

/** Open or focus the Support console. */
export async function openCecWindow(): Promise<void> {
  if (!isTauri()) return;
  await tryInvoke("open_cec_window", {});
}

/** True when THIS webview is the CEC console popout (`?cec=1`), so the main
 *  App renders the standalone Support workspace. */
export function isCecWindow(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("cec") === "1";
}

/** Pop a customer chat out into its own OS window (`?chat=<peer node id>`),
 *  the sibling of the per-machine console window. One window per customer
 *  (`chat-<peer>` label) — re-opening focuses the existing thread rather than
 *  stacking a second one. Desktop only; the web preview has no windows to pop
 *  into. Rides `open_chat_window`, the chat twin of `open_console_window`. */
export async function openChatWindow(peer: string): Promise<void> {
  if (!isTauri()) return;
  await tryInvoke("open_chat_window", { peer });
}

/** Which customer this window is a chat for, when it was opened by
 *  {@link openChatWindow} (`?chat=<peer node id>`). Null in the main window
 *  and every other popout. */
export function chatWindowTarget(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("chat");
}

/** The same-device chatter between this app's windows about video
 *  popouts — the popout-presence twin of [`RoomLocalEvent`]. A popout
 *  announces itself (`opened` at boot, and again in answer to a `hello`
 *  ping, so a console/room window that opens later still learns of it)
 *  and its end (`closed` — including the OS ✕); `return-ask` is a tab's
 *  "Return video here" asking whichever window holds that stream to put
 *  it back. No-op in web mode: one window. */
export interface VideoLocalEvent {
  /** The emitting window's store token — receivers ignore their own. */
  token: string;
  kind: "opened" | "closed" | "return-ask" | "hello";
  /** The popout key (`cap:<capability id>` / `share:<route id>`).
   *  Absent on `hello` (a who's-out-there ping). */
  key?: string;
}

export async function emitVideoLocal(event: VideoLocalEvent): Promise<void> {
  if (!isTauri()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit("allmystuff://video-local", event);
}

export async function onVideoLocal(
  cb: (e: VideoLocalEvent) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<VideoLocalEvent>("allmystuff://video-local", (e) =>
    cb(e.payload),
  );
}

// ---- sites (the reverse-proxy plane) -----------------------------------
//
// All of these degrade in web mode (no backend): the scan is empty, the
// exposed set is empty, and a map/unmap is a no-op — so the Sites sidebar
// falls back to its demo data and stays interactive.

/** This machine's listening TCP services, or null if the scan was unavailable.
 *  An empty array means the scan succeeded and found no listeners. */
export async function siteScan(): Promise<ListeningService[] | null> {
  const r = await tryInvoke<ListeningService[]>("site_scan");
  return Array.isArray(r) ? r : null;
}

/** The services this machine currently *advertises* (exposes to the mesh),
 *  as id → display name (empty = the classified default). Persisted
 *  backend-side and reflected in presence. */
export async function siteExposed(): Promise<Record<string, string>> {
  const r = await tryInvoke<Record<string, string>>("site_exposed");
  return r && typeof r === "object" ? r : {};
}

/** Set which listening services this machine advertises (id → display name).
 *  Returns the new exposed map (the backend re-broadcasts presence so peers
 *  see the change). */
export async function siteSetExposed(
  exposed: Record<string, string>,
): Promise<Record<string, string>> {
  if (!isTauri()) return exposed;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<Record<string, string>>("site_set_exposed", { exposed });
}

/** A live local mapping of a remote site: the host port and the local port
 *  this machine bound the tunnel on. */
export interface SiteMappingInfo {
  node: string;
  port: number;
  localPort: number;
  active?: boolean;
  remembered?: boolean;
}

/** Map a peer's site to a local port — sets up the reverse-proxy route and
 *  binds a local listener. Returns the bound local port (the same number
 *  when free, else a remapped one), or null in web mode.
 *
 *  `userInitiated` false marks a background map (a status poll, a repair):
 *  the node then leaves its auto-heal refusal backoff alone, so a host that
 *  refuses every offer settles instead of being re-offered forever. */
export function siteMap(
  node: string,
  port: number,
  userInitiated = true,
  remember = userInitiated,
): Promise<{ localPort: number } | null> {
  return tryInvoke<{ localPort: number }>("site_map", { node, port, userInitiated, remember });
}

/** Tear a site mapping down (unbinds the local listener, drops the route). */
export async function siteUnmap(node: string, port: number, forget = true): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("site_unmap", { node, port, forget });
}

/** Every site this machine currently has mapped. Empty in web mode. */
export async function siteMappings(): Promise<SiteMappingInfo[]> {
  const r = await tryInvoke<SiteMappingInfo[]>("site_mappings");
  return Array.isArray(r) ? r : [];
}

/** Ask a co-owned fleet machine for its full site list (to manage its
 *  exposure from its drawer). The reply arrives via {@link onNodeSites}. */
export function siteRemoteList(node: string): Promise<null> {
  return tryInvoke("site_remote_list", { node });
}

/** Tell a co-owned fleet machine to advertise exactly `exposed` (id → name). */
export function siteRemoteSetExposed(
  node: string,
  exposed: Record<string, string>,
): Promise<null> {
  return tryInvoke("site_remote_set_exposed", { node, exposed });
}

/** A managed machine's answer to {@link siteRemoteList}: its full discovered
 *  services + its current exposed map. */
export interface NodeSitesEvent {
  from: string;
  services: SiteService[];
  exposed: Record<string, string>;
}

/** Subscribe to fleet machines' site-list replies. No-op in web mode. */
export async function onNodeSites(
  cb: (e: NodeSitesEvent) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<NodeSitesEvent>("allmystuff://node-sites", (e) =>
    cb(e.payload),
  );
}

// ---- self-update -------------------------------------------------------
//
// These degrade to null in web mode (no backend), so the Updates settings
// section can render a friendly "desktop only" note instead of throwing.

export function updateStatus(): Promise<UpdateStatus | null> {
  return tryInvoke<UpdateStatus>("update_status");
}

/** Versions of the independently replaceable local components. */
export function componentStatus(): Promise<ComponentStatus | null> {
  return tryInvoke<ComponentStatus>("component_status");
}

/** Repair/update one component row. Uses a raw invoke so failures reach UI. */
export async function componentRepair(component: string): Promise<unknown> {
  if (!isTauri()) throw new Error("component repair needs the desktop app");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("component_repair", { component });
}

/** The background auto-update ticker reporting what a check decided — the
 *  launch check (~30s after start) and then every `check_interval_hours`.
 *  Without this the ticker was mute: it staged updates that nobody was told
 *  about, so auto-update looked like it wasn't running at all. No-op listener
 *  in web mode. */
export async function onUpdateChecked(
  cb: (o: CheckOutcome) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<CheckOutcome>("update://checked", (e) => cb(e.payload));
}

export function updateCheck(): Promise<CheckOutcome | null> {
  return tryInvoke<CheckOutcome>("update_check");
}

export function updateApply(): Promise<{ applied: string | null } | null> {
  return tryInvoke<{ applied: string | null }>("update_apply");
}

/** Apply any staged update to disk and relaunch into the new version. The
 *  process restarts on success, so this never resolves then — it only returns
 *  (throwing) if the apply failed and we stayed on the old build. No-op in web
 *  mode. Uses a raw invoke so the failure surfaces instead of being swallowed
 *  to null like the graceful-degradation helpers above. */
export async function updateRelaunch(): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("update_relaunch");
}

export function updateSetPrefs(
  prefs: UpdatePrefs,
): Promise<UpdateStatus | null> {
  return tryInvoke<UpdateStatus>("update_set_prefs", { prefs });
}

/** The latest release version on the configured channel (read-only — it
 *  doesn't stage or apply anything). Null in web mode, or if the feed had no
 *  usable tag. Used to tell whether a remote machine is behind the channel. */
export function updateLatestVersion(): Promise<string | null> {
  return tryInvoke<string>("update_latest_version");
}

// ---- "Always On": background service + window behaviour ----------------
//
// The service half drives the OS background service (systemd / launchd /
// Windows SCM) through the `allmystuff` CLI; the window half persists whether
// closing / minimizing keeps AllMyStuff alive in the tray. Both degrade to
// null in web mode so the settings tab can render a "desktop only" note.

/** Status of the OS background ("Always On") service, computed in-process.
 *  `supported` reflects the platform (Linux/macOS/Windows all have a service
 *  layer); `installed`/`running`/`enabled` drive the buttons (null when not
 *  installed / indeterminate). */
export interface ServiceStatus {
  platform: string;
  supported: boolean;
  manager?: string;
  scope?: string;
  installed?: boolean;
  running?: boolean | null;
  enabled?: boolean | null;
  needs_privilege?: boolean;
}

/** Result of a service mutation (install/start/stop/restart/uninstall). */
export interface ServiceActionResult {
  ok: boolean;
  output: string;
}

/** Read the background service's status. Null in web mode. Needs no privilege
 *  on any platform (a plain status query), so it never prompts. */
export function serviceStatus(): Promise<ServiceStatus | null> {
  return tryInvoke<ServiceStatus>("service_status");
}

/** Run a service mutation. Unlike the graceful-degradation helpers, these use
 *  a raw invoke so a backend failure (a missing CLI, a declined UAC prompt, an
 *  `sc`/systemctl error) *throws* with its message instead of being swallowed
 *  to null — the caller surfaces it. No-op stub in web mode. */
async function serviceAction(cmd: string): Promise<ServiceActionResult> {
  if (!isTauri())
    return {
      ok: false,
      output: "The background service needs the desktop app",
    };
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke(cmd)) as ServiceActionResult;
}

export function serviceInstall(): Promise<ServiceActionResult> {
  return serviceAction("service_install");
}
export function serviceStart(): Promise<ServiceActionResult> {
  return serviceAction("service_start");
}
export function serviceStop(): Promise<ServiceActionResult> {
  return serviceAction("service_stop");
}
export function serviceRestart(): Promise<ServiceActionResult> {
  return serviceAction("service_restart");
}
export function serviceUninstall(): Promise<ServiceActionResult> {
  return serviceAction("service_uninstall");
}

/** Opt-in verbose diagnostics. The backend reads this local preference when it
 * starts; changing it never changes mesh traffic and takes effect after the
 * GUI/node backend is restarted. */
export function debugLoggingGet(): Promise<boolean | null> {
  return tryInvoke<boolean>("debug_logging_get");
}

export async function debugLoggingSet(enabled: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke("debug_logging_set", { enabled })) as boolean;
}

/** Window/startup behaviour: whether closing / minimizing keeps AllMyStuff in
 *  the tray, and whether a login-item launch starts hidden. */
export interface WindowBehavior {
  close_to_tray: boolean;
  minimize_to_tray: boolean;
  start_minimized: boolean;
  reopen_windows: boolean;
  system_title_bars: boolean;
}

export function windowBehaviorGet(): Promise<WindowBehavior | null> {
  return tryInvoke<WindowBehavior>("window_behavior_get");
}

export function windowBehaviorSet(
  b: WindowBehavior,
): Promise<WindowBehavior | null> {
  return requiredInvoke<WindowBehavior>("window_behavior_set", {
    closeToTray: b.close_to_tray,
    minimizeToTray: b.minimize_to_tray,
    startMinimized: b.start_minimized,
    reopenWindows: b.reopen_windows,
    systemTitleBars: b.system_title_bars,
  });
}

export function autoHideMousePreference(enabled?: boolean, previousBrowserChoice?: boolean): Promise<boolean> {
  return requiredInvoke("auto_hide_mouse_preference", { enabled, previousBrowserChoice });
}

export async function onAutoHideMouseChanged(cb: () => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return managedUnlisten(await listen("allmystuff://auto-hide-mouse-changed", cb));
}

/** Whether "Start with computer" (the OS login item) is registered. Null in
 *  web mode. */
export function autostartGet(): Promise<boolean | null> {
  return tryInvoke<boolean>("autostart_get");
}

/** Register / unregister the login item. Uses a raw invoke so a failure throws
 *  with its message rather than being swallowed to null. Returns the resulting
 *  state. Throws in web mode is avoided by the isTauri guard. */
export async function autostartSet(enabled: boolean): Promise<boolean> {
  if (!isTauri()) return false;
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke("autostart_set", { enabled })) as boolean;
}

/** Subscribe to live session snapshots. Returns an unlisten fn (or a no-op
 *  in web mode). */
export async function onSession(
  cb: (snap: SessionSnapshot) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<SessionSnapshot>("allmystuff://session", (e) => cb(e.payload));
}

export async function onSubscription(
  cb: (s: { status: string }) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ status: string }>("allmystuff://subscription", (e) =>
    cb(e.payload),
  );
}

/** The native event pump has connected (or reconnected) to the current shared
 *  node owner. Unlike the mesh subscription status, this fires for a local
 *  node process handoff even when the mesh itself remained `live`. */
export async function onBackendReady(cb: () => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return managedUnlisten(await listen<Record<string, never>>("allmystuff://backend-ready", () => cb()));
}

// ---- networks · identity · roster -------------------------------------
//
// Unlike the graph commands above (which degrade to null in web mode), these
// require a real daemon — the Networks panel only renders under Tauri. They
// throw on error so the UI can surface "couldn't create network", etc.

async function invokeReq<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  return requiredInvoke<T>(cmd, args);
}

export const meshIdentity = () => invokeReq<IdentityInfo>("mesh_identity");

/** Set this device's display-name override (empty resets to the hostname). */
export const meshIdentitySetLabel = (label: string) =>
  invokeReq<unknown>("mesh_identity_set_label", { label });

// The daemon wraps these lists in an object (`{ networks }`, `{ peers }`,
// `{ roster }`) — matching MyOwnMesh's client, we unwrap to the inner array
// and never hand a non-array back (a non-array would crash the graph).
export async function meshNetworks(): Promise<NetworkSummary[]> {
  const r = await invokeReq<{ networks?: NetworkSummary[] }>("mesh_networks");
  return Array.isArray(r?.networks) ? r.networks : [];
}

export const setPerformanceForeground = (foreground: boolean, observedAt?: number) =>
  requiredInvoke<void>("set_performance_foreground", { foreground, observedAt });

export const performanceHistory = () => requiredInvoke<PerformanceHistory>("performance_history");
export const performanceTemperatures = (refreshCpu = false) =>
  requiredInvoke<PerformanceTemperature[]>("performance_temperatures", { refreshCpu });

export const loadPerformanceSettings = () =>
  requiredInvoke<import("./performance").PerformanceAppearance>("performance_settings");

export const setPerformanceSettings = (settings: import("./performance").PerformanceAppearance) =>
  requiredInvoke<import("./performance").PerformanceAppearance>("set_performance_settings", { settings });

export const performanceSampling = (patch?: Partial<import("./performance").PerformanceSampling>) =>
  requiredInvoke<import("./performance").PerformanceSamplingSnapshot>("performance_sampling", { patch });
export async function onPerformanceSampling(callback: (settings: import("./performance").PerformanceSamplingSnapshot) => void) {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<import("./performance").PerformanceSamplingSnapshot>(
    "allmystuff://performance-sampling", ({ payload }) => callback(payload),
  );
}
export async function onPerformanceSettings(callback: (settings: import("./performance").PerformanceAppearance) => void) {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<import("./performance").PerformanceAppearance>(
    "allmystuff://performance-settings", ({ payload }) => callback(payload),
  );
}

export async function onPerformanceSettingsSaved(callback: (error: string | null) => void) {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<string | null>(
    "allmystuff://performance-settings-saved", ({ payload }) => callback(payload),
  );
}

export type PerformancePawnIo = "missing" | "download" | "installed" | "restart";
export const performancePawnIo = (install = false) =>
  requiredInvoke<PerformancePawnIo | null>("performance_pawnio", { install });
export const trafficCapture = (action?: "start" | "stop") =>
  requiredInvoke<TrafficCaptureStatus>("traffic_capture", { action });

export async function onTrafficCapture(callback: (status: TrafficCaptureStatus) => void) {
  if (browserCommand("on_traffic_capture")) return requiredInvoke<() => void>("on_traffic_capture", { callback });
  const { listen } = await import("@tauri-apps/api/event");
  return listen<TrafficCaptureStatus>("allmystuff://traffic-capture", ({ payload }) => callback(payload));
}

export const openPerformanceWindow = () => requiredInvoke<void>("open_performance_window");
export const resizePerformanceWindow = (compact: boolean) =>
  requiredInvoke<void>("resize_performance_window", { compact });

export type PerformanceDestination = "remote-control" | "always-on" | "private-networking" | "performance-settings" | "storage";
export const openPerformanceDestination = (destination: PerformanceDestination) =>
  requiredInvoke<void>("open_performance_destination", { destination });

export async function onPerformance(_popout: boolean, callback: (reading: PerformanceObservation) => void) {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<PerformanceObservation>(
    "allmystuff://performance-observation", ({ payload }) => callback(payload),
  );
}

export async function onPerformanceTemperatures(_popout: boolean, callback: (reading: TemperatureObservation) => void) {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<TemperatureObservation>(
    "allmystuff://performance-thermal", ({ payload }) => callback(payload),
  );
}

export async function onPerformanceDestination(callback: (destination: PerformanceDestination) => void) {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<PerformanceDestination>(
    "allmystuff://performance-destination", ({ payload }) => callback(payload), { target: "main" },
  );
}

export async function meshNetworkIdGenerate(): Promise<string> {
  const r = await invokeReq<{ network_id: string }>("mesh_network_id_generate");
  return r.network_id;
}

export const meshNetworkAdd = (config: unknown) =>
  invokeReq<unknown>("mesh_network_add", { config });

export const meshNetworkUpdate = (config: unknown) =>
  invokeReq<unknown>("mesh_network_update", { config });

export type MeshEdit = "add" | "delete";
export type DeviceMesh = { key: string; label: string; on: boolean; pending?: boolean };
export const deviceMeshes = (node: string, key?: string, enabled?: boolean, edit?: MeshEdit) =>
  invokeReq<DeviceMesh[]>("device_meshes", { node, key, enabled, edit });

export const meshNetworkRemove = (network: string) =>
  invokeReq<unknown>("mesh_network_remove", { network });

/** The networks currently switched off — their full parked configs (we
 *  only read the summary fields; the rest round-trips untouched). */
export async function disabledNetworks(): Promise<NetworkConfigFull[]> {
  const r = await invokeReq<NetworkConfigFull[]>("disabled_networks");
  return Array.isArray(r) ? r : [];
}

/** Switch a network off (leave the daemon, park the config) or back on
 *  (re-join from the parked config). Rosters survive on disk in between. */
export const setNetworkEnabled = (network: string, enabled: boolean) =>
  invokeReq<unknown>("network_set_enabled", { network, enabled });

/** Reconnect mesh transport *in place* — redial signaling and renegotiate ICE
 *  without leaving the room. The non-destructive twin of a leave+rejoin: peers
 *  keep their sessions and app-level state, so the connection comes back
 *  without stranding the other side. Resolution mirrors the daemon:
 *    - `network` set → every peer on that mesh (the global refresh).
 *    - `peer` only   → that one node, on the mesh it's reachable on (the
 *                      per-node refresh — the daemon resolves the network).
 *    - neither       → every joined mesh.
 *  `network` may be the config id or network id. No-op in web mode. */
export const networkReconnect = (
  opts: { network?: string; peer?: string } = {},
) =>
  invokeReq<unknown>("network_reconnect", {
    network: opts.network ?? null,
    peer: opts.peer ?? null,
  });

/** The whole daemon config (every network with its full signaling/STUN/TURN).
 *  The Servers settings pane reads this to populate its editor. */
export async function meshConfigShow(): Promise<NetworkConfigFull[]> {
  const r = await invokeReq<{ config?: { networks?: NetworkConfigFull[] } }>(
    "mesh_config_show",
  );
  return Array.isArray(r?.config?.networks) ? r.config!.networks! : [];
}

export async function meshRosterList(network: string): Promise<RosterPeer[]> {
  const r = await invokeReq<{ roster?: RosterPeer[] }>("mesh_roster_list", {
    network,
  });
  return Array.isArray(r?.roster) ? r.roster : [];
}

export const meshRosterApprove = (
  network: string,
  deviceId: string,
  label?: string,
) => invokeReq<unknown>("mesh_roster_approve", { network, deviceId, label });

export const meshRosterRemove = (network: string, deviceId: string) =>
  invokeReq<unknown>("mesh_roster_remove", { network, deviceId });

export async function meshPeers(network: string): Promise<PeerInfo[]> {
  const r = await invokeReq<{ peers?: PeerInfo[] }>("mesh_peers", { network });
  return Array.isArray(r?.peers) ? r.peers : [];
}

/** The node's daemon-link status as last emitted on
 *  `allmystuff://subscription` — poll-safe, for a window that subscribed
 *  after the one-shot event fired. Distinguishes "the node socket answers"
 *  (backend is up) from "the mesh behind it is live". */
export async function linkStatus(): Promise<{
  status: string;
  error?: string | null;
} | null> {
  if (!isTauri()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return (await invoke("link_status")) as {
      status: string;
      error?: string | null;
    };
  } catch {
    return null; // node socket itself unreachable
  }
}

/** Raw daemon engine events (`allmystuff://event`) — the diagnostics the
 *  mesh already produces (the no-TURN hint after repeated ICE failures,
 *  relay/offline transitions). Forwarded verbatim by the node; the store
 *  maps the load-bearing ones onto the graph instead of letting them fall
 *  on the floor. */
export async function onMeshEvent(
  cb: (e: Record<string, unknown>) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<Record<string, unknown>>("allmystuff://event", (e) =>
    cb(e.payload),
  );
}

// MyOwnMesh's semi-public reference servers — the defaults a new network
// uses so two devices rendezvous on the *same* signaling relay (the usual
// reason "nothing connects": peers scattered across different public relays)
// and can traverse NAT via the shared STUN/TURN. All three are editable per
// network from Settings → Networks → Servers.
export const MYOWNMESH_SIGNALING = "wss://myownmesh.com";
export const MYOWNMESH_STUN = "stun:stun.myownmesh.com:3478";
export const MYOWNMESH_TURN_URL = "turn:turn.myownmesh.com:3478";
export const MYOWNMESH_TURN_USER = "guest";
export const MYOWNMESH_TURN_PASS = "theguestpassword";

function newNetworkInternalId(): string {
  return `net_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
}

/** Build the NetworkConfig payload `mesh_network_add` expects. Defaults the
 *  signaling relay + STUN + TURN to MyOwnMesh's reference servers so a freshly
 *  created/joined network connects out of the box; the Servers pane can change
 *  any of them later. Importing a network-settings file passes the file's own
 *  servers in instead — an empty list there is sent as "none" (the daemon
 *  resolves empty signaling to its built-in relay either way).
 *
 *  Auto-approve defaults **on**: every ordinary mesh in AllMyStuff is fully
 *  open — there's no per-mesh approval gate, so any node that joins is admitted
 *  automatically. Meshing is controlled by private venues, the Fleet, and
 *  Sharing, not by approving devices one by one. (The fleet's own closed mesh
 *  is created by the node, never through this builder, so it's never affected.)
 *  The node also enforces this on every non-fleet mesh it already holds, so an
 *  older mesh that predates the open default is migrated on the next launch. */
export function buildNetworkConfig(args: {
  networkId: string;
  label?: string;
  autoApprove?: boolean;
  signaling?: string[];
  stun?: string[];
  turn?: { url: string; username?: string; credential?: string }[];
}): NetworkConfigFull {
  const signaling = args.signaling ?? [MYOWNMESH_SIGNALING];
  const stun = args.stun ?? [MYOWNMESH_STUN];
  const turn = args.turn ?? [
    {
      url: MYOWNMESH_TURN_URL,
      username: MYOWNMESH_TURN_USER,
      credential: MYOWNMESH_TURN_PASS,
    },
  ];
  return {
    id: newNetworkInternalId(),
    network_id: args.networkId,
    label: args.label?.trim() || undefined,
    signaling: signaling.length > 0 ? { servers: signaling, public_fallback: defaultPublicFallback(signaling) } : undefined,
    stun_servers:
      stun.length > 0 ? stun.map((u) => ({ urls: [u] })) : undefined,
    turn_servers:
      turn.length > 0
        ? turn.map((t) => ({
            urls: [t.url],
            username: t.username || undefined,
            credential: t.credential || undefined,
          }))
        : undefined,
    auto_approve: args.autoApprove ?? true,
  };
}

/** Save a network-settings envelope to a user-chosen `.json` file. Opens the
 *  native save dialog for the path, then writes via the backend (the webview
 *  can't write arbitrary paths itself). Returns the saved path, or null when
 *  the user cancels (or there's no desktop backend). */
export async function exportNetworkFile(
  defaultName: string,
  envelope: unknown,
): Promise<string | null> {
  if (browserCommand("mesh_network_export_file")) {
    return invokeReq("mesh_network_export_file", { path: defaultName, config: envelope });
  }
  if (!isTauri()) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({
    defaultPath: defaultName,
    filters: [{ name: "AllMyStuff network settings", extensions: ["json"] }],
  });
  if (!path) return null;
  await invokeReq<unknown>("mesh_network_export_file", {
    path,
    config: envelope,
  });
  return path;
}
