<script lang="ts">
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
    maxPackage,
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
  let screen = $state<"Manage apps" | "Install app" | "Share app">("Manage apps");
  let selected = $state(""),
    title = $state(""),
    primary = $state(false),
    text = $state(""),
    problem = $state("");
  let incoming = $state.raw<Installation>(),
    busy = $state(false),
    confirmRemove = $state(false);
  let kind = $state<"checklist" | "service" | "room">("checklist");
  let server = $state(""),
    signal = $state(""),
    stun = $state("");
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

  let askDevice = $state(false),
    askFleet = $state(false);
  function show(next: typeof screen) {
    installedInstance = "";
    rows = [];
    openAfter = askDevice = askFleet = false;
    screen = next;
    selected = "";
    title = "";
    text = "";
    primary = false;
    problem = "";
    incoming = undefined;
    invitation = undefined;
    confirmRemove = false;
    server = "";
    signal = "";
    stun = "";
    kind = "checklist";
    dialog?.showModal();
  }
  function review(input: string, target?: Installation["binding"]) {
    incoming = undefined;
    try {
      const entry = parsePackage(input);
      incoming = target ? { ...entry, binding: target } : entry;
      rows = startReview(appRequests(incoming, !!app.fleetNetworkId), permissions.preferences, policy === "ask");
      openAfter = false;
      context = currentContext;
      dialog?.scrollTo(0, 0);
      problem = "";
    } catch (error) {
      problem = String(error);
    }
  }
  async function fileSelected(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    if (file.size > maxPackage) {
      problem = "Choose an app definition under 6 KiB.";
      return;
    }
    try {
      text = await file.text();
      review(text);
    } catch (error) {
      problem = String(error);
    }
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
  async function install(entry: Installation) {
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
        problem = "App installed. No permissions were applied. " + permissions.error;
        return;
      }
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
  function create() {
    if (kind === "service" && !binding) {
      problem = "Choose a service exposed to your fleet first.";
      return;
    }
    review(
      JSON.stringify({
        format: "ams.app/v1",
        id: "local." + crypto.randomUUID(),
        name: title,
        requests: {
          "fleet.name": askFleet ? "Show which fleet this app belongs to." : undefined,
          "device.name": askDevice ? "Show which device you are using." : undefined,
        },
        view: kind,
        description:
          kind === "checklist" ? "Shared checklist" : kind === "room" ? "Public room" : "Fleet service",
        stun: kind === "room" && stun ? stun : undefined,
        desktop: primary ? "main-if-open" : "window",
        signal: kind === "room" ? signal : undefined,
      }),
      kind === "service" ? binding : undefined
    );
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
      user: true,
      run: () => go(item, true),
    })),
  ]);
</script>

<AppGrid {library} {tiles} fleet={!!app.fleetNetworkId} manage={() => show("Manage apps")}>
  {#snippet actions()}
    <button class="btn small" onclick={() => show("Install app")}><Icon name="add" size={16} />Install app</button
    >
    <button class="btn small" disabled={!userApps.length} onclick={() => show("Share app")}
      ><Icon name="sharing" size={16} />Share app</button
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
  {#if screen === "Install app"}
    {#if incoming}
      {@const def = incoming.app}
      <div class="identity">
        <AppIcon id={def.view} size={46} />
        <div>
          <h3>{def.name}</h3>
          <small>{def.id} · v{def.version}</small>
          <small>{def.publisher ? def.publisher + " · Unverified publisher" : "Unsigned definition"}</small>
        </div>
      </div>
      {#if def.description}<p class="description">{def.description}</p>{/if}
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
              ? "The server still needs a separate service grant. Installing does not connect."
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
        <label class="check launch">
          <input
            type="checkbox"
            checked={launchAfterInstall}
            disabled={sessionOnly || busy}
            onchange={(e) => (openAfter = e.currentTarget.checked)}
          />
          {sessionOnly ? "Open here for this session" : "Open after installing"}
        </label>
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
            <button class="btn primary" disabled={busy || !library.ready} onclick={() => install(incoming!)}>
              {installedInstance
                ? "Retry saving choices"
                : launchAfterInstall
                  ? "Install & open"
                  : incoming.source === "client"
                    ? "Install client"
                    : incoming.source === "hosted"
                      ? "Add hosted app"
                      : "Add to User apps"}
            </button>
          {/if}
        </div>
      </div>
    {:else}
      <h3>My own app</h3>
      <label>Name<input maxlength="48" bind:value={title} placeholder="Studio checklist" /></label>
      <label
        >App type<select bind:value={kind}>
          <option value="checklist">Fleet checklist</option><option value="service">Service client</option><option
            value="room">Public room</option
          >
        </select></label
      >
      {#if kind === "service"}{@render chooseServer()}{/if}
      {#if kind === "room"}<label>Room signaling server<input bind:value={signal} placeholder="wss://…" /></label>
        <label
          >STUN server for internet connections (optional)<input
            bind:value={stun}
            placeholder="stun:example.org:3478"
          /></label
        >{/if}
      <details>
        <summary>Optional app requests</summary>
        <label class="check"><input type="checkbox" bind:checked={askFleet} />Ask to display the fleet name</label
        >
        <label class="check"
          ><input type="checkbox" bind:checked={askDevice} />Ask to display this device’s name</label
        >
        <p>Each device decides separately. The app can work without these names.</p>
      </details>
      <label class="check"><input type="checkbox" bind:checked={primary} />Use the main window when open</label>
      <button class="btn" disabled={!title.trim()} onclick={create}>Review app</button>
      <h3>From someone else</h3>
      <label
        >Open a definition or invitation<input
          type="file"
          accept=".json,.amsapp"
          onchange={(e) => fileSelected(e.currentTarget)}
        /></label
      >
      <label>Or paste it here<textarea bind:value={text} rows="3" maxlength={maxPackage}></textarea></label>
      <button class="btn" disabled={!text.trim()} onclick={() => review(text)}>Review invitation</button>
    {/if}
  {:else if !record}
    {#if !userApps.length}<p>Install a user app to manage it here. Built-in apps update with AllMyStuff.</p>{/if}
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
  <label
    >Service<select bind:value={server}
      ><option value="">Choose a fleet service</option>
      {#each servers as s}<option value={s.key}>{s.title} · {s.detail}</option>{/each}
    </select></label
  >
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
  input:not([type="checkbox"]),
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
