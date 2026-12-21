<script lang="ts">
  import Apps from "./Apps.svelte";
  import AppSession from "./AppSession.svelte";
  import {appOptions} from "../../app-options.svelte";
  import {permissions} from "../../app-permissions.svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import AppIcon from "./AppIcon.svelte";
  import { memberKey } from "../../app-layout";
  import { privateCard,appKey, appIcon, clientTitle } from "../../fleet-apps";
  import { tick, untrack, type Snippet } from "svelte";
  import { app } from "../../store.svelte";
  import { launchUserApp, mapKey } from "../../user-app-launch";
  import {appReadiness} from "../../app-readiness";
  import {decision,subject} from "../../app-permissions";
  import { resolveAppService } from "../../app-host";
  import { setWindowTitle } from "../../tauri";
  import { displayName, deviceTotals } from "../../types";
  import { isMobile, isTauri, localFileLocations, type LocalFileLocation } from "../../tauri";
  import { readRecent, recentKey, recentKeys } from "../../quick-access";
  import { appIds, appPage, browserTaskFilters, primaryTasks, type BuiltIn, type TaskDestination } from "../../task-navigation";
  import type { FleetServiceProfile } from "../../tauri";
  import ThisDeviceTask from "./ThisDeviceTask.svelte";
  import NetworkingTask from "./NetworkingTask.svelte";
  import { useToolboxAlerts } from "../../toolbox-alerts.svelte";
  import BrowserSetup from "./BrowserSetup.svelte";
  import AddPhone from "./AddPhone.svelte";
  import FleetSetup from "./FleetSetup.svelte";
  import ChatTask from "./ChatTask.svelte";
  import { inbox } from "../../chat.svelte";
  import { autoHideMouse, saveAutoHideMouse } from "../../auto-hide-mouse";
  import HelpTab from "../HelpTab.svelte";
  import SupportWorkspace from "../SupportWorkspace.svelte";
  import RemoteHelp from "./RemoteHelp.svelte";
  import SharingTask from "./SharingTask.svelte";
  import NetworkMenu from "../NetworkMenu.svelte";
  import PerformanceWorkspace from "../PerformanceWorkspace.svelte";
  import type { PerformanceMonitor } from "../../performance-monitor.svelte";
  import DesktopDownload from "../DesktopDownload.svelte";
  import QuickAccess from "./QuickAccess.svelte";
  import TaskDetail from "./TaskDetail.svelte";
  import FilesTask from "./FilesTask.svelte";
  import type { FilesStorageAttention } from "../../files-storage-attention";
  import Icon from "./Icon.svelte";
  import { pages, catalog, connectDisplay, folderShortcut, matches, recentDescription, type Page, type Item, type AppTile, type Action } from "./catalog";

  import { graphFleetDevices } from "../../fleet-groups";
  import DeviceArt from "../DeviceArt.svelte";
  import { deviceArt } from "../../device-appearance.svelte";

  let { library, navHidden = $bindable(false), storageAttention, onDismissStorageAttention, performanceMonitor, peerProfiles, devices }: {
    library:AppLibrary;
    navHidden?: boolean;
    devices: Snippet;
    storageAttention: FilesStorageAttention | null;
    onDismissStorageAttention: () => void;
    performanceMonitor: PerformanceMonitor;
    peerProfiles: FleetServiceProfile[];
  } = $props();
  const storageNotice = $derived(storageAttention?.message);

  const filters: Partial<Record<Page,string[]>> = app.browserWorkspace ? browserTaskFilters : {
    remote: browserTaskFilters.remote,
    sites: ["Mapped","Available","Hosted","Local ports"], sharing: ["By you","With you"],
  };
  const page = $derived(app.taskLocation.page);
  let filter = $derived(app.taskLocation.filter ?? "All");
  let selected = $derived(app.taskLocation.selected ?? "");
  let query = $state("");
  let limit = $state(50);
  let locations = $state<LocalFileLocation[]>([]);
  let field = $state<HTMLInputElement>();
  let viewport = $state<HTMLElement>();
  let taskWidth = $state(0);
  const inline = $derived(isMobile() || (taskWidth > 0 && taskWidth <= 760));
  let quick = $state.raw<ReturnType<typeof QuickAccess>>();
  import { storage } from "../../browser/browser-health.svelte";
  import { notifications } from "../../notifications.svelte";
  const toolbox = useToolboxAlerts();
  const health = $derived.by(() => {
    if (!app.browserWorkspace) return toolbox;
    const full = storage.available && storage.quota > 0 && storage.used >= storage.quota * .9;
    const alerts = [
      ...(full ? ["Site storage nearly full"] : []),
      ...(notifications.storageError ? ["Notification history unavailable"] : []),
      ...(notifications.prefs.enabled && notifications.permission === "denied" ? ["System notifications blocked"] : []),
    ];
    return {alerts,issue:notifications.storageError || (full && storage.used>=storage.quota*.98),description:alerts.join(", ")};
  });
  const deviceTitle = $derived(health.alerts.length
    ? pages.device + (app.browserWorkspace ? " · Browser " : " · Toolbox ") + (health.issue ? "issue" : "warning") + " — " + health.description
    : pages.device);
  const resources = $derived(catalog(locations));

  const userApps = $derived(library.installed.map((record): Item => {
    const {app:def} = record;
    const source = resolveAppService(record,resources);
    const remaining = library.lists.get(def.id)?.filter(row=>!row.done).length ?? 0;
    const label = record.source === "client" ? "Client · " : record.source === "hosted" ? "Hosted · " : "";
    const key = subject(record, app.localId, app.fleetNetworkId);
    const mapOnOpen = !app.browserWorkspace && !!record.instance && !!record.binding && !app.isMe(record.binding.host) && appOptions.get(mapKey(record),"map",false);
    const [issue] = appReadiness(record, resources, p => decision(permissions.preferences, record, key, p) === "allow", mapOnOpen,library.installed);
    const status = issue ?? (def.view === "checklist" ? remaining + " open" : def.view === "room" ? "Chat room"
      : def.client && !def.client.server ? clientTitle(def.client) : label + (source?.status ?? (record.binding ? "Server unavailable" : "Choose a server")));
    const warning = def.overview.attention && appOptions.get(appKey(def.id),"attention") && (issue || def.view === "checklist" && remaining > 0) ? status : undefined;
    return { key:appKey(def.id), title:def.name, icon:"apps", kind:"Apps", filter:"", page:"userApp",
      status, warning, userApp:record, detail:status + (def.description ? " · " + def.description : "") };
  }));
  const items = $derived([...resources,...userApps]);
  const launched = $derived(userApps.find(item=>item.userApp?.app.id===selected)?.userApp);
  const standalone = !!app.appWindow;
  $effect(()=>{
    if(standalone && launched) void setWindowTitle(launched.app.name+" · AllMyStuff");
  });
  const inApp = $derived(appPage(page));
  // The sidebar and launcher share the same identities, artwork and launch behavior.
  const appDetails = $derived<Record<BuiltIn, string>>({
    rooms: inbox.total ? inbox.total + " unread" : "Conversations & calls",
    files: "Fleetfiles & drives",
    sites: app.siteMappings.length ? app.siteMappings.length + " mapped" : "Hosted & available",
    support: "Get or offer help",
    terminal: "Hosts & sessions",
    performance: app.browserWorkspace ? "Network traffic" : "System & traffic",
    remote: "Computers & KVMs",
  });
  function launchBuiltIn(id: BuiltIn) {
    remember("feature:" + (id === "remote" ? "remote-control" : id));
    app.openTask(id);
  }
  const tiles = $derived<AppTile[]>([
    ...appIds.map((id) => ({
      key: id,
      title: pages[id],
      icon: id,
      detail: appDetails[id],
      badge: id === "rooms" ? inbox.total : 0,
      run: () => launchBuiltIn(id),
    })),
    ...userApps.map((item) => ({
      key: memberKey(item.userApp!),
      title: item.title,
      icon: appIcon(item.userApp!.app),
      detail: item.status,
      run: () => go(item, true),
    })),
  ]);
  const currentAppKey = $derived(page === "userApp" && launched ? memberKey(launched) : page);
  const currentSection = $derived(inApp && !library.shortcuts.includes(currentAppKey) ? "apps" : currentAppKey);
  const backTitle = $derived(page==="userApp" ? launched?.app.name || "User app" : pages[page]);
  let chat = $state<ReturnType<typeof ChatTask>>();
  let chatDialog = $state<{filter: string; selected: string}>();
  function chatApp(filter:string, selected:string) {
    if (standalone && !(filter==="install" && privateCard(selected))) app.openTask("apps",filter,selected);
    else chatDialog = {filter,selected};
  }
  $effect(() => { if (page !== "rooms") chatDialog = undefined; });
  function previousApp() {
    const returnToChat = page === "userApp" && app.taskHistory.at(-1)?.location.page === "rooms";
    app.backFromApp();
    if (returnToChat && inbox.selected) app.taskLocation.selected = inbox.selected;
  }
  let browserDepth = 0;
  function back() {
    if (chat?.back()) return;
    if (!browserDepth || history.state?.amsApp !== browserDepth) return previousApp();
    if (page !== "userApp" || !launched?.app.client) return history.back();
    // Removing the frame first discards its joint history entries. The app
    // bar goes back to Chat even after navigating within the embedded site.
    const depth = browserDepth;
    previousApp();
    void tick().then(() => {
      if (history.state?.amsApp === depth && browserDepth === depth - 1) history.back();
    });
  }
  $effect(() => {
    if (standalone || (!isMobile() && !app.browserWorkspace)) return;
    const depth = app.taskHistory.length;
    if (depth > browserDepth && history.state?.amsApp !== depth) {
      try { history.pushState({ ...history.state, amsApp: depth }, ""); }
      catch { return; }
    }
    browserDepth = depth;
  });
  function popped() {
    if (!browserDepth || !inApp || history.state?.amsApp === browserDepth) return;
    if (chat?.back()) {
      history.pushState({ ...history.state, amsApp: browserDepth }, "");
      return;
    }
    browserDepth--;
    previousApp();
  }
  function recentChanged(e:StorageEvent) {
    if (e.key === recentKey || e.key === null) recent = readRecent();
  }
  const byKey = $derived(new Map(items.map(item => [item.key, item])));
  let recent = $state.raw<string[]>(readRecent());
  const recentItems = $derived(recent.map(resolve).filter((item): item is Item => !!item && item.userApp?.app.overview.recent !== false && appOptions.get(item.key,"recent")));
  const totals = $derived(deviceTotals(graphFleetDevices(), app.backendConnected));
  // An offline device still belongs to the fleet. Don't depend on the
  // online count to decide whether to offer first-time setup.
  const firstDevice = $derived(page === "home" && totals.total === 1 && !!app.localNode &&
    !app.ownedFleet?.members.some(member => !app.isMe(member.device)));
  const available = $derived(items.filter(item => item.page === page && matches(item,query)));
  const options = $derived((filters[page] ?? []).filter(option =>
    page !== "remote" || filter === option || available.some(item => item.filter === option)));
  const filtered = $derived(available.filter(item => filter === "All" || item.filter === filter));
  const visible = $derived(filtered.slice(0, limit));
  const active = $derived(visible.find(item => item.key === selected) ?? (inline ? undefined : visible[0]));

  async function selectRow(item: Item, row: HTMLButtonElement) {
    if (inline && selected === item.key) {
      selected = "";
      return;
    }
    selected = item.key;
    if (item.page !== "terminal") remember(item.key);
    if (inline) {
      // Wait until the previous panel has left the list before positioning this one.
      await tick();
      row.scrollIntoView({block:"start", inline:"nearest"});
    }
  }
  const alerts = $derived(items.filter(item => item.warning));
  const toolboxAlert = $derived.by(() => {
    const [first, ...others] = toolbox.alerts;
    if (!first) return "";
    return first.title + (others.length ? " + " + others.length + " more" : "") + " · Open Toolbox to review";
  });
  const alertCount = $derived(
    app.claimables.length + Number(app.publicOffer) + alerts.length
      + Number(!!storageNotice) + Number(!!health.alerts.length) + Number(inbox.attention.chats > 0),
  );

  $effect(() => {
    if (page === "sites" && !app.browserWorkspace && (!isTauri() || app.backendConnected)) {
      untrack(() => void app.loadSites());
    }
  });

  let request = 0;
  function refreshPlaces() {
    const id = ++request;
    void localFileLocations().then(list => { if (request === id) locations = list; }).catch(() => {});
  }
  const inGraph = $derived(page === "devices");
  $effect(() => {
    if (inGraph) {
      query = "";
      limit = 50;
      return;
    }
    if (isTauri() && !app.backendConnected) return;
    refreshPlaces();
    return () => { ++request; };
  });

  function chooseFilter(value: string) {
    if (app.browserWorkspace) app.openTask(page, value);
    filter = value;
    selected = "";
    limit = 50;
  }

  function navigate(next: TaskDestination, subset = "All", key = "") {
    quick?.cancel();
    query = "";
    limit = 50;
    app.openTask(next, subset, key);
    if (key) {
      const index = filtered.findIndex(item => item.key === key);
      if (index >= 50) limit = 50 * Math.ceil((index+1)/50);
    }
    if (viewport) viewport.scrollTop = 0;
    if (key && next !== "files") void tick().then(() => viewport?.querySelector(".selected")?.scrollIntoView({ block: "nearest" }));
  }

  function resolve(key: string) {
    return key.startsWith("directory:") && isTauri() && !isMobile() ? folderShortcut(key.slice(10)) : byKey.get(key);
  }

  function remember(key: string) {
    if (appOptions.get(key,"recent") && recent[0] !== key) saveRecent(recentKeys([key, ...recent]));
  }

  function saveRecent(keys: string[]) {
    recent = keys;
    try {
      if (keys.length) localStorage.setItem(recentKey, JSON.stringify(keys));
      else localStorage.removeItem(recentKey);
    } catch {
      app.toast("warn", "Recent changes will only last for this session.");
    }
  }

  function launch(action: Action) {
    remember(action);
    switch(action) {
      case "map": navigate("files","Available"); break;
      case "share": app.openShareFlow(null,null); break;
      case "host": navigate("sites","Local ports"); break;
      case "use": navigate("sites","Available"); break;
      case "offer": navigate("support", app.browserWorkspace ? "Offer" : ""); break;
      case "help": navigate("support"); break;
    }
  }

  function openChatApp(id:string,link?:string) {
    const item = userApps.find(item=>item.userApp?.app.id===id);
    if(item) go(item,true,undefined,link);
  }

  function go(item: Item, direct: boolean, source?: string, link?:string) {
    if (item.action) return launch(item.action);
    if (item.userApp) {
      const def = item.userApp.app;
      if (def.overview.recent) remember(item.key);
      void launchUserApp(library,item.userApp,()=>resources,link);
      return;
    }
    remember(item.key);
    if (item.shortcut) {
      const target = item.shortcut;
      if ("settings" in target) return app.openSettings(target.settings);
      return navigate(target.task);
    }
    if ((direct || item.page === "home" || item.page === "support" || item.page === "terminal") && item.open) return item.open();
    if (direct && item.page === "remote" && item.node && item.node.online) {
      const access = app.consoleAccess(item.node);
      if (access.remote) return connectDisplay(item.node, source);
      if (access.sites) return app.openConsoleKind(item.node.id,"sites");
    }
    navigate(item.page,"All",item.key);
  }

  function openUnreadChat() {
    navigate("rooms","All",inbox.attention.newest);
  }

  function changeAutoHideMouse(input: HTMLInputElement) {
    void saveAutoHideMouse(input.checked).catch(() => {
      input.checked = $autoHideMouse === true;
      app.toast("warn", "Couldn’t save Auto-Hide Mouse");
    });
  }

  async function reviewPublicClaiming() {
    app.openSettings("fleet");
    await tick();
    const offer = document.getElementById("stop-claim-offer");
    offer?.focus({ preventScroll: true });
    offer?.scrollIntoView({ block: "center" });
  }

  let showPhone = $state(false);
  let setupPage = $state<"computer" | "phone" | null>(null);

  let picker: HTMLDialogElement;
  const addBlocked = $derived(app.addDeviceBlockReason);

  export function addDevice() {
    picker.showModal();
  }

  function firstComputer() {
    if (addBlocked) return addDevice();
    if (app.browserWorkspace && isMobile() && !app.inFleet) {
      app.browserWorkspace.restartSetup();
      return;
    }
    setupPage = "computer";
  }

  let meshButton = $state<HTMLButtonElement>();
  let meshHover = $state(false);
  $effect(() => {
    if (!meshHover) return;
    // Give a direct click time to navigate without flashing the switches.
    const timer = setTimeout(() => app.netMenuOpen = true, 220);
    return () => clearTimeout(timer);
  });

  function closeMeshes() {
    meshHover = false;
    app.netMenuOpen = false;
  }

  function openNetworking() {
    closeMeshes();
    navigate("networking");
  }

  function pressNetworking() {
    meshHover = false;
    if (isMobile() && !app.netMenuOpen) app.netMenuOpen = true;
    else openNetworking();
  }

  async function meshKey(event: KeyboardEvent) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    meshHover = false;
    app.netMenuOpen = true;
    await tick();
    meshButton?.parentElement?.querySelector<HTMLButtonElement>(".net-menu button")?.focus();
  }

  // Only gestures starting on the compact icon rail can pull out labels.
  // Touch already captures the original target. Retargeting that capture
  // to its parent button can swallow a tap on the label in Chrome.
  let expanded = $state(false);
  let pull = $state<number | null>(null);

  function pullNavigation(rail: HTMLElement) {
    const compact = matchMedia("(max-width: 800px)");
    let start: { id: number; x: number; y: number; width: number } | undefined;
    let dragged = false;

    function down(e: PointerEvent) {
      if (!e.isPrimary || e.button !== 0) return;
      dragged = false;
      if (!compact.matches || app.netMenuOpen) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, width: rail.getBoundingClientRect().width };
      if (e.pointerType === "mouse") (e.target as Element).setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      if (start?.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      if (!dragged) {
        const dy = Math.abs(e.clientY - start.y);
        if (Math.max(Math.abs(dx), dy) < 9) return;
        if (Math.abs(dx) < dy * 1.3) { start = undefined; return; }
        dragged = true;
      }
      pull = start.width + dx;
    }
    function finish(e: PointerEvent) {
      if (start?.id !== e.pointerId) return;
      if (dragged && e.type === "pointerup") {
        const dx = e.clientX - start.x;
        if (Math.abs(dx) >= 28) expanded = dx > 0;
      }
      start = undefined;
      pull = null;
    }
    function click(e: MouseEvent) {
      if (dragged && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      } else if (!(e.target instanceof Element && e.target.closest(".rail-actions"))) {
        expanded = false;
      }
      dragged = false;
    }
    function reset() {
      start = undefined;
      pull = null;
      navHidden = false;
      expanded = false;
    }
    const listeners = new AbortController();
    const { signal } = listeners;
    compact.addEventListener("change", reset, { signal });
    // Consume only a confirmed sideways pull. A native fling can swallow
    // the tap that follows it. Leave vertical scroll and pinch zoom alone.
    rail.addEventListener("touchmove", e => {
      if (start && dragged && e.touches.length === 1 && e.cancelable) e.preventDefault();
    }, { passive: false, signal });
    rail.addEventListener("pointerdown", down, { signal });
    rail.addEventListener("pointermove", move, { signal });
    rail.addEventListener("pointerup", finish, { signal });
    rail.addEventListener("pointercancel", finish, { signal });
    rail.addEventListener("lostpointercapture", finish, { signal });
    rail.addEventListener("click", click, { capture: true, signal });
    return { destroy: () => listeners.abort() };
  }

  const sidebarIcons = { home: "home", apps: "apps", devices: "monitorPhone", sharing: "people" };

  function keyboard(e: KeyboardEvent) {
    if (e.key === "Escape" && (app.netMenuOpen || meshHover)) {
      if (e.target instanceof Element && e.target.closest(".net-menu")) meshButton?.focus();
      closeMeshes();
      e.preventDefault();
      return;
    }
    if (expanded && e.key === "Escape") {
      expanded = false;
      e.preventDefault();
      return;
    }
    if (page === "devices" || page === "files" || e.key !== "/" || e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented || !field
      || (e.target as Element)?.closest("input, textarea, select, [contenteditable]")
      || document.querySelector('[aria-modal="true"], .scrim')) return;
    e.preventDefault();
    field.focus();
  }
</script>

<svelte:window onstorage={recentChanged} onpopstate={popped} onkeydown={keyboard} onblur={closeMeshes} />

{#if !standalone && !(inApp && isMobile())}
{#if expanded}
  <button class="dismiss-nav" aria-label="Close navigation" onclick={() => expanded = false}></button>
{/if}
<aside class:hidden={navHidden}>
  <div class="task-rail" use:pullNavigation class:expanded class:dragging={pull !== null}
    style:--pull-width={pull === null ? null : pull + "px"}>
  <div class="rail-actions">
    <button title="Hide navigation" aria-label="Hide navigation" onclick={() => { expanded = false; navHidden = true; app.netMenuOpen = false; }}>↑</button>
    <button title={expanded ? "Hide labels" : "Show labels"} aria-label={expanded ? "Hide labels" : "Show labels"}
      aria-expanded={expanded} onclick={() => expanded = !expanded}>{expanded ? "←" : "→"}</button>
  </div>
  <nav aria-label="Tasks">
    {#each primaryTasks as section}
      <button aria-current={currentSection === section ? "page" : undefined} aria-label={pages[section]}
        title={pages[section]} onclick={() => { expanded=false; navigate(section); }}>
        <Icon name={sidebarIcons[section]} /><span>{pages[section]}</span>
        {#if section === "apps" && inbox.total && !library.shortcuts.includes("rooms")}
          <strong class="incoming" aria-label={inbox.attention.label}>{inbox.total}</strong>
        {:else if section === "sharing" && app.direct.requests.some(r => r.inbound)}
          <strong class="incoming" aria-label="New connection request">●</strong>
        {/if}
      </button>
      {#if section === "apps"}
        <div class="sidebar-apps" role="group" aria-label="Pinned apps">
          {#each library.shortcuts as key (key)}
            {@const tile = tiles.find(t => t.key === key)}
            {#if tile}
              <button aria-current={currentSection === key ? "page" : undefined}
                aria-label={"Quick launch " + tile.title} title={tile.title}
                onclick={() => { expanded = false; tile.run(); }}>
                <i aria-hidden="true"><AppIcon id={tile.icon} size={27} /></i>
                <span>{tile.title}</span>
                {#if tile.badge}<strong class="incoming" aria-label={inbox.attention.label}>{tile.badge}</strong>{/if}
              </button>
            {/if}
          {/each}
        </div>
      {/if}
    {/each}
  </nav>
  <div class="meshes" role="group" aria-label="Mesh controls"
    onpointerenter={e => { if (e.pointerType !== "touch" && !e.buttons) meshHover = true; }}
    onpointerleave={e => {
      // Touch sends pointerleave at the end of each tap, including inside the picker.
      if (e.pointerType === "touch") return;
      meshHover = false;
      if (!e.currentTarget.querySelector(".net-menu :focus-visible")) app.netMenuOpen = false;
    }}
    onfocusout={e => { if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) closeMeshes(); }}>
    <button bind:this={meshButton} class="chip net" aria-label={pages.networking} aria-current={page === "networking" ? "page" : undefined}
      aria-expanded={app.netMenuOpen} aria-haspopup="menu" aria-keyshortcuts="ArrowUp ArrowDown"
      onkeydown={meshKey} onclick={pressNetworking}>
      <Icon name="mesh" /><span>{pages.networking}<small>{app.activeMeshRows.length} on · {app.offMeshCount} off</small></span>
      <Icon name="next" size={14} />
    </button>
    {#if app.netMenuOpen}
      <div class="mesh-preview"><NetworkMenu onManage={openNetworking} /></div>
    {/if}
  </div>
  <button class="local" aria-label={pages.device} title={deviceTitle} aria-current={page === "device" ? "page" : undefined}
    onclick={() => navigate("device")}>
    {#if health.alerts.length}
      <i class="toolbox-icon" class:issue={health.issue} aria-hidden="true">⚒︎</i>
    {:else}
      {#if app.localNode}
        <span class="rail-art"><DeviceArt art={deviceArt(app.localNode)} /></span>
      {:else}
        <Icon name="device" />
      {/if}
    {/if}
    <span>{pages.device}<small class:live={app.backendConnected}>● {app.backendConnected ? "Online" : isTauri() ? "Connecting…" : "Preview"}</small></span>
  </button>
  </div>
</aside>
{/if}
{#if page !== "devices"}
<div class="tasks">
  {#if inApp && !standalone && !(page==="userApp" && launched?.app.client)}
    <div class="app-title">
      <button class="btn small" onclick={back}><Icon name="back" size={16}/> Back</button>
      <strong>{backTitle}</strong>
    </div>
  {/if}
  <div class="viewport" class:filing={page === "files" || page === "rooms"} bind:this={viewport}>
    {#if standalone && page==="home"}
      <div class="body" role="status">Opening app…</div>
    {:else if page === "apps"}
      {#key app.fleetNetworkId}<Apps {library} {resources} {userApps} {tiles} {remember} {go}/>{/key}
    {:else if page === "userApp"}
      {#if launched}
        {#key JSON.stringify([permissions.revision,app.localId,app.fleetNetworkId,launched.instance,launched.app,launched.source,launched.binding,launched.folder,launched.attachments,app.taskLocation.filter])}
          <AppSession back={standalone ? undefined : back} link={app.taskLocation.filter} record={launched} {library} {resources}/>
        {/key}
      {:else}
        <div class="body">{library.error || (library.ready ? "This app is no longer available." : "Loading app…")}</div>
      {/if}
    {:else if page === "rooms"}
      <ChatTask {library} {chatApp} {openChatApp} bind:this={chat} />
      {#if chatDialog}
        <Apps {library} {resources} {userApps} {tiles} {remember} {go} {chatDialog} dismiss={()=>chatDialog=undefined}/>
      {/if}
    {:else if page === "files"}
      <FilesTask {items} {locations} {refreshPlaces} {remember} initial={resolve(selected)}
        initialFilter={filter} {storageAttention} {onDismissStorageAttention}
        onShare={key => navigate("sharing", "By you", key)} />
    {:else if app.browserWorkspace && page === "home" && app.browserWorkspace.setup.step !== "done"}
      <div class="body guide">
        <BrowserSetup workspace={app.browserWorkspace} startFleet={() => setupPage = "phone"} />
      </div>
    {:else}
    <div class="body" bind:clientWidth={taskWidth}>
      {#if page !== "sharing"}
      <div class="head">
        <div>
          <h1>{pages[page]}{#if page === "remote"}<RemoteHelp />{/if}</h1>
          {#if page === "home"}
            <button class="online" onclick={() => navigate("devices")}>
              <span class:live={totals.online > 0}>●</span>
              {totals.online} of {totals.total} {totals.total === 1 ? "device" : "devices"} online <Icon name="next" size={12} />
            </button>
          {/if}
        </div>
        {#if page === "home"}{@render search("Search all your stuff")}{/if}
        {#if page === "remote" && !isMobile()}
          <label class="auto-hide" title="Capture the mouse on click in any fullscreen remote display">
            <input type="checkbox" checked={$autoHideMouse === true} disabled={$autoHideMouse === null}
              onchange={(event) => changeAutoHideMouse(event.currentTarget)} />
            Auto-Hide Mouse
          </label>
        {/if}
        {#if page === "home" || page === "remote"}
          <button class="btn" class:primary={page === "home" && !firstDevice && !addBlocked} onclick={addDevice}><Icon name="add" />Add device</button>
        {:else if page === "sites" && !app.browserWorkspace}
          <button class="btn small" onclick={() => app.loadSites()}>Rescan</button>
          <button class="action" onclick={() => launch("host")}><Icon name="add" />Host a service</button>
        {:else if page === "terminal"}
          {@render search("Search terminal hosts")}
        {:else if page === "support" && app.browserWorkspace}
          <button class="action" onclick={() => launch(filter === "Offer" ? "help" : "offer")}>
            {filter === "Offer" ? "Get help" : "Help someone"}
          </button>
        {/if}
      </div>
      {/if}

      {#if page === "home"}
        {#if firstDevice}
          <section class="first-device" aria-labelledby="first-heading">
            <div class="pair" aria-hidden="true">
              <Icon name="remote" size={32} /><span></span><Icon name="Phones" size={24} />
            </div>
            <div class="welcome">
              <h2 id="first-heading">Let’s connect your devices</h2>
              <p>Link a computer to share files, control it remotely and use its services from here.</p>
            </div>
            <button class="btn primary" onclick={firstComputer}>Add your first computer <Icon name="next" size={15} /></button>
          </section>
        {/if}
        <QuickAccess bind:this={quick} {performanceMonitor} {items} {resolve} {go} bind:query />
        <div class="below">
          <section aria-label="Recent">
            <div class="recent-head">
              <h2>Recent</h2>
              {#if recent.length}<button class="clear" aria-label="Clear recent tasks" onclick={() => saveRecent([])}>Clear</button>{/if}
            </div>
            <div class="recent">
              {#each recentItems as item (item.key)}
                <!-- Revisit a device in its chooser. Opening a recent item
                     must never implicitly take control or repeat a change. -->
                {@const description = recentDescription(item)}
                <button title={item.title + " · " + description} onclick={() => go(item, item.page !== "remote")}>
                  <span class="symbol" data-kind={item.action ?? item.kind}><Icon name={item.icon ?? item.action ?? item.kind} /></span>
                  <span class="description">
                    <strong>{item.title}</strong>
                    <small>{description}</small>
                  </span>
                </button>
              {:else}
                <p>Devices, files and other tasks you open will appear here.</p>
              {/each}
            </div>
          </section>
          <section>
            <h2>Needs attention {#if alertCount}<b>{alertCount}</b>{/if}</h2>
            <div class="alerts">
              {#each app.claimables as device (device.id)}
                {@render alert(displayName(device), "Ready to claim", () => app.openClaim(device.id), "claim")}
              {/each}
              {#if app.publicOffer}
                {@render alert(app.ownedFleet?.claim_code ? "Remote claim ID active" : "Temporary public claiming is on", "Review or stop this offer", reviewPublicClaiming)}
              {/if}
              {#if inbox.attention.chats}
                {@render alert("Chat", inbox.attention.label, openUnreadChat, "rooms")}
              {/if}
              {#each alerts as item}
                {@render alert(item.title,item.warning!,() => go(item,false))}
              {/each}
              {#if storageNotice}
                {@render alert("Fleetfiles",storageNotice,() => { remember("files"); navigate("files"); })}
              {/if}
              {#if health.alerts.length}
                {#if app.browserWorkspace}
                  {@render alert("Browser checks",health.description,() => navigate("device"))}
                {:else}
                  {@render alert("Local Toolbox", toolboxAlert,
                    () => { remember("toolbox"); app.openToolbox(); }, "alert", toolbox.description)}
                {/if}
              {/if}
              {#if !alertCount}
                <p><span class="live">✓</span> No current alerts</p>
              {/if}
            </div>
          </section>
        </div>
      {:else if page === "device"}
        <ThisDeviceTask {performanceMonitor} {peerProfiles} />
      {:else if page === "networking"}
        <NetworkingTask />
      {:else if page === "performance"}
        <PerformanceWorkspace monitor={performanceMonitor} activeMetric={app.browserWorkspace ? "network" : "cpu"} onNetworking={() => navigate("networking")} />
      {:else if page === "terminal"}
        <div class="terminals">
          {#each visible as item, i (item.key)}
            {#if item.group && visible[i-1]?.group?.key !== item.group.key}<h3>{item.group.label}</h3>{/if}
            <button class="row" class:selected={inline && item === active}
              aria-expanded={inline ? item === active : undefined} disabled={!inline && !item.open}
              onclick={e => inline ? selectRow(item, e.currentTarget) : go(item, true)}>
              <span data-kind={item.kind}><Icon name="terminal" size={22} /></span>
              {@render rowDescription(item)}
              <small class:live={item.live}>{item.status}</small>
              {#if inline}<span class="chevron" class:expanded={item === active}><Icon name="next" size={15}/></span>
              {:else if item.open}<span class="open-terminal">Open ↗</span>{/if}
            </button>
            {#if inline && item === active}{@render detail(item)}{/if}
          {:else}
            <p>{query ? "No matching hosts." : "Computers with terminal access will appear here."}</p>
          {/each}
          {#if filtered.length > limit}<button class="btn small" onclick={() => limit += 50}>Show more</button>{/if}
        </div>
      {:else if page === "sharing"}
        <SharingTask initial={resolve(selected)} {inline} />
      {:else if page === "support"}
        {#if app.browserWorkspace}
          <div class="support" class:offer={filter === "Offer"}>
            <div class="receive"><SupportWorkspace directoryOpen /></div>
            <div class="assist"><HelpTab /></div>
          </div>
        {:else}
          <SupportWorkspace directoryOpen />
        {/if}
      {:else}
        <div class="split" class:inline>
          <section class="index">
            {@render search("Search " + pages[page].toLowerCase())}
            <div class="task-filters">
              {#each ["All", ...options] as option}
                <button aria-pressed={filter === option} onclick={() => chooseFilter(option)}>
                  {option} <span>{option === "All" ? available.length : available.filter(item => item.filter === option).length}</span>
                </button>
              {/each}
            </div>
            <div class="rows">
              {#each visible as item, i}
                {@const newGroup = visible[i-1]?.group?.key !== item.group?.key}
                {#if item.group && newGroup}<h3>{item.group.label}</h3>{/if}
                {#if page === "remote" && filter === "All" && !query && item.subgroup && (newGroup || visible[i-1]?.subgroup !== item.subgroup)}
                  <h4>{item.subgroup === "Phones" ? "Phones & tablets" : item.subgroup}</h4>
                {/if}
                <button class="row" class:selected={item === active}
                  aria-pressed={inline ? undefined : item === active} aria-expanded={inline ? item === active : undefined}
                  class:nested={item.parent && visible.some(other => other.key === item.parent)}
                  onclick={e => selectRow(item, e.currentTarget)}>
                  {#if page === "remote" && item.node}
                    <span class="remote-art"><DeviceArt art={deviceArt(item.node)} /></span>
                  {:else}
                    <span data-kind={item.kind}><Icon name={item.kind} size={23} /></span>
                  {/if}
                  {@render rowDescription(item)}
                  {#if item.status}<small class:live={item.live}>{item.status}</small>{/if}
                  {#if inline}<span class="chevron" class:expanded={item === active}><Icon name="next" size={15}/></span>{/if}
                </button>
                {#if inline && item === active}{@render detail(item)}{/if}
              {:else}
                <p>{query ? "Nothing matches this search." : "Nothing here yet."}</p>
                {#if filter !== "All" || query}
                  <button class="btn small" onclick={() => navigate(page)}>Show all</button>
                {:else if page === "remote" || (app.browserWorkspace && page === "sites")}
                  <button class="btn small" onclick={addDevice}>Add device</button>
                {/if}
              {/each}
              {#if filtered.length > limit}<button class="btn small" onclick={() => limit += 50}>Show more</button>{/if}
            </div>
          </section>
          {#if !inline && active}{@render detail(active)}{/if}
        </div>
      {/if}
      {#if app.browserWorkspace && page !== "device" && page !== "networking"}
        <DesktopDownload {page} href={app.browserWorkspace.downloadUrl} />
      {/if}
    </div>
    {/if}
  </div>
</div>
{:else}
  {@render devices()}
{/if}

{#snippet rowDescription(item: Item)}
  <span class="description">
    <strong>{item.title}</strong>
    <small>{item.detail}{#if inline && item === active && item.group?.label} · {item.group.label}{/if}</small>
  </span>
{/snippet}

{#snippet detail(item: Item)}
  <div class="details" class:inline onclickcapture={e => {
    if ((e.target as Element).closest("button")) remember(item.key);
  }}>
    {#key item.key}<TaskDetail {item} {inline} />{/key}
  </div>
{/snippet}

{#snippet search(placeholder: string)}
  <label class="search">
    <Icon name="search" size={16} />
    <input type="search" aria-label={placeholder} {placeholder} bind:this={field} bind:value={query}
      oninput={() => { limit = 50; selected = ""; }}
      onkeydown={e => { if (e.key === "Enter" && page === "home") quick?.firstResult(); }} />
    <kbd>/</kbd>
  </label>
{/snippet}
{#snippet alert(title: string, message: string, open: () => void, icon: "alert" | "claim" | "rooms" = "alert", detail = message)}
  <button onclick={open} title={detail} class:accent={icon !== "alert"}>
    <Icon name={icon} />
    <span class="description"><strong>{title}</strong><small>{message}</small></span><Icon name="next" size={14} />
  </button>
{/snippet}

<dialog class="picker" bind:this={picker} aria-labelledby="add-heading" aria-describedby={addBlocked ? "add-blocked" : undefined}>
  <h2 id="add-heading">Add device</h2>
  <button class="choice" disabled={!!addBlocked} onclick={() => { picker.close(); showPhone = true; }}>
    <span><DeviceArt art={{icon:"phone"}} /></span>
    <strong>Phone or tablet<small>Scan a code or use a private ID</small></strong><Icon name="next" />
  </button>
  {#if addBlocked}
    <div class="add-blocked" id="add-blocked" role="status">
      <Icon name="lock" size={18} />
      <span><strong>Adding devices is unavailable</strong>{addBlocked}</span>
    </div>
  {/if}
  <button class="choice" disabled={!!addBlocked} onclick={() => { picker.close(); setupPage = "computer"; }}>
    <span><DeviceArt art={{icon:"desktop"}} /></span>
    <strong>Other device<small>Link a computer, KVM or browser</small></strong><Icon name="next" />
  </button>
  <button class="btn" onclick={() => picker.close()}>Cancel</button>
</dialog>

{#if setupPage}
  <FleetSetup initial={setupPage} close={() => setupPage = null} />
{:else if showPhone}
  <AddPhone close={() => showPhone = false} />
{/if}

<style>
  aside,.tasks { --ui-font-unit:var(--tasks-font-unit,1rem); font-size:calc(.8 * var(--ui-font-unit)); }
  .app-title { flex:none; display:flex; gap:.9em; align-items:center; padding:.55em .85em;
    background:var(--surface); border-bottom:1px solid var(--line); }
  @media (pointer:coarse) { .app-title { padding-top:calc(.55em + var(--safe-top)); } }
  .app-title strong { font-size:1.15em; overflow-wrap:anywhere; }
  .app-title button { min-height:2.55rem; }
  .tasks { display:flex; flex-direction:column; flex:1; min-width:0; background:var(--workspace-bg,var(--bg)); }
  .auto-hide { display:flex; align-items:center; gap:.35rem; color:var(--muted); cursor:pointer; accent-color:var(--accent); }
  .tasks :global([data-kind]) { --tone:var(--accent-ink); }
  .rows h4 { font-size:.88em; color:var(--ink-soft); margin:.75em .5em .35em; font-weight:600; }
  .rail-art { width:1.45em; flex:none; }
  .remote-art { width:2em; flex:none; }
  .row > span:first-child,.recent .symbol { color:var(--tone); }
  .tasks :global(:is([data-kind=Folders],[data-kind=Drives],[data-kind=map])) { --tone:var(--m-storage); }
  .tasks :global(:is([data-kind=Services],[data-kind=share],[data-kind=Shares])) { --tone:var(--c-share-ink); }
  .tasks :global(:is([data-kind=KVMs],[data-kind=offer])) { --tone:var(--warn); }
  .tasks :global([data-kind=use]) { --tone:var(--ok); }
  .tasks :global([data-kind=host]) { --tone:#84c6ff; }
  .tasks :global([data-kind=Terminals]) { --tone:#72d6c4; }
  .task-rail { display:contents; }
  .dismiss-nav { display:none; }
  aside { flex:none; width:13em; padding:1.15em .75em .6em; display:flex; flex-direction:column; gap:1em;
    background:var(--workspace-panel,var(--surface)); border-right:1px solid var(--line); }
  nav { display:grid; grid-template-columns:minmax(0,1fr); grid-auto-rows:max-content; gap:.2em;
    min-height:0; overflow-x:hidden; overflow-y:auto; margin-bottom:auto; }
  .sidebar-apps { display:grid; grid-template-columns:minmax(0,1fr); gap:.1em; position:relative; }
  .sidebar-apps button { min-height:44px; padding:.42em .65em .42em 1.35em; gap:.6em; }
  .sidebar-apps i { display:grid; flex:none; }
  .sidebar-apps span { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:.93em; }
  .sidebar-apps .incoming { font-size:.82em; }
  .rail-actions { display:none; }
  .picker { box-sizing:border-box; width:min(24rem,94vw); max-height:94dvh; overflow:auto; margin:auto; padding:1.25rem; border:1px solid var(--line-strong); border-radius:1rem;
    background:var(--surface); color:var(--ink); }
  .picker::backdrop { background:#0009; }
  .picker h2 { margin:0 0 .95rem; font-size:1.3rem; }
  .choice { display:flex; align-items:center; gap:.7rem; width:100%; margin:.8rem 0; padding:.75rem;
    border:1px solid var(--line); border-radius:.75rem; background:var(--bg); color:var(--ink); text-align:left; }
  .choice:disabled { opacity:.58; cursor:not-allowed; }
  .add-blocked { position:relative; z-index:1; display:flex; align-items:flex-start; gap:.65rem;
    margin:-1.1rem -.35rem; padding:.8rem; border-radius:.75rem; border:1px solid var(--line-strong);
    background:var(--surface-2); box-shadow:0 .2rem 1rem #0004; font-size:.87rem; line-height:1.4; }
  .add-blocked :global(svg) { flex:none; color:var(--accent-ink); }
  .add-blocked strong { display:block; margin-bottom:.2rem; }
  .choice:hover:enabled { border-color:var(--accent); }
  .choice span { width:2.25rem; }
  .choice strong { flex:1; }
  .choice small { display:block; margin-top:.2rem; font-weight:400; }
  .alerts .description small { white-space:normal; overflow-wrap:anywhere; }
  nav button,.local,.meshes button,.online,.row,.alerts button,.recent button,.action {
    display:flex; gap:.7em; align-items:center; text-align:left; font-size:inherit; font-weight:500;
    color:var(--ink); border:0; border-radius:.7em; background:none; padding:.8em .65em; }
  nav button,.online,.local { color:var(--ink-soft); }
  nav button:hover,.row:hover,.local:hover,.alerts button:hover { background:var(--surface-2); color:var(--ink); }
  aside button[aria-current],.meshes .net[aria-current] { background:var(--surface-2); color:var(--ink); box-shadow:inset 2px 0 var(--accent-ink); }
  aside button[aria-current] :global(svg) { color:var(--accent-ink); }
  aside button[aria-current] > span { color:inherit; }
  .incoming { margin-left:auto; color:var(--accent-ink); }
  .local { font-size:.96em; }
  .toolbox-icon { flex:none; width:18px; text-align:center; color:var(--warn);
    font:normal 19px/1 "Segoe UI Symbol", "Apple Symbols", sans-serif; }
  .toolbox-icon.issue { color:var(--danger); }
  .meshes { position:relative; }
  .meshes .net { width:100%; background:var(--surface-2); border:1px solid var(--line-strong); color:var(--accent-ink); }
  .meshes .net:hover,.recent button:hover { border-color:var(--accent); }
  /* Padding keeps the gap between the button and its menu inside the hover target. */
  .mesh-preview { position:absolute; left:0; bottom:100%; padding-bottom:.4rem; z-index:60; }
  .local span:not(.rail-art),.meshes span { display:grid; color:var(--ink); gap:.22em; flex:1; }
  .viewport { container:tasks / inline-size; flex:1; min-width:0; overflow:auto;
    background:var(--workspace-bg,radial-gradient(ellipse 100% 64% at 58% -12%,#50254c47,transparent)); }
  .body { max-width:90em; margin:auto; padding:1.6em; }
  .body.guide { max-width:46em; font-size:max(15px,1.05em); padding:clamp(.65em,3cqw,2em); }
  .first-device { display:flex; flex-wrap:wrap; align-items:center; gap:1em; margin-bottom:1.6em;
    padding:clamp(1em,3cqw,1.6em); border:1px solid var(--line-strong); border-radius:1em;
    background:linear-gradient(110deg,color-mix(in srgb,var(--accent) 8%,var(--surface)),var(--surface) 68%); }
  .pair { display:flex; align-items:center; color:var(--accent-ink); }
  .pair span { width:1.3em; margin:0 .25em; border-top:2px dotted var(--ink-soft); }
  .pair :global(svg:last-child) { color:var(--ok); }
  .welcome { flex:1 1 21em; min-width:0; }
  .first-device p { color:var(--ink-soft); max-width:49ch; margin-top:.3em; line-height:1.45; }
  .first-device button { justify-content:center; white-space:normal; min-height:44px; }
  @container tasks (max-width:36em) {
    .first-device { gap:.75em; }
    .first-device button { width:100%; }
    .pair { display:none; }
  }
  .viewport.filing { display:flex; flex-direction:column; overflow:hidden; }
  /* Focus scrolling belongs to the conversation, never its outer frame. */
  :global(.mobile-chat.typing-chat) .app-title,
  :global(.mobile-chat.short-chat) .app-title { display:none; }
  :global(.mobile-chat) .viewport.filing { min-height:0; overflow:clip; }
  .head { display:flex; flex-wrap:wrap; align-items:center; gap:.85em; margin-bottom:1.6em; }
  .head>div:first-child { margin-right:auto; }
  h1,.body :global(h2),h3,p { margin:0; }
  h1 { font-size:1.89em; letter-spacing:-.04em; line-height:1.2; }
  .body :global(h2) { font-size:1.25em; letter-spacing:-.02em; }
  h3 { font-size:1em; margin:1.1em 0 .4em .45em; color:var(--ok); }
  @media (max-height: 780px) {
    nav button { padding-block:.55em; }
    aside { padding-block:.6em; gap:.65em; }
  }
  .online { font-size:.89em; padding:.48em 0 0; gap:.45em; }
  .online:hover { color:var(--ink); }
  .action { color:var(--accent-ink); border:1px solid color-mix(in srgb,var(--accent) 58%,transparent); background:var(--accent-soft); padding:.7em 1em; gap:.4em; }
  .action:hover { border-color:var(--accent); color:white; }
  .search { display:flex; gap:.65em; align-items:center; padding:0 .83em; background:var(--surface);
    border:1px solid var(--line-strong); border-radius:.7em; color:var(--ink-soft); }
  .head .search { width:min(23em,100%); }
  .search:focus-within { border-color:var(--accent-ink); }
  .search input { min-width:0; flex:1; padding:.7em 0; color:var(--ink); outline:none; border:none; background:transparent; font:inherit; }
  .search input::placeholder { color:var(--ink-soft); }
  kbd { border:1px solid var(--line-strong); padding:0 .3em; border-radius:.3em; }
  .below,.split,.support { display:grid; grid-template-columns:minmax(0,1.1fr) minmax(0,1fr); gap:1.25em; }
  .below { margin-top:1.65em; }
  .below h2 { margin-bottom:.7em; }
  .below b { background:var(--warn-soft); color:var(--warn); border-radius:.45em; padding:.12em .5em; font-size:.78em; }
  .recent-head { display:flex; justify-content:space-between; align-items:baseline; }
  .clear { border:0; padding:0 .3em; background:none; font-size:.9em; color:var(--ink-soft); }
  .clear:hover { color:var(--accent-ink); }
  .recent { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.65em; }
  .recent button,.recent p,.alerts,.assist { border:1px solid var(--line-strong); background:var(--surface); border-radius:.8em; }
  .recent p { grid-column:1/-1; }
  .recent button { min-width:0; padding:.72em; }
  .recent .symbol { display:grid; place-items:center; padding:.42em; background:color-mix(in srgb,var(--tone) 15%,transparent); border-radius:.6em; }
  .alerts { max-height:15em; overflow:auto; }
  .alerts button { width:100%; padding:1em; color:var(--warn); border-radius:0; }
  .alerts button.accent { color:var(--accent-ink); }
  .alerts button+button { border-top:1px solid var(--line); }
  .description { display:grid; min-width:0; flex:1; color:var(--ink); gap:.2em; }
  small,p { font-size:.9em; color:var(--ink-soft); }
  .description strong,.description small { white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
  .live { color:var(--ok); }
  p { padding:1em; }
  .body :global(.task-filters) { display:flex; flex-wrap:wrap; margin:.72em 0; gap:.3em; border-bottom:1px solid var(--line-strong); }
  .body :global(.task-filters button) { padding:.52em .4em; font-size:.92em; background:transparent; border:0; border-bottom:2px solid transparent; color:var(--ink-soft); }
  .body :global(.task-filters button:hover),.body :global(.task-filters [aria-pressed=true]) { color:var(--accent-ink); border-color:var(--accent); }
  .split { grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; }
  .details { position:sticky; top:1em; max-height:calc(100dvh - 7rem); overflow:auto; }
  .row { width:100%; border:1px solid transparent; padding:.7em; }
  .terminals .row { background:var(--surface); border-color:var(--line); padding:1em; margin-bottom:.5em; }
  .terminals .row:enabled:hover { border-color:var(--accent); background:var(--surface-2); }
  .terminals .row:disabled { cursor:default; }
  .split.inline { grid-template-columns:minmax(0,1fr); gap:0; }
  .details.inline { position:static; max-height:none; overflow:visible; margin:.35em 0 1em; }
  .row[aria-expanded] { min-height:44px; scroll-margin-top:.55em; }
  .row[aria-expanded=true] { border-color:var(--accent); background:var(--accent-soft); }
  .row[aria-expanded=true] .description :is(strong,small) { white-space:normal; overflow-wrap:anywhere; }
  .chevron { display:flex; color:var(--ink-soft); flex:none; }
  .chevron.expanded { color:var(--accent-ink); transform:rotate(90deg); }
  .open-terminal { font-weight:650; color:var(--accent-ink); }
  .selected { border-color:var(--accent); background:var(--accent-soft); }
  .nested { width:calc(100% - 2em); margin-left:2em; position:relative; }
  .nested::before { content:""; position:absolute; left:-1em; top:0; height:50%; width:1em; border:solid var(--line-strong); border-width:0 0 1px 1px; border-radius:0 0 0 .5em; }
  .support { grid-template-columns:minmax(0,2fr) minmax(0,1fr); align-items:start; }
  .support.offer { grid-template-columns:minmax(0,1fr) minmax(0,2fr); }
  .assist { padding:1em; }
  .offer .assist { order:-1; }
  @container tasks (max-width: 50em) {
    .below,.support,.support.offer { grid-template-columns:minmax(0,1fr); }
  }
  @media (max-width:800px) {
    aside.hidden { display:none; }
    .rail-actions { display:flex; margin:0 -.45em; justify-content:space-evenly; }
    .rail-actions button { padding:0; flex:1; min-height:2.2rem; font-size:1.2rem; color:var(--ink); background:transparent; border:none; border-radius:.45rem; }
    .rail-actions button:hover { background:var(--surface-2); }
    aside { width:4.5em; padding:0; position:relative; border:0; }
    .task-rail {
      --wide: min(15.5em, 84vw);
      display:flex; flex-direction:column; gap:.45em; padding:.6em;
      position:absolute; inset:0 auto 0 0; z-index:20;
      width:4.5em; background:var(--workspace-panel,var(--surface)); border-right:1px solid var(--line);
      touch-action:pan-y pinch-zoom; user-select:none; -webkit-user-select:none;
    }
    aside { background:transparent; }
    .task-rail.expanded { width:var(--wide); background:var(--surface); }
    .task-rail.dragging { width:clamp(4.5em, var(--pull-width), var(--wide)); }
    .task-rail:is(.expanded,.dragging) { box-shadow: .5em 0 1.6em #0004; }
    .dismiss-nav { display:block; position:absolute; inset:0; z-index:19; border:0; background:#03030c55; }
    nav { grid-template-columns:minmax(0,1fr); grid-auto-rows:max-content; overflow-x:hidden; }
    nav button,.local,.meshes .net { position:relative; overflow:hidden; white-space:nowrap; }
    /* Keep the touch target stable as the rail reveals and hides labels. */
    .task-rail :is(nav button,.local,.meshes .net) > :global(*) { pointer-events:none; }
    .task-rail :global(svg) { flex:none; }
    .task-rail:not(.expanded,.dragging) {
      & :is(nav button,.local,.meshes .net) { justify-content:center; }
      & :is(nav button,.local,.meshes .net) > span:not(.rail-art), & .meshes .net :global(svg:last-child) { display:none; }
      & .sidebar-apps button { padding-inline:0; }
      & .sidebar-apps .incoming { background:var(--surface); padding:0 .22em; border-radius:.5em; }
      & .incoming { position:absolute; right:.25em; top:.25em; font-size:.7em; }
    }
    @media (prefers-reduced-motion:no-preference) {
      .task-rail:not(.dragging) { transition:width .17s ease-out, box-shadow .17s ease-out; }
    }
    .body { padding:1em; }
    .head .search { order:3; flex-basis:100%; }
  }
  @container tasks (max-width: 23em) {
    .recent { grid-template-columns:1fr; }
  }
</style>
