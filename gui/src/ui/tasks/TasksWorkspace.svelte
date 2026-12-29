<script lang="ts">
  import { onAmsRefresh } from "../../window-refresh";
  import Apps from "./Apps.svelte";
  import AppSession from "./AppSession.svelte";
  import Security from "../Security.svelte";
  import { deviceLock } from "../../device-lock.svelte";
  import {appOptions, builtInKey} from "../../app-options.svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import SettingsPanel from "../SettingsPanel.svelte";
  import NotificationBell from "../NotificationBell.svelte";
  import RefreshButton from "../RefreshButton.svelte";
  import { attentionToken, type Attention } from "../../attention";
  import { concerns, updateToken, type Concern } from "../../fleet-alerts";
  import { memberKey } from "../../app-layout";
  import { privateCard,appKey, appIcon, clientTitle, allRefs } from "../../fleet-apps";
  import { sharingDirectory } from "../../fleet-groups";
  import { appRelationships } from "../../app-relationships";
  import { tick, untrack, type Snippet } from "svelte";
  import { systemLabel } from "../../device-map";
  import { frame } from "../../window-frame.svelte";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { launchUserApp, mapKey } from "../../user-app-launch";
  import {appReadiness} from "../../app-readiness";
  import { resolveAppService } from "../../app-host";
  import { setWindowTitle } from "../../tauri";
  import { displayName, deviceTotals } from "../../types";
  import { isMobile, isTauri, localFileLocations, type LocalFileLocation } from "../../tauri";
  import { readRecent, recentKey, recentKeys } from "../../quick-access";
  import { appIds, isHome, browserTaskFilters, type BuiltIn, type TaskDestination } from "../../task-navigation";
  import type { FleetServiceProfile } from "../../tauri";
  import AgentsWorkspace from "../AgentsWorkspace.svelte";
  import ThisDeviceTask from "./ThisDeviceTask.svelte";
  import { useToolboxAlerts } from "../../toolbox-alerts.svelte";
  import BrowserSetup from "./BrowserSetup.svelte";
  import BrowserPairing from "../settings/BrowserPairing.svelte";
  import AddPhone from "./AddPhone.svelte";
  import ClaimDiscovery from "./ClaimDiscovery.svelte";
  import FleetSetup from "./FleetSetup.svelte";
  import ChatTask from "./ChatTask.svelte";
  import { inbox } from "../../chat.svelte";
  import HelpTab from "../HelpTab.svelte";
  import SupportWorkspace from "../SupportWorkspace.svelte";
  import RemoteHelp from "./RemoteHelp.svelte";
  import { instantTips } from "../instant-tips";
  import SharingTask from "./SharingTask.svelte";
  import PerformanceWorkspace from "../PerformanceWorkspace.svelte";
  import type { PerformanceMonitor } from "../../performance-monitor.svelte";
  import DesktopDownload from "../DesktopDownload.svelte";
  import QuickAccess from "./QuickAccess.svelte";
  import TaskDetail from "./TaskDetail.svelte";
  import RemoteNodes from "./RemoteNodes.svelte";
  import FilesTask from "./FilesTask.svelte";
  import type { FilesStorageAttention } from "../../files-storage-attention";
  import Icon from "./Icon.svelte";
  import { pages, catalog, connectDisplay, runRemote, folderShortcut, matches, type Page, type Item, type AppTile, type Action } from "./catalog";

  import { fleetGroupForDevice, graphFleetDevices, groupFleetRows } from "../../fleet-groups";
  import { fleetColor } from "../../fleet-grid";
  import { createControls } from "../../managed-controls.svelte";
  import FleetGear from "../FleetGear.svelte";
  import DeviceArt from "../DeviceArt.svelte";
  import { deviceArt } from "../../device-appearance.svelte";

  let { library, storageAttention, onDismissStorageAttention, performanceMonitor, peerProfiles, devices }: {
    library:AppLibrary;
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
  let remoteView = $state<"nodes" | "list">("nodes");
  const remoteNodes = $derived(page === "remote" && remoteView === "nodes");
  const screens = $state<Record<string, string>>({});
  const inline = $derived(isMobile() || (taskWidth > 0 && taskWidth <= 760));
  let quick = $state.raw<ReturnType<typeof QuickAccess>>();
  import { storage } from "../../browser/browser-health.svelte";
  import { notifications } from "../../notifications.svelte";
  import { fleetLibrary } from "../../fleet-library.svelte";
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

  const userApps = $derived(library.installed.map((record): Item => {
    const {app:def} = record;
    const source = resolveAppService(record,resources);
    const remaining = library.lists.get(def.id)?.filter(row=>!row.done).length ?? 0;
    const label = record.source === "client" ? "Client · " : record.source === "hosted" ? "Hosted · " : "";
    const mapOnOpen = !app.browserWorkspace && !!record.instance && !!record.binding && !app.isMe(record.binding.host) && appOptions.get(mapKey(record),"map",false);
    const [issue] = appReadiness(record, resources, mapOnOpen,library.installed);
    const status = issue ?? (def.page ? def.page.multiplayer ? "Play together" : "Open app" : def.view === "checklist" ? remaining + " open" : def.view === "room" ? "Chat room"
      : def.client && !def.client.server ? clientTitle(def.client) : label + (source?.status ?? (record.binding ? "Server unavailable" : "Choose a server")));
    const warning = def.overview.attention && appOptions.get(appKey(def.id),"attention") && (issue || def.view === "checklist" && remaining > 0) ? status : undefined;
    return { key:appKey(def.id), title:def.name, icon:"apps", kind:"Apps", filter:"", page:"userApp",
      status, warning, userApp:record, detail:status + (def.description ? " · " + def.description : "") };
  }));
  // Use Devices' full groups for color and identity. Filtering or switching
  // views must not shift the palette, narrow an ambiguous match or re-probe.
  const fleetGroups = $derived.by(() => {
    const devices = graphFleetDevices();
    return groupFleetRows(devices, node => fleetGroupForDevice(node, devices));
  });
  const palette = $derived(new Map(fleetGroups.map((group, i) => [group.key, i])));
  const remoteFleets = $derived(fleetGroups.map(g=>({
    key:g.key, ids:g.rows.map(node=>canonicalNodeId(node.id)),
  })));
  const remoteControls = createControls("remote", () => remoteFleets);
  const managed = $derived(remoteControls());
  const resources = $derived(catalog(locations, managed));
  const items = $derived([...resources,...userApps]);
  const launched = $derived(userApps.find(item=>item.userApp?.app.id===selected)?.userApp);
  const embeddedApp = $derived(page === "userApp" && !!(launched?.app.page || launched?.app.client));
  const standalone = !!app.appWindow;
  $effect(()=>{
    if(standalone && launched) void setWindowTitle(launched.app.name+" · AllMyStuff");
  });
  const inApp = $derived(!isHome(page));
  const totals = $derived(deviceTotals(graphFleetDevices(), app.backendConnected));
  const appDetails = $derived<Record<BuiltIn, string>>({
    rooms: inbox.total ? inbox.total + " unread" : "Conversations & calls",
    files: "Fleetfiles & drives",
    sites: app.siteMappings.length ? app.siteMappings.length + " mapped" : "Hosted & available",
    support: "Get or offer help",
    terminal: "Hosts & sessions",
    performance: app.browserWorkspace ? "Network traffic" : "System & traffic",
    remote: "Computers & KVMs",
    agents: "Skills & setup",
    security: app.canManageFleet && !app.browserWorkspace ? "Fleet PIN & Authenticator" : "Fleet PIN & activity",
    devices: totals.online + " of " + totals.total + " online",
    sharing: "Folders, Sites & access",
    settings: "Fleet, apps & preferences",
    library: "Find, edit & manage apps",
  });
  function launchBuiltIn(id: BuiltIn) {
    remember(builtInKey(id));
    app.openTask(id);
  }
  let homeApps = $state<ReturnType<typeof Apps>>();
  const sharing = $derived.by(() => {
    const records = library.installed.map(record => ({ record, refs: allRefs(record) }));
    const directory = records.some(row => row.refs.length) ? sharingDirectory() : undefined;
    return appRelationships(records, directory?.connections ?? [], directory?.title ?? ((_, name) => name), canonicalNodeId);
  });
  const tiles = $derived<AppTile[]>([
    ...appIds.map((id) => ({
      key: id,
      title: pages[id],
      icon: id,
      detail: appDetails[id],
      badge: id === "rooms" ? inbox.total : id === "library" ? fleetLibrary.updateCount :
        id === "security" && deviceLock.missing.length ? 1 : 0,
      run: () => launchBuiltIn(id),
    })),
    ...userApps.map((item) => ({
      key: memberKey(item.userApp!),
      title: item.title,
      icon: appIcon(item.userApp!.app),
      detail: item.warning || sharing.get(item.userApp!.app.id)?.caption || item.status,
      sharing: sharing.get(item.userApp!.app.id),
      run: () => go(item, true),
    })),
  ]);
  const backTitle = $derived(page==="userApp" ? launched?.app.name || "User app" : pages[page]);
  let chat = $state<ReturnType<typeof ChatTask>>();
  let libraryPage = $state<ReturnType<typeof Apps>>();
  let settingsPanel = $state<ReturnType<typeof SettingsPanel>>();
  let chatDialog = $state<{filter: string; selected: string; author?:string;thread?:string}>();
  function chatApp(filter:string, selected:string, author?:string,thread?:string) {
    // Keep verified attachments in the Chat dialog, never in navigation history.
    if (filter === "package" || (filter === "install" && author)) { chatDialog = { filter:"install", selected, author,thread }; return; }
    if (standalone && filter!=="share" && !(filter==="install" && privateCard(selected))) app.openTask("apps",filter,selected);
    else chatDialog = {filter,selected};
  }
  $effect(() => { if (page !== "rooms") chatDialog = undefined; });
  function previousApp() {
    const returnToChat = app.taskHistory.at(-1)?.location.page === "rooms";
    app.backFromApp();
    if (returnToChat && inbox.selected) app.taskLocation.selected = inbox.selected;
  }
  let browserDepth = 0;
  function exitSettings() {
    if (page === "rooms" && inbox.selected) app.taskLocation.selected = inbox.selected;
    app.settingsOpen = false;
  }
  function closeSettings() {
    if (app.appWindow === "settings") return frame.close();
    if (browserDepth && history.state?.amsApp === browserDepth) history.back();
    else exitSettings();
  }
  function backWithinTask() {
    return chat?.back() || libraryPage?.back();
  }
  function back() {
    if (backWithinTask()) return;
    if (!browserDepth || history.state?.amsApp !== browserDepth) return previousApp();
    if (!embeddedApp) return history.back();
    // Remove the frame first so Back exits the app even after in-frame navigation.
    const depth = browserDepth;
    previousApp();
    void tick().then(() => {
      if (history.state?.amsApp === depth && browserDepth === depth - 1) history.back();
    });
  }
  $effect(() => {
    if (standalone || (!isMobile() && !app.browserWorkspace)) return;
    const depth = app.taskHistory.length + Number(app.settingsOpen);
    if (depth > browserDepth && history.state?.amsApp !== depth) {
      try { history.pushState({ ...history.state, amsApp: depth }, ""); }
      catch { return; }
    }
    browserDepth = depth;
  });
  function popped() {
    if (!browserDepth || history.state?.amsApp === browserDepth) return;
    if (app.settingsOpen) {
      // The browser has one history entry for Settings, including its subpages.
      if (settingsPanel?.backWithinSettings()) {
        history.pushState({ ...history.state, amsApp: browserDepth }, "");
        return;
      }
      browserDepth--;
      exitSettings();
      return;
    }
    if (!inApp) return;
    if (backWithinTask()) {
      history.pushState({ ...history.state, amsApp: browserDepth }, "");
      return;
    }
    browserDepth--;
    previousApp();
  }
  function recentChanged(e:StorageEvent) {
    marks.sync(e);
    if (e.key === recentKey || e.key === null) recent = readRecent();
  }
  const byKey = $derived(new Map(items.map(item => [item.key, item])));
  let recent = $state.raw<string[]>(readRecent());
  const recentItems = $derived(recent.map(resolve).filter((item): item is Item => !!item && item.userApp?.app.overview.recent !== false && appOptions.get(item.key,"recent")));
  // An offline device still belongs to the fleet. Don't depend on the
  // online count to decide whether to offer first-time setup.
  let hidePairing = $state(false);
  let setupPage = $state<"computer" | "phone" | "pair" | "install" | "other" | null>(null);
  let showFirstDevice = $state(false);
  const firstDevice = $derived(isHome(page) && !setupPage && !app.browserFleetStatus.joining &&
    !app.browserPendingFleet.length && !app.direct.deviceRequests?.length &&
    app.direct.deviceNotice !== "Adding device…" && totals.total === 1 && !!app.localNode &&
    !app.ownedFleet?.members.some(member => !app.isMe(member.device)));
  $effect(() => {
    if (!firstDevice) { showFirstDevice = false; return; }
    // Give a returning browser time to restore its cached membership first.
    const timer = setTimeout(() => showFirstDevice = true, app.browserWorkspace ? 1500 : 0);
    return () => clearTimeout(timer);
  });
  const waitingForClaim = $derived(app.direct.deviceRequests?.some(r=>!r.inbound && r.preview.intent==="claim"));
  const joinStatus = $derived(app.browserFleetStatus.joining ? "Confirming fleet membership…" :
    waitingForClaim ? "Waiting for approval" : app.direct.deviceNotice);
  let dismissedResult = $state(false);
  $effect(() => {
    const status = joinStatus;
    dismissedResult = false;
    if (status !== "Device added to your fleet.") return;
    const timer = setTimeout(() => dismissedResult = true, 12000);
    return () => clearTimeout(timer);
  });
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
  const marks = $derived(notifications.marks);
  const conditions = $derived.by(() => {
    const rows: Attention[] = app.claimables.map(device => ({
      category:"claim", token: attentionToken("claim", canonicalNodeId(device.id)),
      title: displayName(device), message: "Ready to claim", icon: "claim", run: () => app.openClaim(device.id),
    }));
    for (const ticket of app.incomingClaims) rows.unshift({
      category:"approval", token: attentionToken("approval", ticket.id),
      title: ticket.label || ticket.device.slice(0, 12),
      message: (app.deviceLabel(ticket.requester) || ticket.requester.slice(0, 12)) + " requests fleet approval",
      icon: "claim", run: () => { app.claimReview = ticket.id; },
    });
    if (app.localUpdate) rows.unshift({
      category:"update", token: updateToken(canonicalNodeId(app.localId), app.browserUpdate?.id || app.localUpdate),
      title: app.restartUpdate ? "Restart AllMyStuff to update" : "AllMyStuff update available",
      message: app.localUpdate + " · Review in Updates", icon: "download", run: () => app.openSettings("updates"),
    });
    if (deviceLock.missing.length) rows.push({
      category:"security", token: attentionToken("security", canonicalNodeId(app.localId), [...deviceLock.missing].sort()),
      title:"Security", message:"Review " + deviceLock.missing.join(" and ") + " access on this device",
      icon:"shield", run:()=>app.openTask("security")
    });
    if (app.publicOffer && !app.ownedFleet?.approved_number) rows.push({
      category:"offer", token: attentionToken("offer", canonicalNodeId(app.localId), !!app.ownedFleet?.claim_code),
      title: app.ownedFleet?.claim_code ? "Remote claim ID active" : "Temporary public claiming is on",
      message: "Review or stop this offer", run: reviewPublicClaiming,
    });
    for (const item of alerts) rows.push({
      category:"resource", token: attentionToken("resource", item.key, item.userApp?.instance, item.warning,
        item.userApp?.app.view === "checklist"
          ? library.lists.get(item.userApp.app.id)?.filter(row => !row.done).map(row => row.id).sort()
          : undefined),
      title:item.title, message:item.warning!, run:() => go(item,false)
    });
    if (storageNotice) rows.push({
      category:"storage", token: attentionToken("storage", canonicalNodeId(app.localId), storageAttention?.key),
      title:"Fleetfiles", message:storageNotice, run:() => { remember("files"); navigate("files"); },
    });
    if (health.alerts.length) rows.push(app.browserWorkspace
      ? { category:"browser", token:attentionToken("browser", canonicalNodeId(app.localId), health.description, health.issue),
          title:"Browser checks", message:health.description, run:() => navigate("device") }
      : { category:"toolbox", token:attentionToken("toolbox", canonicalNodeId(app.localId), toolbox.alerts.map(c => [c.id,c.state]).sort()),
          title:"Local Toolbox", message:toolboxAlert, detail:toolbox.description,
          run:() => { remember("toolbox"); app.openToolbox(); } });
    return rows;
  });
  const liveAlerts = $derived.by(() => {
    const rows:Attention[]=[...conditions];
    const present=new Set(rows.map(row=>row.token));
    for (const {peer,rows:remote} of notifications.reports) {
      const device=app.machineByAnyId(peer);
      if (!device || !app.isFleetMember(peer)) continue;
      for (const [token,category] of remote) {
        if (present.has(token)) continue;
        present.add(token);
        rows.push({token, title:displayName(device), message:concerns[category],
          icon:category==="update" ? "download" : "devices",
          run:()=>app.openTask("devices",undefined,device.id)});
      }
    }
    return { rows, marks };
  });
  $effect(() => {
    if (standalone) return;
    const active=conditions, current=marks;
    const reported:Concern[]=active.flatMap(r=>r.category ? [[r.token,r.category] as Concern] : []);
    untrack(() => {
      // Losing contact with another reporter does not resolve its condition.
      current.observe(active);
      notifications.fleet.setLocal(reported);
    });
  });
  export function attention() { return liveAlerts; }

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
  onAmsRefresh(async () => {
    if (page !== "files" && page !== "devices") refreshPlaces();
    if (page === "sites" && !app.browserWorkspace) await app.loadSites();
  });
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
      void launchUserApp(library,item.userApp,()=>resources,link).catch(error => {
        app.toast("warn", String(error));
        if (library.installed.includes(item.userApp!))
          app.openTask("userApp",link,def.id);
      });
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
      if (item.manager || access.remote || access.sites) return runRemote(item.node,item.manager,live=>{
        const current=app.consoleAccess(live);
        if (current.remote) connectDisplay(live,source);
        else if (current.sites) app.openConsoleKind(live.id,"sites");
      });
    }
    navigate(item.page,"All",item.key);
  }

  async function reviewPublicClaiming() {
    app.openSettings("fleet");
    await tick();
    const offer = document.getElementById("stop-claim-offer");
    offer?.focus({ preventScroll: true });
    offer?.scrollIntoView({ block: "center" });
  }

  // Keep Add device branches distinct from direct first-run setup.
  let pairDigits = $state("");

  let picker: HTMLDialogElement;
  const addBlocked = $derived(app.nearbyClaimBlockReason);
  const offers = $derived(addBlocked ? 0 : app.nearbyClaimables.length);
  const offerHint = $derived(offers === 1 ? "1 device ready to claim" : offers + " devices ready to claim");

  export function addDevice() {
    if (setupPage || picker.open) return;
    pairDigits = "";
    showAddDevice();
  }

  function showAddDevice() {
    // Only prepare a private invitation after the user opens Add device.
    if (!app.addDeviceBlockReason && /^[a-z2-7]{52}$/.test(canonicalNodeId(app.localId))) {
      setupPage = "pair";
      return;
    }
    picker.showModal();
    picker.scrollTop = 0;
  }

  async function backToAddDevice() {
    setupPage = null;
    await tick();
    showAddDevice();
  }

  function closeSetup() {
    setupPage = null;
    pairDigits = "";
  }

  function reviewOffer(id: string) {
    if (addBlocked || !app.nearbyClaimables.some(device => device.id === id)) return;
    picker.close();
    // First-time setup also collects this computer's name before claiming.
    if (!app.inFleet && !app.browserWorkspace) setupPage = "computer";
    else app.openClaim(id);
  }

  function firstComputer() {
    if (addBlocked) return addDevice();
    if (app.browserWorkspace && isMobile() && !app.inFleet) {
      app.openTask("home");
      app.browserWorkspace.restartSetup();
      return;
    }
    setupPage = "computer";
  }

  $effect(() => {
    // Header actions and deep links can change pages outside navigate().
    if (!isHome(page)) query = "";
    if (viewport) viewport.scrollTop = 0;
  });
  async function keyboard(e: KeyboardEvent) {
    if (app.settingsOpen) return;
    if (page === "devices" || page === "files" || e.key !== "/" || e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented || !field
      || (e.target as Element)?.closest("input, textarea, select, [contenteditable]")
      || document.querySelector('dialog[open], [aria-modal="true"], .scrim')) return;
    e.preventDefault();
    if (!field.getClientRects().length) {
      viewport?.querySelector<HTMLButtonElement>(".widgets-toggle[aria-expanded=false]")?.click();
      await tick();
    }
    field?.focus();
  }
</script>

<svelte:window onstorage={recentChanged} onpopstate={popped} onkeydown={keyboard} />

{#if app.settingsOpen}
  <SettingsPanel bind:this={settingsPanel} {resources} {library} {addDevice} back={closeSettings}>
    {#snippet device()}
      <ThisDeviceTask {performanceMonitor} {peerProfiles} attention={liveAlerts} />
    {/snippet}
  </SettingsPanel>
{/if}
{#snippet remoteGear(key:string, name:string)}
  <FleetGear group={key} {name} external={managed.get(key)} />
{/snippet}

{#snippet pageHeading()}
  <h1><strong>{backTitle}</strong>{#if page==="remote"}<RemoteHelp />{/if}</h1>
  {#if page === "security"}
    <button class="btn small" onclick={() => app.openAppSettings(builtInKey("security"))}><Icon name="settings" size={16}/> App settings</button>
  {:else if page === "agents"}
    <button class="btn small" onclick={() => app.openAppSettings(builtInKey("agents"))}><Icon name="settings" size={16}/> App settings</button>
  {:else if page === "remote"}
    <div class="view-switch" role="group" aria-label="Remote control view">
      <button aria-label="Nodes" title="Nodes" aria-pressed={remoteNodes} onclick={() => remoteView = "nodes"}>
        <Icon name="apps" size={18} />
      </button>
      <button aria-label="List" title="List" aria-pressed={!remoteNodes} onclick={() => remoteView = "list"}>
        <Icon name="list" size={18} />
      </button>
    </div>
    <button class="btn primary small add-device" aria-label="Add device" title="Add device" onclick={addDevice}><Icon name="add" /><span>Add device</span></button>
  {:else if page === "sites" && !app.browserWorkspace}
    <div class="site-actions">
      <button class="btn small" onclick={() => app.loadSites()}>Rescan</button>
      <button class="action" onclick={() => launch("host")}><Icon name="add" />Host a service</button>
    </div>
  {:else if page === "terminal"}
    {@render search("Search terminal hosts")}
  {:else if page === "support" && app.browserWorkspace}
    <button class="action" onclick={() => launch(filter === "Offer" ? "help" : "offer")}>
      {filter === "Offer" ? "Get help" : "Help someone"}
    </button>
  {/if}
{/snippet}
{#snippet appTitle()}
  <div class="app-title" class:catalog={page === "library"} data-pull-refresh>
    <button class="btn small back" aria-label="Back" onclick={back}><Icon name="back" size={16}/><span>Back</span></button>
    {@render pageHeading()}
    {#if page === "devices" && isMobile() && (notifications.log.unread || liveAlerts.rows.some(row=>!marks.has(row.token)))}
      <NotificationBell attention={liveAlerts}/>
    {/if}
    <RefreshButton mobileOnly />
  </div>
{/snippet}
<div class="tasks task-typography" hidden={app.settingsOpen} inert={app.settingsOpen}>
  {#if inApp && !standalone && !embeddedApp}
    {@render appTitle()}
  {/if}
  {#if page === "devices"}
    {#if joinStatus && !dismissedResult}
      <div class="join-status" role="status">
        <Icon name="claim" size={16}/>{joinStatus}
        {#if !waitingForClaim && !app.browserFleetStatus.joining && joinStatus!=="Adding device…"}
          <button class="btn small" onclick={()=>dismissedResult=true}>Dismiss</button>
        {/if}
      </div>
    {/if}
    {@render devices()}
  {:else}
  <div class="viewport" class:catalog={page === "library"} class:filing={page === "files" || page === "rooms"} bind:this={viewport}>
    {#if standalone && page==="home"}
      <div class="body" role="status">Opening app…</div>
    {:else if app.browserWorkspace && isHome(page) && !app.taskLocation.selected && filter !== "launcher" && app.browserWorkspace.setup.step !== "done"}
      <div class="body guide">
        <BrowserSetup workspace={app.browserWorkspace} startFleet={() => setupPage = "phone"} />
      </div>
    {:else if isHome(page)}
      {#key app.fleetNetworkId}
        <QuickAccess bind:this={quick} {sharing} shareApp={id => homeApps?.shareApp(id)}
          overview={kind => homeApps?.overview(kind)} {library} {performanceMonitor} {items} {resolve} {go} bind:query
          {recentItems} clearRecent={() => saveRecent([])}>
          {#snippet children(board)}
            <Apps bind:this={homeApps} {library} {resources} {userApps} {tiles} {go} {board} {utilities} {actions} />
          {/snippet}
        </QuickAccess>
      {/key}
    {:else if page === "library"}
      {#key app.fleetNetworkId}
        <Apps libraryPage bind:this={libraryPage} {library} {resources} {userApps} {tiles} {go} />
      {/key}
    {:else if page === "userApp"}
      {#if launched}
        {#key JSON.stringify([app.localId,app.fleetNetworkId,launched.instance,launched.app,launched.source,launched.binding,launched.folder,launched.attachments,
          launched.app.page?.dropIn && !app.taskLocation.filter?.startsWith("turn-") ? undefined : app.taskLocation.filter])}
          <AppSession back={standalone ? undefined : back} link={app.taskLocation.filter} record={launched} {library} {resources}/>
        {/key}
      {:else}
        <div class="body">{library.error || (library.ready ? "This app is no longer available." : "Loading app…")}</div>
      {/if}
    {:else if page === "rooms"}
      <ChatTask {library} {chatApp} {openChatApp} bind:this={chat} />
      {#if chatDialog}
        <Apps {library} {resources} {userApps} {tiles} {go} {chatDialog} dismiss={()=>chatDialog=undefined}/>
      {/if}
    {:else if page === "files"}
      <FilesTask {items} {locations} {refreshPlaces} {remember} initial={resolve(selected)}
        initialFilter={filter} {storageAttention} {onDismissStorageAttention}
        onShare={key => navigate("sharing", "By you", key)} />
    {:else}
    <div class="body" class:node-board={remoteNodes} bind:clientWidth={taskWidth}>
      {#if standalone}<div class="head" data-pull-refresh>{@render pageHeading()}</div>{/if}

      {#if page === "security"}
        <Security {library} />
      {:else if page === "agents"}
        <AgentsWorkspace />
      {:else if page === "performance"}
        <PerformanceWorkspace monitor={performanceMonitor} activeMetric={app.browserWorkspace ? "network" : "cpu"} onNetworking={() => navigate("networking")} />
      {:else if page === "terminal"}
        <div class="terminals">
          {#each visible as item, i (item.key)}
            {#if item.group && visible[i-1]?.group?.key !== item.group.key}
              <h3>{item.group.label}</h3>
            {/if}
            <div class="term-cell">
              <button class="term-card" class:offline={!item.live} title={item.title}
                aria-expanded={inline ? item === active : undefined} disabled={!inline && !item.open}
                onclick={e => inline ? selectRow(item, e.currentTarget) : go(item, true)}>
                <span class="term-bar">
                  <Icon name="terminal" size={20} />
                  <span class="term-host">
                    <strong>{item.title}</strong>
                    <small>{systemLabel(item.node?.summary?.os) || "Terminal"}</small>
                  </span>
                  <span class="term-status">{item.status}</span>
                </span>
                <span class="term-prompt">
                  <span aria-hidden="true">❯</span>
                  {item.open ? inline ? item === active ? "Hide options" : "Options" : "Open terminal" : "Unavailable"}
                  {#if item.open}<i></i>{/if}
                </span>
              </button>
              {#if inline && item === active}{@render detail(item)}{/if}
            </div>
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
            <div class="assist"><HelpTab yourNumber={app.browserReceivingSupport.number} /></div>
          </div>
        {:else}
          <SupportWorkspace directoryOpen />
        {/if}
      {:else}
        <div class="split" class:inline class:nodes={remoteNodes} use:instantTips>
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
              {#if remoteNodes}
                <RemoteNodes items={visible} {query} {palette} card={detail} gear={remoteGear}/>
              {/if}
              {#if !remoteNodes || !visible.length}
                {#each visible as item, i (item.key)}
                  {@const newGroup = visible[i-1]?.group?.key !== item.group?.key}
                  {#if item.group && newGroup}
                    <h3 class="fleet-heading" style:color={page === "remote" ? fleetColor(item.group.key, palette.get(item.group.key) ?? 0) : undefined}>
                      <span>{item.group.label}</span>
                      {#if page === "remote"}{@render remoteGear(item.group.key,item.group.label)}{/if}
                    </h3>
                  {/if}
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
              {/if}
              {#if filtered.length > limit}<button class="btn small" onclick={() => limit += 50}>Show more</button>{/if}
            </div>
          </section>
          {#if !remoteNodes && !inline && active}{@render detail(active)}{/if}
        </div>
      {/if}
      {#if app.browserWorkspace && page !== "device" && page !== "networking"}
        <DesktopDownload {page} href={app.browserWorkspace.downloadUrl} />
      {/if}
    </div>
    {/if}
  </div>
  {/if}
</div>

{#snippet actions(wide: boolean)}
  {#if wide}{@render search("Search all your stuff")}{/if}
  <button class="btn primary small add-device" class:ready={offers > 0} aria-label="Add device"
    aria-describedby={offers ? "claim-ready-hint" : undefined} title={offers ? offerHint : "Add device"} onclick={addDevice}>
    <Icon name="add" size={16}/> <span>Add device</span>
    {#if offers}
      <i class="claim-dot" aria-hidden="true"></i>
      <span id="claim-ready-hint" hidden>{offerHint}</span>
    {/if}
  </button>
{/snippet}

{#snippet utilities(wide: boolean)}
  <div class="widgets">
    {#if app.browserWorkspace && !app.inFleet && app.canClaimDevice && !hidePairing}
      <BrowserPairing dismiss={() => hidePairing = true} />
    {:else if firstDevice && showFirstDevice}
      <button class="first-device" onclick={firstComputer}>
        <Icon name="monitorPhone" size={20} /> Add your first computer <Icon name="next" size={15}/>
      </button>
    {/if}
    {#if !wide}{@render search("Search all your stuff")}{/if}
  </div>
{/snippet}

{#snippet rowDescription(item: Item)}
  <span class="description">
    <strong>{item.title}</strong>
    <small>{item.detail}{#if inline && item === active && item.group?.label} · {item.group.label}{/if}</small>
  </span>
{/snippet}

{#snippet detail(item: Item, mini = false)}
  <div class="details" class:inline={inline && !mini} class:mini onclickcapture={e => {
    if ((e.target as Element).closest("button")) {
      if (mini) selected = item.key;
      remember(item.key);
    }
  }} onchangecapture={() => { if (mini) selected = item.key; }}>
    {#key item.key}<TaskDetail {item} inline={inline && !mini} {mini} bind:source={screens[item.key]} />{/key}
  </div>
{/snippet}

{#snippet search(placeholder: string)}
  <label class="search">
    <Icon name="search" size={16} />
    <input type="search" aria-label={placeholder} {placeholder} bind:this={field} bind:value={query}
      oninput={() => { limit = 50; if (!remoteNodes) selected = ""; }}
      onkeydown={e => { if (e.key === "Enter" && isHome(page)) quick?.firstResult(); }} />
    <kbd>/</kbd>
  </label>
{/snippet}

<dialog class="picker" bind:this={picker} aria-labelledby="add-heading" aria-describedby={addBlocked ? "add-blocked" : undefined}>
  <h2 id="add-heading">Add device</h2>
  {#if offers}
    <ClaimDiscovery compact review={reviewOffer} />
  {/if}
  <button class="choice" disabled={!!app.addDeviceBlockReason} onclick={() => { picker.close(); setupPage = "install"; }}>
    <span><DeviceArt art={{icon:"phone"}} /></span>
    <strong>Phone or tablet<small>{app.canRequestLocalClaim ? "Requires an owner or manager" : "QR or Connect Number"}</small></strong><Icon name="next" />
  </button>
  {#if addBlocked}
    <div class="add-blocked" id="add-blocked" role="status">
      <Icon name="lock" size={18} />
      <span><strong>Adding devices is unavailable</strong>{addBlocked}</span>
    </div>
  {/if}
  <button class="choice" disabled={!!addBlocked} onclick={() => { picker.close(); setupPage = "other"; }}>
    <span><DeviceArt art={{icon:"desktop"}} /></span>
    <strong>Other device<small>{app.canRequestLocalClaim ? "Request approval for a nearby computer or KVM" : "Link a computer, KVM or browser"}</small></strong><Icon name="next" />
  </button>
  <button class="btn" onclick={() => picker.close()}>Cancel</button>
</dialog>

{#if setupPage === "pair" || setupPage === "install"}
  <AddPhone close={closeSetup} bind:digits={pairDigits} back={backToAddDevice}
    quick={setupPage === "pair" ? () => setupPage = "other" : undefined} />
{:else if setupPage === "other"}
  <FleetSetup initial="computer" close={closeSetup} back={backToAddDevice} />
{:else if setupPage}
  <FleetSetup initial={setupPage} close={closeSetup} />
{/if}

<style>
  .join-status { display:flex; gap:.5em; align-items:center; font-size:.86em; padding:.5em 1.2em; color:var(--accent-ink); background:var(--accent-soft); }
  .join-status button { margin-left:auto; }
  .app-title { position:relative; z-index:3; flex:none; display:flex; flex-wrap:wrap; gap:.65em; align-items:center; padding:.55em .85em;
    background:var(--surface); border-bottom:1px solid var(--line); }
  @media (pointer:coarse) { .app-title { padding-top:calc(.55em + var(--safe-top)); } }
  .app-title h1 { font-size:inherit; letter-spacing:normal; }
  .app-title strong { font-size:1.15em; overflow-wrap:anywhere; }
  .app-title.catalog strong { font-size:clamp(1.25rem,5vw,1.65rem); letter-spacing:-.04em; }
  .viewport.catalog { background:var(--bg); }
  .app-title button { min-height:2.55rem; }
  .app-title h1, .head h1 { margin-right:auto; min-width:0; }
  .app-title .search { flex:1 1 12em; max-width:24em; }
  .site-actions { display:contents; }
  /* Back and Refresh share the first row, even when the page tools need a second. */
  :global(html.is-mobile) .app-title {
    display:grid; grid-auto-flow:column; grid-template-columns:auto minmax(0,1fr) auto;
  }
  :global(html.is-mobile) .app-title > .back { min-height: 44px; }
  :global(html.is-mobile) .app-title .search { min-width:0; }
  @media (max-width:600px) {
    :global(html.is-mobile) .app-title .site-actions {
      display:flex; flex-wrap:wrap; align-items:center; gap:inherit;
    }
    :global(html.is-mobile) .app-title :is(.site-actions, .search) { grid-area:2 / 1 / 3 / -1; }
    :global(html.is-mobile) .app-title .add-device span { display:none; }
    :global(html.is-mobile) .app-title .add-device { padding:0; width:2.55rem; justify-content:center; }
  }
  @media (max-width:375px) {
    :global(html.is-mobile) .app-title > button:not(.back, .add-device) {
      grid-area:2 / 1 / 3 / -1; justify-self:end;
    }
    :global(html.is-mobile) .app-title:has(.view-switch) { gap:4px; padding-inline:6px; }
    :global(html.is-mobile) .app-title .view-switch button { min-width:36px; }
  }
  .view-switch {
    display:flex; align-items:center; padding:3px; border:1px solid var(--line-strong);
    background:var(--bg); border-radius:999px; gap:2px;
  }
  .view-switch button {
    min-width:2.45rem; min-height:2rem; display:grid; place-items:center;
    border:0; border-radius:999px; color:var(--ink-soft); background:transparent;
  }
  .view-switch button:hover { background:var(--surface-2); color:var(--ink); }
  .view-switch button[aria-pressed=true] { color:var(--accent-ink); background:var(--accent-soft); }
  @media (max-width:500px) {
    .app-title:has(.view-switch) .add-device span { display:none; }
    .app-title:has(.view-switch) .add-device { padding:0; width:2.55rem; justify-content:center; }
    .app-title:has(.view-switch) h1 { display:flex; flex:1; align-items:center; }
    .app-title .view-switch button { min-width:2.2rem; min-height:2.15rem; }
  }
  @media (max-width:420px) {
    .app-title { gap:.48em; padding-inline:.65em; }
    .app-title:has(.view-switch) strong { font-size:1em; }
    .app-title:has(.view-switch) .back { width:2.55rem; padding:0; justify-content:center; }
    .app-title:has(.view-switch) .back span { display:none; }
    .app-title .add-device { padding-inline:.8em; }
  }
  @media (max-width:369px) {
    .app-title .add-device span { display:none; }
    .app-title .add-device { width:2.65rem; padding:0; justify-content:center; }
  }
  .tasks { display:flex; flex-direction:column; flex:1; min-width:0; min-height:0; background:var(--workspace-bg,var(--bg)); }
  .tasks :global([data-kind]) { --tone:var(--accent-ink); }
  .rows h4 { font-size:.88em; color:var(--ink-soft); margin:.75em .5em .35em; font-weight:600; }
  .remote-art { width:2em; flex:none; }
  .row > span:first-child { color:var(--tone); }
  .tasks :global(:is([data-kind=Folders],[data-kind=Drives],[data-kind=map])) { --tone:var(--m-storage); }
  .tasks :global(:is([data-kind=Services],[data-kind=share],[data-kind=Shares])) { --tone:var(--c-share-ink); }
  .tasks :global(:is([data-kind=KVMs],[data-kind=offer])) { --tone:var(--warn); }
  .tasks :global([data-kind=use]) { --tone:var(--ok); }
  .tasks :global([data-kind=host]) { --tone:#84c6ff; }
  .tasks :global([data-kind=Terminals]) { --tone:#72d6c4; }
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
  .row,.action {
    display:flex; gap:.7em; align-items:center; text-align:left; font-size:inherit; font-weight:500;
    color:var(--ink); border:0; border-radius:.7em; background:none; padding:.8em .65em; }
  .row:hover { background:var(--surface-2); color:var(--ink); }
  .tasks[hidden] { display:none; }
  .viewport { container:tasks / inline-size; flex:1; min-width:0; overflow:auto;
    background:var(--workspace-bg,radial-gradient(ellipse 100% 64% at 58% -12%,#50254c47,transparent)); }
  .body { max-width:90em; margin:auto; padding:1.6em; }
  .body.guide { max-width:46em; font-size:max(15px,1.05em); padding:clamp(.65em,3cqw,2em); }
  .widgets:has(.search, .first-device) { padding-bottom:.7em; }
  .widgets .search { margin-bottom:.35em; }
  .add-device { min-height:2.35rem; white-space:nowrap; }
  .add-device.ready { position:relative; }
  .claim-dot { position:absolute; right:0; top:-.16rem; width:.78rem; height:.78rem; border-radius:50%;
    background:#ff3949; box-shadow:0 0 0 2px var(--surface); pointer-events:none; }
  @media (prefers-reduced-motion: no-preference) {
    .add-device.ready::before { content:""; position:absolute; inset:-1px; border-radius:inherit;
      box-shadow:0 0 0 2px #ff658380,0 0 15px #ff446f99; pointer-events:none;
      animation:claim-glow 4.5s ease-in-out infinite; }
  }
  @keyframes claim-glow { 0%,100% { opacity:0; } 50% { opacity:1; } }
  :global(.home-actions) .search { flex:1; min-width:0; max-width:38em; margin-inline:auto; }
  .first-device { display:flex; align-items:center; gap:.6em; margin-bottom:.6em; font:inherit; font-weight:600;
    color:var(--accent-ink); background:var(--surface); border:1px solid var(--line); border-radius:.85em; padding:.7em 1em; }
  @container tasks (max-width:36em) {
    .widgets kbd { display:none; }
    .add-device { padding-inline:.8em; }
  }
  @container tasks (max-width:21em) {
    .add-device span { display:none; }
  }
  .viewport.filing { display:flex; flex-direction:column; overflow:hidden; }
  /* Focus scrolling belongs to the conversation, never its outer frame. */
  :global(.mobile-chat.typing-chat) .app-title,
  :global(.mobile-chat.short-chat) .app-title { display:none; }
  :global(.mobile-chat) .viewport.filing { min-height:0; overflow:clip; }
  .head { display:flex; flex-wrap:wrap; align-items:center; gap:.85em; margin-bottom:1.6em; }
  h1,.body :global(h2),h3,p { margin:0; }
  h1 { font-size:1.89em; letter-spacing:-.04em; line-height:1.2; }
  .body :global(h2) { font-size:1.25em; letter-spacing:-.02em; }
  h3 { font-size:1em; margin:1.1em 0 .4em .45em; color:var(--ok); }
  .fleet-heading { display:flex; align-items:center; gap:.4em }
  .fleet-heading span { min-width:0; overflow-wrap:anywhere }
  .action { color:var(--accent-ink); border:1px solid color-mix(in srgb,var(--accent) 58%,transparent); background:var(--accent-soft); padding:.7em 1em; gap:.4em; }
  .action:hover { border-color:var(--accent); color:white; }
  .search { display:flex; gap:.65em; align-items:center; padding:0 .83em; background:var(--surface);
    border:1px solid var(--line-strong); border-radius:.7em; color:var(--ink-soft); }
  .head .search { width:min(23em,100%); }
  .search:focus-within { border-color:var(--accent-ink); }
  .search input { min-width:0; flex:1; padding:.7em 0; color:var(--ink); outline:none; border:none; background:transparent; font:inherit; }
  .search input::placeholder { color:var(--ink-soft); }
  kbd { border:1px solid var(--line-strong); padding:0 .3em; border-radius:.3em; }
  .split,.support { display:grid; grid-template-columns:minmax(0,1.1fr) minmax(0,1fr); gap:1.25em; }
  .assist { border:1px solid var(--line-strong); background:var(--surface); border-radius:.8em; }
  .description { display:grid; min-width:0; flex:1; color:var(--ink); gap:.2em; }
  small,p { font-size:.9em; color:var(--ink-soft); }
  .description strong,.description small { white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
  .live { color:var(--ok); }
  p { padding:1em; }
  .tasks :global(.task-filters) { display:flex; flex-wrap:wrap; margin:.72em 0; gap:.3em; border-bottom:1px solid var(--line-strong); }
  .tasks :global(.task-filters button) { padding:.52em .4em; font-size:.92em; background:transparent; border:0; border-bottom:2px solid transparent; color:var(--ink-soft); }
  .tasks :global(.task-filters button:hover),.tasks :global(.task-filters [aria-pressed=true]) { color:var(--accent-ink); border-color:var(--accent); }
  .split { grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; }
  .details { position:sticky; top:1em; max-height:calc(100dvh - 7rem); overflow:auto; }
  .row { width:100%; border:1px solid transparent; padding:.7em; }
  .terminals {
    display:grid;
    grid-template-columns:repeat(auto-fill, minmax(min(100%, 17em), 1fr));
    gap:.85em;
    align-items:start;
  }
  .terminals h3, .terminals > p, .terminals > button { grid-column:1/-1; }
  .terminals h3 { color:var(--ink); font-size:1.1em; margin:.45em .15em 0; }
  .term-cell { min-width:0; }
  .term-card {
    display:grid; grid-template-columns:minmax(0,1fr); text-align:left;
    width:100%; padding:0; font:inherit; color:var(--ink);
    background:var(--surface-2); border:1px solid var(--line-strong);
    border-radius:.9em; overflow:hidden; box-shadow:0 .28em .75em #0002;
  }
  .term-bar {
    display:flex; align-items:center; gap:.7em; padding:.8em 1em;
    border-bottom:1px solid var(--line);
  }
  .term-bar :global(svg) { color:var(--ink-soft); flex:none; }
  .term-host { display:grid; gap:.14em; min-width:0; }
  .term-host strong { line-height:1.25; overflow-wrap:anywhere; }
  .term-host small, .term-status { font-size:.85em; color:var(--ink-soft); }
  .term-host small { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .term-status { display:flex; align-items:center; flex:none; gap:.48em; margin-left:auto; }
  .term-status::before { content:""; width:.58em; height:.58em; border-radius:50%; background:var(--ok); }
  .term-prompt {
    display:flex; align-items:center; gap:.6em; padding:1em 1.12em;
    font:.9em/1.4 var(--mono); color:#82ffc2; background:#080a10;
  }
  .term-prompt i { background:currentColor; width:.58em; height:1.05em; margin-left:-.16em; opacity:.77; }
  .term-card.offline { background:var(--surface); color:var(--ink-soft); opacity:1; }
  .offline .term-prompt { color:var(--ink-soft); }
  .offline .term-status::before { background:transparent; box-shadow:0 0 0 1px currentColor; }
  .term-card:enabled:hover, .term-card[aria-expanded=true] { border-color:var(--accent-ink); }
  .term-card:focus-visible { outline:2px solid var(--accent-ink); outline-offset:3px; }
  @media (prefers-reduced-motion:no-preference) {
    .term-card:enabled:is(:hover,:focus-visible) i { animation:cursor 1.2s steps(2,jump-none) infinite; }
    @keyframes cursor { 50% { opacity:.12; } }
  }
  .split.inline { grid-template-columns:minmax(0,1fr); gap:0; }
  .body.node-board { max-width:none; padding:1em; }
  .node-board .head { margin-bottom:.85em; }
  .split.nodes { grid-template-columns:minmax(0,1fr); }
  .nodes .index { display:flex; flex-wrap:wrap; align-items:center; gap:.65em 1em; min-width:0; }
  .nodes .search { min-width:0; flex:1 1 20em; }
  .nodes .task-filters { margin:0; border:0; }
  .nodes .rows { flex:1 0 100%; min-width:0; }
  .nodes .details.mini { position:static; min-width:0; max-height:none; overflow:visible; container-type:inline-size; }
  .details.inline { position:static; max-height:none; overflow:visible; margin:.35em 0 1em; }
  .row[aria-expanded] { min-height:44px; scroll-margin-top:.55em; }
  .row[aria-expanded=true] { border-color:var(--accent); background:var(--accent-soft); }
  .row[aria-expanded=true] .description :is(strong,small) { white-space:normal; overflow-wrap:anywhere; }
  .chevron { display:flex; color:var(--ink-soft); flex:none; }
  .chevron.expanded { color:var(--accent-ink); transform:rotate(90deg); }
  .selected { border-color:var(--accent); background:var(--accent-soft); }
  .nested { width:calc(100% - 2em); margin-left:2em; position:relative; }
  .nested::before { content:""; position:absolute; left:-1em; top:0; height:50%; width:1em; border:solid var(--line-strong); border-width:0 0 1px 1px; border-radius:0 0 0 .5em; }
  .support { grid-template-columns:minmax(0,2fr) minmax(0,1fr); align-items:start; }
  .support.offer { grid-template-columns:minmax(0,1fr) minmax(0,2fr); }
  .assist { padding:1em; }
  .offer .assist { order:-1; }
  @container tasks (max-width: 50em) {
    .support,.support.offer { grid-template-columns:minmax(0,1fr); }
  }
  @media (max-width:800px) {
    .body { padding:1em; }
    .head .search { order:3; flex-basis:100%; }
  }
</style>
