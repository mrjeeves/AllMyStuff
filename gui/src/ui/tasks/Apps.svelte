<script lang="ts">
  import { isMobile } from "../../tauri";
  import { appReadiness, canChooseProgram } from "../../app-readiness";
  import { resolveAppService } from "../../app-host";
  import { appOptions } from "../../app-options.svelte";
  import { launchUserApp, mapKey, externalBrowser } from "../../user-app-launch";
  import { sharedFolders } from "../../app-folders";
  import SendApp from "./SendApp.svelte";
  import AppHelp from "./AppHelp.svelte";
  import CreateApp from "./CreateApp.svelte";
  import InstallApp from "./InstallApp.svelte";
  import AppPermissionFields from "./AppPermissionFields.svelte";
  import { permissions } from "../../app-permissions.svelte";
  import {
    appRequests,
    servicePermission,
    drivePermission,
    requiredAccess,
    matchesReview,
    startReview,
    subject,
    type Permission,
    type ReviewRow,
  } from "../../app-permissions";
  import { tick, untrack } from "svelte";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import { appIds, pages, type BuiltIn } from "../../task-navigation";
  import {
    appAccess,
    mayShare,
    appIcon,
    visibilityLabel,
    allRefs,
    companionState,
    setupNeedsRefs,
    maxPackage,
    appLink,
    readLink,
    sameInvitation,
    type AppReview,
    clientTitle,
    offersBrowser,
    offersBinary,
    usesServer,
    readChatInvitation,
    modeNames,
    sharePackage,
    type Installation,
    type Share,
  } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { Item } from "./catalog";
  import AppGrid from "./AppGrid.svelte";
  import { memberKey } from "../../app-layout";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let {
    library,
    chatDialog,
    dismiss,
    resources,
    userApps,
    remember,
    go,
  }: {
    library: AppLibrary;
    chatDialog?: { filter: string; selected: string };
    dismiss?: () => void;
    resources: Item[];
    userApps: Item[];
    remember: (key: string) => void;
    go: (item: Item, direct: boolean, source?: string, link?: string) => void;
  } = $props();
  const detail = $derived<Record<BuiltIn, string>>({
    rooms: inbox.total ? inbox.total + " unread" : "Conversations & calls",
    files: "Fleetfiles & drives",
    sites: app.siteMappings.length ? app.siteMappings.length + " mapped" : "Hosted & available",
    support: "Get or offer help",
    terminal: "Hosts & sessions",
    performance: app.browserWorkspace ? "Network traffic" : "System & traffic",
    remote: "Computers & KVMs",
  });
  let dialog = $state<HTMLDialogElement>();
  let screen = $state<"Manage apps" | "Create app" | "Install app" | "Share app">("Manage apps");
  const creating = $derived(screen === "Create app");
  let session = $state(0);
  let selected = $state(""),
    problem = $state("");
  let incoming = $state.raw<Installation>(),
    busy = $state(false),
    confirmRemove = $state(false);
  let server = $state("");
  let folderKey = $state(""),
    thread = $state("");
  const folders = $derived(sharedFolders());
  const folder = $derived(folders.find((f) => f.key === folderKey)?.ref);
  let opened = false;
  $effect(() => {
    const { page, filter, selected } = chatDialog ? { page: "apps", ...chatDialog } : app.taskLocation;
    if (chatDialog && opened) return;
    if (
      page !== "apps" ||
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
      else app.taskLocation = { page: "apps" };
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
        share(forwarding ? forwarding : ownedBinding ? "client" : "copy");
      } else if (filter === "share") {
        void show("Share app");
        thread = selected;
      } else {
        const entry = readChatInvitation(selected);
        if (entry && (!entry.audience || chatDialog?.filter === "install")) {
          void show("Install app");
          review(entry);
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
    try {
      const invitation = sharePackage(record, delivery);
      if (route) {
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
  const servers = $derived(
    resources.filter(
      (r) => r.page === "sites" && (r.filter === "Hosted" || (r.site && r.node && app.isMyDevice(r.node.id)))
    )
  );
  const target = $derived(servers.find((r) => r.key === server));
  const binding = $derived(
    target?.portId
      ? { host: canonicalNodeId(app.localId), site: target.portId }
      : target?.node && target.site
        ? { host: canonicalNodeId(target.node.id), site: target.site.id }
        : undefined
  );
  const ownedBinding = $derived(
    record &&
      allRefs(record).length > 0 &&
      (!usesServer(record.app) || record.binding) &&
      (!setupNeedsRefs(record.app) || record.attachments) &&
      allRefs(record).every((ref) => app.isMyDevice(ref.host))
  );
  let companions = $state<string[]>([]);
  let otherSites = $state<string[]>([]),
    otherDrives = $state<string[]>([]);
  function bindSetup(entry: Installation) {
    const services = otherSites.map((key) => {
      const s = servers.find((r) => r.key === key);
      if (s?.portId) return { host: canonicalNodeId(app.localId), site: s.portId };
      if (!s?.node || !s.site) throw Error("Choose each service first.");
      return { host: canonicalNodeId(s.node.id), site: s.site.id };
    });
    const drives = otherDrives.map((id) => {
      const drive = folders.find((f) => f.key === id);
      if (!drive) throw Error("Choose each drive first.");
      return drive.ref;
    });
    return library.save({ ...entry, attachments: { services, drives } });
  }
  let installedInstance = $state("");
  const duplicate = $derived(
    !installedInstance && incoming
      ? userApps.find((item) => item.userApp?.app.id === incoming?.app.id)
      : undefined
  );
  const matches = $derived(duplicate?.userApp && incoming && sameInvitation(duplicate.userApp, incoming));
  let openAfter = $state(false);
  let rows = $state<ReviewRow[]>([]);
  let context = $state("");
  const currentContext = $derived(JSON.stringify([app.localId, app.fleetNetworkId, permissions.revision]));
  const policy = $derived(permissions.preferences.mode);
  const stale = $derived(context !== currentContext);
  const required = $derived(incoming && requiredAccess(incoming, !!app.fleetNetworkId));
  const sessionOnly = $derived(rows.some((r) => r.duration === null && r.answer !== "Later"));
  const deferred = $derived(rows.some((r) => r.permission === required && r.answer === "Later"));
  const launchAfterInstall = $derived(openAfter || sessionOnly);

  const allowed = (p: Permission) =>
    policy !== "block" && rows.some((r) => r.permission === p && r.answer === "Allow");
  const shared = $derived(rows.filter((r) => r.permission === "service.use" || r.permission === "folder.use"));
  let connect = $state(false),
    mount = $state(false);
  const canMap = $derived(
    !!incoming &&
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
  async function show(next: typeof screen) {
    session++;
    thread = folderKey = "";
    installedInstance = "";
    rows = [];
    openAfter = false;
    screen = next;
    selected = "";
    problem = "";
    incoming = undefined;
    delivery = undefined;
    pendingLink = link = route = itemId = "";
    confirmRemove = false;
    server = "";
    await tick();
    dialog?.showModal();
  }
  function review({ link: destination, audience: _audience, ...entry }: AppReview) {
    if (pendingLink && (!readLink(pendingLink, entry.app) || (destination && destination !== pendingLink)))
      throw Error("Choose the app and destination from the original Chat link.");
    link = pendingLink || destination || "";
    if (new TextEncoder().encode(JSON.stringify(entry)).length > maxPackage)
      throw Error("This setup is too large. Include fewer companion apps.");
    incoming = entry;
    companions = [];
    mount = connect = !creating;
    rows = startReview(
      appRequests(entry, !!app.fleetNetworkId).filter((p) => p !== "binary.launch" || canChooseProgram),
      permissions.preferences,
      policy === "ask",
      !creating
    );
    openAfter =
      !creating && (!!entry.app.setup || canChooseProgram || !offersBinary(entry) || offersBrowser(entry));
    context = currentContext;
    problem = "";
    dialog?.scrollTo(0, 0);
  }
  async function commit(change: () => Promise<void>) {
    if (busy) return;
    busy = true;
    problem = "";
    try {
      await change();
      dialog?.close();
    } catch (error) {
      problem = String(error);
    } finally {
      busy = false;
    }
  }
  async function confirmApp(entry: Installation) {
    if (stale || busy) return;
    const open = launchAfterInstall,
      here = sessionOnly || deferred;
    const mapOnOpen = canMap && connect,
      mountOnOpen = canMount && mount;
    const decisions = rows.map((row) => ({ ...row }));
    busy = true;
    problem = "";
    try {
      if (!installedInstance) installedInstance = await library.install(entry, companions);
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
      library.reveal = memberKey(record);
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
  function confirmLabel(entry: Installation) {
    if (installedInstance) return "Retry saving choices";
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
    otherSites =
      entry.app.setup?.services.map((_, i) => {
        const ref = entry.attachments?.services[i];
        return (
          servers.find(
            (s) =>
              ref &&
              (s.portId
                ? app.isMe(ref.host) && s.portId === ref.site
                : s.node && canonicalNodeId(s.node.id) === ref.host && s.site?.id === ref.site)
          )?.key ?? ""
        );
      }) ?? [];
    otherDrives =
      entry.app.setup?.drives.map((_, i) => {
        const ref = entry.attachments?.drives[i];
        return ref ? ref.host + ":" + ref.id : "";
      }) ?? [];
    const ref = entry.folder;
    folderKey = ref ? ref.host + ":" + ref.id : "";
    delivery = undefined;
    confirmRemove = false;
    route = itemId = problem = server = "";
  }
  function share(type: Share) {
    if (!record || !mayShare(record) || (forwarding ? type !== forwarding : type !== "copy" && !ownedBinding))
      return;
    delivery = type;
    dialog?.scrollTo(0, 0);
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
  function launch(id: BuiltIn) {
    remember("feature:" + (id === "remote" ? "remote-control" : id));
    app.openTask(id);
  }
  const tiles = $derived([
    ...appIds.map((id) => ({
      key: id,
      title: pages[id],
      icon: id,
      detail: detail[id],
      badge: id === "rooms" ? inbox.total : 0,
      run: () => launch(id),
    })),
    ...userApps.map((item) => ({
      key: memberKey(item.userApp!),
      title: item.title,
      icon: appIcon(item.userApp!.app),
      detail: item.status,
      run: () => go(item, true),
    })),
  ]);
</script>

{#if !chatDialog}
  <AppGrid {library} {tiles} fleet={!!app.fleetNetworkId} manage={() => show("Manage apps")}>
    {#snippet actions()}
      <button class="btn small user-action" aria-label="Install app" onclick={() => show("Install app")}
        ><Icon name="download" size={16} /><span>Install<span class="suffix">{" app"}</span></span></button
      >
      <button class="btn small user-action" aria-label="Create app" onclick={() => show("Create app")}
        ><Icon name="add" size={16} /><span>Create<span class="suffix">{" app"}</span></span></button
      >
      <button
        class="btn small user-action"
        aria-label="Share app"
        disabled={!userApps.length}
        onclick={() => show("Share app")}
        ><Icon name="sharing" size={16} /><span>Share<span class="suffix">{" app"}</span></span></button
      >
    {/snippet}
  </AppGrid>
{/if}

<dialog
  onclose={dismiss}
  bind:this={dialog}
  aria-label={screen}
  class:delivering={screen === "Share app" && !!delivery}
  class:creating={creating && !incoming}
  class:review={!!incoming}
  oncancel={(e) => {
    if (busy) e.preventDefault();
  }}
>
  <div class="head">
    <h2>{delivery && screen === "Share app" && record ? "Share " + record.app.name : screen}</h2>
    <button class="btn small" aria-label="Close" disabled={busy} onclick={() => dialog?.close()}>×</button>
  </div>
  {#if creating || screen === "Install app"}
    {#key session}
      {#if creating}
        <CreateApp
          initialService={target}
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
                : def.view === "room"
                  ? "Chat room"
                  : def.view === "service"
                    ? "Service client"
                    : app.fleetNetworkId
                      ? "Shared checklist"
                      : "Checklist"} · {def.desktop === "window"
                ? "Separate desktop window"
                : "Main window when open"}</small
            >
          {:else}
            <small>{def.id} · v{def.version}</small>
            <small>{def.publisher ? def.publisher + " · Unverified publisher" : "Unsigned definition"}</small>
          {/if}
        </div>
      </div>
      {#if def.description && !creating && (!def.client || def.description !== clientTitle(def.client))}<p
          class="description"
        >
          {def.description}
        </p>{/if}
      {#if def.client && !creating}
        <p class="description">{clientTitle(def.client)} {def.client.url ?? ""}</p>
      {/if}
      {#if link}<p class="destination">
          <Icon name="rooms" size={16} /> Open at <strong>{readLink(link)?.path}</strong>
        </p>{/if}
      {#if duplicate}
        {#if matches}<p>This app is already installed. Your settings and permissions will stay the same.</p>
        {:else}<p role="alert">
            You already have {duplicate.title} with this ID. Its version, definition or connections differ. Nothing
            was changed.
          </p>{/if}
      {:else if stale}
        <p role="alert">
          The device or permission policy changed. {installedInstance
            ? "Review access in Settings → Apps."
            : "Go back and review the app again."}
        </p>
      {:else}
        {#if !creating && (def.client || incoming.binding || usesServer(def) || required)}
          <div class="readiness" role="status">
            <strong
              >{issues.length
                ? "Needs setup"
                : connect && mappable
                  ? "Will connect when opened"
                  : "Ready to open"}</strong
            >
            {#each issues as issue}<small>{issue}</small>{/each}
          </div>
        {/if}
        {#if (!def.setup || def.setup.launch === "client") && offersBrowser(incoming) && !(app.browserWorkspace && def.client?.server)}
          <small>{externalBrowser(incoming) ? "Opens directly in your browser." : "Opens inside AMS."}</small>
        {/if}
        {#if def.setup}
          <div class="included">
            <strong
              >{def.setup.launch === "manual"
                ? "Open manually"
                : def.setup.launch === "link"
                  ? "Open companion"
                  : def.setup.launch === "service"
                    ? "Ask the service"
                    : "Prepare before launch"}</strong
            >
            {#if incoming.attachments}
              <small
                >{[
                  resolveAppService(incoming, resources)?.title,
                  ...def.setup.services.map((s) => s.name),
                  ...def.setup.drives.map((d) => d.name),
                ]
                  .filter(Boolean)
                  .join(" · ")}</small
              >
            {/if}
            {#if def.setup.instructions}<small>{def.setup.instructions}</small>{/if}
            {#if def.setup.link}<small>{def.setup.link}</small>{/if}
            {#if setupNeedsRefs(def) && !incoming.attachments}<small
                >Choose services and drives in Manage apps after installing this copy.</small
              >{/if}
            {#if def.setup.apps.length}
              <h4>Companion apps</h4>
              {#each def.setup.apps as c}
                {@const state = companionState(library.installed, c.app)}
                <label class="check launch">
                  {#if c.optional && state === "missing"}
                    <input type="checkbox" bind:group={companions} value={c.app.id} disabled={busy} />
                  {:else}<input type="checkbox" checked={!c.optional || state === "installed"} disabled />{/if}
                  {c.app.name} · {c.optional ? "Optional" : "Required"}
                </label>
                <small
                  >{state === "installed"
                    ? "Already installed"
                    : state === "conflict"
                      ? "Different definition installed"
                      : "Install with this app"} · {c.app.id} · v{c.app.version}</small
                >
                <small
                  >{c.app.client?.url ??
                    c.app.client?.program ??
                    c.app.signal ??
                    (c.app.view === "room" ? "Chat room" : "Checklist")} · Separate permissions</small
                >
              {/each}
            {/if}
          </div>
        {/if}
        {#if rows.length}
          <div class="access-heading">
            <Icon name="shield" size={16} /><strong>Access on this device</strong>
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
          <fieldset disabled={busy}>
            <AppPermissionFields
              record={incoming}
              bind:rows
              {required}
              remember={policy === "ask"}
              blocked={policy === "block"}
            />
          </fieldset>
        {/if}
        {#if canMap}
          <label class="check launch"
            ><input type="checkbox" disabled={busy} bind:checked={connect} />
            {incoming.attachments?.services.length
              ? "Map services when opening"
              : "Map service when opening"}</label
          >
          <small>Other programs can use mapped ports. Disconnect in Services.</small>
        {/if}
        {#if canMount}
          <label class="check launch"
            ><input type="checkbox" disabled={busy} bind:checked={mount} /> Map drives when opening</label
          >
          <small>Other programs can use these drives. Disconnect in Files &amp; drives.</small>
        {/if}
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
              : creating
                ? "Open after creating"
                : "Open after installing"}
          </label></AppHelp
        >
        <small class="scope"
          >{app.fleetNetworkId
            ? "The app syncs to your fleet. Access choices stay on this device."
            : "The app and your choices stay on this device."}
          {#if rows.length && policy !== "block"}
            Later leaves access off.{/if}</small
        >
        <details class="limits">
          <summary>App details & privacy</summary>
          <small
            >{def.desktop === "window" ? "Separate desktop window" : "Main window when open"} · {def.view ===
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
        <div class="actions">
          <button
            class="btn"
            disabled={busy}
            onclick={() => {
              if (installedInstance || chatDialog?.filter === "install") dialog?.close();
              else incoming = undefined;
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
                  choose(duplicate.userApp);
                  incoming = undefined;
                  screen = "Manage apps";
                }
              }}>Manage existing app</button
            >
          {:else if !stale}
            <button class="btn primary" disabled={busy || !library.ready} onclick={() => confirmApp(incoming!)}
              >{confirmLabel(incoming)}</button
            >
          {/if}
        </div>
      </div>
    {/if}
  {:else if !record}
    {#if !userApps.length}<p>
        Install or create an app to manage it here. Built-in apps update with AllMyStuff.
      </p>{/if}
    {#each userApps as item (item.key)}
      <button class="choice" onclick={() => choose(item.userApp!)}>
        <AppIcon id={appIcon(item.userApp!.app)} size={36} /><span
          >{item.title}<small>{visibilityLabel(item.userApp!.app)} · {item.detail}</small></span
        ><Icon name="next" />
      </button>
    {/each}
  {:else}
    {@const def = record.app}
    {@const canConfigure = record.source === "own" || record.source === "copy"}
    <button
      class="btn small"
      disabled={busy}
      onclick={() => {
        if (delivery) {
          delivery = undefined;
          problem = "";
          return;
        }
        selected = "";
        problem = "";
      }}>← {delivery ? "Sharing options" : "All apps"}</button
    >
    {#if !delivery}
      <div class="identity">
        <AppIcon id={appIcon(def)} size={44} />
        <div>
          <h3>{def.name}</h3>
          <small class="visibility"
            >{visibilityLabel(def)} · {def.visibility === "public"
              ? "Anyone can share the app. Services and files keep their access rules."
              : mayShare(record)
                ? "Share with a fleet in Chat. They can’t pass it on."
                : "Only the creator can share this app."}</small
          >
        </div>
      </div>
      <p>{def.id} · v{def.version} · {def.client ? clientTitle(def.client) : def.view}</p>
      {#if screen === "Share app"}
        <details class="limits"><summary>App details & privacy</summary>{@render access(record)}</details>
      {:else}
        {@render access(record)}
      {/if}
    {/if}
    {#if screen === "Share app"}
      {#if !mayShare(record)}<p>
          This private invitation stays with your fleet. Ask the creator to invite someone else.
        </p>
      {:else if !delivery && forwarding}
        <button class="choice" onclick={() => share(forwarding!)}
          ><Icon name="sharing" /><span
            >Share public app<small>Keep the original connection. The host manages access.</small></span
          ></button
        >
      {:else if !delivery}
        {#if ownedBinding}
          {#if record.binding && (!def.client || offersBrowser(record))}<button
              class="choice"
              onclick={() => share("hosted")}
              ><Icon name="sites" /><span>Use mine<small>Use the service through AMS.</small></span></button
            >
          {/if}<button class="choice" onclick={() => share("client")}
            ><Icon name="device" /><span
              >{record.binding ? "Install the client, use my server" : "Install with my folder"}<small
                >{record.binding
                  ? "Keep the server and data on your device."
                  : "Choose a chat to review folder access."}</small
              ></span
            ></button
          >
        {/if}
        <button class="choice" onclick={() => share("copy")}
          ><Icon name="copy" /><span
            >Install a copy<small>Definition only. No saved content or server grants.</small></span
          ></button
        >
      {:else}
        <fieldset disabled={busy}>
          <p>
            {forwarding
              ? "Forward public invitation"
              : delivery === "copy"
                ? "Independent copy"
                : delivery === "hosted"
                  ? "Use my hosted app"
                  : record.binding
                    ? "Install the client, use my server"
                    : "Install with my folder"}
          </p>
          {#if def.client?.routes}
            <div class="route">
              <label
                >Open at
                <select aria-label="Open at" bind:value={route}>
                  <option value="">App home</option>
                  {#each def.client.routes as name}<option value={name}>{name}</option>{/each}
                </select>
              </label>
              {#if route}<label>Item ID <input placeholder="Optional" maxlength="80" bind:value={itemId} /></label
                >{/if}
            </div>
          {/if}
          {#if packagePreview?.error}<p role="alert">{packagePreview.error}</p>
          {:else if invitation}
            <SendApp message={output} {record} {invitation} {thread} bind:busy sent={() => dialog?.close()} />
            <details class="limits">
              <summary>Invitation & privacy</summary>
              <small>{def.id} · v{def.version} · {def.client ? clientTitle(def.client) : def.view}</small>
              {@render access(record)}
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
                <button class="btn small" onclick={() => reviewSharing("service")}>Review Sharing</button>
              {/if}
              {#if !forwarding && invitation.folder}
                <button class="btn small" onclick={() => reviewSharing("folder")}>Review folder share</button>
              {/if}
            </div>
          {/if}
        </fieldset>
      {/if}
    {:else}
      <p>{def.desktop === "window" ? "Opens in a window" : "Uses main window when open"}</p>
      {#if def.view === "checklist"}<p>Uses existing fleet sync.</p>
      {:else if usesServer(def) || def.view === "room"}
        <h3>Connections</h3>
        {#if def.network.supported.length === 1}
          <p>{modeNames[record.mode]} · Required{def.view === "service" ? " for this server" : ""}</p>
        {:else}
          <p>Applies to new rooms across the fleet. Other apps and the fleet stay unchanged.</p>
          <div class="actions">
            {#each def.network.supported as mode}
              <button
                class="btn"
                class:primary={record.mode === mode}
                aria-pressed={record.mode === mode}
                disabled={busy}
                onclick={() => commit(() => library.save({ ...record, mode }))}
                >{modeNames[mode]}{mode === def.network.preferred ? " · Recommended" : ""}</button
              >
            {/each}
          </div>
        {/if}
        {#if record.binding}<p>Server {record.binding.host} · {record.binding.site}</p>{/if}
        {#if usesServer(def) && canConfigure}
          {@render chooseServer()}
          <button
            class="btn"
            disabled={!binding || busy}
            onclick={() => commit(() => library.save({ ...record, binding }))}>Use selected service</button
          >
        {/if}
      {/if}
      {#if def.setup && setupNeedsRefs(def) && canConfigure}
        <h3>Launch connections</h3>
        {#each def.setup.services as slot, i}
          <label
            >{slot.name}<select bind:value={otherSites[i]}
              ><option value="">Choose service</option>
              {#each servers as s}<option value={s.key}>{s.title} · {s.detail}</option>{/each}</select
            ></label
          >
        {/each}
        {#each def.setup.drives as slot, i}
          <label
            >{slot.name}<select bind:value={otherDrives[i]}
              ><option value="">Choose shared folder</option>
              {#each folders as f}<option value={f.key}>{f.label}</option>{/each}</select
            ></label
          >
        {/each}
        <button class="btn" disabled={busy} onclick={() => commit(() => bindSetup(record))}
          >Save connections</button
        >
      {/if}
      {#if def.client && canConfigure}
        {@render chooseFolder()}
        <button
          class="btn"
          disabled={busy || (!!folderKey && !folder)}
          onclick={() => commit(() => library.save({ ...record, folder }))}>Save folder choice</button
        >
      {/if}
      <hr />
      {#if confirmRemove}<p>
          Remove this app from the fleet? Stored items and existing service grants are kept. Revoke access
          separately in Sharing.
        </p>{/if}
      <button
        class="btn"
        disabled={busy}
        onclick={() => (confirmRemove ? commit(() => library.remove(def.id)) : (confirmRemove = true))}
        >{confirmRemove ? "Confirm removal" : "Remove from fleet"}</button
      >
    {/if}
  {/if}
  {#if problem && !incoming}<p role="alert">{problem}</p>{/if}
</dialog>

{#snippet chooseFolder()}
  <AppHelp
    label="the shared folder"
    tip="Use an existing Files share. AMS checks access again when opening the folder. Sharing an app never grants folder access."
  >
    <label
      >Shared folder (optional)<select bind:value={folderKey}>
        <option value="">No shared folder</option>
        {#each folders as item}<option value={item.key}>{item.label}</option>{/each}
        {#if folderKey && !folder}<option value={folderKey}>Share unavailable</option>{/if}
      </select></label
    >
  </AppHelp>
  {#if !folders.length}<small>Share a folder in Files &amp; drives to list it here.</small>{/if}
{/snippet}

{#snippet chooseServer()}
  <AppHelp
    label="choosing a service"
    tip="Choose a service already listed in Services. Its host must stay online. Each recipient still needs permission to connect."
  >
    <label
      >Service<select bind:value={server}
        ><option value="">Choose a fleet service</option>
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
  .visibility {
    color: var(--ink-soft);
    line-height: 1.45;
  }
  dialog.delivering {
    max-height: 94dvh;
  }
  .delivering .head {
    margin-bottom: 0.7em;
    flex-wrap: nowrap;
  }
  .delivering .head h2 {
    font-size: 1.2em;
  }
  .delivering .actions {
    margin-top: 0.75em;
  }
  .delivering fieldset > p {
    margin: 0.7em 0 0;
  }
  dialog.creating {
    width: min(44rem, 94vw);
  }
  dialog.review {
    padding: 1.1rem 1.2rem 0;
    max-height: 94dvh;
    overscroll-behavior: contain;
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
    margin: 0.55em 0;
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
    position: sticky;
    bottom: 0;
    background: var(--surface);
    padding: 0.6rem 0 1rem;
  }
  .install-actions .actions {
    justify-content: space-between;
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
  @container launcher (width < 500px) or (height < 550px) {
    .user-action {
      min-height: 40px;
    }
  }
  @container launcher (width < 500px) {
    .user-action .suffix {
      display: none;
    }
    .user-action {
      justify-content: center;
      min-width: 0;
      padding: 0.25em 0.6em;
      gap: 0.25em;
    }
  }
  @container launcher (width < 335px) or (width < 22em) {
    .user-action :global(svg) {
      display: none;
    }
    .user-action {
      padding-inline: 0;
      font-size: clamp(12px, 4.9cqw, 0.96em);
      letter-spacing: -0.02em;
    }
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
