<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { app } from "../store.svelte";
  import { FilesStorageAttentionState, type FilesStorageAttention } from "../files-storage-attention";
  import { isMobile, isTauri } from "../tauri";
  import type { WorkspaceFeatureId } from "../workspace-features";
  import { useFeaturePreviewData } from "../feature-preview-data.svelte";
  import { usePerformanceMonitor } from "../performance-monitor.svelte";
  import { connectPerformanceSettings, performancePreferences } from "../performance-settings.svelte";

  // Runtime mobile tag on the root element: CSS can then target the real
  // phone shell (fixed notch clearances) without catching narrow desktop
  // windows, which share the width media queries.
  if (typeof document !== "undefined" && isMobile()) {
    document.documentElement.classList.add("is-mobile");
  }
  import {
    appVersion,
    chatWindowTarget,
    consoleWindowTarget,
    filesWindowTarget,
    filesWorkspaceWindowTarget,
    fleetStorageStatus,
    isCecWindow,
    onFleetStorage,
    onPerformanceDestination,
    roomWindowTarget,
    setWindowTitle,
    terminalWindowTarget,
    videoWindowTarget,
  } from "../tauri";
  import Graph from "./Graph.svelte";
  import NodeDrawer from "./NodeDrawer.svelte";
  import Sidebar from "./Sidebar.svelte";
  import RoomHost from "./RoomHost.svelte";
  import RoomPanel from "./RoomPanel.svelte";
  import RoomsTab from "./RoomsTab.svelte";
  import SettingsPanel from "./SettingsPanel.svelte";
  import ClaimSheet from "./ClaimSheet.svelte";
  import FleetCodePrompt from "./FleetCodePrompt.svelte";
  import CecApprovalPrompt from "./CecApprovalPrompt.svelte";
  import SupportModal from "./SupportModal.svelte";
  import KvmWifiModal from "./KvmWifiModal.svelte";
  import ShareSheet from "./ShareSheet.svelte";
  import ShareFlow from "./ShareFlow.svelte";
  import Console from "./Console.svelte";
  import ConsoleHost from "./ConsoleHost.svelte";
  import CecHost from "./CecHost.svelte";
  import CecChatWindow from "./CecChatWindow.svelte";
  import ToolboxWindow from "./ToolboxWindow.svelte";
  import Files from "./Files.svelte";
  import FilesHost from "./FilesHost.svelte";
  import FilesWorkspace from "./FilesWorkspace.svelte";
  import FeatureNavigation from "./FeatureNavigation.svelte";
  import FeatureWorkspace from "./FeatureWorkspace.svelte";
  import TasksWorkspace from "./tasks/TasksWorkspace.svelte";
  import PerformancePopout from "./PerformancePopout.svelte";
  import FirstRunTour, { FIRST_RUN_KEY, type FirstRunStep } from "./FirstRunTour.svelte";
  import Terminal from "./Terminal.svelte";
  import TerminalHost from "./TerminalHost.svelte";
  import VideoPopoutHost from "./VideoPopoutHost.svelte";
  import LayersSheet from "./LayersSheet.svelte";
  import NetworkMenu from "./NetworkMenu.svelte";
  import Toasts from "./Toasts.svelte";

  // When this webview is a dedicated console window (`?console=<node>`),
  // terminal window (`?terminal=<node>`), files window (`?files=<node>`),
  // room window (`?room=<room id>`) or video popout (`?video=<key>` — one
  // stream lifted out of its tab), it renders just that session — the
  // host components boot the store themselves, so everything below the
  // split is main-window only.
  const consoleTarget = consoleWindowTarget();
  const terminalTarget = terminalWindowTarget();
  const filesTarget = filesWindowTarget();
  const filesWorkspaceTarget = filesWorkspaceWindowTarget();
  const roomTarget = roomWindowTarget();
  const videoTarget = videoWindowTarget();
  const cecTarget = isCecWindow();
  const chatTarget = chatWindowTarget();
  const toolboxParams = new URLSearchParams(window.location.search);
  const toolboxTarget = isTauri() ? toolboxParams.get("toolbox") : null;
  const performanceTarget = isTauri() && new URLSearchParams(window.location.search).has("performance");
  const mainWindow = !(consoleTarget || terminalTarget || filesTarget || filesWorkspaceTarget
    || roomTarget || videoTarget || cecTarget || chatTarget || toolboxTarget || performanceTarget);
  if (mainWindow) app.restoreWorkspaceFeature();

  onMount(() => connectPerformanceSettings(mainWindow));
  $effect(() => {
    const root = document.documentElement;
    root.style.fontSize = `${performancePreferences.current.overallFontScale}%`;
    root.style.setProperty("--features-font-unit", performancePreferences.fontUnit("featureFontScale"));
    root.style.setProperty("--graph-font-unit", performancePreferences.fontUnit("graphFontScale"));
    root.style.setProperty("--console-font-unit", performancePreferences.fontUnit("consoleFontScale"));
  });

  // Which build this is. Comes from gui/src-tauri/Cargo.toml via Tauri
  // (kept in sync by scripts/bump-version.sh); empty in the in-browser
  // preview, where the badge below simply doesn't render.
  let version = $state("");

  let infoOpen = $state(false);

  // The refresh button only spins briefly on click — the real progress lives in
  // the 3-step panel that floats over the graph (driven by app.restartFlow).
  let refreshSpin = $state(false);
  const filesStorageNotices = new FilesStorageAttentionState();
  let filesStorageAttention = $state<FilesStorageAttention | null>(null);
  let filesNavigator = $state<Snippet>();
  let featureWorkspace = $state.raw<ReturnType<typeof FeatureWorkspace>>();
  let navigationPreview = $state<WorkspaceFeatureId | null>(null);
  const gridVisible = $derived(mainWindow && app.uiMode === "features" && !app.filesWorkspaceOpen && !app.workspaceFeature);
  let taskPage = $state<string | null>(null);
  const performanceMonitor = usePerformanceMonitor(mainWindow, () =>
    !app.filesWorkspaceOpen && (app.uiMode === "tasks" ? taskPage === "performance"
      : app.uiMode === "features" && app.workspaceFeature === "performance"));
  const previewData = useFeaturePreviewData(
    (feature) => gridVisible || navigationPreview === feature,
    () => performanceMonitor.history,
    () => performanceMonitor.temperatures,
  );
  const activeWorkspaceMode = $derived(app.filesWorkspaceOpen ? "features" : app.uiMode);
  const tasks = $derived(activeWorkspaceMode === "tasks");
  let filesStorageReady = $state(false);
  let storageRefreshVersion = 0;
  let tourStep = $state<FirstRunStep | null>(null);
  let tourConsidered = $state(false);
  let practiceOpen = $state(false);
  let practiceComplete = $state(false);
  let modeBeforeTour: typeof app.uiMode;
  const previewTour = !isTauri() && new URLSearchParams(window.location.search).get("onboarding") === "1";

  $effect(() => {
    if (tourConsidered || !mainWindow) return;
    if (!previewTour && (!isTauri() || !app.backendConnected || !app.localNode || !app.ownedFleet)) return;
    tourConsidered = true;
    if (!previewTour && app.inFleet) return;
    try {
      if (!previewTour && localStorage.getItem(FIRST_RUN_KEY)) return;
    } catch { /* the tour can still be dismissed for this session */ }
    modeBeforeTour = app.uiMode;
    app.setUiMode("advanced", false);
    tourStep = "name";
  });

  $effect(() => {
    if (app.filesWorkspaceOpen || taskPage === "files") void refreshFleetStorageHealth();
  });

  function closeTour(restoreMode: boolean) {
    if (restoreMode) {
      app.setUiMode(modeBeforeTour, false);
      app.restoreWorkspaceFeature();
    }
    tourStep = null;
    practiceOpen = false;
    practiceComplete = false;
    if (previewTour) return;
    try { localStorage.setItem(FIRST_RUN_KEY, "seen"); }
    catch { /* the tour can still be dismissed for this session */ }
  }

  function closeRoomManager() {
    app.roomsDialog = null;
    app.roomDraftOpen = false;
  }

  function selectFeature(feature: WorkspaceFeatureId | null) {
    featureWorkspace?.resetScroll();
    app.openFeature(feature);
    if (feature === "always-on" && !isMobile()) {
      void app.loadUpdateStatus();
      void app.loadLatestRelease();
    }
  }
  const roomsDialogTitle = $derived(app.roomsDialog === "join" ? "Join with an ID" : "Create room");
  const filesStorageScope = $derived.by(() => {
    if (app.fleetNetworkId) return `fleet:${app.fleetNetworkId}`;
    // Wait for ownership/identity before associating a dismissal with a fleet.
    if (!app.ownedFleet || app.inFleet || app.localId === "this") return null;
    return `local:${app.localId.replace(/-[0-9a-zA-Z]{5}$/, "")}`;
  });

  $effect(() => {
    const scope = filesStorageScope;
    if (!filesStorageReady) return;
    storageRefreshVersion++;
    filesStorageNotices.setScope(scope);
    filesStorageAttention = filesStorageNotices.visible;
    if (scope) void refreshFleetStorageHealth();
  });

  function dismissFilesStorageAttention() {
    filesStorageNotices.dismiss();
    filesStorageAttention = filesStorageNotices.visible;
  }

  async function refreshFleetStorageHealth() {
    const scope = filesStorageScope;
    if (!filesStorageReady || !scope) return;
    const version = ++storageRefreshVersion;
    try {
      const status = await fleetStorageStatus();
      if (!filesStorageReady || version !== storageRefreshVersion || scope !== filesStorageScope) return;
      filesStorageNotices.update(scope, status);
      filesStorageAttention = filesStorageNotices.visible;
    } catch {
      // An unavailable status is not evidence that a dismissed issue resolved.
      // The next storage event, Files entry, or window focus refreshes it.
    }
  }

  function refresh() {
    refreshSpin = true;
    setTimeout(() => (refreshSpin = false), 650);
    // Header refresh means "bring me current": reconnect the mesh and perform
    // a real release-feed check in parallel.
    void Promise.allSettled([
      app.restartNetwork(),
      ...(isMobile() ? [] : [app.checkUpdates()]),
    ]);
  }

  onMount(() => {
    if (
      consoleTarget ||
      terminalTarget ||
      filesTarget ||
      roomTarget ||
      videoTarget ||
      cecTarget ||
      chatTarget ||
      performanceTarget
    )
      return;
    // Wire up live backend data (scan + presence + routes) if the Tauri
    // backend is here; otherwise the demo graph stands in so the app is
    // never empty.
    void app.init();
    let mounted = true;
    filesStorageReady = true;
    let stopFleetStorage = () => {};
    let stopPerformanceDestination = () => {};
    const refreshStorageOnFocus = () => { void refreshFleetStorageHealth(); };
    const syncStorageDismissal = (event: StorageEvent) => {
      if (event.key === null || event.key === filesStorageNotices.storageKey) {
        filesStorageNotices.syncDismissal();
        filesStorageAttention = filesStorageNotices.visible;
      }
    };
    window.addEventListener("focus", refreshStorageOnFocus);
    window.addEventListener("storage", syncStorageDismissal);
    void onFleetStorage(() => {
      if (mounted) void refreshFleetStorageHealth();
    }).then((unlisten) => {
      if (!mounted) unlisten();
      else stopFleetStorage = unlisten;
    });
    if (mainWindow && isTauri() && !isMobile()) {
      void onPerformanceDestination((destination) => {
        if (destination === "storage") app.openSettings("files");
        else if (destination === "private-networking") app.openSettings("networks");
        else selectFeature(destination);
      }).then((stop) => {
        if (mounted) stopPerformanceDestination = stop;
        else stop();
      }).catch((error) => console.warn("Can't listen for Performance navigation", error));
    }

    // Surface the running version like MyOwnMesh / MyOwnLLM — in the brand
    // and stamped into the window title.
    void appVersion().then((v) => {
      if (v) {
        version = v;
        void setWindowTitle(`AllMyStuff ${v}`);
      }
    });
    return () => {
      mounted = false;
      filesStorageReady = false;
      storageRefreshVersion++;
      stopFleetStorage();
      stopPerformanceDestination();
      window.removeEventListener("focus", refreshStorageOnFocus);
      window.removeEventListener("storage", syncStorageDismissal);
    };
  });

</script>

<svelte:window onkeydown={(event) => {
  if (mainWindow && event.ctrlKey && event.altKey && event.shiftKey && event.key.toLowerCase() === "c") {
    event.preventDefault();
    selectFeature("support");
  }
  if (event.key === "Escape" && app.roomsDialog) closeRoomManager();
}} />

{#if performanceTarget}
  <PerformancePopout />
{:else if toolboxTarget}
  <ToolboxWindow peer={toolboxTarget} support={toolboxParams.get("support") === "1"} />
  <Toasts />
{:else if videoTarget}
  <VideoPopoutHost target={videoTarget} />
{:else if terminalTarget}
  <TerminalHost target={terminalTarget} />
{:else if filesWorkspaceTarget}
  <FilesWorkspace initialLocation={filesWorkspaceTarget} />
{:else if filesTarget}
  <FilesHost target={filesTarget} />
{:else if consoleTarget}
  <ConsoleHost target={consoleTarget} />
{:else if roomTarget}
  <RoomHost target={roomTarget} />
{:else if cecTarget}
  <CecHost />
{:else if chatTarget}
  <CecChatWindow peer={chatTarget} />
  <Toasts />
{:else}
<div class="shell">
  <header class="topbar" class:tasks>
    <div class="brand">
      <svg class="logo" viewBox="0 0 256 256" aria-hidden="true">
        <g stroke="currentColor" stroke-width="13" fill="none" stroke-linecap="round">
          <path d="M128 74 L77 165 M128 74 L181 160 M77 165 L181 160" />
        </g>
        <circle cx="128" cy="72" r="27" fill="currentColor" />
        <circle cx="76" cy="166" r="22" fill="currentColor" />
        <circle cx="182" cy="160" r="22" fill="currentColor" />
      </svg>
      <div class="brandtext">
        <div class="name">
          AllMyStuff{#if version}<span class="ver" title="Running version">v{version}</span>{/if}
        </div>
        <div class="tag">everything you own, wired together</div>
      </div>
    </div>

    {#if !tasks}
    <span class="net-anchor">
      <button
        class="chip net"
        class:live={app.backendConnected && app.normalNetworks.length > 0}
        onclick={(e) => {
          e.stopPropagation();
          app.netMenuOpen = !app.netMenuOpen;
        }}
        title="Your meshes: switch them on or off, or open mesh settings"
        aria-haspopup="menu"
        aria-expanded={app.netMenuOpen}
      >
        <span class="net-dot"></span>
        {!app.backendConnected
          ? "demo mode"
          : app.normalNetworks.length > 1
            ? `${app.normalNetworks.length} meshes`
            : app.activeNormalNetwork
              ? app.meshLabel(app.activeNormalNetwork)
              : app.normalDisabledNets.length > 0
                ? "meshes off"
                : "no mesh"}
        {#if app.normalDisabledNets.length > 0}<span class="net-off" title="{app.normalDisabledNets.length} disabled">+{app.normalDisabledNets.length} off</span>{/if}
        <span class="net-chevron" class:open={app.netMenuOpen} aria-hidden="true">▾</span>
      </button>
      {#if app.netMenuOpen}<NetworkMenu />{/if}
    </span>
    {/if}

    <div class="experience-toggle" role="group" aria-label="Workspace mode">
      {#each [
        ["tasks", "Tasks", "Quick access and everyday tasks"],
        ["features", "Features", "Explore AllMyStuff by feature"],
        ["advanced", "Devices", "Device graph and connection tools"],
      ] as choice}
        <button
          class:lit={activeWorkspaceMode === choice[0]}
          aria-pressed={activeWorkspaceMode === choice[0]}
          title={choice[2]}
          onclick={() => {
            featureWorkspace?.resetScroll();
            app.setUiMode(choice[0] as typeof app.uiMode);
          }}
        >{choice[1]}</button>
      {/each}
    </div>

    <div class="actions">
      <!-- The clock-skew warning: this machine's clock is well out of line
           with its peers' (estimated passively from traffic that was already
           flowing). Persistent while it holds — a wrong clock quietly breaks
           fleet-roster convergence, custody codes and shared timestamps. -->
      {#if app.clockSkew}
        <button
          class="nudge"
          onclick={() => app.toast("warn", app.clockSkew?.message ?? "")}
          title={app.clockSkew.message}
        >
          <span class="nudge-mark" aria-hidden="true">🕑</span>
          clock out of sync
        </button>
      {/if}
      <!-- A device offering itself for adoption: the brand-accent claim nudge.
           (Meshes are fully open now — any node that joins is admitted
           automatically — so there's no "device wants in" approval nudge.) -->
      {#if tourStep === "claim" && !practiceComplete}
        <button class="nudge claim" data-tour-action data-tour-target="claim-nudge"
          onclick={() => (practiceOpen = true)}>
          <span class="nudge-mark claim-mark" aria-hidden="true">＋</span> 1 device to claim · demo
        </button>
      {:else if app.claimables.length > 0}
        <button class="nudge claim" onclick={() => app.openClaim()} title="A device is ready to claim">
          <span class="nudge-mark claim-mark" aria-hidden="true">＋</span>
          {app.claimables.length}
          {tasks ? "to claim" : app.claimables.length === 1 ? "device to claim" : "devices to claim"}
        </button>
      {/if}
      <!-- The refresh control: reconnect the live network(s) — leave and
           re-join from the parked config, a clean transport restart for when
           a network goes quiet. (Scanning *this* machine's hardware now lives
           in its device drawer, above "Its stuff".) -->
      <button class="btn help" onclick={() => (infoOpen = true)} title="How your devices connect"
        aria-label="How it works" aria-haspopup="dialog">
        <span aria-hidden="true">?</span><span class="help-label">How it works</span>
      </button>
      <button class="btn refresh" class:spinning={refreshSpin} onclick={refresh} title="Restart mesh: reconnect" aria-label="Restart mesh">↻</button>
      <button class="btn gear" onclick={() => app.openSettings()} title="Settings" aria-label="Settings">
        ⚙
      </button>
    </div>
  </header>

  {#if !tasks}
    <FeatureNavigation {previewData} onPreviewChange={(feature) => (navigationPreview = feature)} onSelect={selectFeature} />
  {/if}

  <main class="stage">
    {#if tasks}
      <TasksWorkspace storageAttention={filesStorageAttention} onDismissStorageAttention={dismissFilesStorageAttention}
        {performanceMonitor} onPageChange={page => taskPage = page} />
    {:else}
    <Sidebar storageNotice={filesStorageAttention?.message} {filesNavigator} />
    <div class="workspace">
      <div class="graph-surface" hidden={app.filesWorkspaceOpen || app.uiMode === "features"}>
        <Graph onboarding={!!tourStep} practiceClaim={tourStep === "claim" && !practiceComplete}
          onPracticeClaim={() => (practiceOpen = true)} />
      </div>
      {#if app.uiMode === "features" && !app.filesWorkspaceOpen}
        <div class="features-layer">
          <FeatureWorkspace bind:this={featureWorkspace} {previewData} {performanceMonitor} onSelect={selectFeature} />
        </div>
      {/if}
      {#if app.filesWorkspaceOpen}
        <section class="files-layer" aria-label="Fleetfiles workspace">
          <FilesWorkspace initialDirectory={app.filesWorkspaceDirectory} storageAttention={filesStorageAttention} onDismissStorageAttention={dismissFilesStorageAttention}
            onNavigatorChange={(navigator) => { filesNavigator = navigator; }} />
        </section>
      {/if}
    </div>
    {#if app.uiMode === "advanced" && !tourStep}<NodeDrawer />{/if}
    {/if}
    <RoomPanel />
  </main>

  {#if app.roomsDialog}
    <div class="scrim room-manager">
      <button class="room-backdrop" aria-label="Close room dialog" onclick={closeRoomManager}></button>
      <div class="room-manager-panel" role="dialog" aria-modal="true" aria-label={roomsDialogTitle}>
        <header><strong>{roomsDialogTitle}</strong><button class="btn small" onclick={closeRoomManager}>Close</button></header>
        {#key app.roomsDialog}
          <RoomsTab mode={app.roomsDialog} onRoomOpen={closeRoomManager} />
        {/key}
      </div>
    </div>
  {/if}

  {#if tourStep}
    <FirstRunTour step={tourStep} preview={previewTour} {practiceOpen}
      onPracticeComplete={() => (practiceComplete = true)}
      onPracticeOpen={() => (practiceOpen = true)} onStep={(next) => { if (tourStep) tourStep = next; }} onClose={closeTour} />
  {/if}

  {#if app.settingsOpen}
    <SettingsPanel />
  {/if}
  {#if app.claimOpen}
    <ClaimSheet />
  {/if}
  {#if app.fleetCodePrompt}
    <FleetCodePrompt />
  {/if}
  {#if infoOpen}
    <LayersSheet onclose={() => (infoOpen = false)} onsetup={() => app.openSettings("fleet")} />
  {/if}
  <!-- The web preview's in-page console + terminal + files; on the desktop
       these sessions open in their own windows instead and never activate
       here. -->
  {#if app.supportChatNode}
    {#key app.supportChatNode}
      <div class="mobile-support-chat" role="dialog" aria-modal="true" aria-label="Support chat" hidden={!!app.consoleNodeId}>
        <CecChatWindow peer={app.supportChatNode} embedded onClose={() => (app.supportChatNode = null)} />
      </div>
    {/key}
  {/if}
  <Console />
  {#if app.terminalNodeId}
    {#key app.terminalNodeId}
      <Terminal host={app.terminalNodeId} windowed={false} />
    {/key}
  {/if}
  {#if app.filesNodeId}
    {#key app.filesNodeId}
      <Files host={app.filesNodeId} windowed={false} />
    {/key}
  {/if}
  <ShareSheet />
  <ShareFlow />
  {#if app.wifiFor}
    <KvmWifiModal node={app.wifiFor} />
  {/if}
  {#if app.updateRepair}
    <div class="update-curtain" role="alert" aria-live="assertive">
      <section class="update-card">
        <div
          class="update-spinner"
          class:done={app.updateRepair.phase === "done"}
          class:failed={app.updateRepair.phase === "failed"}
          aria-hidden="true"
        >
          {app.updateRepair.phase === "done" ? "✓" : app.updateRepair.phase === "failed" ? "!" : ""}
        </div>
        <h2>{app.updateRepair.title}</h2>
        <p>{app.updateRepair.note}</p>
        <div
          class="update-progress"
          role="progressbar"
          aria-label="Update repair progress"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow={app.updateRepair.progress}
        >
          <span style={`width: ${app.updateRepair.progress}%`}></span>
        </div>
        <div class="update-attempt">
          <span>Attempt {app.updateRepair.attempt} of {app.updateRepair.total}</span>
          <span>{app.updateRepair.progress}%</span>
        </div>
      </section>
    </div>
  {/if}
  {#if app.supportFor}
    {#key app.supportFor}<SupportModal node={app.supportFor} />{/key}
  {/if}
  {#if app.settingsOpen || (!(tasks && taskPage === "support") && (app.uiMode !== "features" || app.workspaceFeature !== "support" || app.filesWorkspaceOpen))}
    <CecApprovalPrompt />
  {/if}
  <Toasts />
</div>
{/if}

<style>
  .mobile-support-chat { position: fixed; inset: 0; z-index: 55; }

  .shell {
    --performance-font-unit: var(--features-font-unit, 1rem);
    display: flex;
    flex-direction: column;
    height: 100vh;
    min-height: 0;
  }
  .topbar {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.6rem 1rem;
    background: oklch(0.135 0.022 285 / 0.74);
    backdrop-filter: blur(14px) saturate(1.2);
    border-bottom: 1px solid var(--line);
    flex-shrink: 0;
    z-index: 30;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .logo {
    width: 1.5rem;
    height: 1.5rem;
    flex-shrink: 0;
    color: var(--accent);
    filter: drop-shadow(0 2px 3px oklch(0.64 0.255 350 / 0.35));
  }
  .name {
    font-weight: 800;
    font-size: 1.1rem;
    letter-spacing: -0.01em;
  }
  .ver {
    margin-left: 0.4rem;
    font-size: 0.68rem;
    font-weight: 600;
    color: var(--ink-faint);
    vertical-align: 0.12em;
    letter-spacing: 0;
  }
  .tag {
    font-size: 0.72rem;
    color: var(--ink-faint);
  }
  @media (min-width: 960px) {
    .topbar.tasks { display: grid; grid-template-columns: 1fr auto 1fr; }
    .tasks .actions { justify-self: end; }
  }
  .tasks .help-label { display:none; }
  .tasks .actions { flex-wrap:wrap; justify-content:flex-end; }
  .tasks .nudge { white-space:nowrap; }
  .tasks .experience-toggle button:not(.lit) { opacity:.76; }
  .experience-toggle {
    margin-left: auto;
    display: inline-grid;
    grid-template-columns: repeat(3, 1fr);
    align-items: center;
    gap: 0.2rem;
    padding: 0.25rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-md);
    background: linear-gradient(180deg, var(--surface-2), var(--surface));
    color: var(--ink);
    box-shadow: var(--shadow-sm);
  }
  .experience-toggle button {
    position: relative;
    min-width: 4.2rem;
    padding: 0.32rem 0.5rem;
    border-radius: var(--r-sm);
    border: 0;
    background: transparent;
    color: var(--ink);
    font-size: 0.78rem;
    font-weight: 800;
    letter-spacing: 0.02em;
    opacity: 0.42;
    transition: opacity 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
  }
  .experience-toggle button:hover { opacity: 0.8; }
  .experience-toggle button.lit {
    opacity: 1;
    color: var(--accent-ink);
    background: var(--accent-soft);
    box-shadow: inset 0 1px 4px oklch(0 0 0 / 0.28);
  }
  .net-anchor {
    position: relative;
    display: inline-flex;
  }
  .chip.net {
    cursor: pointer;
    background: var(--danger-soft);
    color: var(--danger);
    border-color: oklch(0.7 0.19 14 / 0.35);
    transition: border-color 0.12s ease, background 0.12s ease,
      filter 0.12s ease, transform 0.08s ease, box-shadow 0.12s ease;
  }
  .chip.net.live {
    background: var(--c-mesh-soft);
    color: var(--c-mesh-ink);
    border-color: var(--c-mesh);
  }
  .chip.net:hover {
    filter: brightness(1.12);
    transform: translateY(-1px);
    box-shadow: var(--shadow-sm), 0 5px 12px -5px oklch(0 0 0 / 0.45);
    border-color: currentColor;
  }
  .net-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: currentColor;
    flex-shrink: 0;
  }
  .chip.net.live .net-dot {
    box-shadow: 0 0 0 3px var(--c-mesh-soft);
  }
  .net-off {
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--ink-faint);
    background: var(--surface);
    border-radius: var(--r-pill);
    padding: 0 0.3rem;
  }
  .net-chevron {
    font-size: 0.62rem;
    line-height: 1;
    margin-left: 0.05rem;
    opacity: 0.7;
    transition: transform 0.12s ease;
  }
  .net-chevron.open {
    transform: rotate(180deg);
  }
  .actions {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  /* The "a device wants to join" nudge — outlined and gently pulsing, with a
     bold exclamation, so a new device asking to join is impossible to miss
     but never alarming. Tapping it opens the code-grid approval popup. */
  .nudge {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    border: 1.5px solid var(--warn);
    background: var(--warn-soft);
    color: var(--warn);
    padding: 0.34rem 0.7rem 0.34rem 0.5rem;
    border-radius: var(--r-pill);
    font-size: 0.8rem;
    font-weight: 650;
    box-shadow: 0 0 0 0 oklch(0.79 0.14 75 / 0.5);
    animation: nudge-pulse 1.8s ease-out infinite;
  }
  .nudge:hover {
    background: oklch(0.79 0.14 75 / 0.24);
  }
  .nudge-mark {
    display: grid;
    place-items: center;
    width: 1.15rem;
    height: 1.15rem;
    border-radius: 50%;
    background: var(--warn);
    color: var(--bg);
    font-weight: 800;
    font-size: 0.78rem;
    line-height: 1;
  }
  @keyframes nudge-pulse {
    0% {
      box-shadow: 0 0 0 0 oklch(0.79 0.14 75 / 0.45);
    }
    70% {
      box-shadow: 0 0 0 8px oklch(0.79 0.14 75 / 0);
    }
    100% {
      box-shadow: 0 0 0 0 oklch(0.79 0.14 75 / 0);
    }
  }
  /* The claim nudge — same shape as the join nudge, in the brand accent, so
     "a device is ready to claim" is its own distinct, welcoming call. */
  .nudge.claim {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent-ink);
    animation: claim-pulse 1.8s ease-out infinite;
  }
  .nudge.claim:hover {
    background: oklch(0.64 0.255 350 / 0.26);
  }
  .nudge-mark.claim-mark {
    background: var(--accent);
  }
  @keyframes claim-pulse {
    0% {
      box-shadow: 0 0 0 0 oklch(0.64 0.255 350 / 0.45);
    }
    70% {
      box-shadow: 0 0 0 8px oklch(0.64 0.255 350 / 0);
    }
    100% {
      box-shadow: 0 0 0 0 oklch(0.64 0.255 350 / 0);
    }
  }
  .help {
    gap: 0.4rem;
    font-size: 0.95rem;
    font-weight: 800;
    padding: 0.5rem 0.72rem;
    color: var(--accent-ink);
  }
  .help:hover {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .help-label {
    font-size: 0.75rem;
    white-space: nowrap;
  }
  @media (max-width: 1040px) {
    .help-label { display: none; }
  }
  /* Icon-only refresh — same tighter footprint as the gear so the two
     trailing controls read as a pair. */
  .refresh {
    font-size: 1rem;
    padding: 0.5rem 0.7rem;
  }
  .refresh.spinning {
    animation: refresh-spin 0.65s ease;
  }
  @keyframes refresh-spin {
    to {
      transform: rotate(360deg);
    }
  }
  .gear {
    font-size: 1rem;
    padding: 0.5rem 0.7rem;
  }
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .workspace { position: relative; flex: 1; min-width: 0; min-height: 0; }
  .graph-surface { display: flex; height: 100%; }
  .graph-surface[hidden] { display: none; }
  .features-layer, .files-layer { position: absolute; inset: 0; background: var(--bg); }
  .features-layer { z-index: 9; }
  .files-layer { z-index: 10; display: flex; flex-direction: column; }
  .room-backdrop { position: absolute; inset: 0; background: transparent; border: none; }
  .room-manager { z-index: 76; }
  .room-manager-panel {
    position: relative; width: min(560px, 92vw); max-height: 84vh; overflow: auto;
    border: 1px solid var(--line); border-radius: var(--r-lg); padding: 1rem;
    background: var(--surface); box-shadow: var(--shadow-lg);
  }
  .room-manager-panel header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.65rem; }
  .update-curtain {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: grid;
    place-items: center;
    padding: 1.25rem;
    background: oklch(0.08 0.02 285 / 0.82);
    backdrop-filter: blur(10px) saturate(0.75);
  }
  .update-card {
    width: min(31rem, 100%);
    padding: 1.5rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-lg);
    background: var(--surface);
    box-shadow: var(--shadow-lg), 0 24px 70px oklch(0 0 0 / 0.48);
    text-align: center;
  }
  .update-card h2 {
    margin: 0.75rem 0 0.35rem;
    font-size: 1.05rem;
  }
  .update-card p {
    min-height: 2.6em;
    margin: 0 0 1rem;
    color: var(--ink-soft);
    font-size: 0.82rem;
    line-height: 1.45;
  }
  .update-spinner {
    width: 2.35rem;
    height: 2.35rem;
    margin: 0 auto;
    display: grid;
    place-items: center;
    border: 3px solid var(--line-strong);
    border-top-color: var(--accent);
    border-radius: 50%;
    color: var(--ok);
    font-size: 1.15rem;
    font-weight: 900;
    animation: update-spin 0.8s linear infinite;
  }
  .update-spinner.done,
  .update-spinner.failed {
    animation: none;
    border-color: var(--ok);
  }
  .update-spinner.failed {
    color: var(--danger);
    border-color: var(--danger);
  }
  @keyframes update-spin {
    to { transform: rotate(360deg); }
  }
  .update-progress {
    height: 0.55rem;
    overflow: hidden;
    border-radius: var(--r-pill);
    background: var(--surface-2);
    box-shadow: inset 0 1px 3px oklch(0 0 0 / 0.34);
  }
  .update-progress span {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, var(--accent), var(--ok));
    transition: width 0.25s ease;
  }
  .update-attempt {
    display: flex;
    justify-content: space-between;
    margin-top: 0.4rem;
    color: var(--ink-faint);
    font-size: 0.68rem;
    font-weight: 650;
  }

  /* The webview runs edge-to-edge under the camera bump, and this WKWebView
     does not report safe-area insets — clear the bump with a fixed floor,
     max()'d with the inset wherever it IS reported. */
  :global(html.is-mobile) .topbar {
    padding-top: calc(0.4rem + max(3.4rem, env(safe-area-inset-top, 0px)));
  }

  /* Touch: the header's icon-only controls are the app's most-tapped
     buttons — give them the ~40px finger minimum they're just under. */
  @media (hover: none) {
    .help,
    .refresh,
    .gear {
      padding: 0.7rem 0.85rem;
    }
  }

  /* Phone-width windows: compact the header — no tagline, tighter gaps,
     safe-area padding so it stays out from under the notch / status bar
     (zero everywhere that has neither). Chips get an ellipsis cap so a
     long fleet or mesh name can't push the row off-screen. */
  @media (max-width: 700px) {
    .topbar {
      flex-wrap: wrap;
      gap: 0.5rem;
      row-gap: 0.4rem;
      padding: 0.5rem 0.75rem;
      padding-top: calc(0.5rem + env(safe-area-inset-top, 0px));
    }
    .tag {
      display: none;
    }
    .actions {
      margin-left: auto;
    }
    .experience-toggle {
      order: 3;
      flex: 1 1 100%;
      margin: 0 auto;
      width: min(19rem, 100%);
    }
  }

  /* Phone header: the version tag is noise there — About in Settings
     owns it (and the App Store owns updates). */
  @media (max-width: 700px) {
    .ver {
      display: none;
    }
  }

</style>
