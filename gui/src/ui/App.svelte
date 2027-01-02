<script lang="ts">
  import PinGuard from "./PinGuard.svelte";
  import { PUBLIC_VENUE_ID } from "../venues";
  import { deviceLock } from "../device-lock.svelte";
  import { shouldShowChanges } from "../whats-changed";
  import WhatsChanged from "./WhatsChanged.svelte";
  import { frame } from "../window-frame.svelte";
  import WindowControls from "./WindowControls.svelte";
  import { onAmsRefresh, windowRefresh } from "../window-refresh";
  import { onDesktopShown, rememberInstallation, restartTargets, restartToken } from "../window-restart";
  import WindowBar from "./WindowBar.svelte";
  import RefreshButton from "./RefreshButton.svelte";
  import { onMount, setContext, untrack } from "svelte";
  import { notifications, startNotifications } from "../notifications.svelte";
  import { unreadIndicators } from "../browser/browser-notifications";
  import NotificationBell from "./NotificationBell.svelte";
  import { inbox } from "../chat.svelte";
  import { watchChatViewport } from "../chat-viewport";
  import { app } from "../store.svelte";
  import { FilesStorageAttentionState, type FilesStorageAttention } from "../files-storage-attention";
  import { isMobile, isTauri, meshIdentity, onOwned, ownedRoster } from "../tauri";
  import { usePerformanceMonitor } from "../performance-monitor.svelte";
  import { connectPerformanceSettings, performancePreferences } from "../performance-settings.svelte";

  // Mobile browsers need touch sizing too. Only the native webview needs
  // a minimum clearance for the system status bar.
  if (typeof document !== "undefined" && isMobile()) {
    document.documentElement.classList.add("is-mobile");
    document.documentElement.classList.toggle("is-native-mobile", isTauri());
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
  import RoomHost from "./RoomHost.svelte";
  import RoomPanel from "./RoomPanel.svelte";
  import {hostFolders} from "../app-folder-sources.svelte";
  import {appOptions} from "../app-options.svelte";
  import AppWallpaper from "./tasks/AppWallpaper.svelte";
  import { appIcon } from "../fleet-apps";
  import { builtInKey } from "../app-options.svelte";
  import {AppLibrary} from "../app-library.svelte";
  import NetworkingButton from "./NetworkingButton.svelte";
  import { isHome } from "../task-navigation";
  import ClaimSheet from "./ClaimSheet.svelte";
  import ProxyClaimReview from "./ProxyClaimReview.svelte";
  import OwnerPrompt from "./OwnerPrompt.svelte";
  import {desk} from "../owner-desk.svelte";
  import FleetCodePrompt from "./FleetCodePrompt.svelte";
  import DeviceRequestPrompt from "./DeviceRequestPrompt.svelte";
  import FleetRequestBanner from "./FleetRequestBanner.svelte";
  import CecApprovalPrompt from "./CecApprovalPrompt.svelte";
  import SupportModal from "./SupportModal.svelte";
  import KvmWifiModal from "./KvmWifiModal.svelte";
  import ShareSheet from "./ShareSheet.svelte";
  import ShareFlow from "./ShareFlow.svelte";
  import Console from "./Console.svelte";
  import ConsoleHost from "./ConsoleHost.svelte";
  import CecHost from "./CecHost.svelte";
  import CecChatWindow from "./CecChatWindow.svelte";
  import BrowserViewer from "./BrowserViewer.svelte";
  import BrowserScreenPrompt from "./BrowserScreenPrompt.svelte";
  import { monitorToolbox } from "../toolbox-alerts.svelte";
  import ToolboxWindow from "./ToolboxWindow.svelte";
  import Files from "./Files.svelte";
  import FilesHost from "./FilesHost.svelte";
  import FilesWorkspace from "./FilesWorkspace.svelte";
  import PublicClaimReview from "./PublicClaimReview.svelte";
  import RefreshProgress from "./RefreshProgress.svelte";
  import TasksWorkspace from "./tasks/TasksWorkspace.svelte";
  import Icon from "./tasks/Icon.svelte";
  import PerformancePopout from "./PerformancePopout.svelte";
  import FleetSetup from "./tasks/FleetSetup.svelte";
  import Terminal from "./Terminal.svelte";
  import TerminalHost from "./TerminalHost.svelte";
  import VideoPopoutHost from "./VideoPopoutHost.svelte";
  import LayersSheet from "./LayersSheet.svelte";
  import Toasts from "./Toasts.svelte";
  import { watchManagementIdentity } from "../managed-controls.svelte";

  watchManagementIdentity();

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
  const appTarget = app.appWindow;
  const mainWindow = !(appTarget || consoleTarget || terminalTarget || filesTarget || filesWorkspaceTarget
    || roomTarget || videoTarget || cecTarget || chatTarget || toolboxTarget || performanceTarget);
  if (mainWindow && !app.browserWorkspace) app.restoreWorkspace();
  // Stay reachable by Connect Number even on Home layouts without the
  // Help widget. ensureListening respects Pause.
  $effect(() => {
    if (mainWindow && app.browserWorkspace?.setup.step === "done" && app.isVenueActive(PUBLIC_VENUE_ID)) {
      app.browserSupportReceiver?.ensureListening();
    }
  });
  $effect(() => {
    if (!mainWindow && appTarget !== "settings") return;
    const device = inbox.me;
    untrack(() => void notifications.useDevice(device, !mainWindow));
  });
  $effect(() => {
    if (mainWindow && app.browserWorkspace && !notifications.loading) {
      unreadIndicators(notifications.log.unread,notifications.web);
    }
  });
  // A result may arrive between the initial snapshot and event subscription,
  // or while a WebView was suspended. Only poll while an invitation is live.
  $effect(() => {
    if (!isTauri() || !(mainWindow || appTarget === "devices" || appTarget === "settings") ||
      !(app.direct.deviceRequests?.some(r => !r.inbound && r.preview.intent === "claim") ||
        app.direct.deviceNotice === "Adding device…")) return;
    let pending = false;
    const check = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try { await app.refreshSession(); } catch { /* next tick retries */ }
      finally { pending = false; }
    };
    const timer = setInterval(check, 2500);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  });

  onMount(() => mainWindow ? startNotifications() : undefined);
  onMount(() => windowRefresh.connect(isTauri(), async () => {
    if (app.refreshing) return;
    try {
      if (app.browserWorkspace) app.browserWorkspace.refreshCatalog();
      else if (isTauri()) await app.refreshSession();
    } finally {
      await windowRefresh.run();
    }
  }, () => app.toast("warn", "Couldn’t refresh this window.")));
  const usesInbox = mainWindow || appTarget === "rooms" || appTarget === "userApp" ||
    appTarget === "library" || appTarget === "sharing" || appTarget === "settings";
  onMount(() => usesInbox ? inbox.connect() : undefined);
  if (usesInbox) onAmsRefresh(async () => { await inbox.refresh(); });
  $effect(() => {
    if (!usesInbox) return;
    void app.backendConnected;
    void app.localId;
    void app.fleetNetworkId;
    void app.direct.links;
    untrack(() => void inbox.refresh());
  });
  monitorToolbox(mainWindow);

  const mobileInstall = isMobile() ? app.browserWorkspace?.addToHomeScreen : undefined;
  const library=setContext(AppLibrary,new AppLibrary());
  import { appPermissions } from "../app-permissions.svelte";
  onMount(()=>mainWindow || appTarget==="userApp" ? appPermissions.connect(library,mainWindow) : undefined);
  onMount(()=>desk.connect(library,mainWindow));
  const canRestore = $derived(isTauri() && !isMobile() && app.backendConnected &&
    app.localId !== "this" && !!app.ownedFleet && library.ready && !library.error &&
    library.securityScope === (app.fleetNetworkId ?? "") &&
    library.policy === deviceLock.policy && !deviceLock.locked);
  $effect(()=>{
    if (!mainWindow || !canRestore) return;
    return untrack(()=>onDesktopShown(()=>canRestore
      ? restartTargets(library.installed,app.localId,app.fleetNetworkId) : undefined));
  });
  let rememberedInstallation = "";
  $effect(()=>{
    if (appTarget !== "userApp" || !canRestore) return;
    const record=library.installed.find(item=>item.app.id===app.taskLocation.selected);
    const token=record && restartToken(record,app.localId,app.fleetNetworkId);
    if (!record || !token || token===rememberedInstallation) return;
    rememberedInstallation=token;
    void rememberInstallation(record.app.id,token).catch(error=>{
      console.warn("Couldn’t remember this app window",error);
    });
  });
  $effect(()=>{
    if(!mainWindow || !isTauri() || !library.ready || deviceLock.locked)return;
    let closed=false,stop:(()=>void)|undefined;
    void Promise.all([import("@tauri-apps/api/event"),import("@tauri-apps/api/core"),import("../domain-format")])
      .then(async ([events,core,reader])=>{
        const drain=async()=>{
          if(closed||deviceLock.locked)return;
          try{
            const raw=await core.invoke<string|null>("take_library_intent");
            if(!raw||closed||deviceLock.locked)return;
            if(raw.startsWith("ams://library/add?"))app.openTask("library","domain:"+raw);
            else {
              const {pin}=await reader.verifyPage(reader.encoder.encode(raw));
              if(!closed&&!deviceLock.locked)app.openTask("library","domain:"+pin.url,JSON.stringify(pin));
            }
          }catch{app.toast("warn","Couldn’t open this library. Check the signed .amslib file.");}
        };
        stop=await events.listen("allmystuff://library-intent",drain);
        if(closed)stop();else await drain();
      });
    return ()=>{closed=true;stop?.();};
  });
  onMount(() => {
    if (!isTauri() || isMobile() || (!mainWindow && appTarget !== "library")) return;
    const bridge = import("../library-window.svelte").then(m => m.connectLibraryWindow(library))
      .catch(error => console.warn("App Library window unavailable", error));
    return () => { void bridge.then(stop => stop?.()); };
  });
  onMount(() => {
    if (!mainWindow) return;
    let closed=false, stop:(()=>void)|undefined;
    void import("../fleet-library.svelte").then(({fleetLibrary})=>{
      if (!closed) stop=fleetLibrary.connect(library);
    });
    return ()=>{closed=true;stop?.();};
  });
  onMount(() => {
    if (isTauri() && !isMobile()) {
      void import("../app-commands").then(m => mainWindow ? m.connectAppCommands(library) : m.connectWindowCommands(library))
        .catch(error => console.warn("App commands unavailable", error));
    }
  });
  const windowArtwork = $derived.by(() => {
    if (mainWindow || !isTauri() || isMobile()) return;
    if (appTarget === "userApp") {
      const entry = library.installed.find(r => r.app.id === app.taskLocation.selected);
      return entry ? appIcon(entry.app) : undefined;
    }
    if (appTarget) return appTarget;
    if (performanceTarget) return "performance";
    if (filesTarget || filesWorkspaceTarget) return "files";
    if (consoleTarget || videoTarget) return "remote";
    if (terminalTarget) return "terminal";
    if (chatTarget || roomTarget) return "rooms";
    if (toolboxTarget || cecTarget) return "support";
    return;
  });
  $effect(() => {
    const icon = windowArtwork;
    if (!icon) return;
    let current = true;
    void import("../window-icon")
      .then(({ applyWindowIcon }) => applyWindowIcon(icon, () => current))
      .catch(error => console.warn("Window icon unavailable", error));
    return () => { current = false; };
  });
  // Performance deliberately skips app.init(). Follow the roster without
  // starting hardware discovery or opening a second full session there.
  let performanceScope = $state<string>();
  let performanceDevice = $state<string>();
  onMount(()=>{
    if(!performanceTarget)return;
    let disposed=false, version=0;
    const refresh=()=>{
      const current=++version;
      // Use the same device-specific layout selection as Home, without a full scan.
      void Promise.all([ownedRoster(), meshIdentity().catch(() => null)]).then(([roster, identity])=>{
        if (disposed || version !== current) return;
        performanceScope = roster?.network_id?.trim() ?? "";
        if (identity?.device_id) performanceDevice = identity.device_id;
      });
    };
    const stop=onOwned(refresh);
    void stop.then(refresh,refresh);
    window.addEventListener("focus",refresh);
    return ()=>{
      disposed=true;
      window.removeEventListener("focus",refresh);
      void stop.then(remove=>remove(),()=>{});
    };
  });
  $effect(() => {
    if(performanceTarget) {
      const scope=performanceScope, device=performanceDevice;
      if(scope!==undefined)return untrack(()=>library.connect(scope,false,undefined,device));
      return;
    }
    const scope = app.fleetNetworkId ?? "";
    const browser = !!app.browserWorkspace;
    if ((isTauri() && !app.backendConnected) || ((browser || isTauri()) && app.localId === "this")) return;
    const device = app.localId;
    return untrack(() => library.connect(scope,browser,mainWindow && (browser || isTauri()) ? {
      id:device,
      name:()=>app.fleetName || app.fleetOwnerName(),
      belongs:(host)=>app.isMe(host) || app.isFleetMember(host),
    } : undefined,device));
  });

  $effect(() => {
    if (mainWindow && library.ready && !app.browserWorkspace)
      appOptions.upgradePrograms(library.installed, app.localId, app.fleetNetworkId);
  });
  onMount(frame.connect);
  onMount(() => {
    window.addEventListener("storage",appOptions.sync);
    window.addEventListener("storage",hostFolders.sync);
    return ()=>{
      window.removeEventListener("storage",appOptions.sync);
      window.removeEventListener("storage",hostFolders.sync);
    };
  });
  $effect(() => {
    document.documentElement.classList.toggle("mac-titlebar", frame.trafficLights);
  });
  const standaloneBar = !mainWindow && !terminalTarget && !filesTarget && !performanceTarget;
  $effect(() => {
    if (!standaloneBar || !frame.available) return;
    const style = document.documentElement.style;
    style.setProperty("--title-inset", (frame.popoutBar ? frame.height : 0) + "px");
    return () => { style.removeProperty("--title-inset"); };
  });

  onMount(() => connectPerformanceSettings(mainWindow || appTarget === "settings"));
  $effect(() => {
    const root = document.documentElement;
    root.style.fontSize = `${performancePreferences.current.overallFontScale}%`;
    root.style.setProperty("--tasks-font-unit", performancePreferences.fontUnit("featureFontScale"));
    root.style.setProperty("--graph-font-unit", performancePreferences.fontUnit("graphFontScale"));
    root.style.setProperty("--console-font-unit", performancePreferences.fontUnit("consoleFontScale"));
  });

  // The browser uses the GUI package version. Desktop reads its version from Tauri.
  let version = $state("");

  let infoOpen = $state(false);

  const filesStorageNotices = new FilesStorageAttentionState();
  let filesStorageAttention = $state<FilesStorageAttention | null>(null);
  const taskPage = $derived(app.taskLocation.page);
  let shell = $state<HTMLDivElement>();
  $effect(() => {
    const host = shell;
    if (!host || !isMobile() || taskPage !== "rooms") return;
    const stop = watchChatViewport((height, top, layoutHeight) => {
      host.style.setProperty("--chat-height", height + "px");
      host.style.setProperty("--chat-top", top + "px");
      host.style.setProperty("--chat-bottom", Math.max(0, layoutHeight - height - top) + "px");
      host.classList.toggle("typing-chat", height < 540 && height < layoutHeight - 80);
      host.classList.toggle("short-chat", height < 320 || (height < 365 && height < layoutHeight - 40));
    }, { pinPage: true });
    return () => {
      stop();
      host.classList.remove("short-chat", "typing-chat");
      for (const name of ["--chat-top", "--chat-bottom", "--chat-height"]) host.style.removeProperty(name);
    };
  });
  const performanceMonitor = usePerformanceMonitor(mainWindow, () => taskPage === "performance");
  // The storage health response already includes local peer history. Reuse it
  // without querying the fleet or switching Performance into foreground mode.
  let filesStorageReady = $state(false);
  let storageRefreshVersion = 0;
  // Respect earlier dismissals, including those from the old tour.
  const FIRST_RUN_KEY = "allmystuff.firstRunTour.v1";
  let setupOpen = $state(false);
  let setupConsidered = $state(false);
  const previewSetup = !isTauri() && new URLSearchParams(window.location.search).get("onboarding") === "1";

  $effect(() => {
    if (setupConsidered || !mainWindow) return;
    if (!previewSetup && (!isTauri() || !app.backendConnected || !app.localNode || !app.ownedFleet)) return;
    setupConsidered = true;
    if (!previewSetup && (app.inFleet || isMobile())) return;
    try {
      if (!previewSetup && localStorage.getItem(FIRST_RUN_KEY)) return;
    } catch { /* setup can still be dismissed for this session */ }
    app.openTask("home");
    setupOpen = true;
  });

  $effect(() => {
    if (taskPage === "files") void refreshFleetStorageHealth();
  });

  function closeSetup() {
    setupOpen = false;
    if (previewSetup) return;
    try { localStorage.setItem(FIRST_RUN_KEY, "seen"); }
    catch { /* setup can still be dismissed for this session */ }
  }

  let changesConsidered = $state(false);
  $effect(() => {
    if (!mainWindow || changesConsidered) return;
    const browser = app.browserWorkspace;
    if (!browser?.setup && (!isTauri() || !setupConsidered)) return;
    if (setupOpen || (browser && browser.setup.step !== "done")) {
      changesConsidered = true;
      shouldShowChanges(true);
      return;
    }
    if (!library.ready || deviceLock.locked || library.policy !== deviceLock.policy ||
        app.updateRepair || app.claimSheet || app.claimReview || app.publicReview) return;
    function present() {
      if (changesConsidered || document.hidden || document.querySelector("dialog[open]")) return;
      changesConsidered = true;
      if (shouldShowChanges(false)) app.whatsChangedOpen = true;
    }
    present();
    if (changesConsidered) return;
    document.addEventListener("visibilitychange", present);
    document.addEventListener("close", present, true);
    return () => {
      document.removeEventListener("visibilitychange", present);
      document.removeEventListener("close", present, true);
    };
  });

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

  onAmsRefresh(async () => {
    if (taskPage === "files") await refreshFleetStorageHealth();
  });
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
    // Surface the running version like MyOwnMesh / MyOwnLLM — in the brand
    // and stamped into the window title.
    void appVersion().then((v) => {
      if (v) {
        version = v;
        if (mainWindow && !app.browserWorkspace) void setWindowTitle(`AllMyStuff ${v}`);
      }
    });
    if (app.browserWorkspace) return;
    // Wire up live backend data (scan + presence + routes) if the Tauri
    // backend is here; otherwise the demo graph stands in so the app is
    // never empty.
    void app.init();
    if (appTarget && appTarget !== "files" && appTarget !== "settings") return;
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
        else if (destination === "performance-settings") app.openAppSettings(builtInKey("performance"));
        else if (destination === "private-networking") app.openTask("networking");
        else if (destination === "always-on") app.openSettings("always_on");
        else app.openTask("remote");
      }).then((stop) => {
        if (mounted) stopPerformanceDestination = stop;
        else stop();
      }).catch((error) => console.warn("Can't listen for Performance navigation", error));
    }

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

  let taskWorkspace = $state<TasksWorkspace>();
</script>

<svelte:window onkeydown={(event) => {
  if (mainWindow && event.ctrlKey && event.altKey && event.shiftKey && event.key.toLowerCase() === "c") {
    event.preventDefault();
    app.openTask("support");
  }
}} />

<PinGuard {library} {mainWindow} />
{#if app.whatsChangedOpen}
  <WhatsChanged />
{/if}
{#if library.customBackground}
  <div class="workspace-wallpaper" class:subdued={!isHome(taskPage) || app.settingsOpen} aria-hidden="true">
    <AppWallpaper value={library.background} />
  </div>
{/if}

{#if standaloneBar}
  <WindowBar icon={windowArtwork} />
{/if}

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
<div class="shell" bind:this={shell} class:mobile-chat={isMobile() && taskPage === "rooms"} class:with-frame={frame.visible}>
  {#if !appTarget && !(isMobile() && (!isHome(taskPage) || app.settingsOpen))}
  <header class="topbar" class:browser-topbar={!!app.browserWorkspace} class:framed={frame.visible} data-tauri-drag-region={frame.drag}>
    <div class="brand" data-tauri-drag-region={frame.deepDrag}>
      <button class="home" title="Home" aria-label="Home" onclick={() => app.openTask("home", "launcher")}>
      <svg class="logo" viewBox="0 0 256 256" aria-hidden="true">
        <g stroke="currentColor" stroke-width="13" fill="none" stroke-linecap="round">
          <path d="M128 74 L77 165 M128 74 L181 160 M77 165 L181 160" />
        </g>
        <circle cx="128" cy="72" r="27" fill="currentColor" />
        <circle cx="76" cy="166" r="22" fill="currentColor" />
        <circle cx="182" cy="160" r="22" fill="currentColor" />
      </svg>
      </button>
      <div class="brandtext">
        <div class="name">
          AllMyStuff{#if version}<span class="ver" title="Running version">v{version}</span>{/if}
        </div>
        <div class="tag">Your devices. One Home.</div>
      </div>
    </div>

    {#if mobileInstall}
      {#if !app.browserWorkspace?.installed && !(taskPage === "home" && app.browserWorkspace?.setup.step === "install")}
        <button class="btn desktop-download" title="Add to Home Screen"
          aria-label="Add to Home Screen" aria-haspopup="dialog" onclick={mobileInstall}>
          <Icon name="download" size={17} /><span>Add to Home Screen</span>
        </button>
      {/if}
    {:else if app.browserWorkspace}
      <a class="btn desktop-download" href={app.browserWorkspace.downloadUrl}
        target="_blank" rel="noopener noreferrer" title="Get Desktop App" aria-label="Get Desktop App (opens in a new tab)">
        <Icon name="download" size={17} /><span>Get Desktop App</span>
      </a>
    {/if}

    <div class="actions" data-tauri-drag-region={frame.drag}>
      <div class="notices">
      {#if app.browserScreen?.state === "sharing"}
        {@const current = app.browserScreen}
        <button class="btn" onclick={current.stop} title={"Sharing with " + (app.machineByAnyId(current.peer)?.label || current.peer.slice(0,12))}>Stop sharing</button>
      {/if}
      {#if app.browserReceivingSupport.screen === "sharing" && app.taskLocation.page !== "support"}
        <button class="btn" onclick={() => app.browserSupportReceiver?.stopSharing()}>Stop sharing</button>
      {/if}
      <!-- The clock-skew warning: this machine's clock is well out of line
           with its peers' (estimated passively from traffic that was already
           flowing). Persistent while it holds — a wrong clock quietly breaks
           fleet-roster convergence, custody codes and shared timestamps. -->
      {#if app.clockSkew}
        <button
          class="nudge" aria-label="Clock out of sync"
          onclick={() => app.toast("warn", app.clockSkew?.message ?? "")}
          title={app.clockSkew.message}
        >
          <span class="nudge-mark" aria-hidden="true">🕑</span>
          <span class="skew-label">clock out of sync</span>
        </button>
      {/if}
      </div>
      <div class="tools" data-tauri-drag-region={frame.drag}>
        <NetworkingButton />
        <NotificationBell attention={taskWorkspace?.attention()} />
        <button class="btn help" onclick={() => (infoOpen = true)} title="Help & tips"
          aria-label="Help & tips" aria-haspopup="dialog">
          <span aria-hidden="true">?</span>
        </button>
        <RefreshButton allWindows={mainWindow && isHome(taskPage) && !app.settingsOpen} />
        <button class="btn device" onclick={() => app.openTask("device")} title="This Device" aria-label="This Device"
          aria-current={app.settingsOpen && app.settingsTab === "device" ? "page" : undefined}>
          <Icon name={isMobile() ? "Phones" : "device"} size={19}/>
        </button>
      </div>
      {#if frame.controls}
        <div class="caption" data-tauri-drag-region><WindowControls refresh={false} /></div>
      {/if}
    </div>
  </header>
  {/if}

  <main class="stage">
    <TasksWorkspace {library} bind:this={taskWorkspace} storageAttention={filesStorageAttention} onDismissStorageAttention={dismissFilesStorageAttention}
      {performanceMonitor}>
      {#snippet devices()}
        <div class="workspace">
          <Graph />
        </div>
      {/snippet}
    </TasksWorkspace>
    {#if !app.settingsOpen}<RoomPanel />{/if}
  </main>

  {#if setupOpen}
    <FleetSetup close={closeSetup} />
  {/if}

  {#if app.publicReview}
    <PublicClaimReview />
  {/if}
  {#if app.claimSheet}
    <ClaimSheet />
  {/if}
  {#if app.claimReview}
    {#key app.claimReview}<ProxyClaimReview id={app.claimReview}/>{/key}
  {/if}
  <OwnerPrompt />
  {#if app.fleetCodePrompt}
    <FleetCodePrompt />
  {/if}
  {#if infoOpen}
    <LayersSheet onclose={() => (infoOpen = false)} onsetup={() => app.openSettings("fleet")} />
  {/if}
  <!-- The web preview's in-page console + terminal + files; on the desktop
       these sessions open in their own windows instead and never activate
       here. -->
  {#each app.webVideos as viewer (viewer.cap)}<BrowserViewer {viewer}/>{/each}
  {#if app.webToolbox}
    {#key app.webToolbox.peer}
      <div class="mobile-support-chat" role="dialog" aria-label="Remote Toolbox" hidden={!!app.consoleNodeId}>
        <ToolboxWindow peer={app.webToolbox.peer} support={app.webToolbox.support}
          onBack={isMobile() ? () => (app.webToolbox = null) : undefined} />
      </div>
    {/key}
  {/if}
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
    {#key app.filesNodeId + ":" + (app.browserFolder?.id ?? "")}
      <Files host={app.filesNodeId} windowed={false} browserFolder={app.browserFolder} />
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
  {#if mainWindow && !deviceLock.locked}
    <FleetRequestBanner />
  {/if}
  {#if mainWindow && app.direct.deviceRequests?.some(r => r.inbound && r.preview.intent !== "ask")}
    {@const invite = app.direct.deviceRequests.find(r => r.inbound && r.preview.intent !== "ask")}
    {#if invite}{#key invite.ticket}<DeviceRequestPrompt request={invite} />{/key}{/if}
  {/if}
  {#if mainWindow && (app.settingsOpen || taskPage !== "support")}
    <CecApprovalPrompt />
  {/if}
  {#if app.browserScreen?.state === "requested"}
    {@const request = app.browserScreen}
    {#key request}
      <BrowserScreenPrompt label={app.machineByAnyId(request.peer)?.label || request.peer.slice(0,12)}
        choose={request.share} decline={request.stop} />
    {/key}
  {:else if app.browserReceivingSupport.screen === "requested" && app.browserSupportReceiver}
    <BrowserScreenPrompt support label={app.browserReceivingSupport.technician?.agent_name || "Your support technician"}
      choose={app.browserSupportReceiver.share} decline={app.browserSupportReceiver.stopSharing} />
  {/if}
  <Toasts><RefreshProgress /></Toasts>
</div>
{/if}

<style>
  .mobile-support-chat { position: fixed; inset: 0; z-index: 55; }

  .shell {
    display: flex;
    flex-direction: column;
    flex: 1 1 0;
    min-width: 0;
    min-height: 0;
  }
  :global(#app):has(> .workspace-wallpaper) {
    isolation: isolate;
    --workspace-bg: transparent;
    --workspace-panel: color-mix(in srgb,var(--surface) 78%,transparent);
    --ink-soft: #dedbe9;
    --ink-faint: #c8c4d8;
  }
  .workspace-wallpaper {
    position:fixed;
    inset:0;
    z-index:-1;
    pointer-events:none;
    overflow:hidden;
  }
  .workspace-wallpaper.subdued::after {
    content:"";
    position:absolute;
    inset:0;
    background:color-mix(in srgb,var(--bg) 47%,transparent);
  }
  .shell.mobile-chat {
    position: fixed;
    inset: var(--chat-top, 0px) 0 auto;
    height: var(--chat-height, 100dvh);
    overflow: clip;
  }
  .shell.mobile-chat:global(.typing-chat) .topbar,
  .shell.mobile-chat:global(.short-chat) .topbar { display: none; }
  .topbar {
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    container: toolbar / inline-size;
    align-items: center;
    gap: 1rem;
    padding: 0.6rem 1rem;
    background: oklch(0.135 0.022 285 / 0.74);
    backdrop-filter: blur(14px) saturate(1.2);
    border-bottom: 1px solid var(--line);
    flex-shrink: 0;
    z-index: 30;
  }
  /* Equal tracks center the download until the controls need more room.
     Reserve their natural width first, then let the wordmark yield. */
  .topbar.browser-topbar {
    --header-gap: 1rem;
    grid-template-columns: minmax(1.5rem, 1fr) auto minmax(max-content, 1fr);
    column-gap: var(--header-gap);
  }
  .browser-topbar .brand { container: wordmark / inline-size; }
  .browser-topbar .actions {
    /* Wrap only after leaving room for the logo, install action and gutters. */
    --install-space: 12rem;
    grid-column: 3;
    min-width: 0;
    max-width: calc(100cqw - 1.5rem - var(--install-space) - 2 * var(--header-gap));
  }
  .browser-topbar:not(:has(.desktop-download)) .actions { --install-space: 0px; }
  .browser-topbar .tools { flex: none; }
  @container wordmark (width < 14rem) {
    .brandtext .tag, .brandtext .ver { display: none; }
  }
  @container wordmark (width < 8rem) {
    .brandtext { display: none; }
  }

  .desktop-download { grid-column: 2; justify-self: center; white-space:nowrap; text-decoration:none; font-weight:650; }
  .desktop-download:focus-visible { outline:2px solid white; outline-offset:3px; }
  @container toolbar (width < 48rem) {
    .desktop-download :global(svg) { display:none; }
    .desktop-download { padding-inline:.8em; font-size:.8rem; }
  }
  .topbar.framed {
    padding: 0 0 0 1rem;
    user-select: none;
    gap: .7rem;
  }
  /* AppKit keeps the traffic lights at a fixed point size, independent of
     text scaling. Leave room for them beside the brand. */
  :global(html.mac-titlebar) { --traffic-lights: 88px; }
  :global(html.mac-titlebar) .topbar.framed {
    padding-inline: 1rem;
    min-height: 54px;
  }
  :global(html.mac-titlebar) .brand { padding-left: calc(var(--traffic-lights) - 1rem); }
  /* Keep window controls reachable above the dialogs. */
  .shell.with-frame {
    display: grid;
    position: relative;
    grid-template: auto minmax(0, 1fr) / minmax(0, 1fr);
  }
  /* Popouts render WindowBar outside the shell and omit the main topbar.
     Always put the workspace in the flexible row, even with no first child. */
  .with-frame > .stage { grid-area: 2 / 1; }
  .with-frame > :global(.scrim) {
    position: absolute;
    grid-area: 2 / 1;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  }
  .with-frame:has(> :global(.scrim)) .topbar :is(.nudge, .tools) {
    visibility: hidden;
  }
  .framed .actions { flex-wrap: nowrap; }
  .framed .brand { align-self: stretch; overflow: hidden; }
  .framed .tools { flex: none; padding-block: .5rem; }
  .caption { display: flex; align-self: stretch; border-left: 1px solid var(--line); }
  @container toolbar (width < 65rem) {
    .framed .skew-label { display: none; }
  }
  @container toolbar (width < 49rem) {
    .framed .actions, .framed .tools { gap: .25rem; }
  }
  @container toolbar (width < 39rem) {
    .framed .brandtext { display: none; }
    .framed .tools > :global(.btn) { width: 32px; height: 32px; padding: 0; justify-content: center; font-size: 17px; }
    .framed .nudge { font-size: 13px; padding: 4px; }
  }
  .brand {
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 0.6rem;
  }
  .home { display:grid; place-items:center; padding:0; border:0; background:none; border-radius:50%; }
  .home:hover { background:var(--accent-soft); }
  .brandtext { white-space: nowrap; }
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
  @container toolbar (width < 57rem) {
    .tag, .ver { display: none; }
  }
  @container toolbar (width < 18rem) {
    .brandtext { display: none; }
  }
  .notices { display: contents; }
  .actions, .tools {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .actions {
    justify-self: end;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  /* The "a device wants to join" nudge — outlined and gently pulsing, with a
     bold exclamation, so a new device asking to join is impossible to miss
     but never alarming. Tapping it opens the code-grid approval popup. */
  .nudge {
    display: inline-flex;
    white-space: nowrap;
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
  .device { padding:.5rem .62rem; min-height:2.35rem; justify-content:center; }
  .device[aria-current] { background:var(--accent-soft); color:var(--accent-ink); border-color:var(--accent); }
  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
  }
  .workspace { position: relative; display: flex; flex: 1; min-width: 0; min-height: 0; }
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

  :global(html.is-mobile) .topbar {
    padding-top: calc(0.4rem + var(--safe-top));
  }

  /* Touch: the header's icon-only controls are the app's most-tapped
     buttons — give them the ~40px finger minimum they're just under. */
  @media (hover: none) {
    .help,
    .device {
      padding: 0.7rem 0.85rem;
    }
  }

  /* Give the notices and tools their natural width. Only show the wordmark
     when the space left beside them is wide enough for it. */
  @media (max-width: 700px) {
    .topbar:not(.framed) {
      --tap: clamp(40px, 11vw, 44px);
      --header-gap: clamp(4px, 1.4vw, 10px);
      gap: 4px var(--header-gap);
      padding: calc(5px + var(--safe-top)) clamp(5px, 1.8vw, 12px) 5px;
    }
    .topbar:not(.framed, .browser-topbar) {
      --brand-space: 1.5rem;
      grid-template-columns: minmax(var(--brand-space), 1fr) auto;
    }
    .topbar:not(.framed, .browser-topbar) .actions {
      min-width: 0;
      max-width: calc(100cqw - var(--brand-space) - var(--header-gap));
    }
    .topbar.browser-topbar { --tap: clamp(36px, 10vw, 42px); }
    .topbar:not(.framed) .brand { container: wordmark / inline-size; gap: .3rem; }
    .topbar:not(.framed) .name { font-size: clamp(14px, 4vw, 1rem); }
    .topbar:not(.framed) :is(.actions, .tools) { gap: clamp(3px, 1vw, 5px); }
    .topbar:not(.framed) .tools { flex: none; }
    .topbar:not(.framed) .notices .btn { padding-inline: .6rem; font-size: .8rem; white-space: nowrap; }
    .topbar:not(.framed) .nudge { padding: 0 .45em; gap: .3em; min-height: var(--tap); font-size: .74rem; }
    .topbar:not(.framed) .tools > :global(.btn), .browser-topbar .desktop-download {
      height: var(--tap);
      padding-block: 0;
      justify-content: center;
    }
    .topbar:not(.framed) .tools > :global(button.btn) {
      width: var(--tap);
      padding-inline: 0;
      font-size: 1.05rem;
    }
  }
  @container toolbar (width < 515px) or (width < 32rem) {
    .browser-topbar .actions { --install-space: var(--tap, 42px); }
    .browser-topbar .desktop-download { width: var(--tap, 42px); padding-inline: 0; }
    .browser-topbar .desktop-download :global(svg) { display: block; }
    .browser-topbar .desktop-download span { display: none; }
  }

  @container toolbar (width < 28rem) {
    .skew-label { display: none; }
  }

</style>
