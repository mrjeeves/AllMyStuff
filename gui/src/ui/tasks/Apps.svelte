<script lang="ts">
  import { isMobile } from "../../tauri";
  import { appReadiness, canChooseProgram, clientRestriction } from "../../app-readiness";
  import { appServers, serviceBinding, resolveAppService } from "../../app-host";
  import { appOptions } from "../../app-options.svelte";
  import { activeRoom } from "../../page-app";
  import { launchUserApp, mapKey, externalBrowser } from "../../user-app-launch";
  import { compatibility } from "../../app-compatibility";
  import AppCompatibility from "./AppCompatibility.svelte";
  import AppFolderSelect from "./AppFolderSelect.svelte";
  import { hostFolders } from "../../app-folder-sources.svelte";
  import { sharedFolders } from "../../app-folders";
  import SendApp from "./SendApp.svelte";
  import AppShareOverview from "./AppShareOverview.svelte";
  import type { AppDirection } from "../../app-relationships";
  import AppHelp from "./AppHelp.svelte";
  import CreateApp, { type BuilderPage } from "./CreateApp.svelte";
  import InstallApp from "./InstallApp.svelte";
  import AppPermissionFields from "./AppPermissionFields.svelte";
  import { permissions } from "../../app-permissions.svelte";
  import {
    appRequests,
    permissionTitle,
    durations,
    servicePermission,
    drivePermission,
    requiredAccess,
    matchesReview,
    startReview,
    subject,
    type Permission,
    type ReviewRow,
  } from "../../app-permissions";
  import { isHome, appIds, pages, shortcutPanels, chatShortcut, type AppShortcut, type ShortcutPanel, type BuiltIn } from "../../task-navigation";
  import { tick, untrack, type Snippet } from "svelte";
  import { app } from "../../store.svelte";
  import {
    appAccess,
    mayShare,
    appIcon,
    visibilityLabel,
    deliveryOptions,
    companionState,
    maxPackage,
    contentSize,
    appLink,
    readLink,
    sameInvitation,
    planSharedUpdate,
    compareVersions,
    type AppReview,
    clientTitle,
    offersBrowser,
    offersBinary,
    readChatInvitation,
    readAttachedApp,
    modeNames,
    sharePackage,
    type Installation,
    type Share,
  } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { AppTile, Item } from "./catalog";
  import type { WidgetBoard } from "../../widget-grid";
  import AppGrid from "./AppGrid.svelte";
  import HomeLibrary from "./HomeLibrary.svelte";
  import AppConnections from "../settings/AppConnections.svelte";
  import type { RecoveryGroup } from "../../fleet-recovery";
  import { readInstallation } from "../../fleet-apps";
  import { memberKey } from "../../app-layout";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let {
    library,
    libraryPage = false,
    chatDialog,
    utilities,
    actions,
    board,
    dismiss,
    resources,
    userApps,
    tiles,
    remember,
    go,
  }: {
    library: AppLibrary;
    utilities?: Snippet<[boolean]>;
    actions?: Snippet<[boolean]>;
    board?: WidgetBoard;
    libraryPage?: boolean;
    chatDialog?: { filter: string; selected: string; author?: string };
    dismiss?: () => void;
    resources: Item[];
    userApps: Item[];
    tiles: AppTile[];
    remember: (key: string) => void;
    go: (item: Item, direct: boolean, source?: string, link?: string) => void;
  } = $props();
  let dialog = $state<HTMLDialogElement>();
  let appShares = $state<ReturnType<typeof AppShareOverview>>();
  export function overview(kind?: AppDirection) {
    void appShares?.show("", kind);
  }
  export function shareApp(id: string, details = false) {
    const entry = library.installed.find(e => e.app.id === id);
    if (!entry || busy || !library.ready) return;
    if (details) return void appShares?.show(id);
    void show("Share app");
    choose(entry);
  }
  let recoveryDialog = $state<HTMLDialogElement>();
  let recovering = $state.raw<{group: RecoveryGroup; entry: Installation}>();
  let reconnecting = $state.raw<{scope:string; id:string}>();
  async function recover(group:RecoveryGroup,entry:Installation) {
    recovering={group,entry};
    await tick();
    recoveryDialog?.showModal();
  }
  function reconnect(value:Installation) {
    if(!recovering || !mayShare(recovering.entry))return;
    const entry=readInstallation({...value,source:value.source==="own" ? "copy" : value.source});
    const scope=recovering.group.scope;
    recoveryDialog?.close();
    void show("Install app");
    reconnecting={scope,id:entry.app.id};
    review(entry);
  }
  let screen = $state<"Create app" | "Edit app" | "Install app" | "Share app">("Install app");
  const creating = $derived(screen === "Create app" || screen === "Edit app");
  let editing = $state.raw<Installation>();
  let replacing = $state.raw<Installation>();
  let conflict = $state("");
  function editApp(id: string) {
    const item = library.installed.find(r=>r.app.id===id);
    if (busy || !library.ready || !item || (item.source !== "own" && item.source !== "copy")) return;
    void show("Edit app");
    editing = item;
    if (item.binding) server = servers.find(s=>{
      const ref = serviceBinding(s);
      return ref && ref.host === item.binding?.host && ref.site === item.binding.site;
    })?.key ?? "saved";
    if (item.folder) folderKey = item.folder.host + ":" + item.folder.id;
  }
  let session = $state(0);
  let step = $state<BuilderPage>("Basics");
  let creator = $state<CreateApp>();
  let heading: HTMLHeadingElement;
  async function showStep(next: BuilderPage = step) {
    step = next;
    await tick();
    dialog?.scrollTo(0, 0);
    heading?.focus({ preventScroll: true });
  }
  let shortcut = $state<AppShortcut["page"]>();
  let panel = $state<ShortcutPanel | "">("");
  let settingsFor = $state<BuiltIn | "">("");
  const destination = $derived<AppShortcut|undefined>(shortcut ? {
    page:shortcut, panel:shortcut==="settings" && panel || undefined,
    settingsFor:shortcut==="settings" && panel==="apps" && settingsFor || undefined
  } : undefined);
  const destinations: AppShortcut["page"][] = [...appIds, "home", "networking"];
  destinations.sort((a,b)=>pages[a].localeCompare(pages[b]));
  let selected = $state(""),
    problem = $state("");
  let incoming = $state.raw<Installation>(),
    busy = $state(false);
  const buildPages = $derived<BuilderPage[]>(creator?.pages() ?? ["Basics", "Setup", "Review"]);
  const activePage = $derived(incoming ? "Review" : step);
  const activeStep = $derived(buildPages.indexOf(activePage) + 1);
  function jump(page: BuilderPage) {
    if (busy || installedInstance || activePage === page) return;
    if (page === "Review") {
      creator?.prepare();
      return;
    }
    incoming = undefined;
    problem = "";
    creator?.clearProblem();
    void showStep(page);
  }
  let server = $state("");
  let folderKey = $state(""),
    thread = $state("");
  const folders = $derived(sharedFolders());
  const folder = $derived(folders.find((f) => f.key === folderKey)?.ref ??
    (editing?.folder && folderKey===editing.folder.host+":"+editing.folder.id ? editing.folder : undefined));
  let opened = false;
  $effect(() => {
    const { page, filter, selected } = chatDialog ? { page: "apps" as const, ...chatDialog } : app.taskLocation;
    if (chatDialog && opened) return;
    if (
      !isHome(page) ||
      !selected ||
      !["install", "install-link", "share", "share-link", "create-service", "create-folder"].includes(
        filter ?? ""
      ) ||
      busy ||
      !library.ready
    )
      return;
    untrack(() => {
      if (chatDialog) opened = true;
      else app.taskLocation = { page: "home", filter: "launcher" };
      if (filter === "create-service" || filter === "create-folder") {
        void show("Create app");
        if (filter === "create-service") server = selected;
        else folderKey = selected;
      } else if (filter === "install-link" && readLink(selected)) {
        void show("Install app");
        pendingLink = selected;
      } else if (filter === "share-link") {
        const destination = readLink(selected);
        const match = library.installed.find((r) => r.app.id === destination?.id && readLink(selected, r.app));
        if (!match || !destination || !mayShare(match)) return;
        void show("Share app");
        choose(match);
        [route, itemId = ""] = destination.path.split("/");
      } else if (filter === "share") {
        void show("Share app");
        thread = selected;
      } else {
        const entry = chatDialog?.filter === "install" && selected.startsWith("{")
          ? readAttachedApp(selected) : readChatInvitation(selected);
        if (entry && (!entry.audience || chatDialog?.filter === "install")) {
          void show("Install app");
          review({ ...entry, receivedFrom: chatDialog?.author });
        }
      }
    });
  });
  let delivery = $state<Share>(),
    route = $state(""),
    itemId = $state("");
  let pendingLink = $state(""),
    link = $state("");
  const packagePreview = $derived.by(() => {
    if (!record || !delivery) return;
    if (!options.includes(delivery)) return { error: "The app’s connections changed. Review the sharing options." };
    try {
      const invitation = sharePackage(record, delivery);
      if (route) {
        if (record.app.page && (!hostCode || hostCode !== itemId)) throw Error("The room has closed. Send a copy instead.");
        invitation.link = appLink(record.app, route, itemId);
        if (!invitation.link) throw Error("Use letters, numbers, dashes or underscores in the item ID.");
      }
      return { invitation };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });
  const invitation = $derived(packagePreview?.invitation);
  const output = $derived(invitation ? JSON.stringify(invitation) : "");
  const record = $derived(library.installed.find((entry) => entry.app.id === selected));
  const forwarding = $derived(
    record && (record.source === "client" || record.source === "hosted") ? record.source : undefined
  );
  const servers = $derived(appServers(resources));
  const target = $derived(servers.find((r) => r.key === server));
  const scheme = $derived.by(() => {
    if (target?.site) return target.site.scheme ?? "tcp";
    const hosted = target?.portId && app.myExposedSites.find((s) => s.id === target.portId);
    return hosted && hosted.online ? hosted.scheme : undefined;
  });
  const binding = $derived(target ? serviceBinding(target) : server==="saved" ? editing?.binding : undefined);
  const options = $derived(record ? deliveryOptions(record, host => app.isMyDevice(host)) : []);
  const connected = $derived(options.find(type => type !== "copy"));
  let companions = $state<string[]>([]);
  let installedInstance = $state("");
  const duplicate = $derived(
    !installedInstance && !replacing && incoming
      ? userApps.find((item) => item.userApp?.app.id === incoming?.app.id)
      : undefined
  );
  const matches = $derived(duplicate?.userApp && incoming && sameInvitation(duplicate.userApp, incoming));
  let openAfter = $state(false);
  let rows = $state<ReviewRow[]>([]);
  const localSetup = $derived(!!incoming && canChooseProgram && offersBinary(incoming) && !offersBrowser(incoming) &&
    rows.every(({permission:p}) => p === "binary.launch" || p === "service.use" || /^(drive|service)\.\d+$/.test(p)));
  let customize = $state(false);
  const hostCode = $derived.by(() => {
    if (!record?.app.page?.multiplayer) return "";
    const room = activeRoom(record)?.({action:"status"},true) as {code?:string} | undefined;
    return room?.code ?? "";
  });
  let context = $state("");
  const currentContext = $derived(JSON.stringify([app.localId, app.fleetNetworkId, permissions.revision]));
  const policy = $derived(permissions.preferences.mode);
  const stale = $derived(context !== currentContext);
  const required = $derived(incoming && requiredAccess(incoming, !!app.fleetNetworkId));
  let accessHeading = $state<HTMLDivElement>();
  const accessSummary = $derived.by(() => {
    if (policy === "block") return "Access blocked on this device";
    const grants = rows.filter((r) => r.answer === "Allow");
    if (!grants.length) return "No access on this device";
    const count = grants.length + " of " + rows.length + " allowed";
    const first = grants[0].duration;
    if (!grants.every((r) => r.duration === first)) return count + " · Mixed durations";
    return (
      count + " · " + (first === null ? "This session only" : durations.find(([months]) => months === first)?.[1])
    );
  });
  const sessionOnly = $derived(rows.some((r) => r.duration === null && r.answer !== "Later"));
  const deferred = $derived(rows.some((r) => r.permission === required && r.answer === "Later"));
  const blockedClient = $derived(incoming && clientRestriction(incoming));
  const launchAfterInstall = $derived(!blockedClient && (openAfter || sessionOnly));

  const allowed = (p: Permission) =>
    policy !== "block" && rows.some((r) => r.permission === p && r.answer === "Allow");
  const shared = $derived(rows.filter((r) => r.permission === "service.use" || r.permission === "folder.use"));
  let connect = $state(false),
    mount = $state(false);
  const canMap = $derived(
    !!incoming &&
      !blockedClient &&
      !app.browserWorkspace &&
      (((incoming.app.client?.server || incoming.app.setup) &&
        incoming.binding &&
        !app.isMe(incoming.binding.host) &&
        allowed("service.use")) ||
        incoming.attachments?.services.some((s, i) => !app.isMe(s.host) && allowed(servicePermission(i))))
  );
  const canMount = $derived(
    !isMobile() &&
      !app.browserWorkspace &&
      incoming?.attachments?.drives.some((d, i) => !app.isMe(d.host) && allowed(drivePermission(i)))
  );
  const mappable = $derived.by(() => {
    if (!incoming || !canMap) return;
    const service = resolveAppService(incoming, resources);
    return service?.live && service.node && service.site && !service.mapping ? service : undefined;
  });
  const issues = $derived(
    incoming ? appReadiness(incoming, resources, allowed, !!(connect && mappable), library.installed) : []
  );
  async function show(next: typeof screen, recipient = "") {
    editing = replacing = undefined;
    conflict = "";
    reconnecting=undefined;
    session++;
    step = "Basics";
    thread = recipient;
    folderKey = "";
    installedInstance = "";
    rows = [];
    openAfter = false;
    screen = next;
    shortcut = undefined;
    panel = settingsFor = "";
    selected = "";
    problem = "";
    incoming = undefined;
    delivery = undefined;
    pendingLink = link = route = itemId = "";
    server = "";
    await tick();
    if (!dialog?.open) dialog?.showModal();
    if (creating || incoming) void showStep();
  }
  function review({ link: destination, audience: _audience, ...candidate }: AppReview) {
    let entry = candidate;
    const current = library.installed.find(r => r.app.id === candidate.app.id);
    replacing = undefined;
    conflict = "";
    if (editing) {
      if (current !== editing || editing.source !== entry.source || editing.instance !== entry.instance ||
          compareVersions(entry.app.version, editing.app.version) <= 0)
        throw Error("The installed app changed. Reopen the editor.");
      replacing = editing;
    } else if (current && !creating && !reconnecting && !sameInvitation(current, candidate)) {
      try {
        entry = planSharedUpdate(current, candidate);
        replacing = current;
      } catch (e) {
        conflict = e instanceof Error ? e.message : String(e);
      }
    }
    if (pendingLink && (!readLink(pendingLink, entry.app) || (destination && destination !== pendingLink)))
      throw Error("Choose the app and destination from the original Chat link.");
    link = pendingLink || destination || "";
    if (new TextEncoder().encode(JSON.stringify(entry)).length - contentSize(entry.app) > maxPackage)
      throw Error("This setup is too large. Include fewer companion apps.");
    incoming = entry;
    customize = false;
    companions = [];
    mount = connect = !creating && !replacing;
    rows = startReview(
      appRequests(entry, !!app.fleetNetworkId).filter((p) => p !== "binary.launch" || canChooseProgram),
      permissions.preferences,
      policy === "ask" || !!replacing,
      !creating && !replacing && !(canChooseProgram && offersBinary(entry) && !offersBrowser(entry))
    );
    openAfter =
      !creating && (!!entry.app.setup || canChooseProgram || !offersBinary(entry) || offersBrowser(entry));
    context = currentContext;
    problem = "";
    void showStep();
  }
  async function confirmApp(entry: Installation, shareNext = false) {
    if (stale || busy) return;
    const open = launchAfterInstall,
      here = sessionOnly || deferred;
    const mapOnOpen = canMap && connect,
      mountOnOpen = canMount && mount;
    const decisions = rows.map((row) => ({ ...row }));
    busy = true;
    problem = "";
    try {
      if (!installedInstance) installedInstance = await library.install(entry, companions, replacing);
      await tick();
      if (!dialog?.open || incoming !== entry) return;
      const item = userApps.find(
        (item) => item.userApp?.instance === installedInstance && item.userApp.app.id === entry.app.id
      );
      const record = item?.userApp;
      if (stale || !item || !record || !matchesReview(entry, record, installedInstance)) {
        problem = "The installation changed. No access was granted. Check the app in Settings → Apps.";
        return;
      }
      const key = subject(record, app.localId, app.fleetNetworkId);
      const grants = decisions.some((row) => row.answer !== "Later")
        ? permissions.saveReview(record, key, decisions)
        : {};
      if (!grants) {
        problem =
          (creating ? "App created. " : "App installed. ") + "No permissions were applied. " + permissions.error;
        return;
      }
      if (mapOnOpen) appOptions.set(mapKey(record), "map", true);
      if (mountOnOpen) appOptions.set(mapKey(record), "mount", true);
      if (localSetup && !customize && decisions.some(r => r.permission === "binary.launch" && r.answer === "Allow" && r.duration !== null))
        appOptions.set(mapKey(record), "launch", true);
      if (!replacing) library.reveal = memberKey(record);
      else app.toast("ok", record.app.name + " updated to v" + record.app.version);
      if(reconnecting && reconnecting.id===record.app.id)library.forgetPrevious(reconnecting.scope,reconnecting.id);
      if (shareNext && creating && !open && mayShare(record)) {
        incoming = undefined;
        screen = "Share app";
        choose(record);
        return;
      }
      dialog.close();
      if (!open) return;
      if (here) {
        if (record.app.overview.recent) remember(item.key);
        await launchUserApp(library, record, () => resources, link || undefined, grants);
      } else go(item, true, undefined, link || undefined);
    } catch (error) {
      problem = String(error);
    } finally {
      busy = false;
    }
  }
  function launchLabel({ client, setup }: Installation["app"]) {
    if (setup?.launch === "manual") return "Manually";
    if (setup?.launch === "service") return "Server choice";
    if (setup?.launch === "link") return "Companion link";
    if (!client) return "Connection";
    if (client.alternative) return "Client choice";
    if (client.external) return "External browser";
    return client.kind === "binary" ? "Program" : "Web page";
  }
  function confirmLabel(entry: Installation) {
    if (installedInstance) return "Retry saving choices";
    if (editing) return launchAfterInstall ? "Save & open" : "Save changes";
    if (replacing) return launchAfterInstall ? "Update & open" : "Update app";
    if (creating) return launchAfterInstall ? "Create & open" : "Create app";
    if (launchAfterInstall) return "Install & open";
    if (!canChooseProgram && offersBinary(entry) && !offersBrowser(entry) && app.fleetNetworkId)
      return "Install for fleet";
    if (entry.source === "client") return "Install client";
    if (entry.source === "hosted") return "Add hosted app";
    return "Install app";
  }
  function choose(entry: Installation) {
    selected = entry.app.id;
    delivery = deliveryOptions(entry, host => app.isMyDevice(host))[0];
    route = itemId = problem = server = "";
    void showStep();
  }
  function changeDelivery(next: Share | undefined) {
    if (!next || next === delivery || !options.includes(next)) return;
    if (next === "copy") route = itemId = "";
    delivery = next;
    problem = "";
  }
  function reviewSharing(resource: "folder" | "service") {
    const ref = resource === "folder" ? invitation?.folder : invitation?.binding;
    if (!ref || !app.isMyDevice(ref.host)) return;
    if (app.browserWorkspace) {
      dialog?.close();
      app.openTask("sharing");
      return;
    }
    const sender = app.isMe(ref.host) ? app.localId : app.machineByAnyId(ref.host)?.id;
    if (!sender) {
      problem = "The host is unavailable.";
      return;
    }
    if ("site" in ref) {
      const site = app.availableShareSites(sender).find((s) => s.id === ref.site);
      if (!site) {
        problem = "This service is unavailable. Check the host in Services first.";
        return;
      }
      app.openShareFlow(sender, null, ["sites"]);
      app.shareFlowSites = [site];
    } else {
      const shared = folders.find((f) => f.ref.host === ref.host && f.ref.id === ref.id);
      if (!shared) {
        problem = "This folder is unavailable. Check its share first.";
        return;
      }
      app.openShareFlow(sender, null, ["files"]);
      app.shareFlowFolders = [{ id: shared.ref.id, label: shared.label, path: "" }];
    }
    dialog?.close();
  }
</script>

{#if !chatDialog}
  <AppShareOverview bind:this={appShares} {tiles} share={shareApp} />
  {#if libraryPage}
    <HomeLibrary page {library} {tiles} {shareApp} {editApp} open={show} fleet={!!app.fleetNetworkId} />
  {:else}
  <AppGrid
    {editApp}
    {shareApp}
    shareShortcut={id => {
      void show("Share app");
      shortcut = id;
    }}
    {overview}
    {recover}
    {utilities}
    {actions}
    {board}
    {library}
    {tiles}
    fleet={!!app.fleetNetworkId}
    {show}
    canShare={library.ready}
  />
  {/if}
  <dialog bind:this={recoveryDialog} aria-label="Reconnect app" onclose={() => { if (!reconnecting) recovering=undefined; }}>
    {#if recovering}
      {@const {group,entry}=recovering}
      <div class="head">
        <AppIcon id={appIcon(entry.app)} size={44} />
        <h2>{entry.app.name}</h2>
        <button class="btn small" aria-label="Close" onclick={()=>recoveryDialog?.close()}>×</button>
      </div>
      <p>From {group.name} · Only on this device. Previous access stays with that fleet.</p>
      {#if !mayShare(entry)}
        <p>This app was shared privately. Ask the owner for a new invitation in Chat.</p>
      {:else if library.installed.some(r=>r.app.id===entry.app.id)}
        <p>This app ID is already installed here. Review its connections in Settings → Apps.</p>
      {:else}
        <p>Review the new connections before installing {app.fleetNetworkId ? "for this fleet" : "on this device"}.</p>
        <AppConnections record={entry} {library} {resources} {reconnect} close={()=>recoveryDialog?.close()} />
      {/if}
      <button class="btn small" onclick={()=>{
        library.forgetPrevious(group.scope,entry.app.id);
        recoveryDialog?.close();
      }}>Remove saved shortcut</button>
    {/if}
  </dialog>
{/if}

<dialog
  onclose={dismiss}
  bind:this={dialog}
  aria-label={replacing && incoming && !editing ? "Update app" : screen}
  class:delivering={screen === "Share app" && !!delivery}
  class:creating={creating && !incoming}
  class:building={creating}
  class:review={!!incoming}
  oncancel={(e) => {
    if (busy) e.preventDefault();
  }}
>
  <div class="head">
    {#if screen === "Share app" && record}
      <AppIcon id={appIcon(record.app)} size={42}/>
    {/if}
    <h2 bind:this={heading} tabindex="-1">
      {delivery && screen === "Share app" && record ? "Share " + record.app.name : replacing && incoming && !editing ? "Update app" : screen}{#if creating}<span
          class="sr-only"
        >
          · Step {activeStep} of {buildPages.length} · {activePage}</span
        >{/if}
    </h2>
    <button class="btn small" aria-label="Close" disabled={busy} onclick={() => dialog?.close()}>×</button>
  </div>
  {#if creating}
    <ol class="steps" aria-label="Create app progress">
      {#each buildPages as title, i}
        <li aria-current={activePage === title ? "step" : undefined}>
          <button
            type="button"
            aria-label={"Go to " + title}
            disabled={busy || !!installedInstance}
            onclick={() => jump(title)}
          >
            <span aria-hidden="true">{i + 1}</span>{title}
          </button>
        </li>
      {/each}
    </ol>
  {/if}
  {#if creating || screen === "Install app"}
    {#key session}
      {#if creating}
        <CreateApp
          bind:this={creator}
          {editing}
          page={step}
          changeStep={showStep}
          initialService={target}
          {scheme}
          {servers}
          installed={library.installed}
          {review}
          {chooseFolder}
          {folder}
          reviewing={!!incoming}
          {binding}
          {chooseServer}
          fleet={!!app.fleetNetworkId}
        />
      {:else}
        {#if !incoming && pendingLink}<p>
            To open <strong>{readLink(pendingLink)?.path}</strong>, choose the app file for {readLink(pendingLink)
              ?.id} or ask the sender for an invitation.
          </p>{/if}
        <InstallApp {review} reviewing={!!incoming} />
      {/if}
    {/key}
    {#if incoming}
      {@const def = incoming.app}
      <div class="identity">
        <AppIcon id={appIcon(def)} size={46} />
        <div>
          <h3>{def.name}</h3>
          <small class="visibility"
            >{visibilityLabel(def)} · {def.visibility === "public"
              ? "Recipients can share this app."
              : creating
                ? "Only your fleet can invite others."
                : "You can’t share this app again."}</small
          >
          {#if creating}
            <small
              >{def.client
                ? clientTitle(def.client)
                : def.page ? "Self-contained app" : def.view === "room"
                  ? "Chat room"
                  : def.view === "service"
                    ? "Service connection"
                    : app.fleetNetworkId
                      ? "Shared checklist"
                      : "Checklist"} · {def.desktop === "window"
                ? "Separate desktop window"
                : "Main window when open"}</small
            >
          {:else}
            <small
              >{def.publisher ? def.publisher + " · Unverified publisher" : "Unsigned app"} · Only install if you trust
              the sender.</small
            >
          {/if}
        </div>
      </div>
      {#if creating}
        {#if def.client || def.view === "service"}
          {@const count =
            (def.setup?.services.length ?? 0) +
            (def.setup?.drives.length ?? 0) +
            (def.setup?.apps.length ?? 0) +
            Number(!!incoming.folder)}
          <div class="edit-links">
            <button type="button" disabled={busy || !!installedInstance} onclick={() => jump("Source")}>
              <span>Source</span>{incoming.binding
                ? (resolveAppService(incoming, resources)?.title ?? "Fleet service")
                : def.client?.url
                  ? "Web address"
                  : def.client?.program}
            </button>
            <button type="button" disabled={busy || !!installedInstance} onclick={() => jump("Connect")}>
              <span>Connect</span>{count === 0 ? "No extras" : count === 1 ? "1 item" : count + " items"}
            </button>
            <button type="button" disabled={busy || !!installedInstance} onclick={() => jump("Launch")}>
              <span>Launch</span>{launchLabel(def)}
            </button>
          </div>
        {/if}
        <AppCompatibility info={compatibility(def, scheme, !!incoming.folder)} review />
      {/if}
      {#if def.description && !creating && (!def.client || def.description !== clientTitle(def.client))}<p
          class="description"
        >
          {def.description}
        </p>{/if}
      {#if def.client?.url}<p class="destination"><Icon name="sites" size={17} />{def.client.url}</p>{/if}
      {#if !creating && def.client?.hardware}
        <p class="description">
          <strong>Required hardware</strong> · {def.client.hardware}. Check this device before installing.
        </p>
      {/if}
      {#if !creating && def.client?.liveService && !blockedClient}
        <p class="description">This web app needs a live connection through the mapped service.</p>
      {/if}
      {#if def.client?.program && offersBinary(incoming)}
        <p class="description">
          {offersBrowser(incoming) ? "For the desktop option, install" : "Requires"}
          <strong>{def.client.program}</strong> on your computer. It runs with your account’s access.
        </p>
      {/if}
      {#if link}<p class="destination">
          <Icon name="rooms" size={16} /> Open at <strong>{readLink(link)?.path}</strong>
        </p>{/if}
      {#if replacing}
        <div class="revision">
          <strong>v{replacing.app.version} → v{def.version}</strong>
          <span>{app.fleetNetworkId ? "Updates this fleet’s installation." : "Updates this installation."} Home placement and saved data stay in place.</span>
          {#if !editing && !replacing.receivedFrom}
            <span role="alert">The original sender can’t be verified. Only update if you trust this source. The new version can read the app’s saved data.</span>
          {/if}
          {#if !editing && replacing.customizedFrom}<span role="alert">This replaces your edits to the received copy.</span>{/if}
          {#if !editing && (replacing.binding || replacing.folder || replacing.attachments)}
            <span>{replacing.source==="copy" ? "Compatible local connections are kept. Review changed requirements." : "Review the sender’s connections below."}</span>
          {/if}
        </div>
      {/if}
      {#if duplicate}
        {#if matches}<p>This app is already installed. Your settings and permissions will stay the same.</p>
        {:else}<p role="alert">
            {conflict || "You already have " + duplicate.title + " with this ID."} Nothing was changed.
          </p>{/if}
      {:else if stale}
        <p role="alert">
          The device or permission policy changed. {installedInstance
            ? "Review access in Settings → Apps."
            : "Go back and review the app again."}
        </p>
      {:else}
        {#if !creating && issues.length}
          <div class="readiness" role="status">
            <strong>Next steps</strong>
            {#each issues as issue}<small>{issue}</small>{/each}
          </div>
        {/if}
        {#if !blockedClient && (!def.setup || def.setup.launch === "client") && offersBrowser(incoming) && !(app.browserWorkspace && def.client?.server)}
          <small>{externalBrowser(incoming) ? "Opens directly in your browser." : "Opens inside AMS."}</small>
        {/if}
        {#if def.setup}
          <div class="included">
            <strong
              >{def.setup.launch === "manual"
                ? "Open the program yourself after setup"
                : def.setup.launch === "link"
                  ? "Open a companion app after setup"
                  : def.setup.launch === "service"
                    ? "The server will suggest how to open the app"
                    : "Before the app opens"}</strong
            >
            {#if (incoming.attachments || incoming.binding) && !def.setup.instructions}
              <small>AMS checks your connections first.</small>
            {/if}
            {#if def.setup.instructions}<small>{def.setup.instructions}</small>{/if}
            {#if def.setup.link}<small>{def.setup.link}</small>{/if}
            {#if def.setup.apps.length}
              <h4>Companion apps</h4>
              <small
                >{creating
                  ? "Required apps install with your app. Recipients choose the optional ones."
                  : "Checked apps install together. Each has its own permissions."}</small
              >
              {#each def.setup.apps as c}
                {@const state = companionState(library.installed, c.app)}
                <label class="companion">
                  {#if c.optional && state === "missing"}
                    <input
                      type="checkbox"
                      aria-label={c.app.name + " · Optional"}
                      bind:group={companions}
                      value={c.app.id}
                      disabled={busy}
                    />
                  {:else}<input
                      type="checkbox"
                      aria-label={c.app.name + (c.optional ? " · Optional" : " · Required")}
                      checked={!c.optional || state === "installed"}
                      disabled
                    />{/if}
                  <AppIcon id={appIcon(c.app)} size={30} />
                  <span
                    >{c.app.name}{#if c.app.client?.hardware}<small>Needs {c.app.client.hardware}</small
                      >{/if}<small
                      >{c.app.client?.url ??
                        c.app.client?.program ??
                        c.app.signal ??
                        (c.app.view === "room" ? "Chat room" : "Checklist")}</small
                    ></span
                  >
                  <small
                    >{state === "installed" && !creating
                      ? "Installed"
                      : state === "conflict"
                        ? "Different version"
                        : c.optional
                          ? "Optional"
                          : "Required"}</small
                  >
                </label>
              {/each}
            {/if}
          </div>
        {/if}
        {#if rows.length}
          <div class="access-heading" bind:this={accessHeading} tabindex="-1">
            <Icon name="shield" size={16} /><strong>{localSetup ? "Set up on this computer" : "Access on this device"}</strong>
            {#if creating && shared.length === 2 && policy !== "block" && !shared.every((r) => r.answer === "Allow")}
              <button
                class="btn small"
                disabled={busy}
                onclick={() => {
                  for (const r of shared) r.answer = "Allow";
                }}>Allow server & folder</button
              >
            {/if}
          </div>
          {#if localSetup && policy !== "block"}
            {#if !customize}
              <label class="check launch">
                <input type="checkbox" disabled={busy} checked={rows.every(r=>r.answer==="Allow")}
                  onchange={e=>{
                    const enabled=e.currentTarget.checked;
                    for(const row of rows) row.answer=enabled ? "Allow" : "Later";
                    connect=mount=enabled;
                  }}/>
                {policy === "ask" ? "Remember this setup for Home" : "Use this setup once"}
              </label>
              <small class="local-note">
                {rows.map(r=>permissionTitle(incoming!,r.permission)).join(" · ")}
                {#if policy === "ask"} · {durations.find(([months])=>months===rows[0].duration)?.[1]}{/if}
              </small>
              <small class="local-note">Choose a trusted program on this computer before launch. This never shares a service or drive.</small>
              <button class="btn small" disabled={busy} onclick={()=>customize=true}>Choose actions separately</button>
            {/if}
          {:else if creating}<small class="local-note"
              >These choices apply only here. People you invite choose their own access.</small
            >{/if}
          {#if !localSetup || customize || policy === "block"}
          <fieldset disabled={busy}>
            <AppPermissionFields
              record={incoming}
              serverName={resolveAppService(incoming, resources)?.title}
              bind:rows
              {required}
              remember={policy === "ask"}
              blocked={policy === "block"}
            />
          </fieldset>
          {/if}
        {/if}
        <div class="opening">
          {#if canMap}
            <label class="check launch"
              ><input type="checkbox" disabled={busy} bind:checked={connect} />
              {incoming.attachments?.services.length
                ? "Map services when opening"
                : "Map service when opening"}</label
            >
          {/if}
          {#if canMount}
            <label class="check launch"
              ><input type="checkbox" disabled={busy} bind:checked={mount} /> Map drives when opening</label
            >
          {/if}
          {#if blockedClient}
            <small>{creating ? blockedClient : "You can still save this app for a compatible device."}</small>
          {:else}
            <AppHelp
              label="opening this app"
              tip={sessionOnly
                ? "A session-only choice opens this app here so the permission can stay in memory. It ends when you leave the app."
                : "Open the app right away. Leave this off to save the app and your access choices for later."}
            >
              <label class="check launch">
                <input
                  type="checkbox"
                  checked={launchAfterInstall}
                  disabled={sessionOnly || busy}
                  onchange={(e) => (openAfter = e.currentTarget.checked)}
                />
                {sessionOnly
                  ? "Open here for this session"
                  : replacing
                    ? "Open after updating"
                  : creating
                    ? "Open after creating"
                    : "Open after installing"}
              </label></AppHelp
            >
          {/if}
        </div>
        {#if (canMap && connect) || (canMount && mount)}
          <small
            >Other programs can use these connections. Disconnect in {canMap && connect
              ? canMount && mount
                ? "Services or Files & drives"
                : "Services"
              : "Files & drives"}.</small
          >
        {/if}
        <small class="scope"
          >{app.fleetNetworkId
            ? "The app syncs to your fleet. Access choices stay on this device."
            : "The app and your choices stay on this device."}
          {#if rows.length && policy !== "block" && (!localSetup || customize)}
            Later leaves access off.{/if}</small
        >
        <details class="limits">
          <summary>App details & privacy</summary>
          <small>{def.id} · v{def.version}</small>
          {#each def.setup?.apps ?? [] as c}
            <small>{c.app.name} · {c.app.id} · v{c.app.version}</small>
          {/each}
          <small
            >{def.desktop === "window" ? "Separate desktop window" : "Main window when open"} · {def.page ? (def.page.multiplayer ? "App rooms" : "Offline page") : def.view ===
            "checklist"
              ? app.fleetNetworkId
                ? "Fleet checklist"
                : "Local checklist"
              : modeNames[incoming.mode]}{incoming.source === "copy" ? " · Independent copy" : ""}</small
          >
          {#if incoming.binding}<small>Server {incoming.binding.host} · {incoming.binding.site}</small>{/if}
          {#if incoming.folder}<small>Folder {incoming.folder.host} · {incoming.folder.id}</small>{/if}
          {#if def.client?.routes}<small>Chat links · {def.client.routes.join(", ")}</small>{/if}
          <ul>
            {#each appAccess(incoming) as action}<li>{action}</li>{/each}
          </ul>
          <small
            >AMS runs no code from the package. External programs run with your normal system access. Approved
            names appear only in the AMS view on this device.</small
          >
        </details>
      {/if}
      <div class="install-actions">
        {#if problem}<p role="alert">{problem}</p>{/if}
        {#if rows.length && !duplicate && !stale && !creating}
          <button
            class="jump"
            disabled={busy}
            onclick={() => {
              accessHeading?.focus({ preventScroll: true });
              accessHeading?.scrollIntoView({ block: "start" });
            }}
          >
            <Icon name="shield" size={16} /><span aria-live="polite">{accessSummary}</span><strong
              >Review<span class="access-word">{" access"}</span></strong
            >
          </button>
        {/if}
        <div class="actions">
          <button
            class="btn"
            disabled={busy}
            onclick={() => {
              if (installedInstance || chatDialog?.filter === "install") dialog?.close();
              else if (reconnecting && recovering) {
                dialog?.close();
                reconnecting=undefined;
                recoveryDialog?.showModal();
              }
              else {
                incoming = undefined;
                if (creating) creator?.clearProblem();
                void showStep();
              }
              problem = "";
            }}>{installedInstance ? "Close" : chatDialog?.filter === "install" ? "Cancel" : "Back"}</button
          >
          {#if duplicate && matches}
            <button
              class="btn primary"
              disabled={!library.ready}
              onclick={() => {
                if (matches && duplicate) {
                  dialog?.close();
                  go(duplicate, true, undefined, link || undefined);
                }
              }}>{link ? "Open destination" : "Open app"}</button
            >
          {:else if duplicate}
            <button
              class="btn"
              onclick={() => {
                if (duplicate?.userApp) {
                  dialog?.close();
                  app.openAppSettings(duplicate.key);
                }
              }}>Open app settings</button
            >
          {:else if !stale}
            {#if creating && (!editing || mayShare(incoming)) && !launchAfterInstall && !installedInstance}
              <button
                class="btn share-next"
                disabled={busy || !library.ready}
                onclick={() => confirmApp(incoming!, true)}>{editing ? "Save & share" : "Create & share"}</button
              >
            {/if}
            <button class="btn primary" disabled={busy || !library.ready} onclick={() => confirmApp(incoming!)}
              >{busy ? "Saving…" : confirmLabel(incoming)}</button
            >
          {/if}
        </div>
      </div>
    {/if}
  {:else if destination}
    <button class="btn small" disabled={busy} onclick={()=>{shortcut=undefined;panel=settingsFor=""}}>← All apps</button>
    <div class="identity">
      <AppIcon id={destination.page} size={44}/>
      <div><h3>{pages[destination.page]}</h3><small>Built into AllMyStuff</small></div>
    </div>
    {#if destination.page === "settings"}
      <label>Open at
        <select bind:value={panel} disabled={busy} onchange={()=>settingsFor=""}>
          <option value="">Settings</option>
          {#each Object.entries(shortcutPanels) as [id,name]}<option value={id}>{name}</option>{/each}
        </select>
      </label>
      {#if panel==="apps"}
        <label>App settings
          <select bind:value={settingsFor} disabled={busy}>
            <option value="">All apps</option>
            {#each appIds as id}<option value={id}>{pages[id]}</option>{/each}
          </select>
        </label>
      {/if}
    {/if}
    <p>Opens {pages[destination.page]} on their device. This shortcut gives no access to your devices or data.</p>
    <SendApp message={chatShortcut(destination)} {thread} bind:busy sent={() => dialog?.close()} />
  {:else if !record}
    <button class="make-app" onclick={() => show("Create app", thread)}>
      <Icon name="add" size={22}/>
      <span>Create an app<small>Start with a website, a program or a service you run.</small></span>
      <Icon name="next" size={16}/>
    </button>
    {#if userApps.length}<h3>Your apps</h3>{/if}
    {#each userApps as item (item.key)}
      <button class="choice" onclick={() => choose(item.userApp!)}>
        <AppIcon id={appIcon(item.userApp!.app)} size={36} /><span
          >{item.title}<small>{mayShare(item.userApp!) ? item.detail : "Only the creator can send this app"}</small></span
        ><Icon name="next" />
      </button>
    {/each}
    <h3>Built-in shortcuts</h3>
    <p>Send someone to a place in their own AllMyStuff.</p>
    <div class="shortcut-list">
      {#each destinations as id}
        <button class="choice" onclick={()=>shortcut=id}>
          {#if id==="home" || id==="networking"}<Icon name={id==="home"?"apps":"mesh"} size={32}/>
          {:else}<AppIcon {id} size={32}/>{/if}
          <span>{pages[id]}</span>
        </button>
      {/each}
    </div>
  {:else}
    {@const def = record.app}
    {#if !mayShare(record) || !delivery}
      <p>This private invitation stays with your fleet. Ask the creator to invite someone else.</p>
      <button class="btn" onclick={() => selected = ""}>← All apps</button>
    {:else}
      <SendApp message={output} {record} {invitation} {thread} bind:busy sent={() => dialog?.close()}
        cancel={() => dialog?.close()} back={() => { selected = ""; delivery = undefined; problem = ""; }}>
        {#snippet modes()}
          <h3 class="prompt">{options.length > 1 ? "What should they get?" : "What they’ll get"}</h3>
          {#if connected}
            <button class="choice mode" aria-pressed={delivery !== "copy"} onclick={() => changeDelivery(connected)}>
              <Icon name="server" size={21}/><span>{forwarding ? "Forward invitation" : "Use mine"}
                <small>{forwarding ? "Keep the original connections. Only the host can grant access."
                  : record.binding ? "Connect to your server on " + (app.machineByAnyId(record.binding.host)?.label || record.binding.host.slice(0,10)) + "."
                  : "Use your shared services or folders."}</small></span>
              <i></i>
            </button>
            {#if options.includes("hosted") && options.includes("client") && delivery !== "copy" && (def.client?.program || !def.client)}
              <label class="client-kind">Open with
                <select aria-label="Open with" bind:value={delivery}>
                  <option value="hosted">Hosted app</option>
                  <option value="client">{def.client?.program || "Connected client"}</option>
                </select>
              </label>
            {/if}
          {/if}
          {#if def.page}
            {#if hostCode}
              <button class="choice mode" aria-pressed={route==="join"} onclick={()=>{route="join";itemId=hostCode;}}>
                <Icon name="rooms" size={21}/><span>Join me
                  <small>Send the app and room {hostCode}. Both players confirm before connecting.</small>
                </span><i></i>
              </button>
            {/if}
            <button class="choice mode" aria-pressed={!route} onclick={()=>{route=itemId="";}}>
              <Icon name="copy" size={21}/><span>Run their own
                <small>Send a copy of this page without a room or fleet access.</small>
              </span><i></i>
            </button>
          {:else if def.client?.url && !connected && !def.setup}
            <div class="web-destination">
              <Icon name="sites" size={21}/>
              <span>Open the same website<small>{def.client.url}</small></span>
            </div>
          {:else if options.includes("copy")}
            <button class="choice mode" aria-pressed={delivery === "copy"} onclick={() => changeDelivery("copy")}>
              <Icon name="copy" size={21}/><span>Run their own
                <small>{def.client?.url ? "Install a shortcut to the same website. No sign-in is included." :
                  "They get the app setup without your connections, files or saved content."}</small>
              </span><i></i>
            </button>
          {/if}
          {#if def.client?.routes}
            <div class="route">
              <label>Open at
                <select aria-label="Open at" bind:value={route}>
                  <option value="">App home</option>
                  {#each def.client.routes as name}<option value={name}>{name}</option>{/each}
                </select>
              </label>
              {#if route}<label>Item ID <input placeholder="Optional" maxlength="80" bind:value={itemId} /></label>{/if}
            </div>
          {/if}
          {#if packagePreview?.error}<p role="alert">{packagePreview.error}</p>{/if}
        {/snippet}
        {#snippet extras()}
          {#if invitation}
            <details class="limits">
              <summary>Invitation & privacy</summary>
              <small>{def.id} · v{def.version} · {def.client ? clientTitle(def.client) : def.view}</small>
              {@render access({ ...invitation, source: invitation.type, mode: record.mode })}
              {#if def.visibility === "public"}<label
                  >Invitation<textarea readonly rows="4" value={output}></textarea></label
                >{/if}
            </details>
            <div class="actions">
              {#if def.visibility === "public"}<button
                  class="btn small"
                  onclick={async () => {
                    try {
                      await navigator.clipboard.writeText(output);
                      app.toast("ok", "Invitation copied");
                    } catch {
                      problem = "Select and copy the invitation above.";
                    }
                  }}>Copy invitation</button
                >
              {/if}
              {#if !forwarding && invitation?.binding}
                <button class="btn small" onclick={() => reviewSharing("service")}>Manage service access</button>
              {/if}
              {#if !forwarding && invitation.folder}
                <button class="btn small" onclick={() => reviewSharing("folder")}>Review folder share</button>
              {/if}
            </div>
          {/if}
        {/snippet}
      </SendApp>
    {/if}
  {/if}
  {#if problem && !incoming}<p role="alert">{problem}</p>{/if}
</dialog>

{#snippet chooseFolder()}
  <AppHelp
    label="the shared folder"
    tip="Offer a shortcut in Files. To mount a drive automatically, choose Add drive on the Connect page. Choosing a folder grants no access."
  >
    <div class="folder-field">
      <span>Shared folder (optional)</span>
      <AppFolderSelect label="Shared folder (optional)" optional options={folders} bind:value={folderKey} />
    </div>
  </AppHelp>
  {#if !folders.length && !hostFolders.hosts.length}<small
      >Use desktop AMS to choose a folder on a computer you manage.</small
    >{/if}
{/snippet}

{#snippet chooseServer()}
  <AppHelp
    label="choosing a service"
    tip="Choose a service already listed in Services. Its host must stay online. Each recipient still needs permission to connect."
  >
    <label
      >Service<select bind:value={server}
        ><option value="">Choose a fleet service</option>
        {#if server==="saved" && editing?.binding}<option value="saved">Current service · Offline</option>{/if}
        {#each servers as s}<option value={s.key}>{s.title} · {s.detail}</option>{/each}
      </select></label
    >
  </AppHelp>
  {#if !servers.length}<p>Expose a service in Services first.</p>{/if}
{/snippet}

{#snippet access(installation: Installation)}
  <section class="permissions">
    <strong><Icon name="shield" size={17} /> What this app can do</strong>
    <ul>
      {#each appAccess(installation) as action}<li>{action}</li>{/each}
    </ul>
    {#if installation.app.view === "checklist" && app.fleetNetworkId}
      <small>Requires permission to use one private fleet mesh. AMS keeps the credentials private.</small>
    {/if}
    {#each Object.entries(installation.app.requests) as [name, reason]}
      <div class="request">
        <strong>{name === "device.name" ? "Device name" : "Fleet name"} <small>Optional</small></strong>
        <small>{reason}</small>
      </div>
    {/each}
    <small class="boundary"
      >No executable is included. A native program runs outside AMS with your account’s normal access.</small
    >
  </section>
{/snippet}

<style>
  .revision {display:grid;gap:.35rem;padding:.9rem 1rem;border-radius:.9rem;background:var(--surface-2);font-size:.93em;}
  .revision strong {color:var(--accent-ink);}
  .revision [role=alert] {color:#ffca7d;}
  .make-app {
    display:flex; align-items:center; gap:.85rem; text-align:left; padding:.9rem;
    background:var(--accent-soft); color:var(--accent-ink); font:inherit; font-weight:650;
    border:1px solid var(--line-strong); border-radius:.95rem; width:100%; cursor:pointer;
  }
  .make-app span { flex:1; }
  .make-app small { font-weight:400; margin-top:.18rem; }
  .make-app:hover { border-color:var(--accent-ink); }
  .web-destination {
    display:flex; align-items:center; gap:.8rem; padding:.95rem; border-radius:.9rem;
    background:var(--bg); border:1px solid var(--line); font-weight:650;
  }
  .web-destination span { flex:1; min-width:0; overflow-wrap:anywhere; }
  .web-destination small { margin-top:.25em; font-weight:400; }
  .shortcut-list { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:.5rem; }
  .shortcut-list .choice { margin:0; min-width:0; gap:.65rem; padding:.6rem; }
  .shortcut-list .choice span { overflow-wrap:anywhere; }

  .visibility { color:var(--ink-soft); line-height:1.45; }
  dialog.delivering {
    width:min(52rem,96vw);
    max-height:94dvh;
    padding:0;
  }
  .delivering .head {
    padding:1rem 1.3rem;
    flex-wrap:nowrap;
    margin:0;
    border-bottom:1px solid var(--line);
  }
  .delivering .head h2 { flex:1; font-size:1.25em; }
  .delivering .actions { margin-top:.65em; gap:.4em; }
  .prompt { font-size:1em; margin:.85em 0 .5em; }
  .choice.mode {
    background:var(--bg); border:1px solid var(--line-strong); border-radius:.9em;
    margin-top:.5em; cursor:pointer; padding:.9em;
  }
  .mode i { flex:none; border:1px solid var(--ink-soft); border-radius:50%; width:1.18em; height:1.18em; }
  @media (max-height:820px) {
    .delivering .head { padding:.7rem 1.1rem; }
    .choice.mode { padding:.68em; }
  }
  .choice.mode[aria-pressed=true] { background:var(--accent-soft); border-color:var(--accent); }
  .mode[aria-pressed=true] i { background:white; border:5px solid var(--accent); }
  .client-kind { display:flex; align-items:center; font-size:.9em; margin:.6em 0; }
  .client-kind select { flex:1; }
  .choice span {
    font-weight: 600;
  }
  .choice small {
    font-weight: 400;
    margin-top: 0.18em;
  }
  h2:focus {
    outline: none;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .steps {
    position: sticky;
    top: 0;
    z-index: 3;
    background: var(--surface);
    display: flex;
    padding: 0.35rem 0 0.5rem;
    margin: 0 0 1rem;
    border-bottom: 1px solid var(--line);
    list-style: none;
    font-size: 0.91em;
    font-weight: 600;
    color: var(--ink-soft);
  }
  .steps li {
    flex: 1;
    min-width: 0;
  }
  .steps button,
  .steps span {
    display: flex;
    justify-content: center;
    align-items: center;
  }
  .steps button {
    gap: 0.4em;
    min-height: 44px;
    width: 100%;
    background: transparent;
    border: 0;
    padding: 0.35em 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    border-radius: 0.75em;
  }
  .steps button:hover {
    background: var(--bg);
  }
  .steps span {
    width: 1.75em;
    height: 1.75em;
    background: var(--bg);
    border-radius: 50%;
    border: 1px solid var(--line-strong);
  }
  .steps [aria-current] button {
    background: color-mix(in srgb, var(--accent) 12%, var(--surface));
    color: var(--accent-ink);
  }
  .steps [aria-current] span {
    border-color: var(--accent);
  }
  @media (max-width: 610px) {
    .steps button {
      flex-direction: column;
      gap: 0.2em;
      font-size: clamp(0.69rem, 3.25vw, 0.88rem);
    }
  }
  .edit-links {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.45em;
    margin-top: 0.8em;
  }
  .edit-links button {
    background: var(--bg);
    text-align: left;
    border: 1px solid var(--line);
    border-radius: 0.8em;
    color: var(--ink);
    padding: 0.48em 0.72em;
    font-size: 0.88em;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .edit-links button:hover {
    border-color: var(--accent);
  }
  .edit-links span {
    display: block;
    color: var(--accent-ink);
    font-weight: 650;
    margin-bottom: 0.22em;
  }
  .companion {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.65rem;
    margin: 0.6em 0 0;
  }
  .companion > small {
    max-width: 7em;
  }
  .companion input {
    accent-color: var(--accent);
  }
  .opening {
    margin: 0.65em 0;
    display: flex;
    flex-wrap: wrap;
    column-gap: 1em;
  }
  .opening .check.launch {
    margin: 0.28em 0;
  }
  .opening > :global(div) {
    align-self: center;
  }
  @media (max-width: 450px) {
    .review .actions .btn {
      font-size: 0.9em;
      padding-inline: 0.7em;
      min-height: 40px;
    }
    .review .actions:has(.share-next) {
      gap: 0.28em;
    }
    .companion {
      gap: 0.4rem;
    }
  }
  dialog.creating,
  dialog.review {
    width: min(44rem, 94vw);
    max-height: 94dvh;
    padding-bottom: 0;
    scroll-padding-bottom: 8rem;
    overscroll-behavior: contain;
  }
  dialog.building {
    scroll-padding-top: 4.6rem;
    padding-top: 0;
  }
  .building .head {
    padding-top: 1rem;
  }
  .creating .head {
    margin-bottom: 0.8em;
  }
  dialog.review {
    padding: 1.1rem 1.2rem 0;
    max-height: 94dvh;
    overscroll-behavior: contain;
  }
  @media (max-width: 360px) {
    .review .actions:has(.share-next) {
      display: grid;
      grid-template-columns: auto 1fr;
    }
    .share-next {
      grid-area: 2/1/3/-1;
    }
  }
  .review .head {
    margin-bottom: 0.85rem;
  }
  .review .head h2 {
    font-size: 1.25em;
  }
  .destination,
  .route {
    display: flex;
    align-items: center;
    gap: 0.55em;
    flex-wrap: wrap;
  }
  .destination {
    color: var(--accent-ink);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    border-radius: 0.7em;
    padding: 0.65em 0.85em;
  }
  .route label {
    flex: 1 1 7em;
    min-width: 0;
    margin: 0.6em 0 0;
  }
  .route input,
  .route select {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
  }
  .description {
    margin: 0.55em 0;
  }
  .included {
    padding: 0.8em;
    border: 1px solid var(--line);
    border-radius: 0.8em;
    margin: 0.75em 0;
    overflow-wrap: anywhere;
  }
  .included h4 {
    margin: 0.5em 0;
  }
  .readiness {
    margin: 0.65em 0;
    border-left: 3px solid var(--accent);
    padding-left: 0.7em;
    font-size: 0.94em;
  }
  .access-heading button {
    margin-left: auto;
  }
  .access-heading {
    flex-wrap: wrap;
    display: flex;
    align-items: center;
    gap: 0.45em;
    margin: 0.9em 0 0.55em;
    color: var(--accent-ink);
    font-size: 0.94em;
  }
  fieldset {
    padding: 0;
    margin: 0;
    min-width: 0;
    border: none;
  }
  .jump {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 0.45em;
    flex-wrap: wrap;
    font: inherit;
    font-size: 0.92em;
    cursor: pointer;
    color: var(--ink);
    background: none;
    border: 0;
    text-align: left;
    min-height: 2.6em;
    padding: 0 0 0.52em;
  }
  .jump strong {
    margin-left: auto;
    color: var(--accent-ink);
  }
  @media (max-width: 480px) {
    .jump {
      font-size: 0.88em;
      gap: 0.35em;
      flex-wrap: nowrap;
      min-height: 2.7rem;
      padding: 0;
    }
    .jump strong {
      flex: none;
    }
    .access-word {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .review .install-actions:has(.jump) {
      padding-top: 0;
    }
    .review .identity small,
    .review .included small,
    .review .scope {
      font-size: 0.88em;
    }
  }
  .jump:hover strong {
    text-decoration: underline;
  }
  .local-note {
    margin-bottom: 0.65em;
  }
  .access-heading {
    scroll-margin-top: 1em;
  }
  .review:has(.jump) {
    scroll-padding-bottom: 7rem;
  }
  .scope,
  .limits {
    margin-top: 0.6em;
  }
  .limits {
    font-size: 0.91em;
  }
  .limits summary {
    cursor: pointer;
    color: var(--ink-soft);
  }
  .limits small {
    margin-top: 0.6em;
  }
  .install-actions {
    border-top: 1px solid var(--line);
    margin-top: 0.8em;
    z-index: 1;
    position: sticky;
    bottom: 0;
    background: var(--surface);
    padding: 0.6rem 0 1rem;
  }
  .install-actions .actions {
    justify-content: flex-end;
  }
  .install-actions .actions .btn:first-child {
    margin-right: auto;
  }
  .check.launch {
    margin: 0.8rem 0 0.2rem;
    display: flex;
    align-items: center;
    gap: 0.45em;
  }
  @media (max-width: 480px) {
    dialog.review {
      padding: 0.8rem 0.9rem 0;
      font-size: 0.94rem;
      max-height: 96dvh;
    }
    .destination {
      margin: 0.5em 0;
      padding: 0.45em 0.75em;
    }
    .access-heading,
    .check.launch {
      margin-top: 0.55em;
    }
    .readiness {
      margin-bottom: 0.15em;
    }
    .review .head {
      margin-bottom: 0.55rem;
    }
    .install-actions {
      padding: 0.45rem 0 0.75rem;
    }
    .review .head h2 {
      font-size: 1.14em;
    }
    .review .identity h3 {
      font-size: 1.12em;
    }
    .review .identity {
      gap: 0.75rem;
    }
  }
  .identity,
  .permissions strong {
    display: flex;
    align-items: center;
    gap: 0.6em;
  }
  .btn + .identity {
    margin-top: 1em;
  }
  .identity {
    gap: 1em;
  }
  .identity h3 {
    margin: 0 0 0.15em;
    font-size: 1.22em;
  }
  .identity div {
    min-width: 0;
  }
  .request,
  .boundary {
    border-top: 1px solid var(--line);
    margin-top: 0.75em;
    padding-top: 0.75em;
  }
  .permissions strong small {
    font-weight: 400;
    margin-left: auto;
  }
  .permissions {
    padding: 1em;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.7em;
    margin: 1em 0;
  }
  .permissions ul {
    margin: 0.4em 0;
    padding-left: 1.3em;
    line-height: 1.5;
  }
  .head,
  .actions,
  .choice {
    display: flex;
    align-items: center;
    gap: 0.7em;
  }
  .head,
  .actions {
    flex-wrap: wrap;
  }
  .head {
    justify-content: space-between;
    margin-bottom: 1.45em;
  }
  h2 {
    font-size: 1.42em;
    margin: 0;
    letter-spacing: -0.035em;
  }
  .choice:hover {
    background: var(--surface-2);
  }
  small,
  p {
    display: block;
    color: var(--ink-soft);
    line-height: 1.45;
  }
  small {
    font-size: 0.93em;
  }
  dialog {
    max-height: 87dvh;
    margin: auto;
    width: min(32rem, 94vw);
    padding: 1.4rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1.1rem;
    overflow-wrap: anywhere;
  }
  dialog::backdrop {
    background: #07061699;
    backdrop-filter: blur(6px);
  }
  .choice {
    width: 100%;
    padding: 0.9em;
    border: 0;
    background: none;
    border-bottom: 1px solid var(--line);
    color: inherit;
    text-align: left;
    font: inherit;
  }
  .choice span {
    flex: 1;
  }
  .folder-field,
  label {
    display: grid;
    gap: 0.4em;
    margin: 1em 0;
  }
  .route input,
  select,
  textarea {
    min-width: 0;
    width: 100%;
    padding: 0.65em;
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: 0.6em;
    font: inherit;
  }
  .check input {
    accent-color: var(--accent);
  }
  .check {
    display: flex;
  }
  [role="alert"] {
    color: var(--warn);
  }
  @media (max-width: 480px) {
    dialog {
      padding: 1rem;
      max-height: 94dvh;
    }
    .permissions {
      padding: 0.8em;
    }
  }
  @container tasks (max-width:31em) {
    .actions {
      gap: 0.4em;
    }
    .head {
      margin-bottom: 0.75em;
    }
  }
</style>
