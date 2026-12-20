<script lang="ts">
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
  const duplicate = $derived(incoming && library.installed.some((entry) => entry.app.id === incoming?.app.id));
  let askDevice = $state(false),
    askFleet = $state(false);
  function show(next: typeof screen) {
    askDevice = askFleet = false;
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
  function review(input: string) {
    incoming = undefined;
    try {
      incoming = parsePackage(input);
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
      })
    );
    if (incoming && kind === "service") incoming = { ...incoming, binding };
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
</script>

<section class="launcher">
  <div class="head">
    <h1>Apps</h1>
    <button class="btn small" onclick={() => show("Manage apps")}
      ><Icon name="edit" size={16} />Manage apps</button
    >
  </div>
  <div class="grid">
    {#each appIds as id}
      <button
        class="tile"
        aria-label={pages[id]}
        aria-describedby={"app-detail-" + id}
        onclick={() => launch(id)}
      >
        <span class="art"
          ><AppIcon {id} size={58} />
          {#if id === "rooms" && inbox.total}<b>{inbox.total}</b>{/if}
        </span>
        <strong>{pages[id]}</strong><small id={"app-detail-" + id}>{detail[id]}</small>
      </button>
    {/each}
  </div>
  <div class="head user">
    <h2>User apps</h2>
    <div class="actions">
      <button class="btn small" onclick={() => show("Install app")}
        ><Icon name="add" size={16} />Install app</button
      >
      <button class="btn small" disabled={!userApps.length} onclick={() => show("Share app")}
        ><Icon name="sharing" size={16} />Share app</button
      >
    </div>
  </div>
  {#if library.error}<p role="alert">{library.error}</p>
  {:else if !library.ready}<p role="status">Loading apps…</p>
  {:else if !userApps.length}<p>Create a fleet app or open an invitation from someone else.</p>
  {:else}
    <div class="grid">
      {#each userApps as item (item.key)}
        <button class="tile" onclick={() => go(item, true)}>
          <span class="art"><AppIcon id={item.userApp!.app.view} size={58} /></span>
          <strong>{item.title}</strong><small>{item.status}</small>
        </button>
      {/each}
    </div>
  {/if}
</section>

<dialog bind:this={dialog} aria-label={screen}>
  <div class="head">
    <h2>{screen}</h2>
    <button class="btn small" aria-label="Close" onclick={() => dialog?.close()}>×</button>
  </div>
  {#if screen === "Install app"}
    {#if incoming}
      {@const def = incoming.app}
      <h3>{def.name}</h3>
      <p>{def.id} · v{def.version} · {def.view} · {incoming.source}</p>
      <p>{def.publisher ? "Publisher (unverified) · " + def.publisher : "Unsigned definition"}</p>
      <p>{def.description}</p>
      <p>
        {def.desktop === "window" ? "Separate desktop window" : "Main window when open"} · {def.view ===
        "checklist"
          ? "Fleet sync"
          : modeNames[incoming.mode]}
      </p>
      {@render access(incoming)}
      {#if def.signal}<p>
          Public signaling via {def.signal}
          {def.stun ?? ""}. Connecting discloses your network address to the operator and peers.
        </p>{/if}
      {#if incoming.binding}
        <p>
          Server {incoming.binding.host} · {incoming.binding.site}. Requires a separate service grant. Installing
          sends no data.
        </p>
      {:else if def.view === "service"}
        <p>This independent copy needs a service in your fleet.</p>
      {/if}
      {#if incoming.source === "client"}
        <p>
          The client keeps drafts on this device. You can use it offline and connect to the server separately.
        </p>
      {/if}
      <p>
        Check the source before adding this definition. {app.fleetNetworkId
          ? "The app and its shared items will sync to your fleet."
          : "This library stays on this device outside a fleet."}
      </p>
      {#if duplicate}<p role="alert">This ID is already installed. Manage the existing app first.</p>{/if}
      <div class="actions">
        <button
          class="btn"
          onclick={() => {
            incoming = undefined;
            problem = "";
          }}>Back</button
        >
        <button
          class="btn primary"
          disabled={busy || duplicate || !library.ready}
          onclick={() => commit(() => library.install(incoming!))}
        >
          {incoming.source === "client"
            ? "Install client"
            : incoming.source === "hosted"
              ? "Add hosted app"
              : "Add to User apps"}
        </button>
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
  {#if problem}<p role="alert">{problem}</p>{/if}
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
    <strong>What this app can do</strong>
    <ul>
      {#each appAccess(installation) as action}<li>{action}</li>{/each}
    </ul>
    {#if installation.app.view === "checklist"}<p>
        Uses one private fleet mesh when in a fleet. No mesh credentials are exposed.
      </p>{/if}
    {#each Object.entries(installation.app.requests) as [name, reason]}
      <p>Optional · {name === "device.name" ? "Device name" : "Fleet name"} — {reason}</p>
    {/each}
    <small
      >AMS renders this definition. It cannot run code, read your other apps, browse files, use the terminal or
      control devices.</small
    >
  </section>
{/snippet}

<style>
  .permissions {
    padding: 1em;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.7em;
    margin: 1em 0;
  }
  .permissions ul {
    padding-left: 1.3em;
    line-height: 1.5;
  }
  .launcher {
    max-width: 82em;
    margin: auto;
    padding: clamp(1em, 4cqw, 2.6em);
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
  h1,
  h2 {
    margin: 0;
    letter-spacing: -0.035em;
  }
  h1 {
    font-size: 1.95em;
  }
  h2 {
    font-size: 1.42em;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1em 0.35em;
  }
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    background: none;
    border: none;
    border-radius: 1em;
    padding: 1.15em 0.35em;
    color: var(--ink);
    min-width: 0;
    font: inherit;
    gap: 0.25em;
    overflow-wrap: anywhere;
  }
  .tile strong {
    font-size: 1.08em;
  }
  .tile:hover,
  .choice:hover {
    background: var(--surface-2);
  }
  .art {
    position: relative;
    display: flex;
    margin-bottom: 0.65em;
  }
  .art b {
    position: absolute;
    top: -0.45em;
    right: -0.6em;
    min-width: 1.8em;
    border-radius: 1em;
    padding: 0.28em 0.4em;
    background: #bf1466;
    color: white;
    font-size: 0.92em;
    border: 2px solid var(--bg);
  }
  .user {
    margin-top: 1.35em;
    margin-bottom: 0.55em;
    padding-top: 1.4em;
    border-top: 1px solid var(--line-strong);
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
  .check {
    display: flex;
  }
  [role="alert"] {
    color: var(--warn);
  }
  @container tasks (max-width:40em) {
    .grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  @container tasks (max-width:31em) {
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.3em;
    }
    .actions {
      gap: 0.4em;
    }
    .tile {
      padding: 0.85em 0.25em;
    }
    .tile small {
      display: none;
    }
    .head {
      margin-bottom: 0.75em;
    }
    .user {
      margin-top: 0.85em;
      padding-top: 1em;
    }
    .art {
      margin-bottom: 0.35em;
    }
  }
</style>
