<script lang="ts">
  import AppHelp from "./AppHelp.svelte";
  import CreateApp from "./CreateApp.svelte";
  import InstallApp from "./InstallApp.svelte";
  import AppPermissionFields from "./AppPermissionFields.svelte";
  import { permissions } from "../../app-permissions.svelte";
  import {
    appRequests,
    requiredAccess,
    matchesReview,
    startReview,
    subject,
    type ReviewRow,
  } from "../../app-permissions";
  import { tick } from "svelte";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import { appIds, pages, type BuiltIn } from "../../task-navigation";
  import {
    appAccess,
    modeNames,
    parsePackage,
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
    resources,
    userApps,
    remember,
    go,
  }: {
    library: AppLibrary;
    resources: Item[];
    userApps: Item[];
    remember: (key: string) => void;
    go: (item: Item, direct: boolean) => void;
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
  let invitation = $state.raw<ReturnType<typeof sharePackage>>();
  const output = $derived(invitation ? JSON.stringify(invitation) : "");
  const record = $derived(library.installed.find((entry) => entry.app.id === selected));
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
  const ownedBinding = $derived(record?.binding && app.isMyDevice(record.binding.host));
  let installedInstance = $state("");
  const duplicate = $derived(
    !installedInstance && incoming && library.installed.some((entry) => entry.app.id === incoming?.app.id)
  );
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

  async function show(next: typeof screen) {
    session++;
    installedInstance = "";
    rows = [];
    openAfter = false;
    screen = next;
    selected = "";
    problem = "";
    incoming = undefined;
    invitation = undefined;
    confirmRemove = false;
    server = "";
    await tick();
    dialog?.showModal();
  }
  function review(entry: Installation) {
    incoming = entry;
    rows = startReview(appRequests(entry, !!app.fleetNetworkId), permissions.preferences, policy === "ask");
    openAfter = false;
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
    const decisions = rows.map((row) => ({ ...row }));
    busy = true;
    problem = "";
    try {
      if (!installedInstance) installedInstance = await library.install(entry);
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
      library.reveal = memberKey(record);
      dialog.close();
      if (!open) return;
      if (here) {
        if (record.app.overview.recent) remember(item.key);
        await permissions.openFirstSession(key, grants, () =>
          app.showTask({ page: "userApp", selected: record.app.id })
        );
      } else go(item, true);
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
    if (entry.source === "client") return "Install client";
    if (entry.source === "hosted") return "Add hosted app";
    return "Install app";
  }
  function share(type: Share) {
    if (!record || (type !== "copy" && !ownedBinding)) return;
    try {
      const next = sharePackage(record, type);
      parsePackage(JSON.stringify(next));
      invitation = next;
      problem = "";
    } catch (error) {
      problem = String(error);
    }
  }
  function reviewSharing() {
    const server = invitation?.binding;
    if (!server || !app.isMyDevice(server.host)) return;
    if (app.browserWorkspace) {
      dialog?.close();
      app.openTask("sharing");
      return;
    }
    const sender = app.isMe(server.host) ? app.localId : app.machineByAnyId(server.host)?.id;
    const site = sender && app.availableShareSites(sender).find((s) => s.id === server.site);
    if (!sender || !site) {
      problem = "This service is unavailable. Check the host in Services before granting access.";
      return;
    }
    dialog?.close();
    app.openShareFlow(sender, null, ["sites"]);
    app.shareFlowSites = [site];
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
      icon: item.userApp!.app.view,
      detail: item.status,
      run: () => go(item, true),
    })),
  ]);
</script>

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

<dialog
  bind:this={dialog}
  aria-label={screen}
  class:review={!!incoming}
  oncancel={(e) => {
    if (busy) e.preventDefault();
  }}
>
  <div class="head">
    <h2>{screen}</h2>
    <button class="btn small" aria-label="Close" disabled={busy} onclick={() => dialog?.close()}>×</button>
  </div>
  {#if creating || screen === "Install app"}
    {#key session}
      {#if creating}
        <CreateApp {review} reviewing={!!incoming} {binding} {chooseServer} fleet={!!app.fleetNetworkId} />
      {:else}
        <InstallApp {review} reviewing={!!incoming} />
      {/if}
    {/key}
    {#if incoming}
      {@const def = incoming.app}
      <div class="identity">
        <AppIcon id={def.view} size={46} />
        <div>
          <h3>{def.name}</h3>
          {#if creating}
            <small
              >{def.view === "room"
                ? "Public chat room"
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
      {#if def.description && !creating}<p class="description">{def.description}</p>{/if}
      {#if duplicate}
        <p role="alert">This ID is already installed. Manage the existing app first.</p>
      {:else if stale}
        <p role="alert">
          The device or permission policy changed. {installedInstance
            ? "Review access in Settings → Apps."
            : "Go back and review the app again."}
        </p>
      {:else}
        {#if def.view === "service"}
          <p>
            {incoming.binding
              ? "The server requires a separate service grant. You choose when to connect."
              : "Choose a server in Manage apps after installing."}
            {incoming.source !== "hosted" ? " You can keep a local draft offline." : ""}
          </p>
        {/if}
        {#if rows.length}
          <div class="access-heading"><Icon name="shield" size={16} /><strong>Access on this device</strong></div>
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
          <ul>
            {#each appAccess(incoming) as action}<li>{action}</li>{/each}
          </ul>
          <small
            >Only AMS code runs. This app can’t browse files, read other apps, use the terminal or control
            devices. Approved names appear only in this app on this device.</small
          >
        </details>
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
      {/if}
      <div class="install-actions">
        {#if problem}<p role="alert">{problem}</p>{/if}
        <div class="actions">
          <button
            class="btn"
            disabled={busy}
            onclick={() => {
              if (installedInstance) dialog?.close();
              else incoming = undefined;
              problem = "";
            }}>{installedInstance ? "Close" : "Back"}</button
          >
          {#if !duplicate && !stale}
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
      <button
        class="choice"
        onclick={() => {
          selected = item.userApp!.app.id;
          invitation = undefined;
          confirmRemove = false;
          problem = "";
          server = "";
        }}
      >
        <AppIcon id={item.userApp!.app.view} size={36} /><span>{item.title}<small>{item.detail}</small></span
        ><Icon name="next" />
      </button>
    {/each}
  {:else}
    {@const def = record.app}
    {@const canPublish = record.source === "own" || record.source === "copy"}
    <button
      class="btn small"
      onclick={() => {
        selected = "";
        problem = "";
      }}>← All apps</button
    >
    <h3>{def.name}</h3>
    <p>{def.id} · v{def.version} · {def.view}</p>
    {@render access(record)}
    {#if screen === "Share app"}
      {#if !canPublish}<p>Ask the server owner to share this app.</p>
      {:else}
        {#if ownedBinding}
          <button class="choice" onclick={() => share("hosted")}
            ><Icon name="sites" /><span>Use mine<small>Use the service through AMS.</small></span></button
          >
          <button class="choice" onclick={() => share("client")}
            ><Icon name="device" /><span
              >Install the client, use my server<small>Keep a local draft and connect separately.</small></span
            ></button
          >
        {/if}
        <button class="choice" onclick={() => share("copy")}
          ><Icon name="copy" /><span
            >Install a copy<small>Definition only. No saved content or server grants.</small></span
          ></button
        >
        {#if output && invitation?.app.id === def.id}
          <label>Invitation<textarea readonly rows="5" value={output}></textarea></label>
          <div class="actions">
            <button
              class="btn primary"
              onclick={async () => {
                try {
                  await navigator.clipboard.writeText(output);
                  app.toast("ok", "Invitation copied");
                } catch {
                  problem = "Select and copy the invitation above.";
                }
              }}>Copy invitation</button
            >
            {#if invitation?.binding}
              <button class="btn" onclick={reviewSharing}>Review Sharing</button>
            {/if}
          </div>
          {#if invitation?.binding}<p>
              Grant only {invitation.binding.site} to the intended fleet in Sharing. A Site grants access to the whole
              service. The invitation alone grants nothing.
            </p>{/if}
        {/if}
      {/if}
    {:else}
      <p>{def.desktop === "window" ? "Opens in a window" : "Uses main window when open"}</p>
      {#if def.view === "checklist"}<p>Uses existing fleet sync.</p>
      {:else}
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
        {#if def.view === "service" && canPublish}
          {@render chooseServer()}
          <button
            class="btn"
            disabled={!binding || busy}
            onclick={() => commit(() => library.save({ ...record, binding }))}>Use selected service</button
          >
        {/if}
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
      >Only AMS code runs. This app can’t browse files, read other apps, use the terminal or control devices.</small
    >
  </section>
{/snippet}

<style>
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
  .description {
    margin: 0.55em 0;
  }
  .access-heading {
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
  @container tasks (max-width: 35em) {
    .user-action .suffix {
      display: none;
    }
    .user-action {
      justify-content: center;
      padding-inline: 0.7em;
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
