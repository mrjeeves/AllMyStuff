<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { app, type SharePartner } from "../store.svelte";
  import { humanBytes, type FileEntry, type FileEvent } from "../types";
  import { webFleetFiles } from "../browser/browser-fleetfiles";
  import { createFileOpener, nativeAction, nativeEntryPath, planRemoval, prepareFleetfile } from "../files-entry-actions";
  import type { FilesMappedDrive } from "../files-mapped-drives";
  import { useFilesDriveList, type FilesDriveList } from "../files-drive-list.svelte";
  import Icon from "./tasks/Icon.svelte";
  import FileAvailability from "./FileAvailability.svelte";
  import { fileActivity, syncLabel, type Availability, type FleetfilesActivity, type StorageAction } from "../files-availability";
  import DriveUsageMeter from "./DriveUsageMeter.svelte";
  import {
    clientLog,
    filesCanvasApply,
    fleetfilesLocalDesktop,
    fleetfilesLogicalList as nativeFleetfilesLogicalList,
    fleetfilesLogicalSearch as nativeFleetfilesLogicalSearch,
    fleetfilesMaterialize,
    fleetfilesRestoreVersion as nativeFleetfilesRestoreVersion,
    fleetfilesVersionHistory as nativeFleetfilesVersionHistory,
    fleetfilesActivity,
    fleetfilesStorageAction,
    filesNamespaceAdopt,
    fileOpenCache,
    fileDownloadCancel,
    fileSend,
    watchFiles,
    filesCanvasSnapshot,
    shareFolderFrom,
    localFileContextMenu,
    localFileIcon,
    localFileList,
    localFileLocations,
    isTauri,
    watchLocalDirectory,
    localFileTransferScan,
    localFileTransferOperations,
    localFileClipboardGet,
    localFileClipboardSet,
    localFileOperationApply,
    localFileOperationRedo,
    localFileOperationState,
    localFileOperationUndo,
    onFileOperations,
    localFileTransferStart,
    localFileTransferCancel,
    localFileOperationDismiss,
    openFilesWorkspaceWindow,
    localFileMkdir,
    localFileOpen,
    localFilePreview,
    localFileRename,
    localFileTrash,
    onBackendReady,
    onFileSaved,
    onNativeFileDrag,
    onFilesCanvas,
    onFleetfilesChanged,
    type NativeFileDragEvent,
    type LocalFileEntry,
    type LocalFileConflict,
    type LocalFileConflictChoice,
    type LocalFileConflictResolution,
    type LocalFileLocation,
    type LocalFileTransferOperation,
    type LocalFilePreview,
    type LocalFileTransferImpact,
    type FleetfilesLogicalEntry,
    type FleetfilesVersionEntry,
  } from "../tauri";
  import {
    coalesceLatestBy,
    revealFleetFolder,
    contains,
    containingFrame,
    desktopColumnPosition,
    FILE_TILE_SIZES,
    fileTileSizeLabel,
    isLegacyAutoRowPlacement,
    isWorkspaceFileReplyKind,
    nativeFileGridMetrics,
    nativeFileDisplayName,
    nativeLocationTrail,
    nativeWindowsLinkExtension,
    rectsIntersect,
    resolveDesktopTileCollisions,
    translateCanvasPoint,
    descendantsOf,
    fleetfilesLogicalPath,
    hydrateCanvasRecords,
    framesInPaintOrder,
    mergeCanvasRecords,
    planFleetfilesPlacementMigration,
    sharedFilesystemObject,
    type CanvasFrame,
    type CanvasPlacement,
    type CanvasRecord,
    type FilesMap,
    type FilesView,
    type SharedFilesystemKind,
  } from "../files-canvas";
  import type { FilesStorageAttention } from "../files-storage-attention";
  import FilesStorageNotice from "./FilesStorageNotice.svelte";

  let { initialLocation = null, initialDirectory = null, storageAttention = null, onDismissStorageAttention = () => {},
    task, active = true }: {
    task?: {
      drives: FilesDriveList;
      compact: boolean;
      places: LocalFileLocation[];
      refreshPlaces: () => void;
      remember: (key: string) => void;
      showDrives: () => void;
    };
    active?: boolean;
    initialLocation?: string | null;
    initialDirectory?: string | null;
    storageAttention?: FilesStorageAttention | null;
    onDismissStorageAttention?: () => void;
  } = $props();


  type WorkspaceBinding =
    | { kind: "local"; deviceId: string; deviceLabel: string; nativeId: string }
    | { kind: "remote"; deviceId: string; deviceLabel: string; nativeId: string; routeId: string };
  type WorkspaceEntry = LocalFileEntry & {
    binding: WorkspaceBinding;
    objectId?: string;
    namespaceVersion?: number;
    legacyEntryId?: string;
    namespaceIdentity?: {
      sourceDevice: string;
      nativeId: string;
      nativePath: string;
    };
    computerNode?: boolean;
    computerOnline?: boolean;
    logicalPath?: string;
    logicalMaterialized?: boolean;
  };
  type DirectoryChangedEvent = Extract<FileEvent, { kind: "directory_changed" }>;
  type RemoteSession = {
    deviceId: string;
    deviceLabel: string;
    routeId: string;
    ready: Promise<void>;
    closed: boolean;
    disconnectStarted: boolean;
    nextReq: number;
    stop: (() => void) | null;
    pending: Map<number, {
      resolve: (event: FileEvent) => void;
      reject: (reason: Error) => void;
      timer: number;
    }>;
    directoryChanges: Map<number, (event: DirectoryChangedEvent) => void>;
  };
  let ownLocations = $state<LocalFileLocation[]>([]);
  const locations = $derived(task?.places ?? ownLocations);
  const driveList = untrack(() => task?.drives) ?? useFilesDriveList();
  const localDrives = $derived(locations.filter(place => place.kind === "volume" && !driveList.hasPath(place.path)));
  const mappedDrives = $derived(driveList.groups);
  const mappedDrivesReady = $derived(driveList.ready);
  let resolvedDriveRoots = $state<Record<string, string>>({});
  let searchInput = $state<HTMLInputElement>();
  let refreshLogicalView = () => {};
  let logicalListingRefresh: Promise<void> | null = null;
  let path = $state("");
  let directoryId = $state("");
  let platform = $state("windows");
  let entries = $state<WorkspaceEntry[]>([]);
  let loading = $state(true);
  let showHidden = $state(app.filesSettings.showHidden);
  let query = $state("");
  let selectedId = $state<string | null>(null);
  let selectedIds = $state<Set<string>>(new Set());
  let selectionAnchorId = $state<string | null>(null);
  let editingFrameId = $state<string | null>(null);
  let editingItemId = $state<string | null>(null);
  let pendingItemRenameTimer: number | null = null;
  let marquee = $state<{ x: number; y: number; width: number; height: number } | null>(null);
  let preview = $state<LocalFilePreview | null>(null);
  let map = $state<FilesMap>("files");
  let view = $state<FilesView>(app.filesSettings.defaultView);
  let tileSize = $state(app.filesSettings.thumbnailSize);
  let pan = $state({ x: 24, y: 24 });
  let zoom = $state(1);
  let zoomMenu = $state(false);
  type SearchScope = "folder" | "fleetfiles";
  let searchScope = $state<SearchScope>("folder");
  let searchScopeMenu = $state(false);
  let fleetSearchEntries = $state<WorkspaceEntry[]>([]);
  let fleetSearchNextCursor = $state<string | null>(null);
  let fleetSearchComplete = $state(true);
  let fleetSearchLoading = $state(false);
  let fleetSearchGeneration = 0;
  let viewportElement = $state<HTMLElement | null>(null);
  let records = $state<CanvasRecord[]>([]);
  type Removal = {
    plan: NonNullable<ReturnType<typeof planRemoval>>;
    generation: number;
    subject: string;
  };
  let context = $state<{ x: number; y: number; item: WorkspaceEntry; removal?: Removal } | null>(null);
  const trashName = $derived(platform === "windows" ? "Recycle Bin" : "Trash");
  let workspaceContext = $state<{ x: number; y: number; anchorX: number | null; anchorY: number | null } | null>(null);
  let suppressContextMenuUntil = 0;
  let clipboardIntent: { paths: string[]; kind: "copy" | "move" } | null = null;
  let clipboardWrite = Promise.resolve();
  let canUndoFileOperation = $state(false);
  let canRedoFileOperation = $state(false);
  let fileOperationBusy = $state(false);
  let conflictPrompt = $state<{ file: LocalFileConflict; remaining: number } | null>(null);
  let repeatConflictChoice = $state(false);
  let resolveConflict: ((choice: { action: LocalFileConflictChoice; repeat: boolean } | null) => void) | null = null;
  let workspaceClosed = false;
  let thumbnails = $state<Record<string, string>>({});
  let nativeIcons = $state<Record<string, string>>({});
  let history = $state<string[]>([]);
  let historyIndex = $state(-1);
  let nextCursor = $state<string | null>(null);
  let complete = $state(true);
  let fleetHome = $state(true);
  let computerHome = $state(false);
  let currentComputer = $state<{ deviceId: string; deviceLabel: string; routeId?: string } | null>(null);
  type LocalCopiesSource = {
    deviceId: string;
    deviceLabel: string;
    rootPath: string;
    routeId?: string;
  };
  let localCopiesSource = $state<LocalCopiesSource | null>(null);
  let localRootPath = $state("");
  let fleetfilesRootPath = $state("");
  let fleetfilesNamespace = "";
  const remoteSessions = new Map<string, RemoteSession>();
  type FleetDesktopCursor = { deviceId: string; deviceLabel: string; path: string; cursor: string };
  const fleetDesktopCursors = new Map<string, FleetDesktopCursor>();
  const fleetDesktopRoots = new Map<string, string>();
  let logicalRemoteRootPath = $state("");
  let logicalDirectory = $state<string | null>(null);

  let versionHistoryTarget = $state<WorkspaceEntry | null>(null);
  let versionHistoryEntries = $state<FleetfilesVersionEntry[]>([]);
  let versionHistoryLoading = $state(false);
  type NavigatorRootSource = {
    kind: "local" | "remote" | "logical";
    deviceId: string;
    deviceLabel: string;
    path: string;
    cursor: string | null;
    complete: boolean;
  };
  type NavigatorFolderNode = {
    id: string;
    entry: WorkspaceEntry;
    expanded: boolean;
    loading: boolean;
    loaded: boolean;
    nextCursor: string | null;
    complete: boolean;
    children: NavigatorFolderNode[];
  };
  type NavigatorTreeItem =
    | { kind: "folder"; node: NavigatorFolderNode; depth: number }
    | { kind: "more"; node: NavigatorFolderNode; depth: number };
  let fleetTreeOpen = $state(true);
  let navigatorRootLoading = $state(false);
  let navigatorRootSources = $state<NavigatorRootSource[]>([]);
  let navigatorFolders = $state<NavigatorFolderNode[]>([]);
  type RemoteDirectorySubscription = {
    key: string;
    session: RemoteSession;
    watchReq: number;
    path: string;
    scope: "fleet-home" | "directory";
    generation: number;
    lastSeq: number;
    stopped: boolean;
    refreshing: boolean;
    dirty: boolean;
    refreshTimer: number | null;
    leaseTimer: number | null;
    expiresAt: number;
  };
  const remoteDirectorySubscriptions = new Map<string, RemoteDirectorySubscription>();
  type LocalDirectorySubscription = {
    path: string;
    scope: "fleet-home" | "directory";
    generation: number;
    lastSeq: number;
    stopped: boolean;
    stop: (() => void) | null;
    refreshing: boolean;
    dirty: boolean;
    refreshTimer: number | null;
  };
  let localDirectorySubscription: LocalDirectorySubscription | null = null;
  const FLEET_DESKTOP_CURSOR = "__fleet_desktop__";
  const pendingRemoteOpens = new Map<string, { name: string; deviceLabel: string }>();
  const remoteDirectoryIds = new Map<string, string>();
  let currentRemoteDirectory = $state<{
    deviceId: string;
    deviceLabel: string;
    routeId: string;
    path: string;
    home: string;
    nativeId: string;
  } | null>(null);
  let loadingPage = $state(false);
  let navigationGeneration = 0;
  let address = $state("");
  let placesOpen = $state(true);
  let devicesOpen = $state(false);
  let previewOpen = $state(app.filesSettings.showPreview);
  let drawer = $state<"places" | "preview" | null>(null);
  const showPlaces = $derived(task?.compact ? drawer === "places" : placesOpen);
  const showPreview = $derived(task?.compact ? drawer === "preview" : previewOpen && app.filesSettings.showPreview);
  const previewRequests = new Map<string, Promise<LocalFilePreview>>();
  const thumbnailRequests = new Map<string, Promise<string>>();
  const nativeIconRequests = new Map<string, Promise<string | null>>();
  const nativeIconQueue: Array<{
    path: string;
    resolve: (icon: string | null) => void;
    reject: (reason?: unknown) => void;
  }> = [];
  let activeNativeIconRequests = 0;
  const MAX_NATIVE_ICON_REQUESTS = 4;
  const migratingLayouts = new Set<string>();
  let thumbnailOrder: string[] = [];
  let nativeIconOrder: string[] = [];
  let placesWidth = $state(224);
  let previewWidth = $state(288);
  let wallpaperPath = $state("");
  let wallpaper = $state("");
  let canvasWidth = $state(1280);
  let canvasHeight = $state(720);
  let detailsScrollTop = $state(0);
  let detailsViewportHeight = $state(720);
  const DETAIL_ROW_HEIGHT = 36;
  const DETAIL_OVERSCAN = 12;
  type TransferDialog = {
    id: string;
    phase: "scanning" | "review" | "transferring" | "cancelling" | "failed";
    paths: string[];
    routeId: string;
    destination: string;
    targetLabel: string;
    impact: LocalFileTransferImpact | null;
    error: string;
    localCopy: boolean;
  };
  let transferDialog = $state<TransferDialog | null>(null);
  let transferDropTargetId = $state<string | null>(null);
  let nativeDropTargetLabel = $state<string | null>(null);
  let nativeDragPaths: string[] = [];
  type TransferOperation = {
    id: string;
    phase: LocalFileTransferOperation["phase"];
    targetLabel: string;
    impact: LocalFileTransferImpact;
    progressBytes: number;
    error: string;
    retryCondition?: string;
    startedAt: number;
    local?: boolean;
  };
  let transferOperations = $state<TransferOperation[]>([]);
  let activityOpen = $state(false);

  function operationPhaseLabel(operation: TransferOperation): string {
    const phase = operation.phase;
    if (phase === "committing" && operation.local) return "Copying";
    if (phase === "complete" && operation.local) return "Copied";
    if (phase === "complete") return "Sent";
    if (phase === "failed") return "Needs attention";
    if (phase === "cancelled") return "Cancelled";
    if (phase === "cancelling") return "Cancelling";
    if (phase === "committing") return "Finishing";
    if (phase === "verifying") return "Verifying";
    if (phase === "scanning") return "Scanning";
    if (phase === "awaiting-approval") return "Waiting for approval";
    if (phase === "compensating") return "Rolling back";
    if (phase === "materializing") return "Saving";
    if (phase === "staging") return "Preparing";
    return "Sending";
  }

  function operationCanCancel(phase: TransferOperation["phase"]): boolean {
    return ["staging", "transferring", "verifying"].includes(phase);
  }

  function absorbTransferOperations(operations: LocalFileTransferOperation[]) {
    const received = operations.map((operation) => ({
      id: operation.id,
      phase: operation.phase,
      targetLabel: operation.targetLabel,
      impact: {
        files: operation.files,
        folders: operation.folders,
        bytes: operation.bytes,
        symlinks: 0,
        unreadable: 0,
        unreadable_examples: [],
        top_level: [],
        requires_confirmation: false,
      },
      progressBytes: operation.progressBytes,
      error: operation.error ?? "",
      retryCondition: operation.retryCondition ?? undefined,
      startedAt: operation.startedAt,
    }));
    transferOperations = coalesceLatestBy([...received, ...transferOperations.filter(op => op.local)], op => op.id);
  }

  type FrameGeometry = Pick<CanvasFrame, "x" | "y" | "width" | "height">;
  let liveFrameGeometry = $state<Record<string, FrameGeometry>>({});
  let liveItemPositions = $state<Record<string, CanvasPlacement>>({});
  let geometryPreviewGeneration = 0;

  function beginGeometryPreview() {
    geometryPreviewGeneration += 1;
    liveFrameGeometry = {};
    liveItemPositions = {};
    return geometryPreviewGeneration;
  }

  function clearGeometryPreview(generation: number) {
    if (geometryPreviewGeneration === generation) {
      liveFrameGeometry = {};
      liveItemPositions = {};
    }
  }

  const searchingFleet = $derived(
    map === "files" && searchScope === "fleetfiles" && query.trim().length > 0,
  );
  const layoutEntries = $derived(
    (searchingFleet ? fleetSearchEntries : entries)
      .filter((entry) => showHidden || !entry.hidden),
  );
  const visible = $derived(
    searchingFleet
      ? layoutEntries
      : layoutEntries.filter((entry) => entry.name.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const displayNextCursor = $derived(
    searchingFleet ? fleetSearchNextCursor : nextCursor,
  );
  const displayComplete = $derived(
    searchingFleet ? fleetSearchComplete : complete,
  );
  const displayLoading = $derived(
    loading || (searchingFleet && fleetSearchLoading),
  );

  const fleetFileNodes = $derived.by(() => {
    const distinct = new Map<string, (typeof app.catalog.nodes)[number]>();
    for (const node of app.catalog.nodes) {
      if (app.isMe(node.id) || (!app.isFleetMember(node.id) && !app.filesAllowed(node))) continue;
      const key = canonicalDeviceId(node.id);
      const prior = distinct.get(key);
      const score = Number(node.online) * 2 + Number(app.filesAllowed(node));
      const priorScore = prior
        ? Number(prior.online) * 2 + Number(app.filesAllowed(prior))
        : -1;
      if (!prior || score > priorScore) distinct.set(key, node);
    }
    return Array.from(distinct.values());
  });

  const grid = $derived(nativeFileGridMetrics(tileSize, platform));
  const detailWindowStart = $derived(Math.max(
    0,
    Math.floor(Math.max(0, detailsScrollTop - DETAIL_ROW_HEIGHT) / DETAIL_ROW_HEIGHT) - DETAIL_OVERSCAN,
  ));
  const detailWindowEnd = $derived(Math.min(
    visible.length,
    Math.ceil((detailsScrollTop + detailsViewportHeight) / DETAIL_ROW_HEIGHT) + DETAIL_OVERSCAN,
  ));
  const detailEntries = $derived(visible.slice(detailWindowStart, detailWindowEnd));
  const canvasEntries = $derived.by(() => {
    const buffer = Math.max(grid.tileWidth, grid.tileHeight) * 2;
    const left = -pan.x / zoom - buffer;
    const top = -pan.y / zoom - buffer;
    const right = left + canvasWidth / zoom + buffer * 2;
    const bottom = top + canvasHeight / zoom + buffer * 2;
    return visible.filter((entry) => {
      const position = itemPosition(entry);
      return position.x + grid.tileWidth >= left
        && position.x <= right
        && position.y + grid.tileHeight >= top
        && position.y <= bottom;
    });
  });
  const layoutIndex = $derived.by(() => new Map(
    [...layoutEntries]
      .sort((a, b) => Number(a.hidden) - Number(b.hidden))
      .map((entry, index) => [entry.id, index]),
  ));

  $effect(() => {
    const term = query.trim();
    const enabled = map === "files" && searchScope === "fleetfiles" && term.length > 0;
    const generation = ++fleetSearchGeneration;
    fleetSearchEntries = [];
    fleetSearchNextCursor = null;
    fleetSearchComplete = !enabled;
    fleetSearchLoading = enabled;
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      void fleetfilesLogicalSearch(term).then((page) => {
        if (generation !== fleetSearchGeneration || page.query !== query.trim()) return;
        fleetSearchEntries = page.entries.map(logicalWorkspaceEntry);
        fleetSearchNextCursor = page.nextCursor ?? null;
        fleetSearchComplete = !fleetSearchNextCursor;
      }).catch((error) => {
        if (generation === fleetSearchGeneration) {
          app.toast("warn", `Couldn't search Fleetfiles: ${String(error)}`);
        }
      }).finally(() => {
        if (generation === fleetSearchGeneration) fleetSearchLoading = false;
      });
    }, 180);
    return () => window.clearTimeout(timer);
  });

  $effect(() => {
    if ((app.filesSettings as { iconSizeModel?: number }).iconSizeModel !== 2) {
      app.updateFilesSettings({ thumbnailSize: 48, iconSizeModel: 2 });
    }
    showHidden = app.filesSettings.showHidden;
    view = app.filesSettings.defaultView;
    tileSize = app.filesSettings.thumbnailSize;
  });

  const selected = $derived(entries.find((entry) => entry.id === selectedId) ?? null);
  const localCopiesView = $derived(localCopiesSource !== null);
  // A normal Fleetfiles folder is still part of the logical namespace. Only
  // reveal device placement when the user explicitly enters Local copies.
  const devicesRevealed = $derived(devicesOpen || localCopiesView);
  const navigatorRootHasMore = $derived(navigatorRootSources.some((source) => !source.complete));
  const navigatorTreeItems = $derived.by(() => flattenNavigatorFolders(navigatorFolders));
  const navigatorTrail = $derived.by(() => {
    if (!localCopiesView || computerHome || !localCopiesSource) return [];
    const trail = nativeLocationTrail(
      currentRemoteDirectory?.path ?? path,
      currentRemoteDirectory ? "" : platform,
    );
    const rootIndex = trail.findIndex((crumb) => sameNativePath(crumb.path, localCopiesSource!.rootPath));
    return coalesceLatestBy(rootIndex < 0 ? [] : trail.slice(rootIndex + 1), (crumb) => crumb.path);
  });
  const scope = $derived(
    localCopiesView
      ? `local-copies:${canonicalDeviceId(localCopiesSource?.deviceId ?? app.localId)}:${directoryId || path}`
      : fleetHome
      ? "fleet:home"
      : computerHome
        ? "computer:" + canonicalDeviceId(currentComputer?.deviceId ?? app.localId)
        : `fleet-directory:${directoryId || path}`,
  );
  const framePrefix = $derived(map === "files" ? `frame:${map}:${scope}:` : `frame:${map}:`);
  const frames = $derived(
    framesInPaintOrder(
      records
        .filter((record) => !record.deleted && record.kind === "frame" && record.id.startsWith(framePrefix))
        .map((record) => record.value as CanvasFrame),
    ),
  );
  const itemPrefix = $derived(`item:${map}:${scope}:`);
  const layoutPreferenceId = $derived(`preference:layout-v2:${map}:${scope}`);
  const layoutVersioned = $derived(records.some((record) =>
    !record.deleted &&
    record.kind === "preference" &&
    record.id === layoutPreferenceId &&
    Number((record.value as { version?: number } | null)?.version) >= 2
  ));
  const legacyPlacementRecordIds = $derived.by(() => {
    if (layoutVersioned || map !== "files") return [];
    const matches = records.filter((record) =>
      !record.deleted &&
      record.kind === "item" &&
      record.id.startsWith(itemPrefix) &&
      isLegacyAutoRowPlacement(record.value as CanvasPlacement)
    );
    // Two exact points distinguish the obsolete generator from a user who
    // happened to place one icon at the old origin.
    return matches.length >= 2 ? matches.map((record) => record.id) : [];
  });
  const placements = $derived.by(() => {
    const out = new Map<string, CanvasPlacement>();
    const suppressed = new Set(legacyPlacementRecordIds);
    for (const record of records) {
      if (!record.deleted && record.kind === "item" && record.id.startsWith(itemPrefix) && !suppressed.has(record.id)) {
        out.set(record.id.slice(itemPrefix.length), record.value as CanvasPlacement);
      }
    }
    return out;
  });
  const placementStamps = $derived.by(() => {
    const out = new Map<string, CanvasRecord["stamp"]>();
    const suppressed = new Set(legacyPlacementRecordIds);
    for (const record of records) {
      if (!record.deleted && record.kind === "item" && record.id.startsWith(itemPrefix) && !suppressed.has(record.id)) {
        out.set(record.id.slice(itemPrefix.length), record.stamp);
      }
    }
    return out;
  });
  const displayPlacements = $derived.by(() => {
    const desired = layoutEntries.map((item) => placements.get(item.id) ?? { id: item.id, ...fallbackPosition(item) });
    const priorities = new Map(layoutEntries.map((item) => [item.id, {
      // Showing hidden files must fit them around the ordinary desktop, not
      // let .DS_Store or resource forks displace files people can see.
      tier: item.hidden ? 0 : 1,
      stamp: placementStamps.get(item.id),
    }]));
    const resolved = resolveDesktopTileCollisions(desired, grid, priorities);
    return new Map(resolved.map((placement) => [placement.id, placement]));
  });
  const filesystemPartners = $derived.by(() => app.sharePartners.flatMap((partner) => {
    const sharedByYou = partner.sharedByYou.flatMap(({ node, grant }) => {
      const object = sharedFilesystemObject(grant);
      return object ? [{ node, grant, object }] : [];
    });
    const sharedWithYou = partner.sharedWithYou.flatMap(({ node, grant }) => {
      const object = sharedFilesystemObject(grant);
      return object ? [{ node, grant, object }] : [];
    });
    return sharedByYou.length || sharedWithYou.length ? [{ partner, sharedByYou, sharedWithYou }] : [];
  }));

  function absorb(incoming: CanvasRecord[]) {
    records = mergeCanvasRecords(records, incoming).records;
  }


  function canonicalDeviceId(id: string): string {
    const dash = id.lastIndexOf("-");
    if (dash > 0) {
      const suffix = id.slice(dash + 1);
      if (suffix.length === 5 && /^[0-9a-zA-Z]+$/.test(suffix)) return id.slice(0, dash);
    }
    return id;
  }

  function stableTextId(value: string): string {
    let hash = 0x811c9dc5;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, "0");
  }

  function computerEntryId(deviceId: string): string {
    return "entry:" + canonicalDeviceId(deviceId) + ":computer-root";
  }

  function navigatorDirectoryEntryId(deviceId: string, nativePath: string): string {
    return `navigator:${canonicalDeviceId(deviceId)}:${stableTextId(nativePath)}`;
  }

  function navigatorDirectoryTarget(
    deviceId: string,
    deviceLabel: string,
    nativePath: string,
    label: string,
    id = navigatorDirectoryEntryId(deviceId, nativePath),
  ): WorkspaceEntry | null {
    if (!nativePath) return null;
    const nativeId = `navigator-path:${stableTextId(nativePath)}`;
    let binding: WorkspaceBinding;
    if (canonicalDeviceId(deviceId) === canonicalDeviceId(app.localId)) {
      binding = {
        kind: "local",
        deviceId: app.localId,
        deviceLabel: app.localNode?.label || "This device",
        nativeId,
      };
    } else {
      const session = remoteSession(deviceId);
      if (!session || session.closed) return null;
      binding = {
        kind: "remote",
        deviceId,
        deviceLabel,
        nativeId,
        routeId: session.routeId,
      };
    }
    return {
      id,
      name: label,
      path: nativePath,
      dir: true,
      size: 0,
      modified: null,
      hidden: false,
      symlink: false,
      virtualItem: true,
      shellIcon: null,
      binding,
    };
  }

  function localWorkspaceEntry(item: LocalFileEntry): WorkspaceEntry {
    const nativeId = item.id;
    return {
      ...item,
      id: `entry:${canonicalDeviceId(app.localId)}:${nativeId}`,
      binding: {
        kind: "local",
        deviceId: app.localId,
        deviceLabel: app.localNode?.label || "This device",
        nativeId,
      },
    };
  }

  function logicalPhysicalPath(logicalPath: string): string {
    const relative = logicalPath === "Desktop"
      ? ""
      : logicalPath.startsWith("Desktop/")
        ? logicalPath.slice("Desktop/".length)
        : logicalPath;
    const separator = fleetfilesRootPath.includes("\\") ? "\\" : "/";
    return relative
      ? fleetfilesRootPath.replace(/[\\/]+$/, "") + separator + relative.replaceAll("/", separator)
      : fleetfilesRootPath;
  }

  function logicalWorkspaceEntry(item: FleetfilesLogicalEntry): WorkspaceEntry {
    const nativeId = "fleetfiles-path:" + item.path;
    return {
      id: "entry:fleetfiles:" + stableTextId(item.path),
      name: item.name,
      path: web ? "fleet://logical/" + encodeURIComponent(item.path) : logicalPhysicalPath(item.path),
      dir: item.kind === "directory",
      size: item.size,
      modified: item.modified > 0 ? item.modified : null,
      hidden: item.name.startsWith("."),
      symlink: false,
      virtualItem: !item.materialized,
      shellIcon: null,
      objectId: "fleetfiles:" + stableTextId(item.path),
      namespaceVersion: item.version.counter,
      logicalPath: item.path,
      logicalMaterialized: item.materialized,
      namespaceIdentity: {
        sourceDevice: fleetfilesNamespace,
        nativeId: "path:" + item.path,
        nativePath: item.path,
      },
      binding: {
        kind: "local",
        deviceId: app.localId,
        deviceLabel: app.localNode?.label || "This device",
        nativeId,
      },
    };
  }

  function computerNodeEntry(
    deviceId: string,
    deviceLabel: string,
    remote: boolean,
    online = true,
  ): WorkspaceEntry {
    const canonical = canonicalDeviceId(deviceId);
    const nativeId = "computer-root";
    const binding: WorkspaceBinding = remote
      ? { kind: "remote", deviceId, deviceLabel, nativeId, routeId: "" }
      : { kind: "local", deviceId, deviceLabel, nativeId };
    return {
      id: computerEntryId(canonical),
      name: deviceLabel,
      path: "computer://" + encodeURIComponent(canonical),
      dir: true,
      size: 0,
      modified: null,
      hidden: false,
      symlink: false,
      virtualItem: true,
      computerNode: true,
      computerOnline: online,
      shellIcon: null,
      binding,
    };
  }

  function remoteChildPath(parent: string, name: string): string {
    const separator = parent.includes("\\") ? "\\" : "/";
    return parent.endsWith(separator) ? parent + name : parent + separator + name;
  }

  function remoteWorkspaceEntry(session: RemoteSession, parent: string, item: FileEntry): WorkspaceEntry {
    const nativePath = remoteChildPath(parent, item.name);
    const nativeId = item.native_id?.trim() || `path-fallback:${stableTextId(nativePath.toLocaleLowerCase())}`;
    return {
      id: `entry:${canonicalDeviceId(session.deviceId)}:${nativeId}`,
      name: item.name,
      path: nativePath,
      dir: item.dir,
      size: item.size,
      modified: item.modified ?? null,
      hidden: item.hidden ?? item.name.startsWith("."),
      symlink: item.symlink ?? false,
      virtualItem: false,
      shellIcon: null,
      binding: {
        kind: "remote",
        deviceId: session.deviceId,
        deviceLabel: session.deviceLabel,
        nativeId,
        routeId: session.routeId,
      },
    };
  }

  async function adoptWorkspaceEntries(
    parentId: string,
    candidates: WorkspaceEntry[],
    priorEntryId?: string,
  ): Promise<WorkspaceEntry[]> {
    if (candidates.length === 0) return candidates;
    const adopted = new Map<string, { entryId: string; objectId: string; version: number }>();
    const legacy = new Map<string, string>();
    try {
      for (let offset = 0; offset < candidates.length; offset += 256) {
        const page = candidates.slice(offset, offset + 256).map((item) => {
          if (parentId !== "fleet:home" || !fleetfilesNamespace || !fleetfilesRootPath) return item;
          const sourceRoot = item.binding.kind === "remote"
            ? fleetDesktopRoots.get(canonicalDeviceId(item.binding.deviceId)) ?? ""
            : fleetfilesRootPath;
          const logicalPath = fleetfilesLogicalPath(sourceRoot, item.path, platform);
          if (logicalPath === null || logicalPath === "") return item;
          return {
            ...item,
            namespaceIdentity: {
              sourceDevice: fleetfilesNamespace,
              nativeId: "path:" + logicalPath,
              nativePath: logicalPath,
            },
          };
        });
        const observations = (
          rows: WorkspaceEntry[],
          logical: boolean,
        ) => rows.map((item) => ({
          provisionalId: item.id,
          priorEntryId: page.length === 1 ? priorEntryId : undefined,
          sourceDevice: logical
            ? item.namespaceIdentity?.sourceDevice ?? canonicalDeviceId(item.binding.deviceId)
            : canonicalDeviceId(item.binding.deviceId),
          nativeId: logical
            ? item.namespaceIdentity?.nativeId ?? item.binding.nativeId
            : item.binding.nativeId,
          name: item.name,
          nativePath: logical
            ? item.namespaceIdentity?.nativePath ?? item.path
            : item.path,
          dir: item.dir,
          hidden: item.hidden,
          size: item.size,
          modified: item.modified ?? 0,
        }));
        const physical = page.filter((item) => item.namespaceIdentity);
        if (physical.length > 0) {
          const legacyRows = await filesNamespaceAdopt(parentId, observations(physical, false));
          for (const row of legacyRows) legacy.set(row.provisionalId, row.entryId);
        }
        const rows = await filesNamespaceAdopt(
          parentId,
          observations(page, true),
        );
        for (const row of rows) adopted.set(row.provisionalId, row);
      }
      const resolved = coalesceLatestBy(candidates.map((item) => {
        const identity = adopted.get(item.id);
        return identity ? {
          ...item,
          id: identity.entryId,
          objectId: identity.objectId,
          namespaceVersion: identity.version,
          legacyEntryId: legacy.get(item.id),
        } : item;
      }), (item) => item.id);
      const migrations = resolved.flatMap((item) =>
        item.legacyEntryId
          ? planFleetfilesPlacementMigration(records, "fleet:home", item.legacyEntryId, item.id)
          : []
      );
      for (let offset = 0; offset < migrations.length; offset += 128) {
        absorb(await filesCanvasApply(migrations.slice(offset, offset + 128)));
      }
      return resolved;
    } catch (error) {
      console.warn("Files namespace adoption unavailable:", error);
      return coalesceLatestBy(candidates, (item) => item.id);
    }
  }

  function clearWorkspaceSelection() {
    cancelPendingItemRename();
    editingItemId = null;
    context = null;
    selectedId = null;
    selectedIds = new Set();
    selectionAnchorId = null;
    preview = null;
  }

  function navigatorNode(entry: WorkspaceEntry): NavigatorFolderNode {
    return {
      id: entry.id,
      entry,
      expanded: false,
      loading: false,
      loaded: false,
      nextCursor: null,
      complete: false,
      children: [],
    };
  }

  function mergeNavigatorFolders(
    prior: NavigatorFolderNode[],
    candidates: WorkspaceEntry[],
  ): NavigatorFolderNode[] {
    const existing = new Map(prior.map((node) => [node.id, node]));
    for (const entry of candidates) {
      if (!entry.dir || entry.computerNode || (!showHidden && entry.hidden)) continue;
      const node = existing.get(entry.id);
      if (node) node.entry = entry;
      else existing.set(entry.id, navigatorNode(entry));
    }
    return Array.from(existing.values()).sort((left, right) =>
      displayName(left.entry).localeCompare(displayName(right.entry), undefined, {
        numeric: true,
        sensitivity: "base",
      })
    );
  }

  async function readRefreshedLogicalEntries(
    read: (cursor?: string) => Promise<{ entries: FleetfilesLogicalEntry[]; nextCursor?: string }>,
    loaded: number,
    isCurrent: () => boolean,
  ) {
    const fresh: WorkspaceEntry[] = [];
    let cursor: string | undefined;
    do {
      const page = await read(cursor);
      if (!isCurrent()) return null;
      fresh.push(...page.entries.map(logicalWorkspaceEntry));
      cursor = page.nextCursor;
    } while (cursor && fresh.length < loaded);
    return { fresh, cursor: cursor ?? null };
  }

  async function refreshLogicalListings(mounted: () => boolean) {
    const parent = logicalDirectory;
    const generation = navigationGeneration;
    const current = () => mounted() && generation === navigationGeneration;
    if (parent) {
      const previous = entries;
      const result = await readRefreshedLogicalEntries(
        (cursor) => fleetfilesLogicalList(parent, cursor), previous.length, current,
      );
      if (!result) return;
      const { fresh, cursor } = result;
      const ids = new Set(fresh.map((entry) => entry.id));
      const removed = new Set(previous.filter((entry) => !ids.has(entry.id)).map((entry) => entry.id));
      entries = fresh;
      nextCursor = cursor;
      complete = !cursor;
      if (selectedId && removed.has(selectedId)) clearWorkspaceSelection();
      else if (removed.size) {
        selectedIds = new Set([...selectedIds].filter((id) => !removed.has(id)));
        if (selectionAnchorId && removed.has(selectionAnchorId)) selectionAnchorId = selectedId;
      }
      if (fleetHome) {
        navigatorFolders = mergeNavigatorFolders(navigatorFolders.filter((node) => !removed.has(node.id)), fresh);
        upsertNavigatorRootSource({
          kind: "logical", deviceId: app.localId, deviceLabel: "Fleetfiles",
          path: parent, cursor, complete: !cursor,
        });
      } else {
        const node = findNavigatorNode((candidate) => candidate.entry.logicalPath === parent);
        if (node?.loaded) {
          node.children = mergeNavigatorFolders(node.children.filter((child) => !removed.has(child.id)), fresh);
          node.nextCursor = cursor;
          node.complete = !cursor;
        }
      }
    }
    if (searchingFleet && current()) {
      const term = query.trim();
      const searchGeneration = fleetSearchGeneration;
      const result = await readRefreshedLogicalEntries(
        (cursor) => fleetfilesLogicalSearch(term, cursor),
        fleetSearchEntries.length,
        () => current() && searchGeneration === fleetSearchGeneration && term === query.trim(),
      );
      if (!result) return;
      fleetSearchEntries = result.fresh;
      fleetSearchNextCursor = result.cursor;
      fleetSearchComplete = !result.cursor;
    }
  }

  function flattenNavigatorFolders(
    nodes: NavigatorFolderNode[],
    depth = 0,
  ): NavigatorTreeItem[] {
    const items: NavigatorTreeItem[] = [];
    for (const node of nodes) {
      items.push({ kind: "folder", node, depth });
      if (!node.expanded) continue;
      items.push(...flattenNavigatorFolders(node.children, depth + 1));
      if (node.loaded && !node.complete) items.push({ kind: "more", node, depth: depth + 1 });
    }
    return items;
  }

  async function toggleNavigatorFolder(node: NavigatorFolderNode) {
    node.expanded = !node.expanded;
    if (node.expanded && !node.loaded) await loadNavigatorFolderPage(node);
  }

  async function loadNavigatorFolderPage(node: NavigatorFolderNode) {
    if (node.loading || node.complete) return;
    node.loading = true;
    try {
      let candidates: WorkspaceEntry[];
      let nextCursor: string | null;
      let completePage: boolean;
      if (node.entry.logicalPath) {
        const listing = await fleetfilesLogicalList(
          node.entry.logicalPath,
          node.nextCursor ?? undefined,
        );
        candidates = listing.entries.map(logicalWorkspaceEntry);
        nextCursor = listing.nextCursor ?? null;
        completePage = !nextCursor;
      } else if (node.entry.binding.kind === "local") {
        const listing = await localFileList(node.entry.path, node.nextCursor ?? undefined);
        candidates = listing.entries.map(localWorkspaceEntry);
        nextCursor = listing.nextCursor ?? null;
        completePage = listing.complete;
      } else {
        const session = remoteSession(node.entry.binding.deviceId)
          ?? await ensureRemoteSession(node.entry.binding.deviceId, node.entry.binding.deviceLabel);
        const listing = await remoteList(session, node.entry.path, node.nextCursor);
        candidates = listing.entries.map((item) => remoteWorkspaceEntry(session, listing.path, item));
        nextCursor = listing.next_cursor ?? null;
        completePage = !nextCursor;
      }
      // Logical entries already have the same identity as the main listing.
      const adopted = node.entry.logicalPath ? candidates : await adoptWorkspaceEntries(node.id, candidates);
      node.children = mergeNavigatorFolders(node.children, adopted);
      node.nextCursor = nextCursor;
      node.complete = completePage;
      node.loaded = true;
    } catch (error) {
      app.toast("warn", `Couldn't expand ${displayName(node.entry)}: ${String(error)}`);
    } finally {
      node.loading = false;
    }
  }

  function navigatorRootSourceKey(source: NavigatorRootSource): string {
    return source.kind + ":" + canonicalDeviceId(source.deviceId);
  }

  function upsertNavigatorRootSource(source: NavigatorRootSource) {
    const key = navigatorRootSourceKey(source);
    const index = navigatorRootSources.findIndex((candidate) => navigatorRootSourceKey(candidate) === key);
    if (index < 0) navigatorRootSources = [...navigatorRootSources, source];
    else navigatorRootSources[index] = source;
  }

  async function loadNavigatorRootPage() {
    if (navigatorRootLoading) return;
    const pending = navigatorRootSources.filter((source) => !source.complete);
    if (pending.length === 0) return;
    navigatorRootLoading = true;
    try {
      for (const source of pending) {
        try {
          let candidates: WorkspaceEntry[];
          let nextCursor: string | null;
          let completePage: boolean;
          if (source.kind === "logical") {
            const listing = await fleetfilesLogicalList(source.path, source.cursor ?? undefined);
            candidates = listing.entries.map(logicalWorkspaceEntry);
            nextCursor = listing.nextCursor ?? null;
            completePage = !nextCursor;
          } else if (source.kind === "local") {
            const listing = await localFileList(source.path, source.cursor ?? undefined);
            candidates = listing.entries.map(localWorkspaceEntry);
            nextCursor = listing.nextCursor ?? null;
            completePage = listing.complete;
          } else {
            const session = remoteSession(source.deviceId)
              ?? await ensureRemoteSession(source.deviceId, source.deviceLabel);
            const listing = await remoteList(session, source.path, source.cursor);
            candidates = listing.entries.map((item) => remoteWorkspaceEntry(session, listing.path, item));
            nextCursor = listing.next_cursor ?? null;
            completePage = !nextCursor;
          }
          const adopted = source.kind === "logical" ? candidates : await adoptWorkspaceEntries("fleet:home", candidates);
          navigatorFolders = mergeNavigatorFolders(navigatorFolders, adopted);
          upsertNavigatorRootSource({ ...source, cursor: nextCursor, complete: completePage });
        } catch (error) {
          console.info(`Navigator could not page ${source.deviceLabel}:`, error);
          upsertNavigatorRootSource({ ...source, complete: true });
        }
      }
    } finally {
      navigatorRootLoading = false;
    }
  }

  async function openNavigatorFolder(node: NavigatorFolderNode) {
    localCopiesSource = null;
    if (node.entry.binding.kind === "remote") {
      logicalRemoteRootPath = fleetDesktopRoots.get(
        canonicalDeviceId(node.entry.binding.deviceId),
      ) ?? logicalRemoteRootPath;
    }
    await open(node.entry);
  }

  function navigatorFolderCurrent(node: NavigatorFolderNode): boolean {
    if (localCopiesView || fleetHome) return false;
    if (node.entry.logicalPath) return node.entry.logicalPath === logicalDirectory;
    if (node.entry.binding.kind === "remote") {
      return currentRemoteDirectory !== null
        && canonicalDeviceId(currentRemoteDirectory.deviceId) === canonicalDeviceId(node.entry.binding.deviceId)
        && sameNativePath(currentRemoteDirectory.path, node.entry.path);
    }
    return currentRemoteDirectory === null && sameNativePath(path, node.entry.path);
  }

  function findNavigatorNode(
    predicate: (node: NavigatorFolderNode) => boolean,
    nodes = navigatorFolders,
  ): NavigatorFolderNode | null {
    for (const node of nodes) {
      if (predicate(node)) return node;
      const child = findNavigatorNode(predicate, node.children);
      if (child) return child;
    }
    return null;
  }

  function receiveRemote(session: RemoteSession, event: FileEvent) {
    if (event.kind === "directory_changed") {
      session.directoryChanges.get(event.req)?.(event);
      return;
    }
    const pending = session.pending.get(event.req);
    if (!pending) return;
    if (!isWorkspaceFileReplyKind(event.kind)) return;
    window.clearTimeout(pending.timer);
    session.pending.delete(event.req);
    if (event.kind === "err") pending.reject(new Error(event.reason));
    else pending.resolve(event);
  }

  async function ensureRemoteSession(deviceId: string, deviceLabel: string): Promise<RemoteSession> {
    const key = canonicalDeviceId(deviceId);
    const existing = remoteSessions.get(key);
    if (existing) {
      const state = app.routeStates[existing.routeId]?.state;
      const terminal = state === "rejected" || state === "torn_down";
      if (!existing.closed && !terminal) {
        await existing.ready;
        if (existing.closed) throw new Error("Files workspace closed");
        return existing;
      }
      if (remoteSessions.get(key) === existing) remoteSessions.delete(key);
      existing.closed = true;
      existing.stop?.();
      existing.stop = null;
      for (const pending of existing.pending.values()) {
        window.clearTimeout(pending.timer);
        pending.reject(new Error("The remote Files connection ended"));
      }
      existing.pending.clear();
      existing.directoryChanges.clear();
      void disconnectRemoteRoute(existing);
    }
    const session: RemoteSession = {
      deviceId,
      deviceLabel,
      routeId: "",
      ready: Promise.resolve(),
      closed: false,
      disconnectStarted: false,
      nextReq: 1,
      stop: null,
      pending: new Map(),
      directoryChanges: new Map(),
    };
    remoteSessions.set(key, session);
    session.ready = (async () => {
      const routeId = await app.filesConnectConfirmed(deviceId);
      if (!routeId) throw new Error("Files transport is unavailable");
      session.routeId = routeId;
      if (session.closed) {
        await disconnectRemoteRoute(session);
        throw new Error("Files workspace closed");
      }
      await app.waitForRouteActive(routeId);
      if (session.closed) {
        await disconnectRemoteRoute(session);
        throw new Error("Files workspace closed");
      }
      session.stop = await watchFiles(routeId, (event) => receiveRemote(session, event));
    })();
    try {
      await session.ready;
      return session;
    } catch (error) {
      if (remoteSessions.get(key) === session) remoteSessions.delete(key);
      session.closed = true;
      session.stop?.();
      session.stop = null;
      void disconnectRemoteRoute(session);
      throw error;
    }
  }

  function disconnectRemoteRoute(session: RemoteSession): Promise<unknown> {
    if (!session.routeId || session.disconnectStarted) return Promise.resolve();
    session.disconnectStarted = true;
    return app.filesDisconnect(session.routeId);
  }

  function remoteSession(deviceId: string): RemoteSession | undefined {
    const session = remoteSessions.get(canonicalDeviceId(deviceId));
    if (!session || session.closed) return undefined;
    const state = app.routeStates[session.routeId]?.state;
    return state === "rejected" || state === "torn_down" ? undefined : session;
  }

  function remoteRequest(
    session: RemoteSession,
    event: Omit<FileEvent, "req">,
    requestId?: number,
    timeoutMs = 12_000,
  ): Promise<FileEvent> {
    const req = requestId ?? session.nextReq++;
    return new Promise<FileEvent>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        session.pending.delete(req);
        reject(new Error("The remote file operation timed out"));
      }, timeoutMs);
      session.pending.set(req, { resolve, reject, timer });
      void fileSend(session.routeId, { ...event, req } as FileEvent).catch((error) => {
        window.clearTimeout(timer);
        session.pending.delete(req);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  async function remoteList(
    session: RemoteSession,
    requestedPath: string,
    cursor: string | null = null,
  ) {
    const event = await remoteRequest(session, {
      kind: "list",
      path: requestedPath,
      cursor,
      limit: 256,
    } as Omit<FileEvent, "req">);
    if (event.kind !== "entries") throw new Error("The remote device returned an invalid listing");
    return event;
  }

  function remoteSubscriptionKey(
    session: RemoteSession,
    watchedPath: string,
    scope: RemoteDirectorySubscription["scope"],
  ): string {
    return scope + ":" + remotePathKey(canonicalDeviceId(session.deviceId), watchedPath);
  }

  function stopRemoteDirectorySubscription(subscription: RemoteDirectorySubscription) {
    if (subscription.stopped) return;
    subscription.stopped = true;
    if (subscription.refreshTimer !== null) window.clearTimeout(subscription.refreshTimer);
    if (subscription.leaseTimer !== null) window.clearTimeout(subscription.leaseTimer);
    subscription.refreshTimer = null;
    subscription.leaseTimer = null;
    subscription.session.directoryChanges.delete(subscription.watchReq);
    if (remoteDirectorySubscriptions.get(subscription.key) === subscription) {
      remoteDirectorySubscriptions.delete(subscription.key);
    }
    const req = subscription.session.nextReq++;
    void fileSend(subscription.session.routeId, {
      kind: "unwatch_directory",
      req,
      watch_req: subscription.watchReq,
    }).catch(() => {});
  }

  function stopRemoteDirectorySubscriptions() {
    for (const subscription of Array.from(remoteDirectorySubscriptions.values())) {
      stopRemoteDirectorySubscription(subscription);
    }
  }

  function mergeRemoteRefresh(
    prior: WorkspaceEntry[],
    additions: WorkspaceEntry[],
    matchesSource: (entry: WorkspaceEntry) => boolean,
    completeListing: boolean,
  ): WorkspaceEntry[] {
    if (completeListing) {
      const kept = prior.filter((entry) => !matchesSource(entry));
      return coalesceLatestBy([...kept, ...additions], (entry) => entry.id);
    }
    const updates = new Map(additions.map((entry) => [entry.id, entry]));
    const merged = prior.map((entry) => {
      if (!matchesSource(entry)) return entry;
      const update = updates.get(entry.id);
      if (!update) return entry;
      updates.delete(entry.id);
      return update;
    });
    return coalesceLatestBy([...merged, ...updates.values()], (entry) => entry.id);
  }

  async function refreshRemoteDirectory(subscription: RemoteDirectorySubscription) {
    if (subscription.stopped || subscription.generation !== navigationGeneration) return;
    const listing = await remoteList(subscription.session, subscription.path);
    if (subscription.stopped || subscription.generation !== navigationGeneration) return;
    const parentId = subscription.scope === "fleet-home" ? "fleet:home" : directoryId;
    const additions = await adoptWorkspaceEntries(
      parentId,
      listing.entries.map((item) => remoteWorkspaceEntry(subscription.session, listing.path, item)),
    );
    if (subscription.stopped || subscription.generation !== navigationGeneration) return;
    const sourceId = canonicalDeviceId(subscription.session.deviceId);
    const matchesSource = (entry: WorkspaceEntry) =>
      !entry.computerNode && canonicalDeviceId(entry.binding.deviceId) === sourceId;
    const listingComplete = !listing.next_cursor;

    if (subscription.scope === "fleet-home") {
      if (!fleetHome) return;
      entries = mergeRemoteRefresh(entries, additions, matchesSource, listingComplete);
      navigatorFolders = mergeNavigatorFolders(navigatorFolders, additions);
      if (listing.next_cursor) {
        fleetDesktopCursors.set(subscription.session.deviceId, {
          deviceId: subscription.session.deviceId,
          deviceLabel: subscription.session.deviceLabel,
          path: listing.path,
          cursor: listing.next_cursor,
        });
        if (!nextCursor) nextCursor = FLEET_DESKTOP_CURSOR;
        complete = false;
      } else {
        fleetDesktopCursors.delete(subscription.session.deviceId);
        if (nextCursor === FLEET_DESKTOP_CURSOR && fleetDesktopCursors.size === 0) {
          nextCursor = null;
          complete = true;
        }
      }
      return;
    }

    const current = currentRemoteDirectory;
    if (!current || remotePathKey(current.deviceId, current.path)
      !== remotePathKey(subscription.session.deviceId, subscription.path)) return;
    entries = mergeRemoteRefresh(entries, additions, matchesSource, listingComplete);
    nextCursor = listing.next_cursor ?? null;
    complete = listingComplete;
  }

  function scheduleRemoteDirectoryRefresh(subscription: RemoteDirectorySubscription) {
    if (subscription.stopped || subscription.refreshTimer !== null) return;
    subscription.refreshTimer = window.setTimeout(() => {
      subscription.refreshTimer = null;
      if (subscription.stopped || subscription.generation !== navigationGeneration) return;
      if (subscription.refreshing) {
        subscription.dirty = true;
        scheduleRemoteDirectoryRefresh(subscription);
        return;
      }
      subscription.dirty = false;
      subscription.refreshing = true;
      void refreshRemoteDirectory(subscription).catch((error) => {
        console.warn("Live fleet directory refresh failed:", error);
      }).finally(() => {
        subscription.refreshing = false;
        if (subscription.dirty) scheduleRemoteDirectoryRefresh(subscription);
      });
    }, 250);
  }

  function restartRemoteDirectorySubscription(subscription: RemoteDirectorySubscription) {
    if (subscription.stopped || subscription.generation !== navigationGeneration) return;
    const { session, path: watchedPath, generation, scope } = subscription;
    stopRemoteDirectorySubscription(subscription);
    void startRemoteDirectorySubscription(session, watchedPath, generation, scope);
  }

  function scheduleRemoteDirectoryLease(
    subscription: RemoteDirectorySubscription,
    delayMs: number,
  ) {
    if (subscription.leaseTimer !== null) window.clearTimeout(subscription.leaseTimer);
    subscription.leaseTimer = null;
    if (subscription.stopped || document.visibilityState !== "visible") return;
    subscription.leaseTimer = window.setTimeout(() => {
      subscription.leaseTimer = null;
      restartRemoteDirectorySubscription(subscription);
    }, Math.max(1_000, delayMs));
  }

  function remoteDirectoryVisibilityChanged() {
    for (const subscription of Array.from(remoteDirectorySubscriptions.values())) {
      if (document.visibilityState !== "visible") {
        if (subscription.leaseTimer !== null) window.clearTimeout(subscription.leaseTimer);
        subscription.leaseTimer = null;
        continue;
      }
      const remaining = subscription.expiresAt - Date.now();
      if (remaining <= 0) restartRemoteDirectorySubscription(subscription);
      else scheduleRemoteDirectoryLease(subscription, remaining * 0.8);
    }
  }

  async function startRemoteDirectorySubscription(
    session: RemoteSession,
    watchedPath: string,
    generation: number,
    scope: RemoteDirectorySubscription["scope"],
  ) {
    const key = remoteSubscriptionKey(session, watchedPath, scope);
    const existing = remoteDirectorySubscriptions.get(key);
    if (existing?.generation === generation && !existing.stopped) return;
    if (existing) stopRemoteDirectorySubscription(existing);
    const watchReq = session.nextReq++;
    const subscription: RemoteDirectorySubscription = {
      key, session, watchReq, path: watchedPath, scope, generation,
      lastSeq: 0, stopped: false, refreshing: false, dirty: false,
      refreshTimer: null, leaseTimer: null, expiresAt: 0,
    };
    remoteDirectorySubscriptions.set(key, subscription);
    session.directoryChanges.set(watchReq, (event) => {
      if (subscription.stopped || event.change_seq <= subscription.lastSeq) return;
      subscription.dirty ||= event.overflow
        || (subscription.lastSeq !== 0 && event.change_seq !== subscription.lastSeq + 1);
      subscription.lastSeq = event.change_seq;
      scheduleRemoteDirectoryRefresh(subscription);
    });
    try {
      const reply = await remoteRequest(session, {
        kind: "watch_directory",
        path: watchedPath,
      } as Omit<FileEvent, "req">, watchReq, 3_000);
      if (reply.kind !== "watching") throw new Error("The peer does not support directory watching");
      subscription.path = reply.path;
      subscription.expiresAt = Date.now() + reply.lease_ms;
      scheduleRemoteDirectoryLease(subscription, reply.lease_ms * 0.8);
    } catch (error) {
      stopRemoteDirectorySubscription(subscription);
      console.info("Live fleet directory watching unavailable; keeping the static listing:", error);
    }
  }

  function stopLocalDirectorySubscription() {
    const subscription = localDirectorySubscription;
    if (!subscription || subscription.stopped) return;
    subscription.stopped = true;
    if (subscription.refreshTimer !== null) window.clearTimeout(subscription.refreshTimer);
    subscription.refreshTimer = null;
    subscription.stop?.();
    subscription.stop = null;
    if (localDirectorySubscription === subscription) localDirectorySubscription = null;
  }

  function stopDirectorySubscriptions() {
    stopLocalDirectorySubscription();
    stopRemoteDirectorySubscriptions();
  }

  async function refreshLocalDirectory(subscription: LocalDirectorySubscription) {
    if (subscription.stopped || subscription.generation !== navigationGeneration) return;
    const listing = await localFileList(subscription.path);
    if (subscription.stopped || subscription.generation !== navigationGeneration) return;
    const parentId = subscription.scope === "fleet-home" ? "fleet:home" : listing.id;
    const additions = await adoptWorkspaceEntries(
      parentId,
      listing.entries.map(localWorkspaceEntry),
    );
    if (subscription.stopped || subscription.generation !== navigationGeneration) return;
    const sourceId = canonicalDeviceId(app.localId);
    const matchesSource = (entry: WorkspaceEntry) =>
      !entry.computerNode && canonicalDeviceId(entry.binding.deviceId) === sourceId;

    if (subscription.scope === "fleet-home") {
      if (!fleetHome) return;
      entries = mergeRemoteRefresh(entries, additions, matchesSource, listing.complete);
      navigatorFolders = mergeNavigatorFolders(navigatorFolders, additions);
      nextCursor = listing.nextCursor
        ?? (fleetDesktopCursors.size > 0 ? FLEET_DESKTOP_CURSOR : null);
      complete = listing.complete && !nextCursor;
      return;
    }
    if (fleetHome || currentRemoteDirectory || listing.path !== path) return;
    directoryId = listing.id;
    localRootPath = listing.path;
    entries = mergeRemoteRefresh(entries, additions, matchesSource, listing.complete);
    nextCursor = listing.nextCursor ?? null;
    complete = listing.complete;
  }

  function scheduleLocalDirectoryRefresh(subscription: LocalDirectorySubscription) {
    if (subscription.stopped || subscription.refreshTimer !== null) return;
    subscription.refreshTimer = window.setTimeout(() => {
      subscription.refreshTimer = null;
      if (subscription.stopped || subscription.generation !== navigationGeneration) return;
      if (subscription.refreshing) {
        subscription.dirty = true;
        scheduleLocalDirectoryRefresh(subscription);
        return;
      }
      subscription.dirty = false;
      subscription.refreshing = true;
      void refreshLocalDirectory(subscription).catch((error) => {
        console.warn("Live local directory refresh failed:", error);
      }).finally(() => {
        subscription.refreshing = false;
        if (subscription.dirty) scheduleLocalDirectoryRefresh(subscription);
      });
    }, 250);
  }

  async function startLocalDirectorySubscription(
    watchedPath: string,
    generation: number,
    scope: LocalDirectorySubscription["scope"],
  ) {
    stopLocalDirectorySubscription();
    const subscription: LocalDirectorySubscription = {
      path: watchedPath,
      scope,
      generation,
      lastSeq: 0,
      stopped: false,
      stop: null,
      refreshing: false,
      dirty: false,
      refreshTimer: null,
    };
    localDirectorySubscription = subscription;
    try {
      const stop = await watchLocalDirectory(watchedPath, (event) => {
        if (subscription.stopped || event.seq <= subscription.lastSeq) return;
        subscription.dirty ||= event.overflow
          || (subscription.lastSeq !== 0 && event.seq !== subscription.lastSeq + 1);
        subscription.lastSeq = event.seq;
        scheduleLocalDirectoryRefresh(subscription);
      });
      if (subscription.stopped || subscription.generation !== navigationGeneration
        || localDirectorySubscription !== subscription) {
        stop();
        return;
      }
      subscription.stop = stop;
    } catch (error) {
      if (localDirectorySubscription === subscription) localDirectorySubscription = null;
      subscription.stopped = true;
      console.info("Live local directory watching unavailable; keeping the static listing:", error);
    }
  }

  // Fleetfiles, clipboard and the file picker all import into the same disk.
  // The canvas remains mounted behind other tabs, so refresh it on commit.
  $effect(() => {
    const change = app.webDiskChange;
    if (change) untrack(() => {
      if (app.browserWorkspace && !logicalDirectory && !currentRemoteDirectory && path === change.dir) refreshWorkspace();
    });
  });
  // FilesTask keys this workspace by the signed fleet. Switching fleets also
  // cancels the old session and clears its navigation, previews and selection.
  const fleetHosts = $derived(app.webFleetPeers.filter(id => {
    const node = app.machineByAnyId(id);
    return node?.online && !app.isKvm(node);
  }));
  let fleetCheck = $state<{ at: number; responded: number } | null>();
  let downloads = $state(0);
  const web = untrack(() => app.browserWorkspace && app.webLedger && app.fleetNetworkId
    ? webFleetFiles(app.webLedger, app.localId, app.fleetNetworkId, () => fleetHosts,
      () => refreshLogicalView(), message => app.toast("warn",message),
      responded => fleetCheck = responded === null ? null : { at: Date.now(), responded })
    : null);
  const fleetfilesLogicalList = web?.list ?? nativeFleetfilesLogicalList;
  const fleetfilesLogicalSearch = web?.search ?? nativeFleetfilesLogicalSearch;
  const fleetfilesVersionHistory = web?.history ?? nativeFleetfilesVersionHistory;
  const inWebFleet = $derived(!!web && (!!logicalDirectory || searchingFleet));
  const onlineHosts = $derived([...fleetHosts].sort().join(","));
  let fleetBusy = $state(false);
  let removedPaths = $state.raw<string[] | null>(null);
  let removedFilter = $state("");

  function inspectRemoved(path: string) {
    if (!web) return;
    const entry = web.index.versions(path).find(e => e.kind === "file" && !e.tombstone);
    if (!entry) return;
    removedPaths = null;
    void showVersionHistory(logicalWorkspaceEntry({
      path, name:path.slice(path.lastIndexOf("/") + 1), kind:"file", size:entry.size,
      version:entry.version, modified:0, contentAvailable:false, materialized:false,
    }));
  }

  $effect(() => {
    if (web && onlineHosts && active) {
      const timer = setTimeout(() => void web.refresh(), 300);
      return () => clearTimeout(timer);
    }
    return undefined;
  });
  onMount(() => () => web?.close());

  async function downloadFleetItem(item: WorkspaceEntry, version?: FleetfilesVersionEntry) {
    if (!web || !item.logicalPath) return;
    const entry = version ? web.version(item.logicalPath, version.version) : web.index.get(item.logicalPath);
    if (!entry) throw new Error("This file has moved or been removed. Refresh Fleetfiles.");
    downloads++;
    const blob = await web.read(entry).finally(() => downloads--);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = displayName(item);
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function addToFleet(files: File[] | "directory") {
    if (!web || !logicalDirectory || fleetBusy) return;
    const parent = logicalDirectory;
    const folderName = files === "directory" ? prompt("New folder name")?.trim() : undefined;
    if (files === "directory" && !folderName) return;
    if (folderName?.includes("/")) return app.toast("warn","Enter a folder name without slashes.");
    const batch = files === "directory" ? [files] : files;
    if (!batch.length) return;
    const label = files === "directory" ? folderName : batch.length > 1 ? batch.length + " files" : files[0].name;
    if (!confirm("Add " + label + " to " + address + " for all devices in your fleet?")) return;
    fleetBusy = true;
    try {
      for (const file of batch) {
        const name = file === "directory" ? folderName : file.name;
        await web.publish(parent + "/" + name, file);
      }
      app.toast("ok", "Added " + label + " to Fleetfiles.");
    } catch (error) {
      app.toast("warn", "Couldn’t add to Fleetfiles. " + String(error));
    } finally { fleetBusy = false; }
  }

  let browserPicker = $state<HTMLInputElement>();
  async function importFiles(files: File[]) {
    if (!app.browserWorkspace || !files.length || currentRemoteDirectory || computerHome) return;
    if (web && logicalDirectory) return addToFleet(files);
    const destination = path;
    try {
      const result = await app.browserWorkspace.importFiles(destination, files);
      canUndoFileOperation = result.canUndo;
      canRedoFileOperation = result.canRedo;
    } catch (error) { app.toast("warn", "Could not store these files in this browser. " + String(error)); }
  }

  export async function openFleetHome() {
    if (web) await navigateFleetHome();
    else if (app.browserWorkspace) app.openSettings("fleet");
  }

  async function navigateFleetHome() {
    query = "";
    searchScope = "folder";
    if (app.browserWorkspace) {
      if (web) {
        fleetfilesNamespace = "fleetfiles:" + app.fleetNetworkId;
        await navigateLogicalDirectory("Desktop");
      } else await navigate("/");
      return;
    }
    if (task && !isTauri()) {
      // Browser preview has sample local listings only, no desktop node.
      await navigate("/Users/you/Fleetfiles/Desktop", false);
      if (path === "/Users/you/Fleetfiles/Desktop") {
        fleetHome = true;
        address = "Fleetfiles";
        rememberFleetHome();
      }
      return;
    }
    stopDirectorySubscriptions();
    const generation = ++navigationGeneration;
    loading = true;
    computerHome = false;
    currentComputer = null;
    localCopiesSource = null;
    currentRemoteDirectory = null;
    logicalRemoteRootPath = "";
    fleetDesktopCursors.clear();
    fleetDesktopRoots.clear();
    navigatorRootSources = [];
    clearWorkspaceSelection();
    try {
      const desktop = await fleetfilesLocalDesktop();
      const physicalDesktop = await localFileList(desktop.path);
      if (generation !== navigationGeneration) return;
      localRootPath = physicalDesktop.path;
      fleetfilesRootPath = physicalDesktop.path;
      fleetfilesNamespace = desktop.namespace
        || "fleetfiles:" + (app.fleetNetworkId || "local:" + canonicalDeviceId(app.localId));
      const listing = await fleetfilesLogicalList("Desktop");
      if (generation !== navigationGeneration) return;
      directoryId = "fleet:home";
      fleetHome = true;
      logicalDirectory = "Desktop";
      map = "files";
      path = "fleet://home";
      address = "Fleetfiles";
      platform = physicalDesktop.platform;
      const desktopEntries = listing.entries.map(logicalWorkspaceEntry);
      entries = desktopEntries;
      navigatorFolders = mergeNavigatorFolders([], desktopEntries);
      upsertNavigatorRootSource({
        kind: "logical",
        deviceId: app.localId,
        deviceLabel: "Fleetfiles",
        path: "Desktop",
        cursor: listing.nextCursor ?? null,
        complete: !listing.nextCursor,
      });
      nextCursor = listing.nextCursor ?? null;
      complete = !listing.nextCursor;
      rememberFleetHome();
      thumbnails = {};
      thumbnailOrder = [];
    } catch (error) {
      if (generation === navigationGeneration) app.toast("warn", `Couldn't open Fleet Home: ${String(error)}`);
    } finally {
      if (generation === navigationGeneration) loading = false;
    }
  }

  async function navigateLogicalDirectory(logicalPath: string, remember = true) {
    stopDirectorySubscriptions();
    const generation = ++navigationGeneration;
    loading = true;
    clearWorkspaceSelection();
    try {
      const listing = await fleetfilesLogicalList(logicalPath);
      if (generation !== navigationGeneration) return;
      if (web && logicalDirectory !== logicalPath) pan = { x:24, y:24 };
      logicalDirectory = logicalPath;
      fleetHome = logicalPath === "Desktop";
      computerHome = false;
      currentComputer = null;
      currentRemoteDirectory = null;
      localCopiesSource = null;
      directoryId = fleetHome ? "fleet:home" : "fleet:logical:" + stableTextId(logicalPath);
      map = "files";
      path = fleetHome
        ? "fleet://home"
        : "fleet://logical/" + encodeURIComponent(logicalPath);
      address = fleetHome
        ? "Fleetfiles"
        : "Fleetfiles / " + logicalPath.replace(/^Desktop\/?/, "");
      entries = listing.entries.map(logicalWorkspaceEntry);
      if (web && fleetHome) {
        navigatorFolders = mergeNavigatorFolders([], entries);
        upsertNavigatorRootSource({
          kind:"logical", deviceId:app.localId, deviceLabel:"Fleetfiles",
          path:"Desktop", cursor:listing.nextCursor ?? null, complete:!listing.nextCursor,
        });
      }
      nextCursor = listing.nextCursor ?? null;
      complete = !listing.nextCursor;
      const folder = revealFleetFolder(navigatorFolders, logicalPath);
      if (folder && !folder.loaded && !folder.loading) {
        // Reuse the actual page. Expanding the tree won't fetch it again.
        folder.children = mergeNavigatorFolders(folder.children, entries);
        folder.nextCursor = nextCursor;
        folder.complete = complete;
        folder.loaded = true;
      }
      thumbnails = {};
      thumbnailOrder = [];
      if (remember) {
        const kept = history.slice(0, historyIndex + 1);
        if (kept.at(-1) !== path) kept.push(path);
        history = kept;
        historyIndex = kept.length - 1;
      }
    } catch (error) {
      if (generation === navigationGeneration) {
        app.toast("warn", `Couldn't open that Fleetfiles folder: ${String(error)}`);
      }
    } finally {
      if (generation === navigationGeneration) loading = false;
    }
  }

  async function navigateComputer(
    deviceId = app.localId,
    deviceLabel = app.localNode?.label || nativeComputerName(),
    remember = true,
  ) {
    const canonical = canonicalDeviceId(deviceId);
    const local = canonical === canonicalDeviceId(app.localId);
    if (!local) {
      const node = app.catalog.nodes.find(
        (candidate) => canonicalDeviceId(candidate.id) === canonical,
      );
      if (!node) {
        app.toast("warn", deviceLabel + " is no longer in this fleet");
        return;
      }
      if (!app.filesAllowed(node)) {
        app.toast("warn", deviceLabel + " does not support fleet Files yet");
        return;
      }
      if (!node.online) {
        app.toast("warn", deviceLabel + " is offline right now");
        return;
      }
    }
    const previousSource = localCopiesSource;
    try {
      if (local) {
        const desktop = await fleetfilesLocalDesktop();
        localCopiesSource = { deviceId, deviceLabel, rootPath: desktop.path };
        currentComputer = { deviceId, deviceLabel };
        await navigate(desktop.path, remember);
        return;
      }
      const session = await ensureRemoteSession(deviceId, deviceLabel);
      localCopiesSource = {
        deviceId,
        deviceLabel,
        rootPath: "Fleetfiles/Desktop",
        routeId: session.routeId,
      };
      currentComputer = { deviceId, deviceLabel, routeId: session.routeId };
      await navigateRemotePath(session, "Fleetfiles/Desktop", "Fleetfiles");
      if (currentRemoteDirectory) {
        localCopiesSource = {
          deviceId,
          deviceLabel,
          rootPath: currentRemoteDirectory.path,
          routeId: session.routeId,
        };
      }
    } catch (error) {
      localCopiesSource = previousSource;
      app.toast("warn", "Couldn't open local Fleetfiles copies on that device: " + String(error));
    }
  }

  type WorkspaceWindowLocation =
    | { kind: "fleet-home" }
    | { kind: "computer"; deviceId: string; deviceLabel: string }
    | { kind: "local-directory"; path: string }
    | { kind: "remote-directory"; deviceId: string; deviceLabel: string; path: string; nativeId: string };

  function currentWorkspaceWindowLocation(includeSelection = true): WorkspaceWindowLocation {
    const item = includeSelection && selected?.dir ? selected : null;
    if (item?.computerNode) {
      return {
        kind: "computer",
        deviceId: item.binding.deviceId,
        deviceLabel: item.binding.deviceLabel,
      };
    }
    if (item?.binding.kind === "remote") {
      return {
        kind: "remote-directory",
        deviceId: item.binding.deviceId,
        deviceLabel: item.binding.deviceLabel,
        path: item.path,
        nativeId: item.binding.nativeId,
      };
    }
    if (item?.binding.kind === "local") return { kind: "local-directory", path: item.path };
    if (fleetHome) return { kind: "fleet-home" };
    if (computerHome && currentComputer) {
      return {
        kind: "computer",
        deviceId: currentComputer.deviceId,
        deviceLabel: currentComputer.deviceLabel,
      };
    }
    if (currentRemoteDirectory) {
      return {
        kind: "remote-directory",
        deviceId: currentRemoteDirectory.deviceId,
        deviceLabel: currentRemoteDirectory.deviceLabel,
        path: currentRemoteDirectory.path,
        nativeId: currentRemoteDirectory.nativeId,
      };
    }
    return { kind: "local-directory", path };
  }

  function openWorkspaceInNewWindow(includeSelection = true) {
    const location = currentWorkspaceWindowLocation(includeSelection);
    const item = includeSelection && selected?.dir ? selected : null;
    const title = item
      ? displayName(item)
      : fleetHome
        ? "Fleetfiles"
        : currentComputer?.deviceLabel || currentRemoteDirectory?.deviceLabel || address;
    void openFilesWorkspaceWindow("workspace:" + JSON.stringify(location), title)
      .catch((error) => app.toast("warn", "Couldn't open a new Files window: " + String(error)));
  }

  async function navigateInitialWorkspaceLocation(target: string) {
    if (!target.startsWith("workspace:")) {
      await navigateFleetHome();
      return;
    }
    let location: WorkspaceWindowLocation;
    try {
      location = JSON.parse(target.slice("workspace:".length)) as WorkspaceWindowLocation;
    } catch {
      throw new Error("that Files window location is malformed");
    }
    if (location.kind === "fleet-home") {
      await navigateFleetHome();
      return;
    }
    if (location.kind === "local-directory") {
      await navigate(location.path);
      return;
    }
    if (location.kind === "computer") {
      await navigateComputer(location.deviceId, location.deviceLabel);
      return;
    }
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const node = fleetFileNodes.find((candidate) =>
        canonicalDeviceId(candidate.id) === canonicalDeviceId(location.deviceId)
      );
      if (node?.online && app.filesAllowed(node)) {
        const session = await ensureRemoteSession(node.id, node.label);
        await navigateRemoteDirectory(session, location.path, node.label, location.nativeId);
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    }
    throw new Error(location.deviceLabel + " is not available in this fleet");
  }

  function closeRemoteSessions() {
    stopDirectorySubscriptions();
    for (const session of remoteSessions.values()) {
      session.closed = true;
      session.stop?.();
      session.stop = null;
      for (const pending of session.pending.values()) {
        window.clearTimeout(pending.timer);
        pending.reject(new Error("Files workspace closed"));
      }
      session.directoryChanges.clear();
      void disconnectRemoteRoute(session);
    }
    remoteSessions.clear();
  }

  onMount(() => {
    // Both placements use the same directory, selection, and transfer state.
    window.addEventListener("keydown", fileCommandKeydown);
    window.addEventListener("contextmenu", showWorkspaceContextMenu);
    let mounted = true;
    let stop = () => {};
    let stopBackendReady = () => {};
    let stopOperations = () => {};
    let stopSaved = () => {};
    let stopNativeFileDrag = () => {};
    let stopFleetfiles = () => {};
    let logicalRefreshTimer: number | null = null;
    let logicalRefreshPending = false;
    refreshLogicalView = () => {
      logicalRefreshPending = true;
      if (!mounted || logicalRefreshTimer !== null || logicalListingRefresh) return;
      logicalRefreshTimer = window.setTimeout(() => {
        logicalRefreshTimer = null;
        if (!mounted) return;
        if (loading || loadingPage || fleetSearchLoading) {
          refreshLogicalView();
          return;
        }
        logicalRefreshPending = false;
        logicalListingRefresh = refreshLogicalListings(() => mounted).catch((reason) => {
          if (mounted) console.warn("Could not refresh Fleetfiles:", reason);
        }).finally(() => {
          logicalListingRefresh = null;
          if (logicalRefreshPending) refreshLogicalView();
        });
      }, 100);
    };
    let canvasHydrated = false;
    let backendRefreshPending = false;
    let canvasEventRevision = 0;
    let canvasSnapshotRequest = 0;
    void onNativeFileDrag(handleNativeFileDrag).then((unlisten) => {
      if (!mounted) unlisten();
      else stopNativeFileDrag = unlisten;
    }).catch((error) => console.warn("Could not watch native file drags:", error));

    async function refreshCanvasAfterBackendReconnect() {
      const request = ++canvasSnapshotRequest;
      const eventRevision = canvasEventRevision;
      try {
        const saved = await filesCanvasSnapshot();
        if (!mounted || request !== canvasSnapshotRequest) return;
        // A full canvas event received while this request was in flight is at
        // least as current and must not be replaced by the earlier pull.
        if (eventRevision === canvasEventRevision) records = saved;
        backendRefreshPending = false;
      } catch (error) {
        if (mounted) console.warn("Could not resync Files canvas after backend reconnect:", error);
      }
    }
    document.addEventListener("visibilitychange", remoteDirectoryVisibilityChanged);
    try {
      placesOpen = localStorage.getItem("allmystuff.files.placesOpen") !== "false";
      devicesOpen = localStorage.getItem("allmystuff.files.devicesOpen") === "true";
      const savedPreview = localStorage.getItem("allmystuff.files.previewOpen");
      previewOpen = savedPreview === null ? !task : savedPreview === "true";
      placesWidth = Math.max(160, Math.min(420, Number(localStorage.getItem("allmystuff.files.placesWidth")) || 224));
      previewWidth = Math.max(220, Math.min(520, Number(localStorage.getItem("allmystuff.files.previewWidth")) || 288));
      wallpaperPath = localStorage.getItem("allmystuff.files.wallpaperPath") ?? "";
      if (wallpaperPath) void loadWallpaper(wallpaperPath, false).catch(() => {
        wallpaperPath = "";
        wallpaper = "";
      });
    } catch { /* private mode keeps these device-local for this session */ }
    void (async () => {
      try {
        const unlisten = await onFleetfilesChanged(refreshLogicalView);
        if (!mounted) {
          unlisten();
          return;
        }
        stopFleetfiles = unlisten;
      } catch (error) {
        console.warn("Could not watch Fleetfiles listings:", error);
      }
      // Subscribe before taking the launch snapshot. Otherwise a fleet patch
      // can be persisted after the pull but before the listener exists, leaving
      // this open window stale even though every machine has converged on disk.
      try {
        const unlisten = await onFilesCanvas((next) => {
          if (!mounted) return;
          canvasEventRevision += 1;
          records = canvasHydrated ? next : hydrateCanvasRecords(records, next);
        });
        if (!mounted) {
          unlisten();
          return;
        }
        stop = unlisten;
      } catch (error) {
        console.warn("Could not watch Files canvas:", error);
      }
      try {
        const unlisten = await onBackendReady(() => {
          if (!mounted) return;
          driveList.refresh();
          refreshLogicalView();
          backendRefreshPending = true;
          if (canvasHydrated) void refreshCanvasAfterBackendReconnect();
        });
        if (!mounted) {
          unlisten();
          return;
        }
        stopBackendReady = unlisten;
      } catch (error) {
        console.warn("Could not watch Files backend connection:", error);
      }
      if (!task) void localFileLocations().then((places) => {
        if (mounted) ownLocations = places;
      }).catch((error) => console.warn("Could not load native file locations:", error));
      const saved = await filesCanvasSnapshot();
      if (!mounted) return;
      records = hydrateCanvasRecords(saved, records);
      canvasHydrated = true;
      if (backendRefreshPending) await refreshCanvasAfterBackendReconnect();
      if (!mounted || navigationGeneration > 0) return;
      if (initialDirectory) await openMappedDrive(initialDirectory);
      else if (initialLocation) await navigateInitialWorkspaceLocation(initialLocation);
      else await navigateFleetHome();
    })().catch((error) => {
      if (!mounted) return;
      loading = false;
      app.toast("warn", `Couldn't start Files: ${String(error)}`);
    });
    void localFileOperationState().then((state) => {
      canUndoFileOperation = state.canUndo;
      canRedoFileOperation = state.canRedo;
    }).catch((error) => console.warn("Could not restore local file history:", error));
    if (!app.browserWorkspace) {
      void localFileTransferOperations()
        .then(({ operations }) => absorbTransferOperations(operations))
        .catch((error) => console.warn("Could not restore file operations:", error));
      void onFileOperations(absorbTransferOperations)
        .then((unlisten) => {
          if (!mounted) {
            unlisten();
            return;
          }
          stopOperations = unlisten;
        })
        .catch((error) => console.warn("Could not watch file operations:", error));
    }
    void onFileSaved((event) => {
      const key = `${event.route}:${event.req}`;
      const pending = pendingRemoteOpens.get(key);
      if (!pending) return;
      pendingRemoteOpens.delete(key);
      if (event.error || !event.path) {
        app.toast("warn", `Couldn't open ${pending.name}: ${event.error || "download failed"}`);
        return;
      }
      void localFileOpen(event.path).then(() => {
        app.toast("ok", `Opened ${pending.name} from ${pending.deviceLabel}`);
      }).catch((error) => {
        app.toast("warn", `Couldn't open ${pending.name}: ${String(error)}`);
      });
    }).then((unlisten) => {
      if (!mounted) {
        unlisten();
        return;
      }
      stopSaved = unlisten;
    });
    return () => {
      window.removeEventListener("keydown", fileCommandKeydown);
      window.removeEventListener("contextmenu", showWorkspaceContextMenu);
      mounted = false;
      workspaceClosed = true;
      finishConflict(null);
      document.removeEventListener("visibilitychange", remoteDirectoryVisibilityChanged);
      if (logicalRefreshTimer !== null) window.clearTimeout(logicalRefreshTimer);
      stopFleetfiles();
      cancelPendingItemRename();
      pendingRemoteOpens.clear();
      stopSaved();
      stopNativeFileDrag();
      clearNativeDropTarget();
      if (transferDialog && !["review", "failed"].includes(transferDialog.phase)) {
        void localFileTransferCancel(transferDialog.id);
      }
      stopOperations();
      closeRemoteSessions();
      stopBackendReady();
      stop();
    };
  });

  async function navigate(next: string, remember = true): Promise<string | undefined> {
    if (web) { query = ""; searchScope = "folder"; }
    stopDirectorySubscriptions();
    const generation = ++navigationGeneration;
    loading = true;
    clearWorkspaceSelection();
    try {
      const listing = await localFileList(next);
      if (generation !== navigationGeneration) return;
      directoryId = listing.id;
      map = "files";
      computerHome = false;
      currentComputer = null;
      currentRemoteDirectory = null;
      if (localCopiesSource && !sameOrDescendantNativePath(listing.path, localCopiesSource.rootPath)) {
        localCopiesSource = null;
      }
      if (web && logicalDirectory) pan = { x:24, y:24 };
      fleetHome = false;
      logicalDirectory = null;
      localRootPath = listing.path;
      if (remember && listing.path !== path) {
        const kept = history.slice(0, historyIndex + 1);
        if (kept.at(-1) !== listing.path) kept.push(listing.path);
        history = kept;
        historyIndex = kept.length - 1;
      }
      path = listing.path;
      address = listing.path;
      platform = listing.platform;
      entries = await adoptWorkspaceEntries(
        listing.id,
        listing.entries.map(localWorkspaceEntry),
      );
      nextCursor = listing.nextCursor ?? null;
      thumbnailOrder = [];
      complete = listing.complete;
      thumbnails = {};
      void startLocalDirectorySubscription(listing.path, generation, "directory");
      if (generation === navigationGeneration) return listing.path;
    } catch (error) {
      if (generation !== navigationGeneration) return;
      app.toast("warn", `Couldn't open that folder: ${String(error)}`);
    } finally {
      if (generation === navigationGeneration) loading = false;
    }
    return undefined;
  }


  async function navigateRemoteDirectory(
    session: RemoteSession,
    requestedPath: string,
    _label: string,
    nativeId: string,
  ) {
    stopDirectorySubscriptions();
    const generation = ++navigationGeneration;
    loading = true;
    clearWorkspaceSelection();
    try {
      const listing = await remoteList(session, requestedPath);
      if (generation !== navigationGeneration) return;
      fleetHome = false;
      logicalDirectory = null;
      localRootPath = "";
      remoteDirectoryIds.set(remotePathKey(session.deviceId, listing.path), nativeId);
      computerHome = false;
      currentComputer = null;
      currentRemoteDirectory = {
        deviceId: session.deviceId,
        deviceLabel: session.deviceLabel,
        routeId: session.routeId,
        path: listing.path,
        home: listing.home,
        nativeId,
      };
      directoryId = `remote:${session.deviceId}:${nativeId}`;
      map = "files";
      path = `fleet://directory/${encodeURIComponent(session.deviceId)}/${encodeURIComponent(nativeId)}`;
      address = listing.path;
      entries = await adoptWorkspaceEntries(
        directoryId,
        listing.entries.map((item) => remoteWorkspaceEntry(session, listing.path, item)),
      );
      nextCursor = listing.next_cursor ?? null;
      complete = !nextCursor;
      thumbnails = {};
      thumbnailOrder = [];
      history = ["fleet://home", path];
      historyIndex = 1;
      void startRemoteDirectorySubscription(session, listing.path, generation, "directory");
    } catch (error) {
      if (generation === navigationGeneration) app.toast("warn", `Couldn't open that fleet folder: ${String(error)}`);
    } finally {
      if (generation === navigationGeneration) loading = false;
    }
  }

  async function navigateRemoteItem(item: WorkspaceEntry) {
    if (item.binding.kind !== "remote") return;
    const session = remoteSession(item.binding.deviceId);
    if (!session) {
      app.toast("warn", "That device's Files connection is no longer active");
      return;
    }
    await navigateRemoteDirectory(session, item.path, displayName(item), item.binding.nativeId);
  }

  function remotePathKey(deviceId: string, nativePath: string): string {
    const windows = !nativePath.startsWith("/") && (
      /^[A-Za-z]:[\\/]/.test(nativePath) || nativePath.startsWith("\\\\")
    );
    const normalized = nativePath.replace(/[\\/]+$/, "").replaceAll("\\", "/");
    return deviceId + ":" + (windows ? normalized.toLocaleLowerCase("en-US") : normalized);
  }

  function remoteFallbackNativeId(nativePath: string): string {
    return "path-fallback:" + stableTextId(remotePathKey("", nativePath).slice(1));
  }

  async function navigateRemotePath(session: RemoteSession, requestedPath: string, label: string) {
    let nativeId = remoteDirectoryIds.get(remotePathKey(session.deviceId, requestedPath));
    if (!nativeId) {
      const event = await remoteRequest(session, {
        kind: "stat",
        path: requestedPath,
      } as Omit<FileEvent, "req">);
      if (event.kind !== "metadata" || !event.entry.dir) throw new Error("That location is not a folder");
      nativeId = event.entry.native_id?.trim() || remoteFallbackNativeId(requestedPath);
    }
    await navigateRemoteDirectory(session, requestedPath, label, nativeId);
  }

  async function navigateRemoteParent() {
    const current = currentRemoteDirectory;
    if (!current) return;
    const session = remoteSession(current.deviceId);
    if (!session) return;
    const lensRoot = localCopiesSource?.rootPath || logicalRemoteRootPath;
    if (lensRoot && sameNativePath(current.path, lensRoot)) {
      await navigateFleetHome();
      return;
    }
    const parent = parentPath(current.path);
    if (parent === current.path) {
      await navigateComputer(current.deviceId, current.deviceLabel);
      return;
    }
    const label = parent.split(/[\\/]/).filter(Boolean).at(-1) || "Home";
    await navigateRemotePath(session, parent, label);
  }

  async function loadMore() {
    const generation = navigationGeneration;
    if (logicalListingRefresh) await logicalListingRefresh;
    const cursor = nextCursor;
    if (!cursor || loadingPage || generation !== navigationGeneration) return;
    loadingPage = true;
    try {
      let additions: WorkspaceEntry[] = [];
      if (logicalDirectory) {
        const listing = await fleetfilesLogicalList(logicalDirectory, cursor);
        if (generation !== navigationGeneration) return;
        additions = listing.entries.map(logicalWorkspaceEntry);
        nextCursor = listing.nextCursor ?? null;
        complete = !nextCursor;
      } else if (currentRemoteDirectory) {
        const session = remoteSession(currentRemoteDirectory.deviceId);
        if (!session) throw new Error("That device's Files connection is no longer active");
        const listing = await remoteList(session, currentRemoteDirectory.path, cursor);
        if (generation !== navigationGeneration) return;
        additions = await adoptWorkspaceEntries(
          directoryId,
          listing.entries.map((item) => remoteWorkspaceEntry(session, listing.path, item)),
        );
        nextCursor = listing.next_cursor ?? null;
        complete = !nextCursor;
      } else if (fleetHome && cursor === FLEET_DESKTOP_CURSOR) {
        const source = fleetDesktopCursors.values().next().value;
        if (!source) {
          nextCursor = null;
          complete = true;
          return;
        }
        const session = remoteSession(source.deviceId);
        if (!session) {
          fleetDesktopCursors.delete(source.deviceId);
          nextCursor = fleetDesktopCursors.size > 0 ? FLEET_DESKTOP_CURSOR : null;
          complete = fleetDesktopCursors.size === 0;
          throw new Error(source.deviceLabel + "'s Desktop connection ended");
        }
        try {
          const listing = await remoteList(session, source.path, source.cursor);
          if (generation !== navigationGeneration || !fleetHome) return;
          additions = await adoptWorkspaceEntries(
            "fleet:home",
            listing.entries.map((item) => remoteWorkspaceEntry(session, listing.path, item)),
          );
          if (listing.next_cursor) {
            fleetDesktopCursors.set(source.deviceId, {
              ...source,
              path: listing.path,
              cursor: listing.next_cursor,
            });
          } else {
            fleetDesktopCursors.delete(source.deviceId);
          }
        } catch (error) {
          fleetDesktopCursors.delete(source.deviceId);
          throw error;
        } finally {
          nextCursor = fleetDesktopCursors.size > 0 ? FLEET_DESKTOP_CURSOR : null;
          complete = fleetDesktopCursors.size === 0;
        }
      } else {
        const sourcePath = fleetHome ? localRootPath : path;
        const listing = await localFileList(sourcePath, cursor);
        if (generation !== navigationGeneration || listing.path !== sourcePath) return;
        additions = await adoptWorkspaceEntries(
          fleetHome ? "fleet:home" : directoryId,
          listing.entries.map(localWorkspaceEntry),
        );
        nextCursor = listing.nextCursor
          ?? (fleetHome && fleetDesktopCursors.size > 0 ? FLEET_DESKTOP_CURSOR : null);
        complete = listing.complete && !nextCursor;
      }
      const known = new Set(entries.map((entry) => entry.id));
      entries = [...entries, ...additions.filter((entry) => !known.has(entry.id))];
    } catch (error) {
      if (generation === navigationGeneration) {
        app.toast("warn", `Couldn't read the next folder page: ${String(error)}`);
      }
    } finally {
      loadingPage = false;
    }
  }

  async function loadMoreFleetSearch() {
    const generation = fleetSearchGeneration;
    const term = query.trim();
    if (logicalListingRefresh) await logicalListingRefresh;
    const cursor = fleetSearchNextCursor;
    if (!searchingFleet || !cursor || loadingPage || generation !== fleetSearchGeneration || term !== query.trim()) return;
    loadingPage = true;
    try {
      const listing = await fleetfilesLogicalSearch(term, cursor);
      if (generation !== fleetSearchGeneration || term !== query.trim()) return;
      const additions = listing.entries.map(logicalWorkspaceEntry);
      const known = new Set(fleetSearchEntries.map((entry) => entry.id));
      fleetSearchEntries = [
        ...fleetSearchEntries,
        ...additions.filter((entry) => !known.has(entry.id)),
      ];
      fleetSearchNextCursor = listing.nextCursor ?? null;
      fleetSearchComplete = !fleetSearchNextCursor;
    } catch (error) {
      if (generation === fleetSearchGeneration) {
        app.toast("warn", `Couldn't read the next Fleetfiles search page: ${String(error)}`);
      }
    } finally {
      loadingPage = false;
    }
  }

  function navigateAddress(event: KeyboardEvent) {
    if (event.key !== "Enter") return;
    const next = address.trim();
    if (!next) return;
    if ((fleetHome && sameNativePath(next, localRootPath))
      || ["fleet home", "fleetfiles", "fleetfiles / desktop"].includes(next.toLocaleLowerCase())
      || next === "fleet://home") {
      void navigateFleetHome();
      return;
    }
    if (next.startsWith("computer://")) {
      navigateComputerTarget(next, true);
      return;
    }
    if (["this pc", "computer"].includes(next.toLocaleLowerCase())) {
      void navigateComputer();
      return;
    }
    if (web && next === "/") { void navigate("/"); return; }
    if (logicalDirectory) {
      if (next.startsWith("/") || /^[A-Za-z]:[\\/]/.test(next) || next.startsWith("\\\\")) {
        app.toast("warn", "Fleetfiles addresses are logical paths. Use Local copies for a physical device path.");
        return;
      }
      const cleaned = next
        .replace(/^fleetfiles\s*(?:[\\/]+\s*)?/i, "")
        .replaceAll("\\", "/")
        .replace(/^\/+|\/+$/g, "");
      const target = cleaned
        ? cleaned.startsWith("Desktop/") || cleaned === "Desktop"
          ? cleaned
          : web && /^fleetfiles\s*\//i.test(next) ? "Desktop/" + cleaned
          : logicalDirectory.replace(/\/+$/, "") + "/" + cleaned
        : "Desktop";
      void navigateLogicalDirectory(target);
      return;
    }
    if (!localCopiesView && !currentRemoteDirectory) {
      const base = fleetHome ? fleetfilesRootPath : path;
      const absolute = next.startsWith("/")
        || /^[A-Za-z]:[\\/]/.test(next)
        || next.startsWith("\\\\");
      const separator = base.includes("\\") ? "\\" : "/";
      const target = absolute
        ? next
        : base.replace(/[\\/]+$/, "") + separator + next.replace(/^[\\/]+/, "");
      // A local shortcut or a mounted volume is already in the native
      // browser. Keep the logical Fleetfiles and remote address rules above.
      const nativeTaskPath = task && !fleetHome && !computerHome && !currentRemoteDirectory
        && /^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(target) && !target.includes("\0");
      if (!nativeTaskPath && !sameOrDescendantNativePath(target, fleetfilesRootPath)) {
        app.toast("warn", "Fleetfiles paths stay inside Fleetfiles. Use Local copies to inspect a device directly.");
        return;
      }
      void navigate(target);
      return;
    }
    if (computerHome && currentComputer) {
      if (canonicalDeviceId(currentComputer.deviceId) === canonicalDeviceId(app.localId)) {
        void navigate(next);
        return;
      }
      const session = remoteSession(currentComputer.deviceId);
      if (!session) {
        app.toast("warn", "That device's Files connection is no longer active");
        return;
      }
      void navigateRemotePath(session, next, next.split(/[\\/]/).filter(Boolean).at(-1) || "Home")
        .catch((error) => app.toast("warn", "Couldn't open that fleet folder: " + String(error)));
      return;
    }
    if (currentRemoteDirectory) {
      const session = remoteSession(currentRemoteDirectory.deviceId);
      if (!session) return;
      void navigateRemotePath(session, next, next.split(/[\\/]/).filter(Boolean).at(-1) || "Home")
        .catch((error) => app.toast("warn", "Couldn't open that fleet folder: " + String(error)));
      return;
    }
    void navigate(next);
  }

  function togglePlaces() {
    if (task?.compact) {
      drawer = showPlaces ? null : "places";
      return;
    }
    placesOpen = !placesOpen;
    try { localStorage.setItem("allmystuff.files.placesOpen", String(placesOpen)); } catch {}
  }

  function toggleDevices() {
    devicesOpen = !devicesOpen;
    try { localStorage.setItem("allmystuff.files.devicesOpen", String(devicesOpen)); } catch {}
  }

  function togglePreview() {
    if (task?.compact) {
      drawer = showPreview ? null : "preview";
      return;
    }
    if (!previewOpen || !app.filesSettings.showPreview) {
      previewOpen = true;
      if (!app.filesSettings.showPreview) app.updateFilesSettings({ showPreview: true });
    } else {
      previewOpen = false;
    }
    try { localStorage.setItem("allmystuff.files.previewOpen", String(previewOpen)); } catch {}
  }

  function resizeSidebar(event: PointerEvent, side: "places" | "preview") {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = side === "places" ? placesWidth : previewWidth;
    const move = (next: PointerEvent) => {
      const delta = next.clientX - startX;
      if (side === "places") placesWidth = Math.max(160, Math.min(420, startWidth + delta));
      else previewWidth = Math.max(220, Math.min(520, startWidth - delta));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      try {
        localStorage.setItem(`allmystuff.files.${side}Width`, String(side === "places" ? placesWidth : previewWidth));
      } catch {}
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  async function chooseWallpaper() {
    try {
      const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
      const selected = await openDialog({
        multiple: false,
        directory: false,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] }],
      });
      if (typeof selected !== "string") return;
      await loadWallpaper(selected, true);
    } catch (error) {
      app.toast("warn", `Couldn't set the background: ${String(error)}`);
    }
  }

  async function loadWallpaper(nextPath: string, persist: boolean) {
    const result = await localFilePreview(nextPath);
    if (result.kind !== "image") throw new Error("choose a supported image under 4 MB");
    wallpaperPath = nextPath;
    wallpaper = `data:${result.mime};base64,${result.data}`;
    if (persist) localStorage.setItem("allmystuff.files.wallpaperPath", nextPath);
  }

  function clearWallpaper() {
    wallpaperPath = "";
    wallpaper = "";
    try { localStorage.removeItem("allmystuff.files.wallpaperPath"); } catch {}
  }

  function navigateComputerTarget(target: string, remember: boolean) {
    let deviceId: string;
    try {
      deviceId = decodeURIComponent(target.slice("computer://".length));
    } catch {
      app.toast("warn", "That computer address is malformed");
      return;
    }
    if (deviceId === canonicalDeviceId(app.localId)) {
      void navigateComputer(app.localId, app.localNode?.label || nativeComputerName(), remember);
      return;
    }
    const node = app.catalog.nodes.find((candidate) => canonicalDeviceId(candidate.id) === deviceId);
    if (node) void navigateComputer(node.id, node.label, remember);
    else app.toast("warn", "That fleet computer is no longer available");
  }

  function rememberFleetHome() {
    if (history[historyIndex]?.startsWith("fleet://directory/")) {
      // A remote session address cannot be replayed as a local path.
      history = ["fleet://home"];
      historyIndex = 0;
      return;
    }
    if (history[historyIndex] === "fleet://home") return;
    history = [...history.slice(0, historyIndex + 1), "fleet://home"];
    historyIndex = history.length - 1;
  }

  function browseHistory(delta: number) {
    const next = historyIndex + delta;
    if (next < 0 || next >= history.length) return;
    historyIndex = next;
    const target = history[next]!;
    if (target.startsWith("fleet://directory/")) return;
    if (target === "fleet://home") void navigateFleetHome();
    else if (target.startsWith("fleet://logical/")) {
      try {
        void navigateLogicalDirectory(decodeURIComponent(target.slice("fleet://logical/".length)), false);
      } catch {
        app.toast("warn", "That Fleetfiles history address is malformed");
      }
    }
    else if (target.startsWith("computer://")) navigateComputerTarget(target, false);
    else void navigate(target, false);
  }

  function goBack() {
    if (currentRemoteDirectory) {
      if (localCopiesView && sameNativePath(currentRemoteDirectory.path, localCopiesSource?.rootPath ?? "")) {
        void navigateFleetHome();
      } else {
        void navigateRemoteParent();
      }
      return;
    }
    browseHistory(-1);
  }

  function goUp() {
    if (fleetHome || (app.browserWorkspace && path === "/")) return;
    if (logicalDirectory) {
      const parent = logicalDirectory.split("/").slice(0, -1).join("/") || "Desktop";
      void navigateLogicalDirectory(parent);
      return;
    }
    if (localCopiesView) {
      if (currentRemoteDirectory) {
        if (sameNativePath(currentRemoteDirectory.path, localCopiesSource?.rootPath ?? "")) {
          void navigateFleetHome();
        } else {
          void navigateRemoteParent();
        }
      } else if (sameNativePath(path, localCopiesSource?.rootPath ?? "")) {
        void navigateFleetHome();
      } else {
        void navigate(parentPath(path));
      }
      return;
    }
    if (computerHome) {
      void navigateFleetHome();
    } else if (currentRemoteDirectory) {
      void navigateRemoteParent();
    } else {
      const parent = parentPath(path);
      if (parent === path && task) task.showDrives();
      else if (parent === path) void navigateComputer();
      else void navigate(parent);
    }
  }

  function refreshWorkspace() {
    driveList.refresh();
    task?.refreshPlaces();
    if (inWebFleet) void web?.refresh();
    if (logicalDirectory || searchingFleet) refreshLogicalView();
    if (logicalDirectory) return;
    if (fleetHome) {
      void navigateFleetHome();
      return;
    }
    if (computerHome && currentComputer) {
      void navigateComputer(currentComputer.deviceId, currentComputer.deviceLabel, false);
      return;
    }
    if (currentRemoteDirectory) {
      const session = remoteSession(currentRemoteDirectory.deviceId);
      if (session) {
        void navigateRemoteDirectory(session, currentRemoteDirectory.path, "Current folder", currentRemoteDirectory.nativeId);
      }
      return;
    }
    void navigate(path, false);
  }

  function parentPath(value: string): string {
    const sep = value.includes("\\") ? "\\" : "/";
    if (value === "/") return value;
    if (/^[A-Za-z]:\\?$/.test(value)) return `${value.slice(0, 2)}\\`;
    if (/^\\\\[^\\]+\\[^\\]+\\?$/.test(value)) return value;
    const trimmed = value.endsWith(sep) ? value.slice(0, -1) : value;
    const index = trimmed.lastIndexOf(sep);
    if (index < 0) return value;
    if (index === 0) return sep;
    const parent = trimmed.slice(0, index);
    return /^[A-Za-z]:$/.test(parent) ? parent + sep : parent;
  }

  function fallbackPosition(item: WorkspaceEntry) {
    const place = desktopColumnPosition(layoutIndex.get(item.id) ?? 0, tileSize,
      task ? canvasHeight - 24 : canvasHeight, platform, task ? 1 : 8);
    // The regular canvas starts with 24px of pan plus 24px of padding.
    // Center whole columns on a phone without touching saved placements.
    if (app.browserWorkspace && task?.compact) {
      const columns = Math.max(1, Math.floor(canvasWidth / grid.columnWidth));
      const width = (columns - 1) * grid.columnWidth + grid.tileWidth;
      place.x += Math.max(6, Math.round((canvasWidth - width) / 2)) - 48;
      place.y -= 32;
    }
    return { ...place, parentId: null };
  }

  function measureCanvas(node: HTMLElement) {
    const update = () => {
      if (!node.clientWidth || !node.clientHeight) return;
      canvasWidth = node.clientWidth;
      canvasHeight = node.clientHeight;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return { destroy() { observer.disconnect(); } };
  }

  function measureDetails(node: HTMLElement) {
    const update = () => { detailsViewportHeight = node.clientHeight; };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return { destroy() { observer.disconnect(); } };
  }

  function autoLoadMore(node: HTMLElement, token: string | null) {
    let currentToken = token;
    let requestedToken: string | null = null;
    let intersecting = false;
    const request = () => {
      if (!intersecting || !currentToken || loadingPage || requestedToken === currentToken) return;
      const requested = currentToken;
      requestedToken = requested;
      void (searchingFleet ? loadMoreFleetSearch() : loadMore()).finally(() => {
        window.setTimeout(() => {
          if (currentToken === requested) return;
          requestedToken = null;
          request();
        }, 0);
      });
    };
    const observer = new IntersectionObserver((records) => {
      intersecting = records.some((record) => record.isIntersecting);
      if (!intersecting) requestedToken = null;
      request();
    }, {
      root: node.closest(".details, .viewport"),
      rootMargin: "600px",
    });
    observer.observe(node);
    return {
      update(nextToken: string | null) {
        currentToken = nextToken;
        if (requestedToken !== nextToken) request();
      },
      destroy() {
        observer.disconnect();
      },
    };
  }

  function itemPosition(item: WorkspaceEntry) {
    return liveItemPositions[item.id] ?? displayPlacements.get(item.id) ?? { id: item.id, ...fallbackPosition(item) };
  }

  function frameGeometry(frame: CanvasFrame): FrameGeometry {
    return liveFrameGeometry[frame.id] ?? frame;
  }

  function requestPreview(item: WorkspaceEntry): Promise<LocalFilePreview> {
    if ((item.logicalPath && !item.logicalMaterialized) || !nativeEntryPath(item)) return Promise.resolve({ kind: "unsupported" });
    const existing = previewRequests.get(item.path);
    if (existing) return existing;
    const request = localFilePreview(item.path).finally(() => {
      if (previewRequests.get(item.path) === request) previewRequests.delete(item.path);
    });
    previewRequests.set(item.path, request);
    return request;
  }

  function thumbnailFor(item: WorkspaceEntry, result: LocalFilePreview): Promise<string> {
    const existing = thumbnailRequests.get(item.id);
    if (existing) return existing;
    if (result.kind !== "image") return Promise.resolve("");
    const request = new Promise<string>((resolve) => {
      const image = new Image();
      image.onload = () => {
        const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) return resolve("");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/webp", 0.78));
      };
      image.onerror = () => resolve("");
      image.src = `data:${result.mime};base64,${result.data}`;
    }).finally(() => thumbnailRequests.delete(item.id));
    thumbnailRequests.set(item.id, request);
    return request;
  }

  function retainThumbnail(id: string, data: string) {
    if (!data) return;
    thumbnailOrder = [...thumbnailOrder.filter((entry) => entry !== id), id];
    const next = { ...thumbnails, [id]: data };
    while (thumbnailOrder.length > 128) {
      const expired = thumbnailOrder.shift();
      if (expired) delete next[expired];
    }
    thumbnails = next;
  }

  function nativeIconFor(item: WorkspaceEntry): string | null {
    if (item.logicalPath && item.dir) return null;
    return item.shellIcon || nativeIcons[item.id] || null;
  }

  function pumpNativeIconQueue() {
    while (activeNativeIconRequests < MAX_NATIVE_ICON_REQUESTS) {
      const task = nativeIconQueue.shift();
      if (!task) return;
      activeNativeIconRequests += 1;
      void localFileIcon(task.path)
        .then(task.resolve, task.reject)
        .finally(() => {
          activeNativeIconRequests -= 1;
          pumpNativeIconQueue();
        });
    }
  }

  function requestNativeIcon(item: WorkspaceEntry): Promise<string | null> {
    if (!nativeEntryPath(item)) return Promise.resolve(null);
    const existing = nativeIconRequests.get(item.id);
    if (existing) return existing;
    const request = new Promise<string | null>((resolve, reject) => {
      nativeIconQueue.push({ path: item.path, resolve, reject });
      pumpNativeIconQueue();
    });
    const tracked = request.finally(() => {
      if (nativeIconRequests.get(item.id) === tracked) nativeIconRequests.delete(item.id);
    });
    nativeIconRequests.set(item.id, tracked);
    return tracked;
  }

  function retainNativeIcon(id: string, data: string | null) {
    if (!data) return;
    nativeIconOrder = [...nativeIconOrder.filter((entry) => entry !== id), id];
    const next = { ...nativeIcons, [id]: data };
    while (nativeIconOrder.length > 256) {
      const expired = nativeIconOrder.shift();
      if (expired) delete next[expired];
    }
    nativeIcons = next;
  }

  function loadNativeIcon(node: HTMLElement, initial: WorkspaceEntry) {
    // The virtualized details list and preview reuse DOM nodes across folders,
    // searches and scrolls. Rebind only when the native target changes.
    let observer: IntersectionObserver | undefined;
    let target: WorkspaceEntry | undefined;
    function clear() {
      observer?.disconnect();
      observer = undefined;
      target = undefined;
    }
    function update(item: WorkspaceEntry) {
      // A Fleetfiles folder has one appearance regardless of which device
      // holds it. Only native folders and local files need a shell lookup.
      if (platform !== "windows" || (item.logicalPath && item.dir) || !nativeEntryPath(item) || nativeIconFor(item)) {
        clear();
        return;
      }
      if (target?.id === item.id && target.path === item.path) return;
      clear();
      target = item;
      observer = new IntersectionObserver((events, source) => {
        if (source !== observer || !events.some(event => event.isIntersecting)) return;
        source.disconnect();
        void requestNativeIcon(item)
          .then(data => { if (source === observer) retainNativeIcon(item.id, data); })
          .catch(() => {});
      }, { rootMargin: "120px" });
      observer.observe(node);
    }
    update(initial);
    return { update, destroy: clear };
  }

  async function select(item: WorkspaceEntry, event?: MouseEvent | PointerEvent) {
    const additive = Boolean(event?.ctrlKey || event?.metaKey);
    const range = Boolean(event?.shiftKey && selectionAnchorId);
    let next = new Set(additive ? selectedIds : []);
    if (range) {
      const from = visible.findIndex((entry) => entry.id === selectionAnchorId);
      const to = visible.findIndex((entry) => entry.id === item.id);
      if (from >= 0 && to >= 0) {
        if (!additive) next = new Set();
        for (let index = Math.min(from, to); index <= Math.max(from, to); index += 1) {
          next.add(visible[index]!.id);
        }
      }
    } else if (additive) {
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      selectionAnchorId = item.id;
    } else {
      next = new Set([item.id]);
      selectionAnchorId = item.id;
    }
    selectedIds = next;
    selectedId = next.has(item.id) ? item.id : next.values().next().value ?? null;
    preview = null;
    const primary = entries.find((entry) => entry.id === selectedId);
    if (!primary || primary.dir) return;
    if (primary.binding.kind === "remote") {
      preview = { kind: "unsupported" };
      return;
    }
    try {
      const result = await requestPreview(primary);
      if (selectedId !== primary.id) return;
      preview = result;
      if (result.kind === "image") retainThumbnail(primary.id, await thumbnailFor(primary, result));
    } catch {
      if (selectedId === primary.id) preview = { kind: "unsupported" };
    }
  }

  let openingEntryIds = $state(new Set<string>());
  const openWithFeedback = createFileOpener<WorkspaceEntry>((id, busy) => {
    const next = new Set(openingEntryIds);
    if (busy) next.add(id); else next.delete(id);
    openingEntryIds = next;
  }, (item, error) => {
    if (item.logicalPath) clientLog(`Fleetfiles open failed: ${String(error)}`);
    app.toast("warn", `Couldn't open ${displayName(item)}: ${String(error)}`);
  });

  async function open(item: WorkspaceEntry) {
    await openWithFeedback(item, () => openEntry(item));
  }

  async function openWithApplication(item: WorkspaceEntry) {
    context = null;
    await openWithFeedback(item, async () => {
      const { open: choose } = await import("@tauri-apps/plugin-dialog");
      const application = await choose({
        title: "Choose an application",
        defaultPath: "/Applications",
        filters: [{ name: "Applications", extensions: ["app"] }],
      });
      if (typeof application === "string") await openEntry(item, application);
    });
  }

  async function openEntry(item: WorkspaceEntry, application?: string) {
    if (item.computerNode) {
      await navigateComputer(item.binding.deviceId, item.binding.deviceLabel);
      return;
    }
    if (item.logicalPath) {
      if (item.dir) {
        if (searchingFleet) {
          query = "";
          searchScope = "folder";
        }
        await navigateLogicalDirectory(item.logicalPath);
        return;
      }
      if (web) return downloadFleetItem(item);
      const path = await prepareFleetfile(item, fleetfilesMaterialize);
      await localFileOpen(path, false, application);
      return;
    }
    if (item.binding.kind === "remote") {
      if (!localCopiesView && fleetHome) {
        logicalRemoteRootPath = fleetDesktopRoots.get(canonicalDeviceId(item.binding.deviceId)) ?? "";
      }
      const session = remoteSession(item.binding.deviceId);
      if (!session) {
        app.toast("warn", "That device's Files connection is no longer active");
        return;
      }
      if (item.dir) {
        if (item.virtualItem) {
          await navigateRemotePath(session, item.path, displayName(item));
        } else {
          await navigateRemoteItem(item);
        }
        return;
      }
      try {
        await openRemoteFile(session, item);
      } catch (error) {
        app.toast("warn", `Couldn't open ${displayName(item)}: ${String(error)}`);
      }
      return;
    }
    if (item.dir) await navigate(item.path);
    else await localFileOpen(item.path, false, application);
  }

  async function openRemoteFile(session: RemoteSession, item: WorkspaceEntry) {
    const req = session.nextReq++;
    const key = `${session.routeId}:${req}`;
    try {
      const cached = await fileOpenCache(
        session.routeId,
        req,
        item.name,
        [
          canonicalDeviceId(item.binding.deviceId),
          item.binding.nativeId,
          item.path,
          item.size,
          item.modified ?? 0,
        ].join("\u001f"),
        item.size,
      );
      if (cached.cached) {
        await localFileOpen(cached.path);
        return;
      }
      pendingRemoteOpens.set(key, {
        name: displayName(item),
        deviceLabel: item.binding.deviceLabel,
      });
      await fileSend(session.routeId, { kind: "read", req, path: item.path });
      app.toast("ok", `Fetching ${displayName(item)} from ${item.binding.deviceLabel}…`);
    } catch (error) {
      pendingRemoteOpens.delete(key);
      await fileDownloadCancel(session.routeId, req).catch(() => false);
      throw error;
    }
  }

  async function showVersionHistory(item: WorkspaceEntry) {
    if (!item.logicalPath) return;
    context = null;
    versionHistoryTarget = item;
    versionHistoryEntries = [];
    versionHistoryLoading = true;
    try {
      let cursor: string | undefined;
      do {
        const page = await fleetfilesVersionHistory(item.logicalPath, cursor, 128);
        if (versionHistoryTarget?.id !== item.id) return;
        versionHistoryEntries = [...versionHistoryEntries, ...page.entries];
        cursor = page.nextCursor;
      } while (cursor && versionHistoryEntries.length < 1024);
    } catch (error) {
      app.toast("warn", "Couldn't load version history: " + String(error));
    } finally {
      if (versionHistoryTarget?.id === item.id) versionHistoryLoading = false;
    }
  }

  async function restoreHistoricalVersion(version: FleetfilesVersionEntry) {
    const target = versionHistoryTarget;
    if (!target?.logicalPath) return;
    try {
      if (web) {
        if (!confirm("Restore this version of " + displayName(target) + " for the whole fleet?")) return;
        await web.publish(target.logicalPath, web.version(target.logicalPath, version.version));
      } else await nativeFleetfilesRestoreVersion(target.logicalPath, version.version);
      versionHistoryTarget = null;
      app.toast("ok", "Restored " + displayName(target) + " as a new current version");
      window.setTimeout(() => {
        if (logicalDirectory) void navigateLogicalDirectory(logicalDirectory, false);
      }, 350);
    } catch (error) {
      app.toast("warn", "Could not restore that version: " + String(error));
    }
  }

  function icon(item: WorkspaceEntry): string {
    if (item.computerNode) return "\u{1F5A5}\u{FE0F}";
    if (item.logicalPath && item.dir) return "📁";
    if (item.virtualItem && item.dir) return "\u{1F4BD}";
    if (item.dir) return item.symlink ? "🗂️" : "📁";
    const ext = item.name.split(".").pop()?.toLowerCase();
    if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext ?? "")) return "🖼️";
    if (ext === "pdf") return "📕";
    if (["mp4", "mov", "mkv", "webm"].includes(ext ?? "")) return "🎬";
    if (["mp3", "wav", "flac", "m4a"].includes(ext ?? "")) return "🎵";
    if (["zip", "7z", "tar", "gz"].includes(ext ?? "")) return "🗜️";
    return "📄";
  }

  function nativeBrowserName(): string {
    return platform === "macos" ? "Finder" : platform === "windows" ? "File Explorer" : "Files";
  }

  function nativeComputerName(): string {
    return platform === "windows" ? "This PC" : platform === "macos" ? "Computer" : "Filesystem";
  }

  function sameNativePath(left: string, right: string): boolean {
    const windows = [left, right].some((value) =>
      !value.startsWith("/") && (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\"))
    );
    const normalize = (value: string) => {
      const stripped = value.replace(/[\\/]+$/, "").replaceAll("\\", "/");
      return windows ? stripped.toLocaleLowerCase("en-US") : stripped;
    };
    return normalize(left) === normalize(right);
  }

  function sameOrDescendantNativePath(candidate: string, root: string): boolean {
    if (!root) return false;
    const windows = [candidate, root].some((value) =>
      !value.startsWith("/") && (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith("\\\\"))
    );
    const normalize = (value: string) => {
      const normalized = value.replaceAll("\\", "/").replace(/\/+$/, "").replace(/\/+/g, "/");
      return windows ? normalized.toLocaleLowerCase("en-US") : normalized;
    };
    const normalizedCandidate = normalize(candidate);
    const normalizedRoot = normalize(root);
    return normalizedCandidate === normalizedRoot || normalizedCandidate.startsWith(normalizedRoot + "/");
  }

  function navigatorCrumbLabel(label: string, nativePath: string): string {
    if (currentRemoteDirectory && sameNativePath(nativePath, currentRemoteDirectory.home)) return "Home";
    if (!currentRemoteDirectory) {
      const place = locations.find((candidate) => sameNativePath(candidate.path, nativePath));
      if (place) return place.label;
    }
    return label;
  }

  function mappedDriveCurrent(drive: FilesMappedDrive): boolean {
    return drive.available && !fleetHome && !logicalDirectory && !currentRemoteDirectory && map === "files"
      && (sameOrDescendantNativePath(path, drive.path)
        || sameOrDescendantNativePath(path, resolvedDriveRoots[drive.path] ?? ""));
  }

  export async function openMappedDrive(mountPath: string) {
    query = "";
    searchScope = "folder";
    const resolved = await navigate(mountPath);
    if (resolved) resolvedDriveRoots[mountPath] = resolved;
  }

  function openNavigatorCrumb(nativePath: string, label: string) {
    if (!currentRemoteDirectory) {
      void navigate(nativePath);
      return;
    }
    const session = remoteSession(currentRemoteDirectory.deviceId);
    if (!session) return;
    void navigateRemotePath(session, nativePath, label)
      .catch((error) => app.toast("warn", "Couldn't open that fleet folder: " + String(error)));
  }

  function computerBranchActive(deviceId: string): boolean {
    return localCopiesSource !== null
      && canonicalDeviceId(localCopiesSource.deviceId) === canonicalDeviceId(deviceId);
  }


  function displayName(item: WorkspaceEntry): string {
    const name = item.logicalPath?.startsWith("Desktop/Attachments/")
      ? item.name.replace(/^[a-f0-9]{32}--/, "") : item.name;
    return nativeFileDisplayName(name, platform);
  }

  function windowsLinkExtension(item: WorkspaceEntry): ".lnk" | ".url" | null {
    return nativeWindowsLinkExtension(item.name, platform);
  }

  function isWindowsShellLink(item: WorkspaceEntry): boolean {
    return windowsLinkExtension(item) !== null;
  }

  function fileType(item: WorkspaceEntry): string {
    if (item.computerNode) return "Computer";
    if (item.virtualItem && !item.logicalPath && item.dir) return "Drive";
    if (item.dir) return "Folder";
    if (isWindowsShellLink(item)) return "Shortcut";
    const extension = item.name.includes(".") ? item.name.split(".").pop()?.toUpperCase() : "";
    return extension || "File";
  }

  // local operation commands
  function selectedFileItems(seed?: WorkspaceEntry): WorkspaceEntry[] {
    const ids = seed && !selectedIds.has(seed.id) ? new Set([seed.id]) : selectedIds;
    return visible.filter((entry) => ids.has(entry.id) && !entry.computerNode && !entry.virtualItem);
  }

  function sameClipboardPaths(left: string[], right: string[]): boolean {
    return left.length === right.length && left.every((path) =>
      right.some((candidate) => sameNativePath(path, candidate))
    );
  }

  function localOperationDestination(target?: WorkspaceEntry): string | null {
    if (inWebFleet || (web && target?.logicalPath)) return null;
    if (target) {
      return target.dir && target.binding.kind === "local" && !target.computerNode ? target.path : null;
    }
    if (currentRemoteDirectory || computerHome) return null;
    if (logicalDirectory) return fleetfilesRootPath ? logicalPhysicalPath(logicalDirectory) : null;
    return (fleetHome ? localRootPath : path) || null;
  }

  function finishConflict(action: LocalFileConflictChoice | null) {
    const resolve = resolveConflict;
    resolveConflict = null;
    conflictPrompt = null;
    resolve?.(action ? { action, repeat: repeatConflictChoice } : null);
  }

  function showConflictDialog(dialog: HTMLDialogElement) {
    dialog.showModal();
  }

  async function commitLocalFileOperation(paths: string[], destination: string, kind: "copy" | "move") {
    const resolutions = new Map<string, LocalFileConflictResolution>();
    while (!workspaceClosed) {
      const result = await localFileOperationApply(paths, destination, kind, [...resolutions.values()]);
      if (!("conflicts" in result)) return result;
      if (workspaceClosed) break;
      let repeat: LocalFileConflictChoice | null = null;
      for (const [index, file] of result.conflicts.entries()) {
        let choice: LocalFileConflictChoice | null = repeat && (repeat === "keepBoth" || file.replacementVersion) ? repeat : null;
        if (!choice) {
          const selection = await new Promise<{ action: LocalFileConflictChoice; repeat: boolean } | null>((resolve) => {
            resolveConflict = resolve;
            repeatConflictChoice = false;
            conflictPrompt = { file, remaining: result.conflicts.length - index - 1 };
          });
          if (!selection || workspaceClosed) return null;
          choice = selection.action;
          if (selection.repeat) repeat = choice;
        }
        const { source, target, replacementVersion } = file;
        resolutions.set(source, { source, target, replacementVersion, choice });
      }
    }
    return null;
  }

  async function applyLocalFileOperation(paths: string[], destination: string, kind: "copy" | "move"): Promise<boolean> {
    if (fileOperationBusy) return false;
    fileOperationBusy = true;
    try {
      const result = await commitLocalFileOperation(paths, destination, kind);
      if (!result) return false;
      canUndoFileOperation = result.canUndo;
      canRedoFileOperation = result.canRedo;
      if (kind === "move") clearWorkspaceSelection();
      refreshWorkspace();
      app.toast("ok", `${result.operation} ${result.affected} item${result.affected === 1 ? "" : "s"}`);
      return true;
    } catch (error) {
      app.toast("warn", String(error));
      return false;
    } finally {
      fileOperationBusy = false;
    }
  }

  function copyOrCutSelection(kind: "copy" | "move", seed?: WorkspaceEntry) {
    const items = selectedFileItems(seed);
    if (kind === "move" && items.some(attachmentFolder)) return app.toast("info", "Attachments stays on your Fleetfiles desktop.");
    if (!items.length) return;
    if (!items.every((item) => item.binding.kind === "local")) {
      app.toast("warn", "Copy and cut currently require files materialized on this computer");
      return;
    }
    const paths = items.map((item) => item.path);
    clipboardWrite = clipboardWrite.then(async () => {
      try {
        await localFileClipboardSet(paths);
        clipboardIntent = { paths, kind };
        context = null;
        workspaceContext = null;
        app.toast("ok", `${kind === "move" ? "Cut" : "Copied"} ${items.length} item${items.length === 1 ? "" : "s"} to the ${app.browserWorkspace ? "Files" : "system"} clipboard`);
      } catch (error) {
        app.toast("warn", "Couldn't update the clipboard: " + String(error));
      }
    });
  }

  async function pasteFiles(target?: WorkspaceEntry) {
    const destination = localOperationDestination(target);
    if (!destination) {
      app.toast("warn", "Paste needs a local Fleetfiles folder on this computer");
      return;
    }
    try {
      await clipboardWrite;
      const clipboard = await localFileClipboardGet();
      if (!clipboard.paths.length) throw new Error("the clipboard does not contain files or folders");
      const internalMove = clipboardIntent?.kind === "move"
        && sameClipboardPaths(clipboardIntent.paths, clipboard.paths);
      const kind = clipboard.prefersMove || internalMove ? "move" : "copy";
      const completed = await applyLocalFileOperation(clipboard.paths, destination, kind);
      if (completed && kind === "move") clipboardIntent = null;
    } catch (error) {
      app.toast("warn", "Couldn't paste: " + String(error));
    } finally {
      workspaceContext = null;
      context = null;
    }
  }

  async function undoFileOperation() {
    if (fileOperationBusy || !canUndoFileOperation) return;
    fileOperationBusy = true;
    try {
      const result = await localFileOperationUndo();
      canUndoFileOperation = result.canUndo;
      canRedoFileOperation = result.canRedo;
      refreshWorkspace();
      app.toast("ok", result.operation);
    } catch (error) {
      app.toast("warn", "Couldn't undo: " + String(error));
    } finally {
      fileOperationBusy = false;
      workspaceContext = null;
      context = null;
    }
  }

  async function redoFileOperation() {
    if (fileOperationBusy || !canRedoFileOperation) return;
    fileOperationBusy = true;
    try {
      const result = await localFileOperationRedo();
      canUndoFileOperation = result.canUndo;
      canRedoFileOperation = result.canRedo;
      refreshWorkspace();
      app.toast("ok", result.operation);
    } catch (error) {
      app.toast("warn", "Couldn't redo: " + String(error));
    } finally {
      fileOperationBusy = false;
      workspaceContext = null;
      context = null;
    }
  }

  function fileCommandKeydown(event: KeyboardEvent) {
    if (context?.removal) {
      if (event.key === "Escape") { event.preventDefault(); context = null; }
      return;
    }
    if (!active || event.defaultPrevented || event.isComposing || event.altKey || event.repeat ||
      map !== "files" || displayLoading || fileOperationBusy ||
      document.querySelector('dialog[open], [aria-modal="true"]')) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.closest("input, textarea, select") || target.isContentEditable)) return;
    if (event.key === "Escape") { context=null; activityOpen=false; return; }
    const command = event.ctrlKey || event.metaKey;
    if (task && !command && event.key === "/") {
      event.preventDefault();
      searchInput?.focus();
      return;
    }
    if (inWebFleet) return;
    const remove = !event.shiftKey && ((!command && event.key === "Delete") ||
      (event.metaKey && !event.ctrlKey && event.key === "Backspace"));
    if (remove) {
      const items = selectedFileItems();
      if (!items.length) return;
      event.preventDefault();
      requestRemoval(items);
      return;
    }
    if (!command) return;
    const key = event.key.toLowerCase();
    if (key === "c" && selectedIds.size) {
      event.preventDefault();
      cancelPendingItemRename();
      copyOrCutSelection("copy");
    } else if (key === "x" && selectedIds.size) {
      event.preventDefault();
      cancelPendingItemRename();
      copyOrCutSelection("move");
    } else if (key === "v") {
      event.preventDefault();
      void pasteFiles();
    } else if (key === "z" && event.shiftKey) {
      event.preventDefault();
      void redoFileOperation();
    } else if (key === "z") {
      event.preventDefault();
      void undoFileOperation();
    } else if (key === "y") {
      event.preventDefault();
      void redoFileOperation();
    }
  }

  function workspaceMenuPosition(x: number, y: number) {
    return {
      x: Math.max(8, Math.min(window.innerWidth - 224, x)),
      y: Math.max(8, Math.min(window.innerHeight - 332, y)),
    };
  }

  function showWorkspaceContextMenu(event: MouseEvent) {
    if (!active) return;
    if (consumeRightDragContextMenu(event)) return;
    const target = event.target;
    if (!(target instanceof Element) || !target.closest(".browser")) return;
    if (map !== "files") return;
    event.preventDefault();
    event.stopPropagation();
    context = null;
    workspaceContext = {
      ...workspaceMenuPosition(event.clientX, event.clientY),
      anchorX: event.clientX,
      anchorY: event.clientY,
    };
  }

  function showWorkspaceMenuFromToolbar(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    context = null;
    if (workspaceContext?.anchorX === null) {
      workspaceContext = null;
      return;
    }
    const button = event.currentTarget as HTMLElement;
    const rect = button.getBoundingClientRect();
    workspaceContext = {
      ...workspaceMenuPosition(rect.right - 208, rect.bottom + 4),
      anchorX: null,
      anchorY: null,
    };
  }

  const onFleetfiles = $derived(map === "files" && !!(logicalDirectory || searchingFleet));
  const deviceName = $derived(app.browserWorkspace ? "this browser" : app.localNode?.label || "this device");
  let sync = $state.raw<FleetfilesActivity | null>(null);
  const activity = $derived(fileActivity(transferOperations, sync));
  let syncError = $state("");
  let storageBusy = $state(false);
  let syncEpoch = $state(0);
  const storageSelection = $derived(context ? storagePaths(context.item) : []);
  function itemStatus(item: WorkspaceEntry): Availability | undefined {
    const path = item.logicalPath;
    if (!web || !path) return sync?.items[path || ""];
    const checking = !!onlineHosts && !fleetCheck;
    const listing = checking ? "checking" : onlineHosts && web.listed(path) ? "current" : "saved";
    if (item.dir) return { state: "folder", files: web.index.fileCount(path), known: 0, pinned: false, listing };
    const state = openingEntryIds.has(item.id) ? "downloading" : !onlineHosts ? "unavailable"
      : listing === "current" ? "online" : "unknown";
    return { state, listing, pinned: false };
  }

  function storagePaths(item: WorkspaceEntry) {
    if (!item.logicalPath) return [];
    if (!selectedIds.has(item.id) || selectedIds.size < 2) return [item.logicalPath];
    return visible.filter(e => e.logicalPath && selectedIds.has(e.id)).map(e => e.logicalPath!);
  }

  $effect(() => {
    if (!active) { activityOpen = false; return; }
    if (app.browserWorkspace || (!onFleetfiles && !(activityOpen && isTauri()))) return;
    const paths = onFleetfiles ? [...new Set([selected?.logicalPath, context?.item.logicalPath,
      ...(view === "details" ? detailEntries : visible).map(e => e.logicalPath)]
      .filter((p): p is string => !!p))] : [];
    const live = activityOpen || storageBusy || openingEntryIds.size > 0;
    void syncEpoch;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      let running = false;
      try {
        const data = await fleetfilesActivity(paths.slice(0, 512));
        if (cancelled || !data) return;
        for (let i=512;i<paths.length && !cancelled;i+=512) {
          Object.assign(data.items, (await fleetfilesActivity(paths.slice(i,i+512))).items);
        }
        if (cancelled) return;
        sync = data;
        syncError = "";
        running = data.active.length > 0;
      } catch (e) {
        if (!cancelled) syncError = String(e);
      }
      if (!cancelled && (live || running)) timer = setTimeout(refresh, 1100);
    }
    timer = setTimeout(refresh, 70);
    return () => {cancelled = true; clearTimeout(timer);};
  });

  async function storageAction(action: StorageAction, paths: string[]) {
    if (app.browserWorkspace || storageBusy) return;
    context = null;
    storageBusy = true;
    try {
      const result = await fleetfilesStorageAction(paths, action);
      if (result.failed?.length) {
        app.toast("warn", (result.completed ? result.completed + " completed. " : "") + result.failed[0]);
        activityOpen = true;
      }
      if (action === "retry") activityOpen = true;
    } catch (e) {
      app.toast("warn", String(e));
    } finally {
      storageBusy = false;
      syncEpoch++;
    }
  }

  function fitMenu(node: HTMLElement) {
    const rect = node.getBoundingClientRect();
    node.style.left = Math.max(6, rect.left - Math.max(0,rect.right - window.innerWidth + 8))+"px";
    node.style.top = Math.max(6, rect.top - Math.max(0,rect.bottom - window.innerHeight + 8))+"px";
    node.querySelector("button")?.focus({preventScroll:true});
  }

  function keyboardMenu(event: KeyboardEvent) {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return false;
    event.preventDefault();
    const node = event.currentTarget as HTMLElement;
    const box = node.getBoundingClientRect();
    node.dispatchEvent(new MouseEvent("contextmenu", {bubbles:true,cancelable:true,clientX:box.left+20,clientY:box.top+20}));
    return true;
  }

  async function nativeFileAction(item: WorkspaceEntry, action: "menu" | "reveal") {
    context = null;
    const run = (path: string) => action === "menu" ? localFileContextMenu(path) : localFileOpen(path, true);
    const path = nativeEntryPath(item);
    if (path) {
      try { await run(path); }
      catch (error) { app.toast("warn", `Couldn't show ${displayName(item)} in ${nativeBrowserName()}. ${String(error)}`); }
    } else {
      await openWithFeedback(item, async () => run(await prepareFleetfile(item, fleetfilesMaterialize)));
    }
  }

  function showContextMenu(event: MouseEvent, item: WorkspaceEntry) {
    if (consumeRightDragContextMenu(event)) return;
    event.preventDefault();
    event.stopPropagation();
    workspaceContext = null;
    if (selectedIds.has(item.id) && selectedIds.size > 1) {
      context = { x: event.clientX, y: event.clientY, item };
      return;
    }
    const menuPosition = { x: event.clientX, y: event.clientY };
    // The Shell menu below is bound to this one item. Keep the visible
    // selection honest instead of implying that an action targets a group.
    if (!selectedIds.has(item.id) || selectedIds.size > 1) void select(item);
    context = null;
    const shortcut = event.type === "contextmenu" && event.shiftKey;
    if (!app.browserWorkspace && (!item.logicalPath || shortcut) && nativeEntryPath(item) && platform === "windows") {
      void localFileContextMenu(item.path).catch((error) => {
        context = { ...menuPosition, item };
        app.toast("warn", `Windows couldn't build its menu; showing the safe fallback. ${String(error)}`);
      });
      return;
    }
    context = { ...menuPosition, item };
  }

  const INLINE_RENAME_SELECTOR = ".file-rename-input, .detail-rename-input, .frame-title-input";

  function consumeRightDragContextMenu(event: MouseEvent): boolean {
    if (suppressContextMenuUntil === 0 || performance.now() > suppressContextMenuUntil) return false;
    event.preventDefault();
    event.stopPropagation();
    context = null;
    workspaceContext = null;
    return true;
  }

  function acceptInlineRenames(event?: PointerEvent) {
    const target = event?.target;
    if (
      target instanceof Element &&
      target.closest(INLINE_RENAME_SELECTOR)
    ) return;

    const itemEditor = document.querySelector<HTMLInputElement>(".file-rename-input, .detail-rename-input");
    const item = entries.find((entry) => entry.id === editingItemId);
    if (itemEditor && item) {
      if (document.activeElement === itemEditor) itemEditor.blur();
      else void commitItemRename(item, itemEditor.value);
    } else if (editingItemId) {
      editingItemId = null;
    }

    const frameEditor = document.querySelector<HTMLInputElement>(".frame-title-input");
    const frame = frames.find((candidate) => candidate.id === editingFrameId);
    if (frameEditor && frame) {
      if (document.activeElement === frameEditor) frameEditor.blur();
      else commitFrameTitle(frame, frameEditor.value);
    } else if (editingFrameId) {
      editingFrameId = null;
    }
  }

  function dismissTransientMenus(event?: PointerEvent) {
    if (event) suppressContextMenuUntil = 0;
    acceptInlineRenames(event);
    const target = event?.target;
    if (!(target instanceof Element) || !target.closest(".context-menu, .workspace-menu-button")) {
      context = null;
      workspaceContext = null;
    }
    if (!(target instanceof Element) || !target.closest(".zoom-control")) zoomMenu = false;
    if (!(target instanceof Element) || !target.closest(".search-control")) searchScopeMenu = false;
  }

  function chooseSearchScope(scope: SearchScope) {
    searchScope = scope;
    searchScopeMenu = false;
  }

  function loadThumbnail(node: HTMLElement, item: WorkspaceEntry) {
    const ext = item.name.split(".").pop()?.toLowerCase() ?? "";
    if (item.binding.kind !== "local" || item.dir || item.size > 4 * 1024 * 1024 || !["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(ext)) {
      return {};
    }
    let cancelled = false;
    const observer = new IntersectionObserver((events) => {
      if (!events.some((event) => event.isIntersecting)) return;
      observer.disconnect();
      void requestPreview(item)
        .then((result) => thumbnailFor(item, result))
        .then((data) => { if (!cancelled) retainThumbnail(item.id, data); })
        .catch(() => {});
    }, { rootMargin: "120px" });
    observer.observe(node);
    return { destroy() { cancelled = true; observer.disconnect(); } };
  }

  function frameRecord(frame: CanvasFrame) {
    return { id: frame.id, kind: "frame" as const, value: frame };
  }

  function focusFrameTitle(node: HTMLInputElement) {
    requestAnimationFrame(() => { node.focus(); node.select(); });
  }

  function focusItemRename(node: HTMLInputElement, selectionEnd: number) {
    requestAnimationFrame(() => {
      node.focus();
      node.setSelectionRange(0, selectionEnd);
    });
  }

  function renameSelectionEnd(item: WorkspaceEntry): number {
    const label = displayName(item);
    if (item.dir || windowsLinkExtension(item)) return label.length;
    const extension = label.lastIndexOf(".");
    return extension > 0 ? extension : label.length;
  }

  function cancelPendingItemRename() {
    if (pendingItemRenameTimer !== null) window.clearTimeout(pendingItemRenameTimer);
    pendingItemRenameTimer = null;
  }

  function attachmentFolder(item: WorkspaceEntry) {
    const normalize = (path: string) => path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
    return item.dir && !!fleetfilesRootPath && item.binding.kind === "local" &&
      normalize(item.path) === normalize(fleetfilesRootPath) + "/attachments";
  }
  function beginItemRename(item: WorkspaceEntry) {
    if (item.virtualItem || attachmentFolder(item)) return;
    cancelPendingItemRename();
    context = null;
    if (!selectedIds.has(item.id) || selectedIds.size !== 1) void select(item);
    editingItemId = item.id;
  }

  function scheduleItemRename(item: WorkspaceEntry) {
    cancelPendingItemRename();
    // Keep double-click open and slow-click rename from racing each other.
    pendingItemRenameTimer = window.setTimeout(() => {
      pendingItemRenameTimer = null;
      if (selectedIds.size === 1 && selectedIds.has(item.id)) beginItemRename(item);
    }, 600);
  }

  function replaceRenamedEntry(previous: WorkspaceEntry, renamed: WorkspaceEntry) {
    const index = entries.findIndex((entry) => entry.id === previous.id);
    if (index < 0) return;
    entries = entries.map((entry, entryIndex) => entryIndex === index ? renamed : entry);
    if (previous.id === renamed.id) return;

    selectedIds = new Set(Array.from(selectedIds, (id) => id === previous.id ? renamed.id : id));
    if (selectedId === previous.id) selectedId = renamed.id;
    if (selectionAnchorId === previous.id) selectionAnchorId = renamed.id;
    if (thumbnails[previous.id]) {
      const nextThumbnails = { ...thumbnails, [renamed.id]: thumbnails[previous.id]! };
      delete nextThumbnails[previous.id];
      thumbnails = nextThumbnails;
      thumbnailOrder = thumbnailOrder.map((id) => id === previous.id ? renamed.id : id);
    }
    if (nativeIcons[previous.id]) {
      const nextIcons = { ...nativeIcons, [renamed.id]: nativeIcons[previous.id]! };
      delete nextIcons[previous.id];
      nativeIcons = nextIcons;
      nativeIconOrder = nativeIconOrder.map((id) => id === previous.id ? renamed.id : id);
    }
    if (liveItemPositions[previous.id]) {
      const nextLive = { ...liveItemPositions, [renamed.id]: { ...liveItemPositions[previous.id]!, id: renamed.id } };
      delete nextLive[previous.id];
      liveItemPositions = nextLive;
    }
    const placement = placements.get(previous.id);
    if (placement) {
      void save([
        { id: `${itemPrefix}${previous.id}`, kind: "item", value: null, deleted: true },
        { id: `${itemPrefix}${renamed.id}`, kind: "item", value: { ...placement, id: renamed.id } },
      ]);
    }
  }

  async function commitItemRename(item: WorkspaceEntry, value: string) {
    const requested = value.trim();
    editingItemId = null;
    if (!requested || requested === displayName(item)) return;
    const suffix = windowsLinkExtension(item);
    const name = suffix && !requested.toLowerCase().endsWith(suffix) ? `${requested}${suffix}` : requested;
    if (name === item.name) return;
    const operationDirectory = directoryId;
    try {
      let renamed: WorkspaceEntry;
      if (item.binding.kind === "remote") {
        const session = remoteSession(item.binding.deviceId);
        if (!session) throw new Error("That device's Files connection is no longer active");
        const destination = remoteChildPath(parentPath(item.path), name);
        await remoteRequest(session, { kind: "rename", from: item.path, to: destination } as Omit<FileEvent, "req">);
        renamed = { ...item, name, path: destination };
      } else {
        renamed = localWorkspaceEntry(await localFileRename(item.path, name));
      }
      renamed = (
        await adoptWorkspaceEntries(
          fleetHome ? "fleet:home" : operationDirectory,
          [renamed],
          item.id,
        )
      )[0] ?? renamed;
      if (operationDirectory === directoryId) replaceRenamedEntry(item, renamed);
    } catch (error) {
      app.toast("warn", String(error));
      if (operationDirectory === directoryId && entries.some((entry) => entry.id === item.id)) {
        editingItemId = item.id;
      }
    }
  }

  function commitFrameTitle(frame: CanvasFrame, value: string) {
    const title = value.trim();
    editingFrameId = null;
    if (!title || title === frame.title) return;
    frame.title = title;
    void save([frameRecord({ ...frame, title })]);
  }

  async function save(mutations: Array<{ id: string; kind: "frame" | "item" | "preference"; value: unknown; deleted?: boolean }>) {
    const queued = [...mutations];
    if (
      map === "files" &&
      !layoutVersioned &&
      queued.some((mutation) => mutation.kind === "item") &&
      !queued.some((mutation) => mutation.id === layoutPreferenceId)
    ) {
      queued.unshift({ id: layoutPreferenceId, kind: "preference", value: { version: 2, layout: "native-column" } });
    }
    const preferenceIndex = queued.findIndex((mutation) => mutation.id === layoutPreferenceId);
    if (preferenceIndex > 0) {
      queued.unshift(...queued.splice(preferenceIndex, 1));
    }
    try {
      // One pointer-up may move a large nested frame. Keep each IPC mutation
      // bounded while still sending nothing during pointer motion.
      for (let offset = 0; offset < queued.length; offset += 256) {
        absorb(await filesCanvasApply(queued.slice(offset, offset + 256)));
      }
    } catch (error) {
      app.toast("warn", `Canvas didn't sync: ${String(error)}`);
    }
  }

  $effect(() => {
    const migrationId = layoutPreferenceId;
    const stale = legacyPlacementRecordIds;
    if (stale.length < 2 || migratingLayouts.has(migrationId)) return;
    migratingLayouts.add(migrationId);
    void save([
      ...stale.map((id) => ({ id, kind: "item" as const, value: null, deleted: true })),
      { id: migrationId, kind: "preference" as const, value: { version: 2, layout: "native-column" } },
    ]).finally(() => migratingLayouts.delete(migrationId));
  });

function newTransferId(): string {
    return typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function updateTransferOperation(id: string, patch: Partial<TransferOperation>) {
    transferOperations = transferOperations.map((operation) =>
      operation.id === id ? { ...operation, ...patch } : operation
    ).slice(0, 50);
  }

  async function beginReviewedTransfer(dialog: TransferDialog) {
    if (!dialog.impact || dialog.impact.symlinks > 0 || dialog.impact.unreadable > 0) return;
    if (dialog.localCopy && fileOperationBusy) return;
    const operation: TransferOperation = {
      id: dialog.id,
      phase: dialog.localCopy ? "committing" : "staging",
      targetLabel: dialog.targetLabel,
      impact: dialog.impact,
      progressBytes: 0,
      error: "",
      startedAt: Date.now(),
      local: dialog.localCopy,
    };
    transferOperations = coalesceLatestBy(
      [operation, ...transferOperations],
      (candidate) => candidate.id,
    ).slice(0, 50);
    activityOpen = true;
    transferDialog = null;

    if (dialog.localCopy) {
      fileOperationBusy = true;
      try {
        const result = await commitLocalFileOperation(dialog.paths, dialog.destination, "copy");
        if (!result) {
          updateTransferOperation(dialog.id, { phase: "cancelled" });
          return;
        }
        canUndoFileOperation = result.canUndo;
        canRedoFileOperation = result.canRedo;
        updateTransferOperation(dialog.id, {
          phase: "complete",
          progressBytes: dialog.impact.bytes,
        });
        refreshWorkspace();
        app.toast(
          "ok",
          "Copied " + result.affected + " item" + (result.affected === 1 ? "" : "s") + " to " + dialog.targetLabel,
        );
      } catch (error) {
        updateTransferOperation(dialog.id, { phase: "failed", error: String(error) });
      } finally {
        fileOperationBusy = false;
      }
      return;
    }

    try {
      const result = await localFileTransferStart(
        dialog.id,
        dialog.routeId,
        dialog.paths,
        dialog.destination,
        dialog.targetLabel,
        dialog.impact,
      );
      updateTransferOperation(dialog.id, { phase: "complete" });
      app.toast(
        "ok",
        "Sent " + result.files + " file" + (result.files === 1 ? "" : "s") + " to " + dialog.targetLabel,
      );
    } catch (error) {
      const cancelled = String(error).toLowerCase().includes("cancelled")
        || transferOperations.find((item) => item.id === dialog.id)?.phase === "cancelling";
      updateTransferOperation(dialog.id, {
        phase: cancelled ? "cancelled" : "failed",
        error: cancelled ? "" : String(error),
      });
    }
  }
  function cancelTransferOperation(id: string) {
    const operation = transferOperations.find((item) => item.id === id);
    if (!operation || !operationCanCancel(operation.phase)) return;
    updateTransferOperation(id, { phase: "cancelling" });
    void localFileTransferCancel(id);
  }

  async function dismissTransferOperation(id: string) {
    if (transferOperations.find((operation) => operation.id === id)?.local) {
      transferOperations = transferOperations.filter((operation) => operation.id !== id);
      return;
    }
    try {
      if (await localFileOperationDismiss(id)) {
        transferOperations = transferOperations.filter((operation) => operation.id !== id);
      }
    } catch (error) {
      app.toast("warn", "Could not dismiss the operation: " + String(error));
    }
  }
  async function clearFinishedTransferOperations() {
    const ids = transferOperations
      .filter((operation) => ["complete", "failed", "cancelled"].includes(operation.phase))
      .map((operation) => operation.id);
    await Promise.all(ids.map((id) => dismissTransferOperation(id)));
  }

  async function prepareLocalTransfer(target: WorkspaceEntry, dragged: WorkspaceEntry[]) {
    if (web && (target.logicalPath || dragged.some(item => item.logicalPath))) {
      app.toast("info","Moving between Fleetfiles folders requires the desktop app.");
      return;
    }
    if (target.binding.kind === "local") {
      if (!dragged.every((entry) => entry.binding.kind === "local" && !entry.computerNode)) {
        app.toast("warn", "Move between devices requires a materialized local source");
        return;
      }
      const destination = target.computerNode ? fleetfilesRootPath : target.path;
      if (!destination) {
        app.toast("warn", "That local destination is not available yet");
        return;
      }
      await applyLocalFileOperation(dragged.map((entry) => entry.path), destination, "move");
      return;
    }
    if (transferDialog || target.binding.kind !== "remote" || target.computerOnline === false) return;
    if (!dragged.every((entry) => entry.binding.kind === "local" && !entry.computerNode)) {
      app.toast("warn", "Send currently starts from files stored on this computer");
      return;
    }
    const session = await ensureRemoteSession(target.binding.deviceId, target.binding.deviceLabel);
    await reviewTransfer({
      id: newTransferId(),
      phase: "scanning",
      paths: dragged.map((entry) => entry.path),
      routeId: session.routeId,
      destination: target.computerNode ? "~/Desktop" : target.path,
      targetLabel: target.computerNode
        ? target.binding.deviceLabel + " Desktop"
        : displayName(target) + " on " + target.binding.deviceLabel,
      impact: null,
      error: "",
      localCopy: false,
    });
  }

  async function reviewTransfer(dialog: TransferDialog) {
    transferDialog = dialog;
    try {
      dialog.impact = await localFileTransferScan(dialog.id, dialog.paths);
      if (transferDialog?.id !== dialog.id) return;
      dialog.phase = "review";
      transferDialog = dialog;
      if (
        !dialog.impact.requires_confirmation
        && dialog.impact.symlinks === 0
        && dialog.impact.unreadable === 0
      ) {
        await beginReviewedTransfer(dialog);
      }
    } catch (error) {
      if (transferDialog?.id !== dialog.id) return;
      if (dialog.phase === "cancelling" || String(error).toLowerCase().includes("cancelled")) {
        transferDialog = null;
        return;
      }
      dialog.phase = "failed";
      dialog.error = String(error);
      transferDialog = dialog;
    }
  }

  function clearNativeDropTarget() {
    nativeDragPaths = [];
    transferDropTargetId = null;
    nativeDropTargetLabel = null;
  }

  function nativeDropTargetAt(clientX: number, clientY: number): WorkspaceEntry | null {
    if (map !== "files") return null;
    const surface = document.elementFromPoint(clientX, clientY);
    if (task && !surface?.closest(".task-browser .browser, .task-browser .navigator-content")) return null;
    const explicit = transferTargetAt(clientX, clientY, new Set());
    if (explicit) return explicit;
    if (task && !surface?.closest(".task-browser .browser")) return null;
    if (currentRemoteDirectory) {
      return navigatorDirectoryTarget(
        currentRemoteDirectory.deviceId,
        currentRemoteDirectory.deviceLabel,
        currentRemoteDirectory.path,
        address || currentRemoteDirectory.path,
      );
    }
    if (computerHome) return null;
    const destination = localOperationDestination();
    if (!destination) return null;
    return navigatorDirectoryTarget(
      app.localId,
      app.localNode?.label || "This device",
      destination,
      fleetHome ? "Fleetfiles" : address || destination,
    );
  }

  function updateNativeDropTarget(clientX: number, clientY: number): WorkspaceEntry | null {
    const target = nativeDropTargetAt(clientX, clientY);
    transferDropTargetId = target?.id ?? null;
    nativeDropTargetLabel = target
      ? target.computerNode
        ? target.binding.deviceLabel + " Desktop"
        : displayName(target)
      : null;
    return target;
  }

  function handleNativeFileDrag(event: NativeFileDragEvent) {
    if (!active || event.type === "leave") {
      clearNativeDropTarget();
      return;
    }
    if (event.type === "enter") nativeDragPaths = event.paths;
    const target = updateNativeDropTarget(event.x, event.y);
    if (event.type !== "drop") return;
    const paths = event.paths.length > 0 ? event.paths : nativeDragPaths;
    clearNativeDropTarget();
    if (!target) {
      app.toast(
        "warn",
        computerHome
          ? "Drop onto a drive or device destination"
          : "Drop onto the Files canvas or a folder",
      );
      return;
    }
    void prepareNativeDrop(target, paths).catch((error) => app.toast("warn", String(error)));
  }

  async function prepareNativeDrop(target: WorkspaceEntry, paths: string[]) {
    if (paths.length === 0 || transferDialog) return;
    if (fileOperationBusy) {
      app.toast("warn", "Finish the current local file operation before starting another drop");
      return;
    }
    let routeId = "";
    let destination: string;
    let targetLabel: string;
    const localCopy = target.binding.kind === "local";
    if (localCopy) {
      destination = target.computerNode ? fleetfilesRootPath : target.path;
      if (!destination) throw new Error("That local destination is not available yet");
      targetLabel = target.computerNode ? "Fleetfiles" : displayName(target);
    } else {
      if (target.computerOnline === false) {
        throw new Error(target.binding.deviceLabel + " is offline");
      }
      const session = await ensureRemoteSession(target.binding.deviceId, target.binding.deviceLabel);
      routeId = session.routeId;
      destination = target.computerNode ? "~/Desktop" : target.path;
      targetLabel = target.computerNode
        ? target.binding.deviceLabel + " Desktop"
        : displayName(target) + " on " + target.binding.deviceLabel;
    }
    await reviewTransfer({
      id: newTransferId(),
      phase: "scanning",
      paths,
      routeId,
      destination,
      targetLabel,
      impact: null,
      error: "",
      localCopy,
    });
  }
  function cancelTransfer() {
    const dialog = transferDialog;
    if (!dialog) return;
    if (dialog.phase === "review" || dialog.phase === "failed") {
      transferDialog = null;
      return;
    }
    dialog.phase = "cancelling";
    transferDialog = dialog;
    void localFileTransferCancel(dialog.id);
  }

  function transferTargetAt(clientX: number, clientY: number, dragged: Set<string>): WorkspaceEntry | null {
    for (const element of document.elementsFromPoint(clientX, clientY)) {
      const tile = element.closest<HTMLElement>("[data-files-entry-id]");
      const id = tile?.dataset.filesEntryId;
      if (id && !dragged.has(id)) {
        const target = entries.find((entry) => entry.id === id);
        if (target?.dir && target.binding.kind === "local") return target;
        if (target?.dir && target.binding.kind === "remote" && target.computerOnline !== false) return target;
      }
      const navigator = element.closest<HTMLElement>("[data-files-navigator-path]");
      const navigatorPath = navigator?.dataset.filesNavigatorPath;
      const navigatorDeviceId = navigator?.dataset.filesNavigatorDeviceId;
      if (navigatorPath && navigatorDeviceId) {
        const target = navigatorDirectoryTarget(
          navigatorDeviceId,
          navigator.dataset.filesNavigatorDeviceLabel || "Device",
          navigatorPath,
          navigator.dataset.filesNavigatorLabel || navigatorPath,
        );
        if (target && !dragged.has(target.id)) return target;
      }
      const device = element.closest<HTMLElement>("[data-files-device-id]");
      const deviceId = device?.dataset.filesDeviceId;
      if (!deviceId) continue;
      if (canonicalDeviceId(deviceId) === canonicalDeviceId(app.localId) && fleetfilesRootPath) {
        return navigatorDirectoryTarget(
          app.localId,
          app.localNode?.label || "This device",
          fleetfilesRootPath,
          "Desktop",
          computerEntryId(app.localId),
        );
      }
      const node = fleetFileNodes.find((candidate) =>
        canonicalDeviceId(candidate.id) === canonicalDeviceId(deviceId)
      );
      if (node?.online && app.filesAllowed(node)) {
        return computerNodeEntry(node.id, node.label, true, true);
      }
    }
    return null;
  }
  function persistNewFrame(frame: CanvasFrame) {
    frame.parentId = containingFrame(frame, frames);
    const enclosed = frames.filter((candidate) => contains(frame, candidate));
    const enclosedIds = new Set(enclosed.map((candidate) => candidate.id));
    const capturedFrames = enclosed.filter(
      (candidate) => !candidate.parentId || !enclosedIds.has(candidate.parentId),
    );
    for (const candidate of capturedFrames) candidate.parentId = frame.id;
    const capturedItems = visible.flatMap((item) => {
      const placement = itemPosition(item);
      if (
        !contains(frame, { ...placement, width: grid.tileWidth, height: grid.tileHeight }) ||
        (placement.parentId && enclosedIds.has(placement.parentId))
      ) return [];
      const value = { ...placement, id: item.id, parentId: frame.id };
      return [{ id: `item:${map}:${scope}:${item.id}`, kind: "item" as const, value }];
    });
    editingFrameId = frame.id;
    void save([frameRecord(frame), ...capturedFrames.map(frameRecord), ...capturedItems]);
  }

  function createFrame() {
    if (map !== "files") return;
    const menu = workspaceContext;
    const point = menu?.anchorX != null && menu.anchorY != null
      ? { x: menu.anchorX, y: menu.anchorY }
      : null;
    workspaceContext = null;
    if (view !== "canvas") changeView("canvas");
    const surface = document.querySelector<HTMLElement>(".browser");
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const fromBackdrop = Boolean(point
      && point.x >= rect.left && point.x <= rect.right
      && point.y >= rect.top && point.y <= rect.bottom);
    const clientX = fromBackdrop && point ? point.x : rect.left + rect.width / 2;
    const clientY = fromBackdrop && point ? point.y : rect.top + rect.height / 2;
    const width = 240;
    const height = 160;
    const frame: CanvasFrame = {
      id: `${framePrefix}${crypto.randomUUID()}`,
      title: "New Frame",
      color: "violet",
      parentId: null,
      x: Math.round((clientX - rect.left - pan.x) / zoom - width / 2),
      y: Math.round((clientY - rect.top - pan.y) / zoom - height / 2),
      width,
      height,
    };
    persistNewFrame(frame);
  }

  function dragItem(event: PointerEvent, item: WorkspaceEntry) {
    if (event.button !== 0) return;
    event.stopPropagation();
    cancelPendingItemRename();
    const eventTarget = event.target;
    const titleClick = eventTarget instanceof Element && Boolean(eventTarget.closest(".file-label, .detail-label"));
    const preserveSelection = selectedIds.has(item.id) && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    const renameOnRelease = titleClick && preserveSelection && selectedIds.size === 1;
    if (!preserveSelection) void select(item, event);
    if (!selectedIds.has(item.id)) return;
    const dragged = entries.filter((entry) => selectedIds.has(entry.id));
    const draggedIds = new Set(dragged.map((entry) => entry.id));
    const starts = new Map(dragged.map((entry) => [entry.id, itemPosition(entry)]));
    const origin = { x: event.clientX, y: event.clientY };
    const pointerId = event.pointerId;
    const dragTarget = event.currentTarget as HTMLElement;
    dragTarget.setPointerCapture(pointerId);
    const previewGeneration = beginGeometryPreview();
    let moved = false;
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId || previewGeneration !== geometryPreviewGeneration) return;
      const clientDx = next.clientX - origin.x;
      const clientDy = next.clientY - origin.y;
      if (!moved && Math.hypot(clientDx, clientDy) < 4) return;
      moved = true;
      if (view === "canvas") {
        liveItemPositions = Object.fromEntries(dragged.map((entry) => {
          const start = starts.get(entry.id)!;
          const point = translateCanvasPoint(start, origin, { x: next.clientX, y: next.clientY }, zoom);
          return [entry.id, { ...start, ...point }];
        }));
      }
      const target = transferTargetAt(next.clientX, next.clientY, draggedIds);
      transferDropTargetId = target?.id ?? null;
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (previewGeneration !== geometryPreviewGeneration) return;
      if (!moved) {
        clearGeometryPreview(previewGeneration);
        if (web && item.logicalPath && event.pointerType === "touch" && task?.compact) {
          if (item.dir) void open(item);
          else drawer = "preview";
          return;
        }
        if (renameOnRelease) scheduleItemRename(item);
        else if (preserveSelection && dragged.length > 1) void select(item);
        return;
      }
      const transferTarget = transferTargetAt(next.clientX, next.clientY, draggedIds);
      transferDropTargetId = null;
      if (transferTarget) {
        clearGeometryPreview(previewGeneration);
        void prepareLocalTransfer(transferTarget, dragged).catch((error) => app.toast("warn", String(error)));
        return;
      }
      if (view === "details") {
        clearGeometryPreview(previewGeneration);
        return;
      }
      const mutations = dragged.map((entry) => {
        const start = starts.get(entry.id)!;
        const point = translateCanvasPoint(start, origin, { x: next.clientX, y: next.clientY }, zoom);
        const position = { id: entry.id, ...point, parentId: null as string | null };
        position.parentId = containingFrame({ ...position, width: grid.tileWidth, height: grid.tileHeight }, frames);
        return { id: `${itemPrefix}${entry.id}`, kind: "item" as const, value: position };
      });
      liveItemPositions = Object.fromEntries(mutations.map((mutation) => [mutation.value.id, mutation.value]));
      void save(mutations).finally(() => clearGeometryPreview(previewGeneration));
    };
    const cancel = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      transferDropTargetId = null;
      clearGeometryPreview(previewGeneration);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }

  function dragFrame(event: PointerEvent, frame: CanvasFrame) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const origin = { x: event.clientX, y: event.clientY };
    const children = descendantsOf(frame.id, frames);
    const movedFrames = frames.filter((candidate) => candidate.id === frame.id || children.has(candidate.id));
    const frameStarts = new Map(movedFrames.map((candidate) => [candidate.id, { x: candidate.x, y: candidate.y }]));
    const movedItems = Array.from(placements.entries()).filter(([, placement]) =>
      placement.parentId === frame.id || (placement.parentId ? children.has(placement.parentId) : false),
    );
    const itemStarts = new Map(movedItems.map(([id, placement]) => [id, { x: placement.x, y: placement.y }]));
    const canvasZoom = map === "files" ? zoom : 1;
    const pointerId = event.pointerId;
    const previewGeneration = beginGeometryPreview();
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId || previewGeneration !== geometryPreviewGeneration) return;
      liveFrameGeometry = Object.fromEntries(movedFrames.map((candidate) => {
        const start = frameStarts.get(candidate.id)!;
        const point = translateCanvasPoint(start, origin, { x: next.clientX, y: next.clientY }, canvasZoom);
        return [candidate.id, { ...candidate, ...point }];
      }));
      liveItemPositions = Object.fromEntries(movedItems.map(([id, placement]) => {
        const start = itemStarts.get(id)!;
        const point = translateCanvasPoint(start, origin, { x: next.clientX, y: next.clientY }, canvasZoom);
        return [id, { ...placement, ...point }];
      }));
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (previewGeneration !== geometryPreviewGeneration) return;
      const finalFrames = movedFrames.map((candidate) => {
        const start = frameStarts.get(candidate.id)!;
        const point = translateCanvasPoint(start, origin, { x: next.clientX, y: next.clientY }, canvasZoom);
        return { ...candidate, ...point };
      });
      const finalById = new Map(finalFrames.map((candidate) => [candidate.id, candidate]));
      const candidateFrames = frames.map((candidate) => finalById.get(candidate.id) ?? candidate);
      const finalFrame = finalById.get(frame.id)!;
      finalFrame.parentId = containingFrame(finalFrame, candidateFrames, children);
      const finalItems = movedItems.map(([id, placement]) => {
        const start = itemStarts.get(id)!;
        const point = translateCanvasPoint(start, origin, { x: next.clientX, y: next.clientY }, canvasZoom);
        return { ...placement, ...point };
      });
      liveFrameGeometry = Object.fromEntries(finalFrames.map((candidate) => [candidate.id, candidate]));
      liveItemPositions = Object.fromEntries(finalItems.map((placement) => [placement.id, placement]));
      const mutations = [
        ...finalFrames.map(frameRecord),
        ...finalItems.map((placement) => ({ id: `${itemPrefix}${placement.id}`, kind: "item" as const, value: placement })),
      ];
      void save(mutations).finally(() => clearGeometryPreview(previewGeneration));
    };
    const cancel = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      clearGeometryPreview(previewGeneration);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }

  function resizeFrame(event: PointerEvent, frame: CanvasFrame) {
    if (event.button !== 0) return;
    event.stopPropagation();
    const origin = { x: event.clientX, y: event.clientY };
    const start = frameGeometry(frame);
    const canvasZoom = map === "files" ? zoom : 1;
    const pointerId = event.pointerId;
    const previewGeneration = beginGeometryPreview();
    const geometry = (next: PointerEvent): FrameGeometry => ({
      ...start,
      width: Math.max(180, start.width + (next.clientX - origin.x) / canvasZoom),
      height: Math.max(120, start.height + (next.clientY - origin.y) / canvasZoom),
    });
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId || previewGeneration !== geometryPreviewGeneration) return;
      liveFrameGeometry = { ...liveFrameGeometry, [frame.id]: geometry(next) };
    };
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (previewGeneration !== geometryPreviewGeneration) return;
      const finalFrame = { ...frame, ...geometry(next) };
      const candidateFrames = frames.map((candidate) => candidate.id === frame.id ? finalFrame : candidate);
      finalFrame.parentId = containingFrame(finalFrame, candidateFrames, descendantsOf(frame.id, frames));
      liveFrameGeometry = { [frame.id]: finalFrame };
      void save([frameRecord(finalFrame)]).finally(() => clearGeometryPreview(previewGeneration));
    };
    const cancel = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      clearGeometryPreview(previewGeneration);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }

  function panCanvas(event: PointerEvent) {
    const target = event.target as Element;
    if (map !== "files" || target.closest(".file-tile, .frame-titlebar, .resize-handle, .zoom-control, .share-frame")) return;
    if (event.button === 2 || (app.browserWorkspace && event.pointerType === "touch")) {
      event.preventDefault();
      const start = { ...pan };
      const origin = { x: event.clientX, y: event.clientY };
      const pointerId = event.pointerId;
      let moved = false;
      const move = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        if (!moved && Math.hypot(next.clientX - origin.x, next.clientY - origin.y) < 3) return;
        moved = true;
        context = null;
        workspaceContext = null;
        suppressContextMenuUntil = Number.POSITIVE_INFINITY;
        pan = { x: start.x + next.clientX - origin.x, y: start.y + next.clientY - origin.y };
      };
      const finish = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        if (moved) suppressContextMenuUntil = performance.now() + 500;
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    const viewport = event.currentTarget as HTMLElement;
    const rect = viewport.getBoundingClientRect();
    const worldPoint = (clientX: number, clientY: number) => ({
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom,
    });
    const start = worldPoint(event.clientX, event.clientY);
    const additive = event.ctrlKey || event.metaKey;
    const base = new Set(additive ? selectedIds : []);
    if (!additive) {
      selectedIds = new Set();
      selectedId = null;
      preview = null;
    }
    let moved = false;
    const move = (next: PointerEvent) => {
      const point = worldPoint(next.clientX, next.clientY);
      if (!moved && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 3) return;
      moved = true;
      const box = {
        x: Math.min(start.x, point.x),
        y: Math.min(start.y, point.y),
        width: Math.abs(point.x - start.x),
        height: Math.abs(point.y - start.y),
      };
      marquee = box;
      const chosen = new Set(base);
      for (const item of visible) {
        const placement = itemPosition(item);
        if (rectsIntersect(box, { ...placement, width: grid.tileWidth, height: grid.tileHeight })) chosen.add(item.id);
      }
      selectedIds = chosen;
      selectedId = chosen.values().next().value ?? null;
      preview = null;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      marquee = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  function changeMap(next: FilesMap) {
    map = next;
  }

  function changeView(next: FilesView) {
    view = next;
    app.updateFilesSettings({ defaultView: next });
  }

  function toggleHidden() {
    showHidden = !showHidden;
    app.updateFilesSettings({ showHidden });
  }

  function applyZoom(value: number, cursor?: { x: number; y: number }) {
    const nextZoom = Math.max(0.45, Math.min(2, value));
    if (nextZoom === zoom) return;
    const anchor = cursor ?? {
      x: (viewportElement?.clientWidth ?? 0) / 2,
      y: (viewportElement?.clientHeight ?? 0) / 2,
    };
    const world = { x: (anchor.x - pan.x) / zoom, y: (anchor.y - pan.y) / zoom };
    pan = { x: anchor.x - world.x * nextZoom, y: anchor.y - world.y * nextZoom };
    zoom = nextZoom;
  }

  function zoomCanvas(event: WheelEvent) {
    event.preventDefault();
    const viewport = event.currentTarget as HTMLElement;
    viewportElement = viewport;
    const rect = viewport.getBoundingClientRect();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1;
    applyZoom(zoom * Math.exp(-event.deltaY * unit * 0.0015), {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
  }

  function chooseZoom(value: number) {
    applyZoom(value);
    zoomMenu = false;
  }

  function resetCanvasView() {
    zoom = 1;
    pan = { x: 24, y: 24 };
    zoomMenu = false;
  }

  async function createFolder() {
    if (inWebFleet) return addToFleet("directory");
    if (computerHome) return;
    const operationDirectory = directoryId;
    try {
      let created: WorkspaceEntry;
      if (currentRemoteDirectory) {
        const session = remoteSession(currentRemoteDirectory.deviceId);
        if (!session) throw new Error("That device's Files connection is no longer active");
        const taken = new Set(entries.map((entry) => entry.name.toLocaleLowerCase()));
        let name = "New Folder";
        for (let index = 2; taken.has(name.toLocaleLowerCase()); index += 1) name = `New Folder (${index})`;
        await remoteRequest(session, {
          kind: "mkdir",
          path: remoteChildPath(currentRemoteDirectory.path, name),
        } as Omit<FileEvent, "req">);
        const listing = await remoteList(session, currentRemoteDirectory.path);
        const refreshed = await adoptWorkspaceEntries(
          directoryId,
          listing.entries.map((item) => remoteWorkspaceEntry(session, listing.path, item)),
        );
        const found = refreshed.find((item) => item.name === name);
        if (!found) throw new Error("The folder was created but could not be observed");
        entries = refreshed;
        created = found;
      } else {
        const nativeParent = localOperationDestination();
        if (!nativeParent) throw new Error("This folder is not available yet.");
        const candidate = localWorkspaceEntry(
          await localFileMkdir(nativeParent, "New Folder", true),
        );
        created = (
          await adoptWorkspaceEntries(fleetHome ? "fleet:home" : directoryId, [candidate])
        )[0] ?? candidate;
        entries = entries.some((entry) => entry.id === created.id)
          ? entries.map((entry) => entry.id === created.id ? created : entry)
          : [...entries, created];
      }
      if (operationDirectory !== directoryId) return;
      query = "";
      void select(created);
      editingItemId = created.id;
    } catch (error) {
      app.toast("warn", String(error));
    }
  }

  function requestRemoval(items: WorkspaceEntry[], menu?: Element | null) {
    if (app.browserWorkspace && items.some(item => item.logicalPath)) return;
    if (items.some(attachmentFolder)) return app.toast("info", "Attachments stays on your Fleetfiles desktop. You can remove individual files.");
    const first = items[0];
    if (!first || fileOperationBusy || context?.removal) return;
    const plan = planRemoval(items);
    if (!plan) {
      app.toast("warn", "Select files from one location to delete them");
      return;
    }
    cancelPendingItemRename();
    workspaceContext = null;
    const anchor = menu ?? document.querySelector(`[data-files-entry-id="${CSS.escape(first.id)}"]`);
    const rect = anchor?.getBoundingClientRect();
    context = {
      item: first,
      x: rect?.left ?? window.innerWidth / 2,
      y: rect?.top ?? window.innerHeight / 2,
      removal: {
        plan, generation: navigationGeneration,
        subject: items.length === 1 ? displayName(first) : `${items.length} selected items`,
      },
    };
  }

  async function confirmRemoval() {
    const pending = context?.removal;
    if (!pending || fileOperationBusy) return;
    context = null;
    const { plan, generation } = pending;
    if (!active || generation !== navigationGeneration || !plan.isCurrent(visible)) {
      app.toast("warn", "The selection changed. Select the items again.");
      return;
    }
    fileOperationBusy = true;
    try {
      if (plan.kind === "remote") {
        for (const item of plan.targets) {
          const session = remoteSession(plan.deviceId);
          if (!session || session.routeId !== plan.routeId) throw new Error("That device's Files connection is no longer active");
          await remoteRequest(session, { kind: "delete", path: item.path } as Omit<FileEvent, "req">);
          if (generation === navigationGeneration) entries = entries.filter((entry) => entry.id !== item.id);
        }
      } else {
        await localFileTrash(plan.targets.map((item) => item.path));
        if (app.browserWorkspace) {
          const history = await localFileOperationState();
          canUndoFileOperation = history.canUndo;
          canRedoFileOperation = history.canRedo;
        }
      }
    } catch (error) {
      app.toast("warn", String(error));
    } finally {
      fileOperationBusy = false;
      if (generation === navigationGeneration && plan.kind === "local") refreshWorkspace();
    }
  }

  function deleteFrame(frame: CanvasFrame) {
    const childFrames = frames.filter((candidate) => candidate.parentId === frame.id);
    for (const child of childFrames) child.parentId = frame.parentId;
    const childItems = Array.from(placements.entries()).filter(([, placement]) => placement.parentId === frame.id);
    for (const [, placement] of childItems) placement.parentId = frame.parentId;
    void save([
      { id: frame.id, kind: "frame", value: null, deleted: true },
      ...childFrames.map(frameRecord),
      ...childItems.map(([id, placement]) => ({
        id: `item:${map}:${scope}:${id}`,
        kind: "item" as const,
        value: placement,
      })),
    ]);
  }

  const LOCAL_DRAG = "application/x-allmystuff-local-file";
  const GRANT_DRAG = "application/x-allmystuff-share-grant";

  function dragLocalFile(event: DragEvent, item: WorkspaceEntry) {
    event.dataTransfer?.setData(LOCAL_DRAG, JSON.stringify({
      path: item.path,
      sourceDevice: item.binding.deviceId,
      name: item.name,
      dir: item.dir,
    }));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "copy";
  }

  function sharedIcon(kind: SharedFilesystemKind): string {
    return kind === "folder" ? "📁" : kind === "drive" ? "💽" : "📄";
  }

  function dragShareGrant(event: DragEvent, nodeId: string, grantId: string) {
    event.dataTransfer?.setData(GRANT_DRAG, JSON.stringify({ nodeId, grantId }));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  }

  async function shareDrop(event: DragEvent, partner: SharePartner) {
    event.preventDefault();
    event.stopPropagation();
    const raw = event.dataTransfer?.getData(LOCAL_DRAG);
    if (!raw) return;
    try {
      const item = JSON.parse(raw) as { path?: string; name?: string; dir?: boolean; sourceDevice?: string };
      if (!item.path || !item.name) return;
      const sourceDevice = item.sourceDevice || app.localId;
      if (!item.dir) {
        app.toast("warn", "Single-file grants need their own registry; this build will not widen a file into a parent-folder share.");
        return;
      }
      const target = partner.nodes[0];
      if (!target) throw new Error("that fleet has no available device");
      const minted = await shareFolderFrom(sourceDevice, item.path, item.name);
      if (!minted?.id) throw new Error("the source device did not mint a folder id");
      app.grant(target.id, {
        id: crypto.randomUUID(),
        media: "storage",
        role: "provide",
        capability: `${sourceDevice}:folder:${minted.id}`,
        label: `${app.node(sourceDevice)?.label ?? "Fleet device"}: share ${minted.label || item.name}`,
      });
    } catch (error) {
      app.toast("warn", `Couldn't share that folder: ${String(error)}`);
    }
  }

  function retractDrop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    const raw = event.dataTransfer?.getData(GRANT_DRAG);
    if (!raw) return;
    try {
      const grant = JSON.parse(raw) as { nodeId?: string; grantId?: string };
      if (grant.nodeId && grant.grantId) app.revokeGrant(grant.nodeId, grant.grantId);
    } catch {
      app.toast("warn", "That share could not be identified, so nothing was retracted.");
    }
  }
</script>

{#snippet mappedDriveGroup(label: string, drives: FilesMappedDrive[])}
  {#if drives.length}
    <div class="mapped-drive-group" role="group" aria-label={label}>
      <h4>{label}</h4>
      {#each drives as drive (drive.path)}
        {@const current = mappedDriveCurrent(drive)}
        <button class="mapped-drive" class:current
          class:transfer-target={drive.available && transferDropTargetId === navigatorDirectoryEntryId(app.localId, drive.path)}
          data-files-navigator-path={drive.available ? drive.path : undefined}
          data-files-navigator-device-id={app.localId}
          data-files-navigator-device-label={app.localNode?.label || "This device"}
          data-files-navigator-label={drive.label}
          disabled={!drive.available} aria-current={current ? "location" : undefined}
          title={[drive.label, drive.path, drive.status].filter(Boolean).join(" · ")}
          onclick={() => void openMappedDrive(drive.path)}>
          {#if task}<Icon name="Drives" size={17}/>{:else}<span aria-hidden="true">💽</span>{/if}
          <span class="mapped-drive-copy">
            <span>{drive.label}</span>
            {#if drive.label !== drive.location || drive.status}
              <small>{[drive.label !== drive.location ? drive.location : "", drive.status].filter(Boolean).join(" · ")}</small>
            {/if}
          </span>
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet navigatorContent()}
  <div class="navigator-content" role="group" aria-label="Fleetfiles Navigator"
    oncontextmenu={(event) => event.preventDefault()} onpointerdown={cancelPendingItemRename}>
    {#if !app.browserWorkspace || web}
    <div class="tree-root-row">
      <button
        class="tree-expander-control"
        aria-label={fleetTreeOpen ? "Collapse Fleetfiles tree" : "Expand Fleetfiles tree"}
        aria-expanded={fleetTreeOpen}
        onclick={() => { fleetTreeOpen = !fleetTreeOpen; }}
      >{fleetTreeOpen ? "⌄" : "›"}</button>
      <button
        class="tree-root"
        class:current={!localCopiesView && fleetHome && map === "files"}
        class:transfer-target={transferDropTargetId === navigatorDirectoryEntryId(app.localId, fleetfilesRootPath)}
        data-files-navigator-path={fleetfilesRootPath || undefined}
        data-files-navigator-device-id={app.localId}
        data-files-navigator-device-label={app.localNode?.label || "This device"}
        data-files-navigator-label="Fleetfiles"
        aria-current={!localCopiesView && fleetHome && map === "files" ? "location" : undefined}
        onclick={() => { task?.remember("files"); void navigateFleetHome(); }}
      >{#if task}<Icon name="files"/>{:else}<span aria-hidden="true">▱</span>{/if}Fleetfiles</button>
    </div>
    {#if fleetTreeOpen}
      <div class="fleet-folder-tree" aria-label="Fleetfiles folders">
        {#each navigatorTreeItems as item (item.kind + ":" + item.node.id)}
          {#if item.kind === "folder"}
            <div class="fleet-folder-row" style={`--tree-depth:${item.depth}`}>
              <button
                class="folder-expander"
                aria-label={item.node.expanded ? `Collapse ${displayName(item.node.entry)}` : `Expand ${displayName(item.node.entry)}`}
                aria-expanded={item.node.expanded}
                disabled={item.node.loading}
                onclick={() => { void toggleNavigatorFolder(item.node); }}
              >{item.node.loading ? "…" : item.node.expanded ? "⌄" : "›"}</button>
              <button
                class="folder-label"
                class:current={navigatorFolderCurrent(item.node)}
                class:transfer-target={transferDropTargetId === item.node.entry.id}
                data-files-entry-id={item.node.entry.id}
                title={displayName(item.node.entry)}
                aria-current={navigatorFolderCurrent(item.node) ? "location" : undefined}
                onclick={() => { void openNavigatorFolder(item.node); }}
              >{#if task}<Icon name="files" size={15}/>{:else}<span aria-hidden="true">▱</span>{/if}{displayName(item.node.entry)}</button>
            </div>
          {:else}
            <button
              class="navigator-load-more"
              style={`--tree-depth:${item.depth}`}
              disabled={item.node.loading}
              onclick={() => { void loadNavigatorFolderPage(item.node); }}
            >{item.node.loading ? "Loading…" : "More folders…"}</button>
          {/if}
        {/each}
        {#if navigatorRootHasMore}
          <button class="navigator-load-more root-more" disabled={navigatorRootLoading} onclick={() => { void loadNavigatorRootPage(); }}>
            {navigatorRootLoading ? "Loading…" : "More folders…"}
          </button>
        {/if}
      </div>
    {/if}
    {:else}
      <button class="tree-root" title="Set up a fleet" onclick={() => app.openSettings("fleet")}><Icon name="files"/>Fleetfiles</button>
    {/if}
    {#if app.browserWorkspace}
      {@const devices = fleetFileNodes.filter(node => app.filesAllowed(node))}
      {@const shares = app.catalog.nodes.flatMap(node => app.sharedFoldersFrom(node).map(folder => ({ node, folder })))}
      <section class="browser-places">
        <h3>This browser</h3>
        <button class:active={path === "/"} onclick={() => { searchScope="folder"; query=""; void navigate("/"); }}><Icon name="files" size={16}/> Browser files</button>
        {#if app.browserDrivePins.length}
          <h3>Saved shortcuts</h3>
          {#each app.browserDrivePins as pin}
            <button onclick={() => app.openBrowserDrive(pin.peer, pin.folder)}><Icon name="files" size={16}/> {pin.label}</button>
          {/each}
        {/if}
        {#if devices.length}
          <h3>Fleet devices</h3>
          {#each devices as node (node.id)}
            <button data-files-device-id={node.id} disabled={!node.online} onclick={() => app.openFiles(node.id)}>
              <Icon name="remote" size={16}/> {node.label}{node.online ? "" : " · Offline"}
            </button>
          {/each}
        {/if}
        {#if shares.length}
          <h3>Shared with you</h3>
          {#each shares as item (item.node.id + ":" + item.folder.id)}
            <button disabled={!item.node.online} onclick={() => app.openBrowserFolder(item.node.id, item.folder)}>
              <Icon name="files" size={16}/> {item.folder.label}<small>{item.node.label}{item.node.online ? "" : " · Offline"}</small>
            </button>
          {/each}
        {/if}
      </section>
    {:else}
    <button class="tree-section-toggle" aria-expanded={devicesRevealed} onclick={toggleDevices} title="Inspect files physically present on one device">
      <span aria-hidden="true">{devicesRevealed ? "⌄" : "›"}</span>Local copies
    </button>
    {#if devicesRevealed}<div class="computer-tree" aria-label="Fleetfiles copies by device">
      <button
        data-files-device-id={app.localId}
        class:active={computerBranchActive(app.localId)}
        class:transfer-target={transferDropTargetId === computerEntryId(app.localId)}
        onclick={() => { void navigateComputer(); }}
        title={`Fleetfiles copies physically present on ${app.localNode?.label || nativeComputerName()}`}
      ><span class="tree-expander" aria-hidden="true">{computerBranchActive(app.localId) ? "⌄" : "›"}</span><span aria-hidden="true">&#9635;</span>This PC</button>
      {#if localCopiesView && localCopiesSource && canonicalDeviceId(localCopiesSource.deviceId) === canonicalDeviceId(app.localId) && !currentRemoteDirectory}
        <div class="location-branch local" aria-label="Current location">
          {#each navigatorTrail as crumb, index (crumb.path)}
            <button
              data-files-navigator-path={crumb.path}
              data-files-navigator-device-id={app.localId}
              data-files-navigator-device-label={app.localNode?.label || "This device"}
              data-files-navigator-label={navigatorCrumbLabel(crumb.label, crumb.path)}
              style={`--tree-depth:${index}`}
              class:current={index === navigatorTrail.length - 1}
              class:transfer-target={transferDropTargetId === navigatorDirectoryEntryId(app.localId, crumb.path)}
              aria-current={index === navigatorTrail.length - 1 ? "location" : undefined}
              title={crumb.path}
              onclick={() => openNavigatorCrumb(crumb.path, crumb.label)}
            >
              {navigatorCrumbLabel(crumb.label, crumb.path)}
            </button>
          {/each}
        </div>
      {/if}
      {#each fleetFileNodes as node (node.id)}
        <button
          data-files-device-id={node.id}
          class:active={computerBranchActive(node.id)}
          class:offline={!node.online || !app.filesAllowed(node)}
          class:transfer-target={transferDropTargetId === computerEntryId(node.id)}
          onclick={() => { void navigateComputer(node.id, node.label); }}
          title={!app.filesAllowed(node) ? node.label + " (Files unavailable)" : node.online ? `Fleetfiles copies physically present on ${node.label}` : node.label + " (offline)"}
        >
          <span class="tree-expander" aria-hidden="true">{computerBranchActive(node.id) ? "⌄" : "›"}</span><span aria-hidden="true">&#9635;</span>{node.label}
        </button>
        {#if localCopiesView && currentRemoteDirectory && canonicalDeviceId(currentRemoteDirectory.deviceId) === canonicalDeviceId(node.id)}
          <div class="location-branch" aria-label={"Current location on " + node.label}>
            {#each navigatorTrail as crumb, index (crumb.path)}
              <button
                data-files-navigator-path={crumb.path}
                data-files-navigator-device-id={node.id}
                data-files-navigator-device-label={node.label}
                data-files-navigator-label={navigatorCrumbLabel(crumb.label, crumb.path)}
                style={`--tree-depth:${index}`}
                class:current={index === navigatorTrail.length - 1}
                class:transfer-target={transferDropTargetId === navigatorDirectoryEntryId(node.id, crumb.path)}
                aria-current={index === navigatorTrail.length - 1 ? "location" : undefined}
                title={crumb.path}
                onclick={() => openNavigatorCrumb(crumb.path, crumb.label)}
              >
                {navigatorCrumbLabel(crumb.label, crumb.path)}
              </button>
            {/each}
          </div>
        {/if}
      {/each}
    </div>
    {/if}
    {#if task && localDrives.length}
      <section class="local-places">
        <h3>This Device</h3>
        {#each localDrives as place (place.id)}
          {@const here = !fleetHome && !logicalDirectory && !currentRemoteDirectory && map === "files" && sameNativePath(place.path, path)}
          <button class:current={here} class="volume" aria-current={here ? "location" : undefined}
            data-files-navigator-path={place.path} data-files-navigator-device-id={app.localId}
            data-files-navigator-device-label={app.localNode?.label || "This device"} data-files-navigator-label={place.label}
            class:transfer-target={transferDropTargetId === navigatorDirectoryEntryId(app.localId, place.path)}
            title={place.path} onclick={() => {
              task?.remember("volume:" + place.path);
              void openMappedDrive(place.path);
            }}>
            <Icon name="Drives" size={16}/>
            <span>{place.label}</span>
            {#if place.capacity && place.capacity[0] > 0}
              <small>{humanBytes(place.capacity[1])} free</small>
              <DriveUsageMeter name={place.label} total={place.capacity[0]} used={Math.max(0,place.capacity[0] - place.capacity[1])}/>
            {/if}
          </button>
        {/each}
      </section>
    {/if}
    <section class="mapped-drives" aria-labelledby="files-mapped-drives">
      <h3 id="files-mapped-drives">Mapped drives
        {#if task}<button title="Manage mapped drives" aria-label="Manage mapped drives" onclick={() => task?.showDrives()}><Icon name="settings" size={15}/></button>{/if}
      </h3>
      {@render mappedDriveGroup("AllMyStuff", mappedDrives.ams)}
      {@render mappedDriveGroup("Native mappings", mappedDrives.native)}
      {#if !mappedDrives.ams.length && !mappedDrives.native.length}
        <p>{mappedDrivesReady ? "No mapped drives" : "Checking for mapped drives…"}</p>
      {/if}
    </section>
    <div class="background-control">
      <button onclick={chooseWallpaper}>{#if task}<Icon name="picture" size={16}/>{:else}<span>▧</span>{/if}Background</button>
      {#if wallpaperPath}<button class="clear-background" title="Clear background" onclick={clearWallpaper}>×</button>{/if}
    </div>
    {/if}
  </div>
{/snippet}

{#snippet storageTools(item:WorkspaceEntry, paths:string[])}
  {@const status = itemStatus(item)}
  {@const many = paths.length > 1}
  {@const kept = many ? paths.every(path => sync?.items[path]?.pinned) : status?.pinned}
  {@const reason = many || item.dir ? undefined : status?.blocked}
  <div class="storage-tools">
    <div class="storage-heading">
      <b title={deviceName}>Fleetfiles <span>· {deviceName}</span></b>
      <button onclick={() => {context=null; activityOpen=true;}}>Activity</button>
    </div>
    {#if many}
      <strong>{paths.length} selected</strong>
    {:else}
      <div class="storage-state">
        <FileAvailability item={status}/>
        {#if !item.dir}
          <small title={status?.copies ? status.copies + " confirmed storage copies" : undefined}>
            {syncLabel(status, sync?.goal ?? 1)}
          </small>
        {/if}
      </div>
      {#if status?.issue}<small class="ff-warning">{status.issue}</small>{/if}
    {/if}
    {#if !app.browserWorkspace}
    <button class="pin-command" disabled={storageBusy || !status} onclick={()=>void storageAction(kept?"unpin":"pin",paths)}>
      <svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m8 2 8 8m-2-2-4 4v3L3 8h3l4-4M7 11l-5 5"/></svg>
      {kept ? "Stop keeping offline" : "Keep available offline"}
    </button>
    {#if many && !kept && paths.some(path => sync?.items[path]?.pinned)}
      <button onclick={()=>void storageAction("unpin",paths)}>Stop keeping offline</button>
    {/if}
    <div class="menu-row">
      <button disabled={storageBusy || (!many && (status?.state==="local" || status?.state==="pinned" || status?.state==="downloading"))} onclick={()=>void storageAction("download",paths)}>Download now</button>
      <button disabled={storageBusy || !status || !!reason} title={reason || (!many && status?.bytes ? humanBytes(status.bytes) : undefined)} onclick={()=>void storageAction("free",paths)}>Free up space</button>
    </div>
    {#if reason}<small>{reason}</small>{:else if many || item.dir}<small>Kept files and pending changes stay here.</small>{/if}
    {/if}
  </div>
{/snippet}

{#snippet more(item:WorkspaceEntry)}
  <button class="ff-more" aria-label={"Fleetfiles options for "+displayName(item)} title="Fleetfiles options" aria-haspopup="menu"
    onpointerdown={event=>event.stopPropagation()} ondblclick={event=>event.stopPropagation()}
    onkeydown={event=>event.stopPropagation()} onclick={event=>showContextMenu(event,item)}>•••</button>
{/snippet}

<svelte:window onpointerdowncapture={dismissTransientMenus} onblur={() => dismissTransientMenus()} />

<section class="files-workspace" class:web-files={!!app.browserWorkspace} class:task-browser={!!task} class:compact={task?.compact}
  class:storage-attention={storageAttention !== null}
  class:places-hidden={!showPlaces} class:preview-hidden={!showPreview}
  style={`--places-width:${placesWidth}px;--preview-width:${previewWidth}px`} role="application"
  aria-label="Files workspace" tabindex="-1" oncontextmenu={(event) => event.preventDefault()} onpointerdown={(event) => {
  cancelPendingItemRename();
  const target = event.target;
  if (drawer && target instanceof Element && target.closest(".browser")) drawer = null;
  if (event.button === 0 && target instanceof HTMLElement && target.closest(".browser") &&
    !target.closest("button, input, select, textarea, [role=button]") && !target.isContentEditable) {
    event.currentTarget.focus({ preventScroll: true });
  }
}}>
  <nav class="filebar" class:webbar={!!app.browserWorkspace} aria-label="File commands">
    {#if task}
      <button title="Locations" aria-label="Show or hide Navigator" aria-pressed={showPlaces} onclick={togglePlaces}><Icon name="leftPanel"/></button>
    {/if}
    <button title="Back" aria-label="Back" disabled={!currentRemoteDirectory && historyIndex <= 0} onclick={goBack}><Icon name="back"/></button>
    <button title="Forward" aria-label="Forward" disabled={currentRemoteDirectory !== null || historyIndex < 0 || historyIndex >= history.length - 1} onclick={() => browseHistory(1)}><Icon name="next"/></button>
    <button title="Up one folder" aria-label="Up one folder" disabled={fleetHome || (!!app.browserWorkspace && path === "/")} onclick={goUp}><Icon name="up" size={17}/></button>
    <button onclick={refreshWorkspace} title="Refresh" aria-label="Refresh"><Icon name="refresh" size={17}/></button>
    {#if openingEntryIds.size > 0 || fleetBusy}
      <span class="opening-status" class:sr-only={!!app.browserWorkspace} role="status">{fleetBusy ? "Saving…" : "Opening…"}</span>
    {/if}
    <input class="crumb" bind:value={address} onkeydown={navigateAddress} aria-label="Filesystem location" placeholder={computerHome ? "Device roots (not a filesystem directory)" : "Filesystem path"} spellcheck="false" />
    <div class="search-control">
      {#if task}<Icon name="search" size={15}/>{/if}
      <input
        class="search"
        bind:this={searchInput}
        bind:value={query}
        disabled={map !== "files"}
        placeholder={app.browserWorkspace && task?.compact ? "Search" : searchScope === "fleetfiles" ? "Search Fleetfiles" : "Search this folder"}
        aria-label={searchScope === "fleetfiles" ? "Search Fleetfiles" : "Search this folder"}
      />
      <button
        hidden={!!app.browserWorkspace && !logicalDirectory}
        class="search-scope-toggle"
        disabled={map !== "files"}
        aria-label="Choose search scope"
        aria-haspopup="menu"
        aria-expanded={searchScopeMenu}
        title="Choose search scope"
        onclick={(event) => { event.stopPropagation(); searchScopeMenu = !searchScopeMenu; }}
      >
        <svg viewBox="0 0 12 8" aria-hidden="true"><path d="m1 1 5 5 5-5" /></svg>
      </button>
      {#if searchScopeMenu}
        <div class="search-scope-menu" role="menu" aria-label="Search scope">
          <button
            class:active={searchScope === "folder"}
            role="menuitemradio"
            aria-checked={searchScope === "folder"}
            onclick={() => chooseSearchScope("folder")}
          ><span aria-hidden="true">{searchScope === "folder" ? "✓" : ""}</span>Search this folder</button>
          <button
            class:active={searchScope === "fleetfiles"}
            role="menuitemradio"
            aria-checked={searchScope === "fleetfiles"}
            onclick={() => chooseSearchScope("fleetfiles")}
          ><span aria-hidden="true">{searchScope === "fleetfiles" ? "✓" : ""}</span>Search Fleetfiles</button>
        </div>
      {/if}
    </div>
    {#if app.browserWorkspace}
      <input type="file" hidden multiple bind:this={browserPicker} onchange={(event) => {
        const picker = event.currentTarget;
        void importFiles(Array.from(picker.files ?? []));
        picker.value = "";
      }} />
      <button class="file-upload" onclick={() => browserPicker?.click()} title={inWebFleet ? "Upload to Fleetfiles" : "Add files to this browser"}
        aria-label={inWebFleet ? "Upload to Fleetfiles" : "Import to Browser files"}
        disabled={loading || fleetBusy || (inWebFleet && !onlineHosts)}><Icon name="upload" size={17}/></button>
    {:else}
    <button onclick={() => openWorkspaceInNewWindow(true)} disabled={map !== "files"} aria-label="Open in a new AllMyStuff window" title={selected?.dir ? `Open ${displayName(selected)} in a new AllMyStuff window` : "Open this location in a new AllMyStuff window"}><Icon name="popout" size={17}/></button>
    {/if}
    <button class="ff-sync" class:active={activityOpen} aria-expanded={activityOpen} aria-label="Activity"
      title="File transfers and Fleetfiles sync" onclick={() => activityOpen = !activityOpen}>
      <Icon name="transfer" size={16}/><span>Activity</span>
      {#if syncError || sync?.mountError || activity.issues.length}<b class="ff-warning">!</b>
      {:else if downloads || fleetBusy}<b>{downloads + Number(fleetBusy)}</b>
      {:else if inWebFleet && (!onlineHosts || fleetCheck?.responded === 0)}<b class="ff-warning" title="Showing the saved list">!</b>
      {:else if activity.active.length || sync?.queued}<b>{activity.active.length || sync?.queued}</b>{/if}
    </button>
    {#if !app.browserWorkspace}
    <button class:active={map === "sharing"} aria-pressed={map === "sharing"} aria-label="Sharing lens" title="Sharing lens"
      onclick={() => changeMap(map === "sharing" ? "files" : "sharing")}><Icon name="sharing" size={17}/></button>
    {/if}
    {#if map === "files"}
      <div class="switch" role="group" aria-label="View">
        <button class:active={view === "canvas"} onclick={() => changeView("canvas")} aria-pressed={view === "canvas"} aria-label="Thumbnails" title="Thumbnails"><Icon name="home" size={16}/></button>
        <button class:active={view === "details"} onclick={() => changeView("details")} aria-pressed={view === "details"} aria-label="Details" title="Details"><Icon name="list" size={16}/></button>
      </div>
      {#if view === "canvas" && !(app.browserWorkspace && task?.compact)}
        <select class="icon-size" value={tileSize} onchange={(event) => { tileSize = Number(event.currentTarget.value); app.updateFilesSettings({ thumbnailSize: tileSize }); }} aria-label="Icon size">
          {#each FILE_TILE_SIZES as size}<option value={size}>{fileTileSizeLabel(size)} icons</option>{/each}
        </select>
      {/if}
      {#if (task && !task.compact) || app.browserWorkspace}
        <button title="New folder" aria-label="New folder" disabled={computerHome || displayLoading || !path || (inWebFleet && (!onlineHosts || fleetBusy))}
          onclick={() => void createFolder()}><Icon name="newFolder" size={18}/></button>
      {/if}
      <button class="workspace-menu-button" class:active={workspaceContext !== null} aria-haspopup="menu" aria-expanded={workspaceContext !== null} onclick={showWorkspaceMenuFromToolbar} aria-label="More file commands" title="More file commands">···</button>
    {/if}
    {#if task}
      <button title="Preview" aria-label="Show or hide Preview" aria-pressed={showPreview} onclick={togglePreview}><Icon name="rightPanel"/></button>
    {/if}
  </nav>

  {#if storageAttention}
    <FilesStorageNotice attention={storageAttention} ondismiss={onDismissStorageAttention} />
  {/if}

  <aside class="places" class:collapsed={!showPlaces} onclickcapture={e => {
    if (drawer && (e.target as Element).closest(".browser-places button,.local-places button,.tree-root,.folder-label,.mapped-drive,.computer-tree button")) drawer = null;
  }}>
    <button class="resize-edge places-edge" aria-label="Resize Navigator" title="Drag to resize"
      onpointerdown={(event) => resizeSidebar(event, "places")}></button>
    {#if !task}
      <div class="sidebar-head">
        <b>Navigator</b>
        <button class="sidebar-toggle" title="Show or hide Navigator" aria-label="Show or hide Navigator" onclick={togglePlaces}>{placesOpen ? "‹" : "›"}</button>
      </div>
    {/if}
    {#if showPlaces}
      <div class="sidebar-body">
        {@render navigatorContent()}
      </div>
    {/if}
  </aside>

  <main class="browser" class:local-copies={localCopiesView} use:measureCanvas style={wallpaper ? `--files-wallpaper:url("${wallpaper.replaceAll('"', '%22')}")` : ""}>
    {#if nativeDropTargetLabel}<div class="native-drop-hint">Copy to <b>{nativeDropTargetLabel}</b></div>{/if}
    {#if localCopiesView && localCopiesSource}
      <div class="local-copies-banner" role="status">
        <span class="local-copies-mark" aria-hidden="true">◎</span>
        <div>
          <strong>Local copies only</strong>
          <span>Showing Fleetfiles data physically present on {localCopiesSource.deviceLabel}. Browse Fleetfiles for the complete logical tree.</span>
        </div>
        <button onclick={navigateFleetHome}>Back to Fleetfiles</button>
      </div>
    {/if}
    {#if map === "sharing"}
      <div class="sharing-canvas" role="presentation" onpointerdown={panCanvas} ondragover={(event) => event.preventDefault()} ondrop={retractDrop}>
        <p class="share-map-help">Drag files into a person’s frame to share. Drag them out to stop sharing.</p>
        {#if visible.length}
          <section class="share-frame" aria-label="Current folder">
            <h2>Current folder</h2>
            <div class="share-items">
              {#each visible.slice(0, 64) as item (item.id)}
                <button class="share-file" draggable={true} ondragstart={(event) => dragLocalFile(event, item)} title={item.path}>
                  <i aria-hidden="true">{icon(item)}</i><span>{displayName(item)}</span>
                </button>
              {/each}
            </div>
          </section>
        {/if}
        {#each filesystemPartners as relation (relation.partner.person.id)}
          <section class="share-frame partner" role="group" aria-label={`Files shared with ${relation.partner.person.name}`} ondragover={(event) => event.preventDefault()} ondrop={(event) => shareDrop(event, relation.partner)}>
            <h2>{relation.partner.person.name}</h2>
            <p>Drop files or folders here to share them. Shared folders include everything inside.</p>
            {#if relation.sharedByYou.length}
              <h3>Shared out</h3>
              <div class="share-items">
                {#each relation.sharedByYou as { node, grant, object } (grant.id)}
                  <button class="share-file outbound" draggable={true} ondragstart={(event) => dragShareGrant(event, node.id, grant.id)} title={`Drag onto empty canvas to retract ${object.label}`}><i>{sharedIcon(object.kind)}</i><span>{object.label}</span></button>
                {/each}
              </div>
            {/if}
            {#if relation.sharedWithYou.length}
              <h3>Shared with me</h3>
              <div class="share-items">
                {#each relation.sharedWithYou as { grant, object } (grant.id)}
                  <div class="share-file inbound" title={object.label}><i>{sharedIcon(object.kind)}</i><span>{object.label}</span></div>
                {/each}
              </div>
            {/if}
          </section>
        {:else}
          <section class="share-frame empty-share"><h2>Nothing shared yet</h2><p>Drag a file or folder here to begin.</p></section>
        {/each}
        {#each frames as frame (frame.id)}
          {@const geometry = frameGeometry(frame)}
          <article class="canvas-frame user" style={`left:${geometry.x}px;top:${geometry.y}px;width:${geometry.width}px;height:${geometry.height}px`}>
            <div class="frame-titlebar" role="group" aria-label={`Move and edit ${frame.title}`} title="Drag frame" onpointerdown={(event) => dragFrame(event, frame)}>
              {#if editingFrameId === frame.id}
                <input class="frame-title-input" use:focusFrameTitle value={frame.title} aria-label="Frame title" onblur={(event) => commitFrameTitle(frame, event.currentTarget.value)} onkeydown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } else if (event.key === "Escape") { event.preventDefault(); event.currentTarget.value = frame.title; event.currentTarget.blur(); } }} onpointerdown={(event) => event.stopPropagation()} />
              {:else}
                <button class="frame-title-label" title="Rename frame" onpointerdown={(event) => event.stopPropagation()} onclick={(event) => { event.stopPropagation(); editingFrameId = frame.id; }}>{frame.title}</button>
              {/if}
              <button class="frame-delete" title="Delete frame, keep its contents" onpointerdown={(event) => event.stopPropagation()} onclick={(event) => { event.stopPropagation(); deleteFrame(frame); }}>×</button>
            </div>
            <button class="resize-handle" aria-label="Resize frame" title="Resize frame" onpointerdown={(event) => resizeFrame(event, frame)}></button>
          </article>
        {/each}
      </div>
    {:else if view === "details"}
      <div class="details" use:measureDetails onscroll={(event) => { detailsScrollTop = event.currentTarget.scrollTop; }}>
        <div class="detail-head" class:ff-list={onFleetfiles}><span>Name</span>
          {#if onFleetfiles}<b title={deviceName}>{web && task?.compact ? "Status" : "On " + deviceName}</b><b>Fleet sync</b><b class="ff-date">{web ? "Type" : "Modified"}</b><b class="ff-size">Size</b>
          {:else}<span>Date modified</span><span>Type</span><span>Size</span>{/if}
        </div>
        {#if detailWindowStart > 0}<div class="detail-spacer" style={`height:${detailWindowStart * DETAIL_ROW_HEIGHT}px`}></div>{/if}
        {#each detailEntries as item}
          <div
            class="detail-row" class:ff-list={onFleetfiles}
            class:selected={selectedIds.has(item.id)}
            class:offline={item.computerNode && item.computerOnline === false}
            role="button"
            class:transfer-target={transferDropTargetId === item.id}
            data-files-entry-id={item.id}
            aria-busy={openingEntryIds.has(item.id)}
            onpointerdown={(event) => dragItem(event, item)}
            ondragstart={(event) => event.preventDefault()}
            tabindex="0"
            ondblclick={() => { cancelPendingItemRename(); if (editingItemId !== item.id && !(item.logicalPath && web && task?.compact && drawer === "preview")) void open(item); }}
            onkeydown={(event) => {
              if (keyboardMenu(event)) return;
              if (event.key === "F2") { event.preventDefault(); beginItemRename(item); }
              else if (event.key === "Enter") { event.preventDefault(); void open(item); }
            }}
            oncontextmenu={(event) => showContextMenu(event, item)}
          >
            <span class="detail-name">
              <i use:loadNativeIcon={item}>{#if nativeIconFor(item)}<img class="shell-icon" src={`data:image/png;base64,${nativeIconFor(item)}`} alt="" />{:else}{icon(item)}{/if}</i>
              {#if editingItemId === item.id}
                <input
                  class="detail-rename-input"
                  use:focusItemRename={renameSelectionEnd(item)}
                  value={displayName(item)}
                  aria-label={`Rename ${displayName(item)}`}
                  onblur={(event) => { void commitItemRename(item, event.currentTarget.value); }}
                  onkeydown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
                    else if (event.key === "Escape") { event.preventDefault(); event.currentTarget.value = displayName(item); event.currentTarget.blur(); }
                  }}
                  onpointerdown={(event) => event.stopPropagation()}
                  onclick={(event) => event.stopPropagation()}
                  ondblclick={(event) => event.stopPropagation()}
                  oncontextmenu={(event) => event.stopPropagation()}
                />
              {:else}
                <span class="detail-label" title={displayName(item)}>{displayName(item)}</span>
              {/if}
            </span>
            {#if onFleetfiles}
              {@const status=itemStatus(item)}
              {@const label=syncLabel(status,sync?.goal??1)}
              <FileAvailability item={status}/>
              <b class="ff-copies" class:ff-good={label==="Synced"} class:ff-warning={!!status?.issue || (!web && !item.dir && label!=="Synced")}
                title={status?.listing === "current" ? "A fleet computer listed this version during the last refresh." : status?.issue || label}>
                {label==="Synced"?"✓ ":""}{label}
              </b>
              {#if web}
                <b class="ff-date">{fileType(item)}</b>
              {:else}
                <b class="ff-date" title={item.modified ? new Date(item.modified * 1000).toLocaleString() : ""}>{item.modified ? new Date(item.modified*1000).toLocaleDateString() : "—"}</b>
              {/if}
              <b class="ff-size">{item.dir ? "—" : humanBytes(item.size)}</b>
              {@render more(item)}
            {:else}
              <span>{item.modified ? new Date(item.modified * 1000).toLocaleString() : "—"}</span>
              <span>{fileType(item)}</span>
              <span>{item.dir ? "—" : humanBytes(item.size)}</span>
            {/if}
          </div>
        {/each}
        {#if detailWindowEnd < visible.length}<div class="detail-spacer" style={`height:${(visible.length - detailWindowEnd) * DETAIL_ROW_HEIGHT}px`}></div>{/if}
        {#if !displayComplete}<div class="details-page-sentinel" use:autoLoadMore={displayNextCursor} aria-label="Loading more files">{loadingPage ? "Reading more…" : ""}</div>{/if}
      </div>
    {:else}
      <div class="viewport" bind:this={viewportElement} role="presentation" onpointerdown={panCanvas} onwheel={zoomCanvas}>
        <div class="world" style={`transform:translate(${pan.x}px,${pan.y}px) scale(${zoom})`}>
          {#each frames as frame (frame.id)}
            {@const geometry = frameGeometry(frame)}
            <article class="canvas-frame" style={`left:${geometry.x}px;top:${geometry.y}px;width:${geometry.width}px;height:${geometry.height}px`}>
              <div class="frame-titlebar" role="group" aria-label={`Move and edit ${frame.title}`} title="Drag frame" onpointerdown={(event) => dragFrame(event, frame)}>
                {#if editingFrameId === frame.id}
                  <input class="frame-title-input" use:focusFrameTitle value={frame.title} aria-label="Frame title" onblur={(event) => commitFrameTitle(frame, event.currentTarget.value)} onkeydown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } else if (event.key === "Escape") { event.preventDefault(); event.currentTarget.value = frame.title; event.currentTarget.blur(); } }} onpointerdown={(event) => event.stopPropagation()} />
                {:else}
                  <button class="frame-title-label" title="Rename frame" onpointerdown={(event) => event.stopPropagation()} onclick={(event) => { event.stopPropagation(); editingFrameId = frame.id; }}>{frame.title}</button>
                {/if}
                <button class="frame-delete" title="Delete frame, keep its contents" onpointerdown={(event) => event.stopPropagation()} onclick={(event) => { event.stopPropagation(); deleteFrame(frame); }}>×</button>
              </div>
              <button class="resize-handle" aria-label="Resize frame" title="Resize frame" onpointerdown={(event) => resizeFrame(event, frame)}></button>
            </article>
          {/each}
          {#if marquee}<div class="selection-marquee" style={`left:${marquee.x}px;top:${marquee.y}px;width:${marquee.width}px;height:${marquee.height}px`}></div>{/if}
          {#each canvasEntries as item (item.id)}
            {@const position = itemPosition(item)}
            <div
              class="file-tile"
              class:selected={selectedIds.has(item.id)}
              class:offline={item.computerNode && item.computerOnline === false}
              class:transfer-target={transferDropTargetId === item.id}
              data-files-entry-id={item.id}
              aria-busy={openingEntryIds.has(item.id)}
              style={`left:${position.x}px;top:${position.y}px;width:${grid.tileWidth}px;height:${grid.tileHeight}px`}
              role="button"
              tabindex="0"
              aria-label={displayName(item)}
              onpointerdown={(event) => dragItem(event, item)}
              ondragstart={(event) => event.preventDefault()}
              ondblclick={() => { cancelPendingItemRename(); if (editingItemId !== item.id && !(item.logicalPath && web && task?.compact && drawer === "preview")) void open(item); }}
              onkeydown={(event) => {
                if (keyboardMenu(event)) return;
                if (event.key === "F2") { event.preventDefault(); beginItemRename(item); }
                else if (event.key === "Enter") { event.preventDefault(); void open(item); }
                else if (event.key === " ") { event.preventDefault(); void select(item); }
              }}
              oncontextmenu={(event) => showContextMenu(event, item)}
            >
              <span class="file-icon" use:loadThumbnail={item} use:loadNativeIcon={item} style={`width:${grid.iconSize}px;height:${grid.iconSize}px;font-size:${grid.iconSize}px`}>
                {#if thumbnails[item.id]}<img draggable={false} src={thumbnails[item.id]} alt="" />{:else if nativeIconFor(item)}<img draggable={false} src={`data:image/png;base64,${nativeIconFor(item)}`} alt="" />{:else}{icon(item)}{/if}
                {#if item.logicalPath}<FileAvailability item={itemStatus(item)} goal={sync?.goal ?? 1} compact/>{/if}
              </span>
              {#if item.logicalPath}{@render more(item)}{/if}
              {#if editingItemId === item.id}
                <input
                  class="file-rename-input"
                  use:focusItemRename={renameSelectionEnd(item)}
                  value={displayName(item)}
                  aria-label={`Rename ${displayName(item)}`}
                  onblur={(event) => { void commitItemRename(item, event.currentTarget.value); }}
                  onkeydown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); }
                    else if (event.key === "Escape") { event.preventDefault(); event.currentTarget.value = displayName(item); event.currentTarget.blur(); }
                  }}
                  onpointerdown={(event) => event.stopPropagation()}
                  onclick={(event) => event.stopPropagation()}
                  ondblclick={(event) => event.stopPropagation()}
                  oncontextmenu={(event) => event.stopPropagation()}
                />
              {:else}
                {@const name = displayName(item)}
                {@const dot = app.browserWorkspace && !item.dir ? name.lastIndexOf(".") : -1}
                <span class="file-label" title={name}>{#if dot > 0}{name.slice(0,dot)}<wbr/>{name.slice(dot)}{:else}{name}{/if}</span>
              {/if}
            </div>
          {/each}
          {#if !displayComplete}
            {@const paginationAnchor = visible.at(-1)}
            {@const paginationPoint = paginationAnchor ? itemPosition(paginationAnchor) : { x: 0, y: 0 }}
            <div
              class="canvas-page-sentinel"
              style={`left:${paginationPoint.x + grid.tileWidth}px;top:${paginationPoint.y}px`}
              use:autoLoadMore={displayNextCursor}
              aria-label="Loading more files"
            ></div>
          {/if}
        </div>
        <div class="zoom-control">
          {#if zoomMenu}
            <div class="zoom-menu" role="menu">
              {#each [0.5, 0.75, 1, 1.25, 1.5, 2] as preset}
                <button class:active={Math.abs(zoom - preset) < 0.001} onclick={() => chooseZoom(preset)}>{Math.round(preset * 100)}%</button>
              {/each}
              <hr />
              <button onclick={resetCanvasView}>Reset view · 100%</button>
            </div>
          {/if}
          <button class="zoom" aria-haspopup="menu" aria-expanded={zoomMenu} onclick={(event) => { event.stopPropagation(); zoomMenu = !zoomMenu; }}>{Math.round(zoom * 100)}%⌄</button>
        </div>
      </div>
    {/if}
    {#if map === "files" && (displayLoading || (!visible.length && (query || view === "details" || !frames.length)))}
      <div class="empty" role="status">
        {#if displayLoading}{searchingFleet ? "Searching Fleetfiles…" : "Reading folder…"}
        {:else if query}No matching items
        {:else if !path}Location unavailable
        {:else}
          <div><Icon name="files" size={36}/>
            {#if inWebFleet && !onlineHosts}
              <strong>No fleet computers online</strong>
              <span>Open AllMyStuff on a computer in your fleet to load files.</span>
            {:else}
              <strong>{fleetHome ? "Your Fleetfiles desktop is empty" : "This folder is empty"}</strong>
              {#if !currentRemoteDirectory}
                <span>{inWebFleet ? "Upload a file or create a folder." : app.browserWorkspace ? "Import a file or create a folder." : "Drop files here or use the ··· menu to create a folder."}</span>
              {/if}
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </main>

  <aside class="preview" class:collapsed={!showPreview}>
    <button class="resize-edge preview-edge" aria-label="Resize Preview" title="Drag to resize"
      onpointerdown={(event) => resizeSidebar(event, "preview")}></button>
    <div class="sidebar-head preview-head">
      <b>Preview</b>
      <button class="sidebar-toggle" title={task ? "Close preview" : "Show or hide Preview"} aria-label={task ? "Close preview" : "Show or hide Preview"} onclick={togglePreview}>{task ? "×" : previewOpen && app.filesSettings.showPreview ? "›" : "‹"}</button>
    </div>
    {#if showPreview}
      <div class="sidebar-body">
        {#if selected}
          <div class="preview-art" use:loadNativeIcon={selected}>
            {#if preview?.kind === "image"}<img src={`data:${preview.mime};base64,${preview.data}`} alt="" />
            {:else if nativeIconFor(selected)}<img src={`data:image/png;base64,${nativeIconFor(selected)}`} alt="" />
            {:else}<span>{icon(selected)}</span>{/if}
          </div>
          <h2>{displayName(selected)}</h2>
          <p>{selected.dir ? fileType(selected) : humanBytes(selected.size)}</p>
          {#if selected.logicalPath}{@render storageTools(selected,[selected.logicalPath])}{/if}
          {#if preview?.kind === "text"}<pre>{preview.text}</pre>{/if}
          <dl>
            <dt>Location</dt><dd>{address}</dd>
            <dt>Available through</dt><dd>{web && selected.logicalPath ? (onlineHosts ? "Fleetfiles" : "Offline") : selected.binding.deviceLabel}</dd>
            {#if web && selected.logicalPath}
              <dt>Version</dt><dd>{selected.namespaceVersion}</dd>
            {:else}
              <dt>Modified</dt><dd>{selected.modified ? new Date(selected.modified * 1000).toLocaleString() : "Unknown"}</dd>
            {/if}
            {#if isWindowsShellLink(selected)}<dt>Kind</dt><dd>Shortcut</dd>{:else if selected.symlink}<dt>Kind</dt><dd>Symbolic link</dd>{/if}
          </dl>
          {#if web && selected.logicalPath}
            <button class="native-open" disabled={!selected.dir && !onlineHosts} onclick={() => { drawer = null; void open(selected); }}>{selected.dir ? "Open folder" : "Download"}</button>
            {#if !selected.dir}<button class="native-open" onclick={() => void showVersionHistory(selected)}>Version history</button>{/if}
          {:else if selected.binding.kind === "local" && !selected.computerNode}
            {#if !app.browserWorkspace || !selected.dir}<button class="native-open" onclick={() => localFileOpen(selected.path, true)}>{app.browserWorkspace ? "Download" : "Show in " + nativeBrowserName()}</button>{/if}
          {:else if selected.dir}
            <button class="native-open" onclick={() => { void open(selected); }}>Open in AllMyStuff</button>
          {/if}
        {:else}
          <div class="preview-empty"><span>◫</span><b>Select an item</b><p>Preview and file details appear here.</p></div>
        {/if}
      </div>
    {/if}
  </aside>

  {#if transferDialog}
    <div class="transfer-shade" role="presentation">
      <div class="transfer-dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-title">
        <h2 id="transfer-title">
          {transferDialog.phase === "scanning"
            ? "Assessing transfer impact…"
            : transferDialog.phase === "review"
              ? (transferDialog.localCopy ? "Copy to " : "Send to ") + transferDialog.targetLabel + "?"
              : transferDialog.phase === "transferring"
                ? `Sending to ${transferDialog.targetLabel}…`
                : transferDialog.phase === "cancelling"
                  ? "Cancelling safely…"
                  : "Transfer was not completed"}
        </h2>
        {#if transferDialog.impact}
          <div class="impact-grid">
            <span><b>{transferDialog.impact.files.toLocaleString()}</b> files</span>
            <span><b>{transferDialog.impact.folders.toLocaleString()}</b> folders</span>
            <span><b>{humanBytes(transferDialog.impact.bytes)}</b> total</span>
          </div>
          {#if transferDialog.impact.symlinks > 0}
            <p class="transfer-warning">{transferDialog.impact.symlinks.toLocaleString()} symbolic link(s) make this transfer ambiguous. Nothing will be queued.</p>
          {/if}
          {#if transferDialog.impact.unreadable > 0}
            <p class="transfer-warning">{transferDialog.impact.unreadable.toLocaleString()} item(s) could not be read. Nothing will be queued.</p>
          {/if}
          <p class="transfer-note">Files remain invisible at the destination until staging completes and the whole selection passes its final collision check.</p>
        {:else if transferDialog.phase === "scanning"}
          <p>Walking the selected tree locally. No file data has been copied or sent.</p>
        {/if}
        {#if transferDialog.error}<p class="transfer-warning">{transferDialog.error}</p>{/if}
        <div class="transfer-actions">
          <button onclick={cancelTransfer}>{transferDialog.phase === "review" || transferDialog.phase === "failed" ? "Close" : "Cancel"}</button>
          {#if transferDialog.phase === "review"}
            <button
              class="primary"
              disabled={!transferDialog.impact || transferDialog.impact.symlinks > 0 || transferDialog.impact.unreadable > 0}
              onclick={() => { if (transferDialog) void beginReviewedTransfer(transferDialog); }}
            >{transferDialog.localCopy ? "Copy transactionally" : "Send transactionally"}</button>
          {/if}
        </div>
      </div>
    </div>
  {/if}
  {#if conflictPrompt}
    <dialog class="transfer-dialog conflict-dialog" use:showConflictDialog aria-labelledby="file-conflict-title"
      oncancel={(event) => { event.preventDefault(); finishConflict(null); }}>
      <h2 id="file-conflict-title">An item with this name already exists</h2>
      <p><strong>{conflictPrompt.file.name}</strong></p>
      <p>{conflictPrompt.file.replacementVersion
        ? "Replace the existing file or keep both by adding a number to the incoming file’s name."
        : "Keep both by adding a number to the incoming item’s name."}</p>
      {#if conflictPrompt.remaining > 0}
        <label class="conflict-repeat"><input type="checkbox" bind:checked={repeatConflictChoice} /> Do this for the remaining files</label>
      {/if}
      <div class="transfer-actions">
        <button onclick={() => finishConflict(null)}>Cancel</button>
        {#if conflictPrompt.file.replacementVersion}
          <button onclick={() => finishConflict("replace")}>Replace</button>
        {/if}
        <button class="primary" onclick={() => finishConflict("keepBoth")}>Keep both</button>
      </div>
    </dialog>
  {/if}

  {#if workspaceContext}
    <div class="context-menu" style={`left:${workspaceContext.x}px;top:${workspaceContext.y}px`} role="menu">
      <button disabled={map !== "files" || computerHome || (inWebFleet && (!onlineHosts || fleetBusy))} onclick={() => { workspaceContext = null; void createFolder(); }}>New folder</button>
      <button disabled={map !== "files"} onclick={createFrame}>New frame</button>
      {#if app.browserWorkspace && task?.compact && view === "canvas"}
        <select class="icon-size" value={tileSize} onchange={(e) => { app.updateFilesSettings({ thumbnailSize: Number(e.currentTarget.value) }); workspaceContext = null; }} aria-label="Icon size">
          {#each FILE_TILE_SIZES as size}<option value={size}>{fileTileSizeLabel(size)} icons</option>{/each}
        </select>
      {/if}
      {#if !app.browserWorkspace}
        <button disabled={map !== "files"} onclick={() => { workspaceContext = null; openWorkspaceInNewWindow(false); }}>Open in new window</button>
      {/if}
      <hr />
      {#if !inWebFleet}
      <button disabled={fileOperationBusy} onclick={() => { workspaceContext = null; void pasteFiles(); }}>Paste</button>
      <button disabled={!canUndoFileOperation || fileOperationBusy} onclick={() => { workspaceContext = null; void undoFileOperation(); }}>Undo</button>
      <button disabled={!canRedoFileOperation || fileOperationBusy} onclick={() => { workspaceContext = null; void redoFileOperation(); }}>Redo</button>
      <hr />
      {:else if web}
        <button onclick={() => { workspaceContext = null; removedFilter = ""; removedPaths = web!.index.removed(); }}>Restore removed files…</button>
      {/if}
      <button onclick={() => { workspaceContext = null; toggleHidden(); }}>{showHidden ? "Hide hidden files" : "Show hidden files"}</button>
    </div>
  {/if}

  {#if activityOpen}
    <aside class="ff-activity" aria-label="File activity">
      <div class="ff-heading">
        <div><strong>Activity</strong><small>{deviceName}</small></div>
        {#if web}
          <button disabled={!onlineHosts || fleetCheck === null} onclick={() => void web?.refresh()}>Refresh Fleetfiles</button>
        {:else if sync || syncError}
          <button disabled={storageBusy} onclick={() => void storageAction("retry", [])}>Retry sync</button>
        {/if}
        <button aria-label="Close activity" onclick={() => activityOpen = false}>×</button>
      </div>
      <div class="activity-list">
        {#if web}
          <article class="ff-task">
            <div>
              <b>Fleetfiles</b>
              {#if !onlineHosts}
                <span>Offline · Browse the saved list. Connect a fleet computer to transfer files.</span>
              {:else if fleetCheck === null}
                <span>Checking fleet computers…</span>
              {:else if fleetCheck}
                <span class:ff-warning={!fleetCheck.responded}>{new Date(fleetCheck.at).toLocaleTimeString()} · {fleetCheck.responded ? fleetCheck.responded + (fleetCheck.responded === 1 ? " computer responded" : " computers responded") : "No response · Showing the saved list"}</span>
              {/if}
              {#if fleetBusy}<span>Saving to Fleetfiles…</span>{/if}
              {#if downloads}<span>Downloading {downloads} {downloads === 1 ? "file" : "files"}…</span>{/if}
            </div>
          </article>
        {/if}
        {#if syncError}<p class="ff-warning">{syncError}</p>{/if}
        {#if sync?.mountError}<p class="ff-warning">Waiting for native access · {sync.mountError}</p>{/if}
        {#if !sync && !syncError && isTauri()}<small>Checking Fleetfiles…</small>{/if}
        {#if !fleetBusy && !downloads && !activity.active.length && !activity.issues.length && !sync?.queued && !syncError && !sync?.mountError}
          <p class="ff-note">No active transfers</p>
        {/if}
        {#each [activity.active, activity.issues, activity.waiting, activity.recent] as rows, i}
          {#if rows.length || (i === 2 && (sync?.queued || sync?.metadata))}
            <h4 class:ff-warning={i === 1}>{["In progress", "Needs attention", "Queued", "Recent"][i]}</h4>
            {#if i === 2 && sync}
              {#if sync.queued > rows.length}<small>{sync.queued} copies pending</small>{/if}
              {#if sync.metadata}<small>{sync.metadata} file list {sync.metadata === 1 ? "update" : "updates"} waiting for other devices</small>{/if}
            {/if}
            {#each rows as row}
              {#if row.kind === "operation"}
                {@const operation = row.operation}
                <article class="ff-task">
                  <div>
                    <b>{operationPhaseLabel(operation)} · {operation.targetLabel}</b>
                    <span>{operation.impact.files} {operation.impact.files === 1 ? "file" : "files"}{#if operation.impact.folders} · {operation.impact.folders} {operation.impact.folders === 1 ? "folder" : "folders"}{/if}
                    {#if !operation.local && operation.impact.bytes > 0 && i === 0}
                      · {humanBytes(operation.progressBytes)} of {humanBytes(operation.impact.bytes)}
                    {:else}
                      · {humanBytes(operation.impact.bytes)}
                    {/if}
                    </span>
                    {#if !operation.local && operation.impact.bytes > 0 && i === 0}
                      <progress value={operation.progressBytes} max={operation.impact.bytes}></progress>
                    {/if}
                    {#if operation.error}<span class="ff-warning">{operation.error}</span>{/if}
                    {#if operation.retryCondition}<span>{operation.retryCondition}</span>{/if}
                  </div>
                  {#if operationCanCancel(operation.phase)}
                    <button onclick={() => cancelTransferOperation(operation.id)}>Cancel</button>
                  {:else if i !== 0}
                    <button aria-label="Dismiss operation" title="Dismiss" onclick={() => void dismissTransferOperation(operation.id)}>×</button>
                  {/if}
                </article>
              {:else if row.kind === "transfer"}
                {@const progress = row.progress}
                <article class="ff-task">
                  <div>
                    <b title={progress.path}>{progress.path.split("/").pop()}</b>
                    <span>{progress.direction} · {app.catalog.nodes.find(n=>canonicalDeviceId(n.id)===canonicalDeviceId(progress.peer))?.label || progress.peer.slice(0,10)} · {humanBytes(progress.sent)} of {humanBytes(progress.total)}</span>
                    <progress value={progress.sent} max={progress.total || 1}></progress>
                  </div>
                </article>
              {:else}
                <article class="ff-task">
                  <div>
                    <b title={row.record.path}>{row.record.path.split("/").pop()}</b>
                    <span class:ff-warning={i === 1}>{row.record.detail}{row.time ? " · " + new Date(row.time).toLocaleString() : ""}</span>
                  </div>
                </article>
              {/if}
            {/each}
          {/if}
        {/each}
        {#if transferOperations.some(op => ["complete", "failed", "cancelled"].includes(op.phase))}
          <button onclick={() => void clearFinishedTransferOperations()}>Clear finished transfers</button>
        {/if}
      </div>
    </aside>
  {/if}

  {#if context?.removal}
    {@const pending = context.removal}
    {@const permanent = pending.plan.kind === "remote"}
    <div class="context-menu item-menu removal-menu" use:fitMenu style={`left:${context.x}px;top:${context.y}px`}
      role="group" aria-labelledby="removal-title" aria-describedby="removal-target">
      <strong id="removal-title">{permanent ? "Delete permanently?" : app.browserWorkspace ? "Delete from browser?" : `Move to ${trashName}?`}</strong>
      <span id="removal-target">
        <bdi>{pending.subject}</bdi>
        {#if permanent}
          <small>On {context.item.binding.deviceLabel}. This can’t be undone.</small>
        {:else if !app.browserWorkspace && context.item.logicalPath}
          <small>This removes {pending.plan.targets.length === 1 ? "it" : "them"} from Fleetfiles on all devices.</small>
        {/if}
      </span>
      <div class="menu-row">
        <button onclick={() => { context = null; }}>Cancel</button>
        <button class="danger" disabled={fileOperationBusy} onclick={confirmRemoval}>
          {permanent ? "Delete permanently" : app.browserWorkspace ? "Delete from browser" : `Move to ${trashName}`}
        </button>
      </div>
    </div>
  {:else if context}
    {@const target = context.item}
    {@const native = nativeAction(target, selectedIds.size)}
    <div class="context-menu item-menu" use:fitMenu style={`left:${context.x}px;top:${context.y}px`} role="menu">
      {#if context.item.logicalPath}
        {@render storageTools(context.item, storageSelection)}
        <hr/>
        {#if !app.browserWorkspace && platform === "windows" && native}
          <button class="shell-menu" disabled={openingEntryIds.has(target.id)} title={native === "direct" ? "Shift + right-click for the Windows context menu" : undefined}
            onclick={() => void nativeFileAction(target, "menu")}>
            <Icon name="list" size={16}/>
            {native === "download" ? "Download for Windows menu…" : "Windows context menu…"}
          </button>
        {/if}
      {/if}
      <button disabled={!!web && !!context.item.logicalPath && !context.item.dir && !onlineHosts} onclick={() => { void open(context!.item); context = null; }}>{app.browserWorkspace && !context.item.dir ? "Download" : "Open"}</button>
      {#if !app.browserWorkspace && platform === "macos" && !context.item.dir && context.item.binding.kind === "local" && (context.item.logicalPath || nativeEntryPath(context.item))}
        <button onclick={() => { void openWithApplication(context!.item); }}>Open With…</button>
      {/if}
      {#if context.item.logicalPath && !context.item.dir}
        <button onclick={() => { void showVersionHistory(context!.item); }}>Version history</button>
      {/if}
      {#if !app.browserWorkspace && context.item.binding.kind === "local" && !context.item.computerNode}
        <button disabled={!native || openingEntryIds.has(target.id)} onclick={() => void nativeFileAction(target, "reveal")}>
          {native === "download" ? "Download and show in" : "Show in"} {nativeBrowserName()}
        </button>
      {:else if !app.browserWorkspace}
        <button disabled>Available through {context.item.binding.deviceLabel}</button>
      {/if}
      {#if !context.item.virtualItem}
        <hr />
        <div class="menu-row">
          <button disabled={attachmentFolder(target)} onclick={() => { beginItemRename(target); context = null; }}>Rename</button>
          <button disabled={attachmentFolder(target)} onclick={() => { void copyOrCutSelection("move", target); }}>Cut</button>
          <button onclick={() => { void copyOrCutSelection("copy", target); }}>Copy</button>
        </div>
        {#if context.item.dir && context.item.binding.kind === "local"}
          <button onclick={() => { void pasteFiles(context!.item); }}>Paste into folder</button>
        {/if}
        {#if canUndoFileOperation || canRedoFileOperation}
          <div class="menu-row">
            <button disabled={!canUndoFileOperation || fileOperationBusy} onclick={() => { void undoFileOperation(); }}>Undo</button>
            <button disabled={!canRedoFileOperation || fileOperationBusy} onclick={() => { void redoFileOperation(); }}>Redo</button>
          </div>
        {/if}
        <button onclick={() => { void navigator.clipboard.writeText(context!.item.path); context = null; }}>Copy path</button>
        <hr />
        <button class="danger" disabled={fileOperationBusy || attachmentFolder(target)}
          onclick={(event) => requestRemoval([target], event.currentTarget.closest(".item-menu"))}>
          {target.binding.kind === "remote" ? "Delete from device" : app.browserWorkspace ? "Delete from browser" : `Move to ${trashName}`}
        </button>
      {/if}
    </div>
  {/if}

  {#if removedPaths}
    <div class="version-history-backdrop" role="presentation" onclick={() => removedPaths = null}>
      <dialog open class="version-history-dialog" aria-label="Restore removed files" onclick={e => e.stopPropagation()}>
        <header><strong>Restore removed files</strong><button aria-label="Close" onclick={() => removedPaths = null}>×</button></header>
        <input type="search" aria-label="Search removed files" placeholder="Search removed files" bind:value={removedFilter} />
        <ol>
          {#each removedPaths.filter(name => name.toLowerCase().includes(removedFilter.toLowerCase())).slice(0,100) as name}
            <li><button onclick={() => inspectRemoved(name)}>{name.slice(8)}</button></li>
          {:else}<li>No matching files.</li>{/each}
        </ol>
      </dialog>
    </div>
  {/if}

  {#if versionHistoryTarget}
    <div class="version-history-backdrop" role="presentation" onclick={() => { versionHistoryTarget = null; }}>
      <dialog open class="version-history-dialog" aria-label={"Version history for " + displayName(versionHistoryTarget)} onclick={(event) => event.stopPropagation()}>
        <header>
          <div><strong>Version history</strong><span>{displayName(versionHistoryTarget)}</span></div>
          <button aria-label="Close version history" onclick={() => { versionHistoryTarget = null; }}>×</button>
        </header>
        {#if versionHistoryLoading && versionHistoryEntries.length === 0}
          <p class="version-history-empty">Loading history…</p>
        {:else if versionHistoryEntries.length === 0}
          <p class="version-history-empty">No recorded versions yet.</p>
        {:else}
          <ol>
            {#each versionHistoryEntries as version, index (version.version.counter + ":" + version.version.actor)}
              <li>
                <div>
                  <strong>{index === 0 && (!web || web.index.get(version.path)) ? "Current version" : "Version " + version.version.counter}</strong>
                  {#if version.recordedAt}<span>{new Date(version.recordedAt * 1000).toLocaleString()}</span>
                  {:else}<span>{app.machineByAnyId(version.version.actor)?.label || version.version.actor.slice(0,9)}</span>{/if}
                </div>
                <div class="version-history-meta">
                  <span>{version.tombstone ? "Deleted" : humanBytes(version.size)}</span>
                  {#if web && !version.tombstone && version.kind === "file"}
                    <button disabled={!onlineHosts} onclick={() => downloadFleetItem(versionHistoryTarget!, version).catch(e => app.toast("warn",String(e)))}>Download</button>
                  {:else if !web}
                  <span class:available={version.contentAvailable}>{version.contentAvailable ? "Available locally" : "Fetch from fleet on restore"}</span>
                  {/if}
                  {#if (index > 0 || (web && !web.index.get(version.path))) && !version.tombstone && version.kind === "file"}
                    <button disabled={!!web && !onlineHosts} onclick={() => { void restoreHistoricalVersion(version); }}>Restore as current</button>
                  {/if}
                </div>
              </li>
            {/each}
          </ol>
        {/if}
        <footer>{web ? (onlineHosts ? "Restoring makes a new version for your fleet." : "Bring a fleet computer online to download or restore a version.") : "The fleet keeps current files first and removes the oldest historical versions when it needs space."}</footer>
      </dialog>
    </div>
  {/if}
</section>

<style>
  .browser-places { display: grid; gap: 6px; padding: 4px 8px; }
  .browser-places h3 { margin: 12px 0 2px; font-size: 0.93em; }
  .browser-places small { color: var(--muted); font-size: 0.9em; margin: 0; line-height: 1.45; }
  .browser-places button { text-align: left; overflow-wrap: anywhere; padding: 8px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--ink); }
  .browser-places button :global(svg) { vertical-align: middle; margin-right: 4px; }
  .browser-places button:hover:not(:disabled), .browser-places button.active { background: var(--accent-soft); color: var(--accent-ink); border-color: color-mix(in srgb, var(--accent) 36%, transparent); }
  .browser-places small { display: block; margin: 3px 0 0 16px; }

  .files-workspace {
    position: relative;
    --ui-font-unit: var(--tasks-font-unit, 1rem);
    font-size: var(--ui-font-unit);
    --sidebar-cap: max(2.5rem, calc((100% - 9rem) / 2));
    --navigator-track: min(var(--places-width, 14rem), var(--sidebar-cap));
    --preview-track: min(var(--preview-width, 18rem), var(--sidebar-cap));
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: grid;
    grid-template: auto minmax(0, 1fr) / var(--navigator-track) minmax(0, 1fr) var(--preview-track);
    background: var(--bg);
    overflow: hidden;
    container-type: inline-size;
  }
  .files-workspace.storage-attention { grid-template-rows: auto auto minmax(0, 1fr); }
  .files-workspace.preview-hidden { --preview-track: 2.5rem; }
  .files-workspace.places-hidden { --navigator-track: 2.5rem; }
  button, input { font: inherit; }
  .filebar { grid-column: 1 / -1; display: flex; align-items: center; gap: .35rem; padding: .45rem .6rem; border-bottom: 1px solid var(--line); background: var(--surface); z-index: 4; }
  .opening-status { color: var(--ink-soft); font-size: calc(.76 * var(--ui-font-unit, 1rem)); white-space: nowrap; }
  .filebar > button, .switch button, .native-open, .icon-size { border: 1px solid var(--line); border-radius: 7px; background: var(--surface-2); color: var(--ink); min-height: 2rem; padding: .3rem .55rem; }
  .filebar > button:disabled { opacity: .35; }
  .filebar > button.active { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-ink); box-shadow: inset 0 0 0 1px var(--accent); }
  .crumb { min-width: 8rem; flex: 1; padding: .45rem .65rem; border: 1px solid var(--line); border-radius: 7px; background: var(--bg); color: var(--ink-soft); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: calc(.78 * var(--ui-font-unit, 1rem)); }
  .search-control { position: relative; flex: 0 1 min(15rem, 20vw); width: min(15rem, 20vw); min-width: 8.5rem; }
  .search { box-sizing: border-box; width: 100%; padding: .45rem 2rem .45rem .65rem; border: 1px solid var(--line); border-radius: 7px; background: var(--bg); color: var(--ink); }
  .search-scope-toggle { position: absolute; z-index: 1; top: 1px; right: 1px; bottom: 1px; width: 1.85rem; display: grid; place-items: center; padding: 0; border: 0; border-left: 1px solid transparent; border-radius: 0 6px 6px 0; background: transparent; color: var(--ink-faint); }
  .search-scope-toggle:hover:not(:disabled), .search-scope-toggle[aria-expanded="true"] { border-left-color: var(--line); background: var(--surface-2); color: var(--ink); }
  .search-scope-toggle:disabled { opacity: .35; }
  .search-scope-toggle svg { width: .7rem; height: .45rem; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
  .search-scope-menu { position: absolute; z-index: 30; top: calc(100% + .35rem); right: 0; min-width: 12rem; display: grid; gap: .1rem; padding: .35rem; border: 1px solid var(--line-strong); border-radius: 9px; background: var(--surface-2); box-shadow: var(--shadow-lg); }
  .search-scope-menu button { display: grid; grid-template-columns: 1rem 1fr; align-items: center; gap: .4rem; width: 100%; padding: .48rem .55rem; border: 0; border-radius: 6px; background: transparent; color: var(--ink); text-align: left; white-space: nowrap; }
  .search-scope-menu button:hover, .search-scope-menu button.active { background: var(--accent-soft); color: var(--accent-ink); }
  .switch { display: inline-flex; padding: 2px; border: 1px solid var(--line); border-radius: 8px; }
  .switch button { border: 0; background: transparent; min-height: 1.65rem; }
  .switch button.active { background: var(--accent-soft); color: var(--accent-ink); }
  .places, .preview { position: relative; min-width: 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; background: var(--surface); padding: 0; }
  .places { display: flex; flex-direction: column; border-right: 1px solid var(--line); }
  .preview { border-left: 1px solid var(--line); }
  .sidebar-head { flex: 0 0 auto; min-height: 2.65rem; display: flex; align-items: center; justify-content: space-between; gap: .4rem; padding: .45rem .55rem; border-bottom: 1px solid var(--line); color: var(--ink-soft); font-size: calc(.76 * var(--ui-font-unit, 1rem)); white-space: nowrap; }
  .sidebar-head b { overflow: hidden; text-overflow: ellipsis; }
  .sidebar-toggle { flex: 0 0 1.65rem; width: 1.65rem; height: 1.65rem; padding: 0; border: 1px solid var(--line); border-radius: 6px; background: var(--surface-2); color: var(--ink-soft); }
  .sidebar-toggle:hover { color: var(--ink); border-color: var(--line-strong); }
  .sidebar-body { flex: 1; min-height: 0; overflow: auto; padding: .8rem; }
  .navigator-content { display: flex; flex-direction: column; min-height: 100%; }
  .places.collapsed, .preview.collapsed { padding: 0; }
  .places.collapsed .sidebar-head, .preview.collapsed .sidebar-head { justify-content: center; padding-inline: .25rem; border-bottom: 0; }
  .places.collapsed .sidebar-head b, .preview.collapsed .sidebar-head b, .places.collapsed .resize-edge, .preview.collapsed .resize-edge { display: none; }
  .places.collapsed .sidebar-toggle, .preview.collapsed .sidebar-toggle { flex-basis: 1.8rem; width: 1.8rem; }
  .resize-edge { position: absolute; top: 0; bottom: 0; z-index: 5; width: 7px; padding: 0; border: 0; border-radius: 0; background: transparent; cursor: ew-resize; }
  .resize-edge:hover { background: var(--accent-soft); }
  .places .places-edge { right: 0; width: 7px; }
  .preview .preview-edge { left: 0; width: 7px; }
  .navigator-content h3 { margin: 1rem .5rem .35rem; color: var(--ink-faint); font-size: calc(.66 * var(--ui-font-unit, 1rem)); text-transform: uppercase; letter-spacing: .09em; }
  .navigator-content > button, .computer-tree > button { width: 100%; display: flex; gap: .6rem; align-items: center; padding: .48rem .55rem; border: 0; border-radius: 7px; background: transparent; color: var(--ink-soft); text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .navigator-content > button:hover, .computer-tree > button:hover, .computer-tree > button.active { background: var(--surface-2); color: var(--ink); }
  .mapped-drives { min-width: 0; padding-bottom: .65rem; }
  .mapped-drive-group h4 { margin: .45rem .55rem .15rem; color: var(--ink-soft); font-size: calc(.72 * var(--ui-font-unit, 1rem)); }
  .mapped-drive {
    width: 100%; min-width: 0; display: flex; align-items: center; gap: .5rem;
    padding: .36rem .55rem; border: 0; border-radius: 7px; background: transparent;
    color: var(--ink); text-align: left; font-size: calc(.8 * var(--ui-font-unit, 1rem));
  }
  .mapped-drive:hover:not(:disabled), .mapped-drive.current { background: var(--surface-2); }
  .mapped-drive.current { color: var(--accent-ink); }
  .mapped-drive:disabled { color: var(--ink-faint); }
  .mapped-drive-copy { min-width: 0; display: grid; gap: .12rem; }
  .mapped-drive-copy > * { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mapped-drive-copy small { color: var(--ink-faint); font-size: calc(.67 * var(--ui-font-unit, 1rem)); }
  .computer-tree { display: flex; flex-direction: column; margin: .1rem 0 .15rem .72rem; padding-left: .42rem; border-left: 1px solid var(--line); }
  .computer-tree > button { position: relative; }
  .computer-tree > button::before { content: ""; position: absolute; left: -.43rem; width: .43rem; border-top: 1px solid var(--line); }
  .computer-tree > button span { flex: 0 0 auto; color: var(--ink-faint); }
  .computer-tree .tree-expander { width: .72rem; margin-right: -.36rem; font-size: calc(.78 * var(--ui-font-unit, 1rem)); text-align: center; }
  .location-branch { display: flex; flex-direction: column; margin: 0 0 .25rem 1.42rem; padding-left: .42rem; border-left: 1px solid var(--line); }
  .tree-root-row { min-width: 0; display: grid; grid-template-columns: 1.25rem minmax(0, 1fr); align-items: center; }
  .tree-root-row > button { border: 0; background: transparent; color: var(--ink-soft); }
  .tree-expander-control { width: 1.25rem; height: 2rem; padding: 0; border-radius: 6px !important; color: var(--ink-faint) !important; }
  .tree-expander-control:hover { background: var(--surface-2) !important; color: var(--ink) !important; }
  .tree-root-row .tree-root { min-width: 0; display: flex; align-items: center; gap: .55rem; padding: .48rem .42rem; border-radius: 7px; overflow: hidden; text-align: left; text-overflow: ellipsis; white-space: nowrap; }
  .tree-root-row .tree-root:hover, .tree-root-row .tree-root.current { background: var(--surface-2); color: var(--ink); }
  .fleet-folder-tree { display: flex; flex-direction: column; margin: .08rem 0 .25rem .58rem; padding-left: .24rem; border-left: 1px solid var(--line); }
  .fleet-folder-row { min-width: 0; display: grid; grid-template-columns: 1.15rem minmax(0, 1fr); align-items: center; margin-left: calc(var(--tree-depth) * .72rem); }
  .fleet-folder-row button { min-width: 0; border: 0; background: transparent; color: var(--ink-faint); }
  .folder-expander { width: 1.15rem; height: 1.75rem; padding: 0; border-radius: 5px !important; font-size: calc(.72 * var(--ui-font-unit, 1rem)); }
  .folder-expander:hover:not(:disabled) { background: var(--surface-2); color: var(--ink); }
  .folder-label { display: flex; align-items: center; gap: .4rem; padding: .34rem .4rem; border-radius: 6px !important; overflow: hidden; text-align: left; text-overflow: ellipsis; white-space: nowrap; }
  .folder-label span { flex: 0 0 auto; }
  .folder-label:hover, .folder-label.current { background: var(--surface-2); color: var(--ink); }
  .folder-label.current { font-weight: 650; }
  .navigator-load-more { margin-left: calc(.95rem + var(--tree-depth, 0) * .72rem); padding: .3rem .42rem; border: 0; border-radius: 6px; background: transparent; color: var(--accent-ink); text-align: left; font-size: calc(.68 * var(--ui-font-unit, 1rem)); }
  .navigator-load-more:hover:not(:disabled) { background: var(--accent-soft); }
  .navigator-load-more.root-more { --tree-depth: 0; }
  .location-branch button { --tree-depth: 0; min-width: 0; display: flex; gap: .35rem; align-items: center; padding: .34rem .45rem .34rem calc(.45rem + var(--tree-depth) * .72rem); border: 0; border-radius: 6px; background: transparent; color: var(--ink-faint); text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .location-branch button:hover, .location-branch button.current { background: var(--surface-2); color: var(--ink); }
  .location-branch button.current { color: var(--ink); font-weight: 600; }
  .computer-tree > button.active { color: var(--accent-ink); }
  .navigator-content button.transfer-target { color: var(--accent-ink); background: var(--accent-soft); box-shadow: inset 0 0 0 1px var(--accent); }
  .computer-tree > button.offline, .file-tile.offline, .detail-row.offline { opacity: .52; }
  .navigator-content p { color: var(--ink-faint); font-size: calc(.72 * var(--ui-font-unit, 1rem)); padding: 0 .5rem; line-height: 1.4; }
  .background-control { display: flex; gap: .25rem; margin-top: auto; padding-top: .9rem; border-top: 1px solid var(--line); }.background-control button { display: flex; align-items: center; gap: .6rem; flex: 1; padding: .48rem .55rem; border: 0; border-radius: 7px; background: transparent; color: var(--ink-soft); text-align: left; }.background-control button:hover { background: var(--surface-2); color: var(--ink); }.background-control .clear-background { flex: 0 0 auto; width: 2rem; justify-content: center; }
  .browser { min-width: 0; min-height: 0; position: relative; overflow: hidden; background-color: var(--bg); background-image: var(--files-wallpaper, none); background-position: center; background-repeat: no-repeat; background-size: cover; }
  .local-copies-banner { position: absolute; z-index: 105; inset: 0 0 auto 0; min-height: 3.7rem; box-sizing: border-box; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .75rem; padding: .62rem .85rem; border-bottom: 1px solid color-mix(in oklab, var(--accent) 55%, var(--line)); background: color-mix(in oklab, var(--surface) 92%, var(--accent-soft)); box-shadow: var(--shadow-sm); }
  .local-copies-mark { display: grid; place-items: center; width: 1.9rem; height: 1.9rem; border: 1px solid var(--accent); border-radius: 50%; color: var(--accent-ink); background: var(--accent-soft); font-weight: 900; }
  .local-copies-banner div { min-width: 0; display: grid; gap: .12rem; }
  .local-copies-banner strong { color: var(--ink); font-size: calc(.82 * var(--ui-font-unit, 1rem)); letter-spacing: .01em; }
  .local-copies-banner div span { overflow: hidden; color: var(--ink-soft); font-size: calc(.7 * var(--ui-font-unit, 1rem)); text-overflow: ellipsis; white-space: nowrap; }
  .local-copies-banner button { padding: .4rem .65rem; border: 1px solid var(--line-strong); border-radius: 7px; background: var(--surface-2); color: var(--ink); font-size: calc(.72 * var(--ui-font-unit, 1rem)); font-weight: 700; white-space: nowrap; }
  .browser.local-copies .viewport, .browser.local-copies .details { top: 3.7rem; }
  .browser.local-copies .native-drop-hint { top: 4.35rem; }
  .native-drop-hint { position: absolute; z-index: 110; left: 50%; top: 1rem; transform: translateX(-50%); max-width: calc(100% - 2rem); padding: .5rem .8rem; border: 1px solid var(--accent); border-radius: 999px; color: var(--accent-ink); background: color-mix(in oklab, var(--surface) 90%, transparent); box-shadow: var(--shadow-lg); pointer-events: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tree-section-toggle { margin-top: .45rem; color: var(--ink-faint) !important; font-size: calc(.66 * var(--ui-font-unit, 1rem)); font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
  .tree-section-toggle span { flex: 0 0 .72rem; text-align: center; }
  .viewport { position: absolute; inset: 0; overflow: hidden; touch-action: none; cursor: default; }
  .world { position: absolute; inset: 0; transform-origin: 0 0; }
  .canvas-frame { position: absolute; z-index: 0; border: 1px solid oklch(0.62 .2 292 / .55); border-radius: 15px; background: oklch(0.62 .2 292 / .08); box-shadow: inset 0 0 0 1px oklch(1 0 0 / .025); padding: .55rem; }
  .frame-titlebar { position: relative; z-index: 3; display: flex; align-items: center; gap: .35rem; min-height: 1.45rem; cursor: grab; touch-action: none; }
  .frame-titlebar:active { cursor: grabbing; }
  .frame-title-label { flex: 0 1 auto; width: max-content; max-width: calc(100% - 2rem); overflow: hidden; padding: 0; border: 0; background: transparent; color: var(--c-share-ink); font-weight: 750; text-align: left; text-overflow: ellipsis; white-space: nowrap; cursor: text; }
  .frame-title-input { flex: 1; min-width: 0; width: auto; padding: .1rem .2rem; border: 1px solid var(--accent); border-radius: 4px; background: var(--surface); color: var(--c-share-ink); font-weight: 750; }
  .frame-delete { flex: 0 0 auto; margin-left: auto; padding: 0 .2rem; border: 0; background: transparent; color: var(--ink-faint); }
  .canvas-frame .resize-handle { position: absolute; right: 3px; bottom: 3px; width: 15px; height: 15px; cursor: nwse-resize; border: 0; border-right: 2px solid var(--c-share-ink); border-bottom: 2px solid var(--c-share-ink); opacity: .65; }
  .file-tile { position: absolute; z-index: 2; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; gap: .3rem; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--ink); padding: .24rem .35rem; touch-action: none; }
  .file-tile:hover { background: oklch(1 0 0 / .05); }.file-tile.selected { z-index: 4; background: var(--accent-soft); border-color: var(--accent); }
  /* Keep fallback glyph leading and intrinsic image sizes inside the reserved icon square. */
  .file-icon { flex: 0 0 auto; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); place-items: center; line-height: 1; filter: drop-shadow(0 3px 4px oklch(0 0 0 / .28)); overflow: hidden; border-radius: 5px; }
  .file-icon img { width: 100%; height: 100%; object-fit: contain; }.file-label { width: 100%; min-height: 2.35em; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; text-align: center; font-size: calc(.78 * var(--ui-font-unit, 1rem)); font-weight: 500; line-height: 1.18; overflow-wrap: anywhere; text-shadow: 0 1px 3px var(--bg); }.file-tile.selected .file-label { display: block; min-height: 0; overflow: visible; -webkit-line-clamp: unset; line-clamp: unset; padding: .08rem .15rem; border-radius: 3px; background: var(--accent-soft); }.file-rename-input { position: relative; z-index: 4; box-sizing: border-box; width: 100%; min-height: 1.55rem; padding: .12rem .2rem; border: 1px solid var(--accent); border-radius: 2px; background: white; color: #111; text-align: center; font-size: calc(.78 * var(--ui-font-unit, 1rem)); line-height: 1.2; user-select: text; }
  .file-tile { -webkit-user-select: none; user-select: none; }
  .file-icon img { pointer-events: none; -webkit-user-drag: none; }
  .empty { position: absolute; inset: 0; display: grid; place-items: center; color: var(--ink-faint); pointer-events: none; }
  .selection-marquee { position: absolute; z-index: 5; border: 1px solid var(--accent); background: var(--accent-soft); pointer-events: none; }
  .zoom-control { position: absolute; right: .7rem; bottom: .7rem; z-index: 8; }
  .zoom { padding: .3rem .55rem; border: 1px solid var(--line-strong); border-radius: 6px; background: var(--surface); color: var(--ink-faint); font-size: calc(.68 * var(--ui-font-unit, 1rem)); }
  .zoom-menu { position: absolute; right: 0; bottom: calc(100% + .35rem); min-width: 9rem; display: grid; padding: .35rem; border: 1px solid var(--line-strong); border-radius: 9px; background: var(--surface-2); box-shadow: var(--shadow); }
  .zoom-menu button { padding: .4rem .55rem; border: 0; border-radius: 6px; background: transparent; color: var(--ink); text-align: left; }
  .zoom-menu button:hover, .zoom-menu button.active { background: var(--accent-soft); }
  .zoom-menu hr { width: 100%; border: 0; border-top: 1px solid var(--line); }
  .canvas-page-sentinel { position: absolute; width: 2px; height: var(--file-tile-height, 5rem); pointer-events: none; }
  .details { position: absolute; inset: 0; overflow: auto; background: var(--surface); }.detail-head, .detail-row { box-sizing: border-box; display: grid; grid-template-columns: minmax(12rem, 1fr) 12rem 7rem 6rem; align-items: center; width: 100%; height: 36px; min-height: 36px; padding: 0 .8rem; border: 0; border-bottom: 1px solid var(--line); background: transparent; color: var(--ink-soft); text-align: left; font-size: calc(.76 * var(--ui-font-unit, 1rem)); }.detail-head { position: sticky; top: 0; z-index: 2; background: var(--surface-2); color: var(--ink-faint); font-weight: 700; }.detail-row:hover, .detail-row.selected { background: var(--accent-soft); color: var(--ink); }.detail-name { display: flex; align-items: center; gap: .6rem; min-width: 0; }.detail-name i { flex: 0 0 auto; display: grid; place-items: center; width: 1.4rem; height: 1.4rem; font-style: normal; font-size: calc(1.2 * var(--ui-font-unit, 1rem)); }.detail-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }.detail-row.selected .detail-label { overflow: visible; white-space: normal; overflow-wrap: anywhere; }.detail-rename-input { min-width: 0; flex: 1; padding: .18rem .3rem; border: 1px solid var(--accent); border-radius: 2px; background: white; color: #111; user-select: text; }.shell-icon { width: 100%; height: 100%; object-fit: contain; }
  .detail-spacer { width: 1px; pointer-events: none; }
  .details-page-sentinel { min-height: 1px; display: grid; place-items: center; color: var(--ink-faint); font-size: calc(.68 * var(--ui-font-unit, 1rem)); }
  .details-page-sentinel:not(:empty) { min-height: 1.8rem; }
  .detail-row { -webkit-user-select: none; user-select: none; touch-action: none; }
  .preview h2 { font-size: calc(.9 * var(--ui-font-unit, 1rem)); overflow-wrap: anywhere; }.preview .sidebar-body > p { color: var(--ink-faint); font-size: calc(.75 * var(--ui-font-unit, 1rem)); }.preview-art { aspect-ratio: 4/3; border-radius: 10px; background: var(--bg); display: grid; place-items: center; overflow: hidden; }.preview-art span { font-size: calc(4 * var(--ui-font-unit, 1rem)); }.preview-art img { width: 100%; height: 100%; object-fit: contain; }.preview pre { max-height: 16rem; overflow: auto; white-space: pre-wrap; font: calc(.7 * var(--ui-font-unit, 1rem))/1.45 var(--mono); background: var(--bg); padding: .7rem; border-radius: 8px; }.preview dl { display: grid; grid-template-columns: 4rem 1fr; gap: .45rem; font-size: calc(.7 * var(--ui-font-unit, 1rem)); }.preview dt { color: var(--ink-faint); }.preview dd { margin: 0; overflow-wrap: anywhere; }.native-open { width: 100%; margin-top: .7rem; }.preview-empty { height: 100%; display: grid; place-content: center; justify-items: center; text-align: center; color: var(--ink-faint); }.preview-empty span { font-size: calc(2.5 * var(--ui-font-unit, 1rem)); }.preview-empty p { max-width: 12rem; font-size: calc(.75 * var(--ui-font-unit, 1rem)); }
  .context-menu { position: fixed; z-index: 102; min-width: 13rem; padding: .35rem; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--surface-2); box-shadow: var(--shadow-lg); }.context-menu button { display: block; width: 100%; padding: .48rem .6rem; border: 0; border-radius: 6px; background: transparent; color: var(--ink); text-align: left; }.context-menu button:hover:not(:disabled) { background: var(--accent-soft); }.context-menu button:disabled { opacity: .4; }.context-menu .danger { color: var(--danger); }.context-menu hr { border: 0; border-top: 1px solid var(--line); }
  .version-history-backdrop { position: fixed; inset: 0; z-index: 130; display: grid; place-items: center; padding: 2rem; background: color-mix(in srgb, #000 45%, transparent); }
  .version-history-dialog { width: min(36rem, 92vw); max-height: min(42rem, 86vh); display: flex; flex-direction: column; border: 1px solid var(--line-strong); border-radius: 14px; background: var(--surface); box-shadow: var(--shadow-lg); overflow: hidden; }
  .version-history-dialog header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 1rem 1.1rem; border-bottom: 1px solid var(--line); }
  .version-history-dialog header div { display: grid; gap: .15rem; }.version-history-dialog header span { color: var(--muted); font-size: calc(.85 * var(--ui-font-unit, 1rem)); }.version-history-dialog header button { border: 0; background: transparent; color: var(--ink); font-size: calc(1.5 * var(--ui-font-unit, 1rem)); }
  .version-history-dialog input { margin: .6rem 1rem; padding: .5rem; color:var(--ink); border:1px solid var(--line); border-radius:.5rem; background:var(--bg); }
  .version-history-dialog button, .version-history-dialog header span { overflow-wrap:anywhere; }
  .version-history-dialog button:disabled,.native-open:disabled { opacity:.5; }
  .version-history-dialog li > button { background:var(--surface-2); border:1px solid var(--line); padding:.6rem; text-align:left; color:var(--ink); border-radius:.5rem; width:100%; }
  .version-history-dialog li > button:hover { color:var(--accent-ink); border-color:var(--accent); }
  .version-history-dialog ol { list-style: none; margin: 0; padding: .4rem 1rem; overflow: auto; }.version-history-dialog li { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: .7rem .1rem; border-bottom: 1px solid var(--line); }.version-history-dialog li > div { display: grid; gap: .18rem; }.version-history-dialog li span { color: var(--muted); font-size: calc(.8 * var(--ui-font-unit, 1rem)); }.version-history-meta { text-align: right; }.version-history-meta .available { color: var(--ok); }
  .version-history-meta button { margin-top: .25rem; border: 1px solid var(--line); border-radius: 6px; padding: .25rem .45rem; background: var(--surface-2); color: var(--ink); font-size: calc(.78 * var(--ui-font-unit, 1rem)); }
  .version-history-empty { padding: 2rem; color: var(--muted); text-align: center; }.version-history-dialog footer { padding: .8rem 1rem; border-top: 1px solid var(--line); color: var(--muted); font-size: calc(.78 * var(--ui-font-unit, 1rem)); }
  .sharing-canvas { position: absolute; inset: 0; overflow: auto; padding: 2rem; display: grid; grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); gap: 1.2rem; align-items: start; touch-action: none; }.share-map-help { grid-column: 1 / -1; margin: 0; color: var(--ink-faint); font-size: calc(.74 * var(--ui-font-unit, 1rem)); }.share-frame { position: relative; z-index: 2; min-width: 0; min-height: 12rem; overflow: hidden; padding: 1rem; border: 1px solid var(--line-strong); border-radius: 16px; background: oklch(0.18 .025 285 / .92); }.share-frame h2 { margin: 0 0 .35rem; overflow-wrap: anywhere; font-size: calc(1 * var(--ui-font-unit, 1rem)); }.share-frame > p { color: var(--ink-faint); overflow-wrap: anywhere; font-size: calc(.75 * var(--ui-font-unit, 1rem)); line-height: 1.45; }.canvas-frame.user { pointer-events: auto; z-index: 1; }
  @container (max-width: 65rem) { .search-control { display: none; } }
  @container (max-width: 47rem) { .filebar { overflow-x: auto; }.sharing-canvas { grid-template-columns: 1fr; }.switch:first-of-type { display: none; } }
  .empty div { display:grid; justify-items:center; gap:.6em; text-align:center; color:var(--ink-soft); font-size:.8em; padding:1em; }
  .empty strong { color:var(--ink); font-size:1.15em; }
  .empty :global(svg) { color:var(--m-storage); }
  .filebar > button,.switch button { display:inline-flex; align-items:center; justify-content:center; }
  .task-browser { --sidebar-cap: max(2.5rem, calc((100% - 17rem) / 2)); }
  .task-browser.places-hidden { --navigator-track:0px; }
  .task-browser.preview-hidden { --preview-track:0px; }
  .task-browser .collapsed { visibility:hidden; }
  .task-browser .filebar { padding:.56rem .65rem; gap:.23rem; flex-wrap:wrap; overflow:visible; }
  .task-browser .filebar > button,.task-browser .switch button { min-width:1.95rem; padding:.28rem;
    color:var(--ink-soft); font-size:.82em; border-color:transparent; background:transparent; }
  .task-browser .filebar button:enabled:hover { color:var(--ink); background:var(--surface-2); }
  .task-browser .filebar button.active,.task-browser .filebar button[aria-pressed=true] { background:var(--accent-soft); color:var(--accent-ink); }
  .task-browser .switch { display:inline-flex; border-color:var(--line-strong); }
  .task-browser .icon-size { font:inherit; font-size:.73em; max-width:8rem; color:var(--ink-soft); }
  .task-browser .search-control { display:block; min-width:10.5rem; }
  .task-browser .search-control > :global(svg) { position:absolute; top:50%; left:.58rem; transform:translateY(-50%); color:var(--ink-soft); }
  .task-browser .search,.task-browser .crumb { font-size:.76em; border-color:var(--line-strong); min-height:2.05rem; color:var(--ink); }
  .task-browser .search { padding-left:1.8rem; }
  .task-browser .crumb { margin-inline:.25rem; }
  .task-browser .search::placeholder { color:var(--ink-soft); }
  .task-browser .places .sidebar-body { padding:.55rem; font-size:.79em; }
  .task-browser .tree-root { font-weight:650; color:var(--ink); }
  .task-browser .folder-label { color:var(--ink-soft); }
  .task-browser .navigator-content :global(svg) { color:var(--m-storage); }
  .task-browser .navigator-content button.current { background:color-mix(in srgb,var(--m-storage) 12%,transparent); color:var(--m-storage); }
  .task-browser .tree-section-toggle { font-size:.9em; text-transform:none; letter-spacing:0; margin:0; color:var(--ink-soft)!important; }
  .task-browser .navigator-content h3 { display:flex; align-items:center; justify-content:space-between; color:var(--ink-soft);
    margin:.75em .4em .35em; padding-top:1em; border-top:1px solid var(--line); font-size:.83em; }
  .task-browser .mapped-drives h3 button { display:flex; background:none; border:none; padding:.2em; border-radius:.35em; }
  .task-browser .mapped-drives h3 button:hover { background:var(--surface-2); }
  .local-places button { border:0; width:100%; background:none; display:grid; gap:.28em .6em; align-items:center;
    grid-template-columns:auto minmax(0,1fr) auto; color:var(--ink); text-align:left; padding:.5em .6em; border-radius:.5em; }
  .local-places button:hover { background:var(--surface-2); }
  .local-places button span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .local-places small { color:var(--ink-soft); font-size:.8em; }
  .local-places :global(meter) { grid-column:2/-1; }
  .local-places .volume { margin-top:.24em; }
  .task-browser .browser { container:files-area / inline-size; isolation:isolate; }
  .task-browser .details { background:var(--bg); }
  .task-browser .detail-head { color:var(--ink-soft); background:var(--surface); }
  .task-browser .detail-row .detail-name { color:var(--ink); font-weight:550; padding-right:.5em; }
  /* The details list virtualizes fixed-height rows. Keep long labels inside their row. */
  .task-browser .detail-row.selected .detail-label,
  .task-browser.compact .detail-row .detail-label {
    display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2;
    overflow:hidden; overflow-wrap:anywhere; white-space:normal; line-height:min(1.2em,17px);
  }
  .task-browser .detail-row > span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .task-browser .preview dl { grid-template-columns: minmax(4em,auto) minmax(0,1fr); color:var(--ink); }
  .task-browser .preview dt { color:var(--ink-soft); }
  @container files-area (max-width:40rem) {
    .task-browser :is(.detail-row,.detail-head) { grid-template-columns:minmax(0,1fr) 10rem 5.5rem; }
    .task-browser :is(.detail-row,.detail-head) > span:nth-child(3) { display:none; }
  }
  @container files-area (max-width:30rem) {
    .task-browser :is(.detail-row,.detail-head) { grid-template-columns:minmax(0,1fr) 5em; }
    .task-browser :is(.detail-row,.detail-head) > span:nth-child(2) { display:none; }
  }
  @container (max-width:57rem) {
    .task-browser .crumb { flex-basis:calc(100% - 12.5rem); }
    .task-browser .search-control { flex:1; }
  }
  .task-browser.compact { grid-template-columns:minmax(0,1fr); }
  .task-browser.compact :is(.browser,.places,.preview) { grid-area:-2 / 1 / -1 / -1; }
  .task-browser.compact :is(.places,.preview) { width:min(17rem,88%); z-index:3; box-shadow:var(--shadow-lg); }
  .task-browser.compact .preview { justify-self:end; }
  .task-browser.compact .resize-edge { display:none; }
  /* Give space back to the address and search fields before tools wrap. */
  .task-browser:not(.compact) .webbar .search-control { flex:1 1 10.5rem; max-width:15rem; }
  .task-browser:not(.compact) .webbar .crumb { flex:2 1 10rem; }
  @container (max-width:57rem) {
    .task-browser:not(.compact) .webbar .crumb { flex-basis:calc(100% - 12.5rem); }
    .task-browser:not(.compact) .webbar .search-control { max-width:none; min-width:8rem; flex-basis:8rem; }
  }
  @container (max-width:41rem) {
    .task-browser .webbar .ff-sync span { display:none; }
  }
  .web-files .file-tile { padding-inline:.1rem; }
  .web-files .file-label { text-wrap:balance; }
  .webbar .sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .task-browser.compact .webbar {
    display:grid; grid-template-columns:repeat(6,minmax(0,1fr)); grid-auto-flow:row;
    align-items:center; gap:.22rem; padding:.38rem .55rem;
  }
  .task-browser.compact .webbar > button { min-width:0; min-height:2.25rem; }
  .webbar > button.file-upload { display:inline-flex; align-items:center; justify-content:center; }
  .task-browser.compact .webbar [title="Preview"] { grid-column:6; grid-row:1; }
  .task-browser.compact .webbar .crumb { grid-column:1/4; grid-row:2; margin:0; width:100%; min-width:0; }
  .task-browser.compact .webbar .search-control { grid-column:4/-1; grid-row:2; min-width:0; width:100%; }
  .task-browser.compact .webbar .search { min-width:0; width:100%; }
  .task-browser.compact .webbar .switch { grid-column:1/3; grid-row:3; }
  .task-browser.compact .webbar .switch button { flex:1; min-width:0; }
  .task-browser.compact .webbar .file-upload { grid-column:4; grid-row:3; }
  .task-browser.compact .webbar [title="New folder"] { grid-column:5; grid-row:3; }
  .task-browser.compact .webbar .workspace-menu-button { grid-column:6; grid-row:3; }
  .task-browser.compact .webbar .ff-sync { grid-column:3; grid-row:3; padding:0; gap:2px; }
  .task-browser.compact .webbar .ff-sync span { display:none; }
  .task-browser .context-menu { font-size:.84em; }
  .task-browser .mapped-drive-copy small,.task-browser .navigator-content p { color:var(--ink-soft); }
  @container (max-width:39rem) {
    .task-browser .filebar { padding:.36rem; gap:.18rem; }
    .task-browser .filebar > button,.task-browser .switch button { min-width:1.7rem; padding:.12rem; }
    .task-browser .icon-size { max-width:6rem; }
    .task-browser .search-control { min-width:9rem; }
  }
  .share-frame.partner { border-color: var(--c-share); }.share-frame h3 { margin: 1rem 0 .45rem; color: var(--ink-faint); font-size: calc(.68 * var(--ui-font-unit, 1rem)); text-transform: uppercase; letter-spacing: .08em; }.share-items { min-width: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(5.2rem, 1fr)); gap: .5rem; }.share-file { min-width: 0; min-height: 5.75rem; overflow: hidden; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .25rem; padding: .45rem; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--ink); text-align: center; }.share-file:hover { border-color: var(--line-strong); background: var(--surface-2); }.share-file i { font-style: normal; font-size: calc(2 * var(--ui-font-unit, 1rem)); }.share-file span { max-width: 100%; min-height: 2.4em; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; font-size: calc(.68 * var(--ui-font-unit, 1rem)); line-height: 1.2; }
  .file-tile.transfer-target { border-color: var(--accent); background: color-mix(in oklab, var(--accent-soft) 82%, transparent); box-shadow: 0 0 0 3px color-mix(in oklab, var(--accent) 28%, transparent); }
  .transfer-shade { position: fixed; inset: 0; z-index: 160; display: grid; place-items: center; padding: 1rem; background: oklch(0 0 0 / .48); backdrop-filter: blur(2px); }
  .transfer-dialog { box-sizing: border-box; width: min(34rem, 100%); padding: 1.1rem; border: 1px solid var(--line-strong); border-radius: 14px; background: var(--surface); color: var(--ink); box-shadow: var(--shadow-lg); }
  .transfer-dialog h2 { margin: 0 0 .8rem; font-size: calc(1.05 * var(--ui-font-unit, 1rem)); }
  .conflict-dialog { width: min(32rem, calc(100vw - 2rem)); margin: auto; }
  .conflict-dialog::backdrop { background: rgb(0 0 0 / .55); }
  .conflict-dialog p { overflow-wrap: anywhere; }
  .conflict-repeat { display: flex; align-items: center; gap: .4rem; color: var(--ink-soft); font-size: calc(.8 * var(--ui-font-unit, 1rem)); }
  .transfer-dialog > p { color: var(--ink-soft); font-size: calc(.78 * var(--ui-font-unit, 1rem)); line-height: 1.45; }
  .impact-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: .55rem; margin: .65rem 0; }.impact-grid span { display: grid; gap: .12rem; padding: .7rem; border: 1px solid var(--line); border-radius: 9px; color: var(--ink-faint); font-size: calc(.7 * var(--ui-font-unit, 1rem)); }.impact-grid b { color: var(--ink); font-size: calc(.9 * var(--ui-font-unit, 1rem)); }
  .transfer-dialog .transfer-warning { padding: .6rem .7rem; border: 1px solid color-mix(in oklab, var(--danger) 45%, var(--line)); border-radius: 8px; background: color-mix(in oklab, var(--danger) 9%, transparent); color: var(--danger); }
  .transfer-note { color: var(--ink-faint) !important; }
  .transfer-actions { display: flex; justify-content: flex-end; gap: .5rem; margin-top: 1rem; }.transfer-actions button { min-height: 2.1rem; padding: .4rem .8rem; border: 1px solid var(--line-strong); border-radius: 7px; background: var(--surface-2); color: var(--ink); }.transfer-actions button.primary { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-ink); }.transfer-actions button:disabled { opacity: .4; }
  .files-workspace .details .ff-list {
    grid-template-columns:minmax(8rem,1fr) 10.5rem 8rem 7rem 5.2rem 2rem;
    gap:.45rem;
  }
  @media (pointer: coarse) {
    .files-workspace .file-tile .ff-more {opacity:1}
  }
  @container files-area (width > 49rem) {
    .web-files .details .ff-list {
      grid-template-columns:minmax(8rem,1fr) 9.5rem 6.5rem 5rem 5.2rem 2rem;
    }
  }
  .ff-list b { font-weight:550;overflow:hidden;white-space:nowrap;text-overflow:ellipsis }
  .ff-list .ff-date, .ff-list .ff-size {font-weight:450}
  .ff-good {color:#60e6a6}
  .ff-warning {color:#ffc265}
  .files-workspace .file-icon { position:relative;overflow:visible }
  .ff-more { background:transparent;color:var(--ink-soft);font-size:.72rem;letter-spacing:.1em;line-height:1;border:0;padding:.42rem .25rem;border-radius:6px;cursor:pointer }
  .file-tile .ff-more {position:absolute;top:0;right:0;opacity:0;background:var(--surface-2)}
  .file-tile:is(:hover,:focus-within,.selected) .ff-more {opacity:1}
  .ff-more:hover,.ff-more:focus-visible { color:var(--accent-ink);background:var(--accent-soft) }
  .files-workspace .context-menu { max-height:calc(100vh - 16px);max-width:min(18rem,92vw);overflow:auto;overscroll-behavior:contain }
  .context-menu button.shell-menu { display:flex;align-items:center;gap:.55rem;font-weight:600;cursor:pointer }
  .files-workspace .item-menu {width:min(18rem,92vw);min-width:0;box-sizing:border-box}
  .item-menu hr {margin:.22rem .3rem}
  .item-menu button {padding:.3rem .5rem;min-height:1.65rem}
  .item-menu .menu-row {display:flex;align-items:stretch}
  .item-menu .menu-row button {flex:1;text-align:center;padding-inline:.25rem}
  .item-menu .menu-row button + button {box-shadow:inset 1px 0 var(--line)}
  .removal-menu {display:grid;gap:.35rem;overflow-wrap:anywhere}
  .removal-menu > strong {padding:.35rem .5rem 0;color:var(--ink)}
  .removal-menu > span {padding:0 .5rem .2rem;color:var(--ink-soft)}
  .removal-menu small {display:block;margin-top:.2rem;font-size:.92em}
  .removal-menu .menu-row {border-top:1px solid var(--line);padding-top:.3rem}
  .removal-menu .menu-row .danger {flex:2;font-weight:650}
  .removal-menu button:focus-visible {outline:2px solid var(--accent);outline-offset:-2px}
  .storage-tools {display:grid;gap:.12rem;text-align:left;overflow-wrap:anywhere;padding:.16em}
  .storage-heading,.storage-state {display:flex;align-items:center;justify-content:space-between;gap:.35rem;padding-left:.5rem;min-width:0}
  .storage-state {flex-wrap:wrap;padding-right:.5rem}
  .storage-heading b {overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--m-storage)}
  .storage-tools > small,.storage-tools > strong {margin:.08rem .5rem}
  .storage-tools b span,.storage-tools small,.ff-activity small,.ff-task span {color:var(--ink-soft);font-weight:450}
  .storage-tools small.ff-warning,.ff-task span.ff-warning {color:#ffc265}
  .files-workspace .storage-tools button {text-align:left;border:0;border-radius:.45rem;background:none;color:var(--ink);padding:.42rem .5rem;cursor:pointer}
  .files-workspace .item-menu .storage-tools button {padding-block:.28rem}
  .files-workspace .item-menu .storage-tools .menu-row button {padding-inline:.12rem;text-align:center}
  .files-workspace .storage-tools .storage-heading button {flex:none;width:auto;font-size:.92em;color:var(--accent-ink)}
  .files-workspace .storage-tools button:disabled {opacity:.55;cursor:default}
  .files-workspace .storage-tools button:enabled:hover {background:var(--line)}
  .files-workspace .storage-tools .pin-command {display:flex;gap:.5em;align-items:center;color:var(--accent-ink);background:var(--accent-soft);font-weight:650;margin:.25rem 0}
  .preview .storage-tools {font-size:.85rem;border-block:1px solid var(--line);padding:.6rem 0}
  .files-workspace .filebar .ff-sync {display:inline-flex;align-items:center;gap:.38rem;font-size:.78em;white-space:nowrap;padding-inline:.55rem;border:1px solid var(--line-strong);border-radius:.62rem}
  .ff-activity {position:absolute;grid-column:1 / -1;grid-row:-2 / -1;right:.6rem;top:.45rem;max-height:calc(100% - .9rem);width:min(23rem,95%);z-index:98;display:flex;flex-direction:column;box-sizing:border-box;background:var(--surface-2);color:var(--ink);border:1px solid var(--line-strong);border-radius:.9rem;box-shadow:var(--shadow-lg);font-size:calc(.9 * var(--ui-font-unit, 1rem));overflow-wrap:anywhere}
  .activity-list {overflow:auto;padding:.65rem .9rem;overscroll-behavior:contain}
  .activity-list > small {display:block;margin:.25rem 0}
  .ff-note {color:var(--ink-soft);font-size:.9em;margin:.25em 0}
  .ff-heading {display:flex;align-items:center;gap:.4rem;padding:.7rem .9rem;border-bottom:1px solid var(--line)}
  .ff-heading > div {flex:1;min-width:0;display:grid}
  .ff-heading small {overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
  .ff-heading strong {font-size:1.12em}
  .ff-activity button {color:var(--ink);background:var(--surface);border:1px solid var(--line-strong);border-radius:.55rem;padding:.32rem .55rem;cursor:pointer;font-size:.9em}
  .ff-activity button:hover {border-color:var(--m-storage)}
  .ff-task {display:flex;align-items:center;gap:.5rem;padding:.5em 0;font-size:.92em}
  .ff-task + .ff-task {border-top:1px solid var(--line)}
  .ff-task > div {flex:1;min-width:0;display:grid;gap:.2rem}
  .ff-task progress {width:100%;accent-color:var(--m-storage)}
  .ff-activity h4 {color:var(--m-storage);margin:.75rem 0 .1rem}
  .ff-activity h4.ff-warning {color:#ffc265}
  .ff-activity h4:first-child {margin-top:0}
  @container files-area (max-width: 49rem){
    .files-workspace .details .ff-list {grid-template-columns:minmax(0,1fr) minmax(6em,10.5rem) 7rem 2rem}
    .ff-list :is(.ff-date,.ff-size){display:none}
  }
  @container files-area (max-width: 33rem){
    .files-workspace .details .ff-list {grid-template-columns:minmax(0,1fr) minmax(5em,9rem) 1.8rem}
    .ff-list > b:nth-child(3){display:none}
    .files-workspace.task-browser .details .ff-list {
      grid-template-columns:minmax(0,1fr) 6em 2rem;
      padding-inline:.5rem;
      gap:.28rem;
    }
    .task-browser .ff-list > b:nth-child(2) {text-align:right}
    .files-workspace.web-files .details .ff-list { grid-template-columns:minmax(0,1fr) 7.5em 1.75rem; }
    .web-files .ff-list > b:nth-child(2) { text-align:left; }
  }
</style>
