<script lang="ts">
  import { app, type SettingsTab } from "../../store.svelte";
  import { autoHideMouse, saveAutoHideMouse } from "../../auto-hide-mouse";
  import { memberKey } from "../../app-layout";
  import type { Item } from "../tasks/catalog";
  import FilesSection from "./FilesSection.svelte";
  import AppConnections from "./AppConnections.svelte";
  import AppPermissions from "./AppPermissions.svelte";
  import AppData from "./AppData.svelte";
  import { sharedFolders } from "../../app-folders";
  import { isMobile } from "../../tauri";
  import { appIds, windowApp, pages, type BuiltIn } from "../../task-navigation";
  import { canEmbedWebApp, mapKey } from "../../user-app-launch";
  import {
    appIcon,
    visibilityLabel,
    clientTitle,
    offersBrowser,
    offersBinary,
    appKey,
    appAccess,
    modeNames,
    usesServer,
    setupNeedsRefs,
    type Binding,
    type Installation,
    type FolderRef,
    type Mode,
  } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import { appOptions, builtInKey, controlScope } from "../../app-options.svelte";
  import AppIcon from "../tasks/AppIcon.svelte";
  import Icon from "../tasks/Icon.svelte";
  import Security from "../Security.svelte";
  import AgentsWorkspace from "../AgentsWorkspace.svelte";
  import ChatSection from "./ChatSection.svelte";
  import PerformanceSection from "./PerformanceSection.svelte";

  let { library, resources, builtin, record }: {
    library: AppLibrary;
    resources: Item[];
    builtin: BuiltIn | undefined;
    record: Installation | undefined;
  } = $props();
  const sections = $derived.by(() => {
    const groups = library.groups;
    const placed = new Set([...library.shortcuts, ...library.hidden, ...groups.flatMap((group) => group.members)]);
    const home = appIds.filter((id) => !placed.has(id));
    const other = library.installed.map(memberKey).filter((id) => !placed.has(id));
    return [
      { name: "Quick launch", members: library.shortcuts.filter(Boolean) },
      { name: "Home", members: home },
      ...groups,
      { name: "User apps", members: other },
      { name: "App Library only", members: [...library.hidden] },
    ].filter((group) => group.members.length);
  });
  const installed = $derived(new Map(library.installed.map((item) => [memberKey(item), item])));
  const selected = $derived(app.appSettingsTarget);
  const hostName = (id: string) => (app.isMe(id) ? "This device" : (app.machineByAnyId(id)?.label ?? id));
  const folders = $derived(record && sharedFolders());
  const serviceLabel = (ref?: Binding) =>
    ref ? hostName(ref.host) + " · Port " + ref.site.slice(4) : "Choose a service";
  const folderLabel = (ref?: FolderRef) =>
    ref
      ? (folders?.find((f) => f.ref.host === ref.host && f.ref.id === ref.id)?.label ??
        hostName(ref.host) + " · " + ref.id)
      : "Choose a folder";
  const settings = $derived<Partial<Record<BuiltIn, SettingsTab>>>({
    devices: "devices",
  });
  const tab = $derived(builtin && settings[builtin]);
  const inlineLaunch = $derived(
    !isMobile() && !app.browserWorkspace && (!builtin || (windowApp(builtin) && builtin !== "performance"))
  );
  const external = $derived(
    record?.app.client &&
      canEmbedWebApp() &&
      offersBrowser(record) &&
      !(app.browserWorkspace && record.app.client.server)
  );
  const native = $derived(record?.app.client?.alternative && offersBinary(record));
  const direct = $derived(record && offersBinary(record) && !app.browserWorkspace && (record.app.setup?.launch ?? "client") === "client");
  const mapServices = $derived(
    record?.instance &&
      !app.browserWorkspace &&
      ((record.binding && !app.isMe(record.binding.host) && (record.app.client?.server || record.app.setup)) ||
        record.attachments?.services.some((s) => !app.isMe(s.host)))
  );
  const mapDrives = $derived(
    record?.instance &&
      !app.browserWorkspace &&
      !isMobile() &&
      record.attachments?.drives.some((d) => !app.isMe(d.host))
  );
  function changeAutoHideMouse(input: HTMLInputElement) {
    void saveAutoHideMouse(input.checked).catch(() => {
      input.checked = $autoHideMouse === true;
      app.toast("warn", "Couldn’t save Auto-Hide Mouse");
    });
  }
  let problem = $state(""),
    busy = $state(false);
  const progress = $derived(record?.app.page && library.progress(record, app.fleetNetworkId, app.localId));
  const controlKey = $derived(record?.app.page && controlScope(record, app.localId, app.fleetNetworkId));
  const movedControls = $derived((["left", "right"] as const).filter(side =>
    controlKey && appOptions.offset(controlKey, side) !== undefined));
  let revision = $state(0);
  const sync = $derived.by(() => {
    void revision;
    return progress?.status();
  });
  $effect(() => {
    const refresh = () => revision++;
    window.addEventListener("ams-page-sync", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("ams-page-sync", refresh);
      window.removeEventListener("storage", refresh);
    };
  });
  async function syncProgress(on: boolean) {
    if (busy || !progress) return;
    busy = true;
    problem = "";
    try { await progress.configure(on); }
    catch (e) { problem = String(e); }
    finally { busy = false; revision++; }
  }
  let editing = $state(false),
    confirming = $state(false);
  async function removeApp() {
    if (busy || !record || !confirming) return;
    const id = selected;
    busy = true;
    problem = "";
    try {
      await library.remove(record.app.id);
      if (selected === id) show("");
    } catch (err) {
      problem = String(err);
    } finally {
      busy = false;
    }
  }
  function show(id: string) {
    editing = confirming = false;
    problem = "";
    app.appSettingsTarget = id;
  }
  async function changeMode(mode: Mode) {
    if (!record || busy || !record.app.network.supported.includes(mode)) return;
    problem = "";
    busy = true;
    try {
      await library.save({ ...record, mode });
    } catch (err) {
      problem = String(err);
    } finally {
      busy = false;
    }
  }
</script>

{#snippet entry(id: string, name: string, icon: string, note = "")}
  <button class="row" onclick={() => show(id)}>
    <AppIcon id={icon} size={36} />
    <span
      >{name}{#if note}<small>{note}</small>{/if}</span
    >
    <Icon name="next" size={17} />
  </button>
{/snippet}
{#snippet toggle(
  label: string,
  field: "recent" | "attention" | "inline" | "completed" | "native" | "external",
  fallback = true
)}
  <label class="row"
    ><span>{label}</span>
    <input
      type="checkbox"
      role="switch"
      checked={appOptions.get(selected, field, fallback)}
      onchange={(event) => appOptions.set(selected, field, event.currentTarget.checked)}
    />
  </label>
{/snippet}

{#if record || builtin}
  <div class="identity">
    <AppIcon id={record ? appIcon(record.app) : builtin!} size={54} />
    <div>
      <h2>{record?.app.name ?? pages[builtin!]}</h2>
      <small
        >{record
          ? visibilityLabel(record.app) + " · Version " + record.app.version
          : "Built into AllMyStuff"}</small
      >
    </div>
  </div>
  {#if !record || record.app.overview.recent || (record.app.overview.attention && record.app.view !== "room") || record.app.view === "checklist" || tab || movedControls.length}
    <h3>On this device</h3>
    <section>
      {#if !record || record.app.overview.recent}{@render toggle("Show in Recent", "recent")}{/if}
      {#if record?.app.overview.attention && record.app.view !== "room"}{@render toggle(
          "Show in Needs attention",
          "attention"
        )}{/if}
      {#if record?.app.view === "checklist"}{@render toggle("Show completed items", "completed")}{/if}
      {#each movedControls as side (side)}
        {@const group = side === "left" ? "Back and Refresh" : "Multiplayer and chat"}
        <div class="row">
          <span>{group}<small>Use the app’s suggested position again.</small></span>
          <button class="btn small" aria-label={"Reset position of " + group}
            onclick={() => appOptions.setOffset(controlKey!, side)}>Reset</button>
        </div>
      {/each}
      {#if tab}
        <button class="row" onclick={() => app.openSettings(tab)}
          ><span>{pages[builtin!]} settings</span><Icon name="next" size={17} /></button
        >
      {/if}
    </section>
  {/if}
  {#if builtin === "remote" && !isMobile()}
    <h3>Fullscreen controls</h3>
    <section>
      <label class="row">
        <span
          >Auto-Hide Mouse<small
            >Click a fullscreen remote display to capture the mouse and hide the local pointer.</small
          ></span
        >
        <input
          type="checkbox"
          role="switch"
          aria-label="Auto-Hide Mouse"
          checked={$autoHideMouse === true}
          disabled={$autoHideMouse === null}
          onchange={(event) => changeAutoHideMouse(event.currentTarget)}
        />
      </label>
    </section>
  {/if}
  {#if inlineLaunch || external || native || direct || mapServices || mapDrives}
    <h3>When opening</h3>
    <section>
      {#if inlineLaunch}
        {@render toggle(
          "Open in the main window when visible",
          "inline",
          record ? record.app.desktop === "main-if-open" : false
        )}
      {/if}
      {#if external && record?.app.client}
        {@render toggle("Open in external browser", "external", !!record.app.client.external)}
      {/if}
      {#if native && record?.app.client}
        {@render toggle("Prefer the desktop program", "native", record.app.client.kind === "binary")}
      {/if}
      {#if record && direct}
        <label class="row"><span>Launch directly from Home<small>Open the chosen program when its connections are ready.</small></span>
          <input type="checkbox" role="switch" checked={appOptions.get(mapKey(record),"launch",false)}
            onchange={e=>appOptions.set(mapKey(record),"launch",e.currentTarget.checked)} />
        </label>
      {/if}
      {#if mapServices && record}
        <label class="row"
          ><span
            >{record.attachments?.services.length
              ? "Map services when opening"
              : "Map service when opening"}<small
              >Other programs can use mapped ports. Disconnect in Services.</small
            ></span
          >
          <input
            type="checkbox"
            role="switch"
            checked={appOptions.get(mapKey(record), "map", false)}
            onchange={(e) => appOptions.set(mapKey(record), "map", e.currentTarget.checked)}
          /></label
        >
      {/if}
      {#if mapDrives && record}
        <label class="row"
          ><span>Map drives when opening<small>Disconnect in Files &amp; drives.</small></span>
          <input
            type="checkbox"
            role="switch"
            checked={appOptions.get(mapKey(record), "mount", false)}
            onchange={(e) => appOptions.set(mapKey(record), "mount", e.currentTarget.checked)}
          /></label
        >
      {/if}
    </section>
  {/if}
  {#if builtin === "files" && (!isMobile() || app.browserWorkspace)}
    <FilesSection />
  {:else if builtin === "rooms"}
    <ChatSection />
  {:else if builtin === "security"}
    <Security {library} settings />
  {:else if builtin === "agents"}
    <AgentsWorkspace settings />
  {:else if builtin === "performance" && !isMobile() && !app.browserWorkspace}
    <PerformanceSection />
  {/if}
  {#if record}
    {#if record.app.page}
      <h3>App permissions</h3>
      <section>
        {#key record}<AppPermissions {library} {record}/>{/key}
      </section>
    {/if}
    <h3>{record.app.page ? "Saved progress" : "Connections"}</h3>
    <section>
      {#if record.app.page && sync}
        <label class="row">
          <span>Sync progress with my fleet
            <small>{!sync.available ? "Join a fleet to continue on other devices."
              : sync.enabled && sync.conflict ? "Open the app to choose which save to keep."
              : sync.enabled && sync.pending ? "Saved here. Sync pending."
              : sync.enabled ? "Resume on your other devices. Turning this off leaves existing copies in your fleet."
                : "Continue on another device. Files and databases have a separate switch."}</small>
          </span>
          <input type="checkbox" role="switch" aria-label="Sync progress with my fleet"
            checked={sync.enabled} disabled={busy || !sync.available}
            onchange={e=>syncProgress(e.currentTarget.checked)} />
        </label>
        {#key record}<AppData {library} {record}/>{/key}
      {:else if record.app.view === "room"}
        <label class="row"
          ><span>New rooms across the fleet</span>
          <select
            disabled={busy || record.app.network.supported.length === 1}
            value={record.mode}
            onchange={(e) => changeMode(e.currentTarget.value as Mode)}
          >
            {#each record.app.network.supported as mode}<option value={mode}>{modeNames[mode]}</option>{/each}
          </select>
        </label>
        <div class="row">
          <span
            >Public coordinator<small
              >{record.app.signal ?? "MyOwnMesh · Temporary room"} {record.app.stun ?? ""}</small
            ></span
          >
        </div>
      {:else if record.app.client}
        {@const client = record.app.client}
        <div class="row">
          <span
            >{clientTitle(client)}<small>{client.url ?? client.program ?? "Web interface"}</small>
            {#if client.liveService}<small>Live service connection required</small>{/if}
            {#if client.desktopOnly}<small>Computer required</small>{/if}
            {#if client.hardware}<small>Required hardware · {client.hardware}</small>{/if}
          </span>
        </div>
        {#if client.routes}<div class="row">
            <span>Chat links<small>{client.routes.join(", ")}</small></span>
          </div>{/if}
      {:else if record.app.view === "checklist"}
        <div class="row"><span>{app.fleetNetworkId ? "Synced across this fleet" : "Local checklist"}</span></div>
      {/if}
      {#if editing}
        <AppConnections {library} {record} {resources} close={() => (editing = false)} />
      {:else}
        {#if usesServer(record.app)}
          <div class="row"><span>Primary service<small>{serviceLabel(record.binding)}</small></span></div>
        {/if}
        {#each record.app.setup?.services ?? [] as slot, i}
          <div class="row">
            <span>{slot.name}<small>{serviceLabel(record.attachments?.services[i])}</small></span>
          </div>
        {/each}
        {#each record.app.setup?.drives ?? [] as slot, i}
          <div class="row">
            <span>{slot.name}<small>{folderLabel(record.attachments?.drives[i])}</small></span>
          </div>
        {/each}
        {#if record.folder}
          <div class="row"><span>Shared folder<small>{folderLabel(record.folder)}</small></span></div>
        {/if}
        {#if (record.source === "own" || record.source === "copy") && (record.app.client || usesServer(record.app) || setupNeedsRefs(record.app))}
          <button
            class="row"
            disabled={busy}
            onclick={() => {
              confirming = false;
              editing = true;
            }}
          >
            <span>Edit connections</span><Icon name="edit" size={17} />
          </button>
        {/if}
      {/if}
    </section>
    <h3>Sharing and removal</h3>
    <section class="sharing">
      <p>
        {visibilityLabel(record.app)} · {record.app.visibility === "public"
          ? "Anyone can share this app."
          : record.app.visibility==="requestable" && record.source==="own"
            ? "Your fleet approves each request in App Library."
          : record.source === "own"
            ? "Only your fleet can share it."
            : "Only the creator can share it."}
      </p>
      <details>
        <summary>App details & privacy</summary>
        <p>{record.app.id} · v{record.app.version}</p>
        {#if record.binding}<p>{record.binding.host} · {record.binding.site}</p>{/if}
        <ul>
          {#each appAccess(record) as action}<li>{action}</li>{/each}
        </ul>
      </details>
      {#if !editing}
        <div class="remove">
          {#if confirming}
            <p>
              Remove {record.app.name} from every device in this fleet? Saved content and service grants will stay
              in place. Revoke access separately in Sharing.
            </p>
            <button class="btn" disabled={busy} onclick={() => (confirming = false)}>Cancel</button>
            <button class="btn danger" disabled={busy} onclick={removeApp}>Confirm removal</button>
          {:else}
            <button class="btn danger" disabled={busy} onclick={() => (confirming = true)}
              >Remove from fleet</button
            >
          {/if}
        </div>
      {/if}
    </section>
  {/if}
  {#if problem || appOptions.error}<p role="alert">
      {problem || appOptions.error}
    </p>{/if}
{:else}
  {#each sections as group}
    <h3>{group.name}</h3>
    <section aria-label={group.name}>
      {#each group.members as key}
        {@const id = appIds.find((id) => id === key)}
        {@const item = installed.get(key)}
        {#if id}
          {@render entry(builtInKey(id), pages[id], id)}
        {:else if item}
          {@render entry(
            appKey(item.app.id),
            item.app.name,
            appIcon(item.app),
            [visibilityLabel(item.app), item.app.description].filter(Boolean).join(" · ")
          )}
        {/if}
      {/each}
    </section>
  {/each}
  {#if library.error || !library.ready}<p>{library.error || "Loading apps…"}</p>{/if}
{/if}

<style>
  details {
    padding: 0.6em 0.8em;
    overflow-wrap: anywhere;
    font-size: 0.95em;
  }
  .sharing {
    padding: 0.55em 1em;
  }
  .sharing p {
    margin-inline: 0;
  }
  .sharing details {
    padding-inline: 0;
  }
  .remove .danger {
    color: var(--danger);
    border-color: var(--danger);
  }
  .remove {
    display: flex;
    gap: 0.6em;
    flex-wrap: wrap;
    margin: 1em 0;
  }
  .remove p {
    flex-basis: 100%;
    margin: 0;
  }
  summary {
    cursor: pointer;
    color: var(--accent-ink);
  }
  ul {
    padding-left: 1.2em;
    color: var(--ink-soft);
    line-height: 1.5;
  }
  section {
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 1em;
    overflow: hidden;
  }
  h2 {
    margin: 0 0 0.75em;
    letter-spacing: -0.035em;
  }
  h3 {
    color: var(--ink-soft);
    font-size: 0.9em;
    margin: 1.55em 0.8em 0.55em;
  }
  .identity,
  .row {
    display: flex;
    align-items: center;
    gap: 0.8em;
  }
  .identity {
    margin: 0 0 1.4em;
  }
  .identity h2 {
    margin: 0;
  }
  .identity div,
  span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .row {
    width: 100%;
    min-height: 3.45em;
    padding: 0.75em 1em;
    flex-wrap: wrap;
  }
  .row + .row {
    border-top: 1px solid var(--line);
  }
  .row span {
    flex: 1 1 9em;
  }
  button.row {
    border: 0;
    background: none;
    color: var(--ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  button.row:hover {
    background: var(--surface-2);
  }
  .row input, section :global(input.agent-switch) {
    appearance: none;
    cursor: pointer;
    width: 2.8em;
    height: 1.65em;
    border: 0;
    border-radius: 1em;
    background: var(--ink-soft);
    padding: 0.18em;
    font: inherit;
  }
  .row input:checked, section :global(input.agent-switch:checked) {
    background: var(--accent);
  }
  .row input::before, section :global(input.agent-switch)::before {
    content: "";
    display: block;
    background: white;
    border-radius: 50%;
    height: 100%;
    aspect-ratio: 1;
  }
  .row input:checked::before, section :global(input.agent-switch:checked)::before {
    margin-left: auto;
  }
  small,
  p {
    display: block;
    color: var(--ink-soft);
    line-height: 1.45;
  }
  p {
    margin: 0.6em 0.8em;
    font-size: 0.88em;
  }
  select {
    background: var(--surface);
    border: 1px solid var(--line-strong);
    color: var(--ink);
    padding: 0.45em;
    font: inherit;
    border-radius: 0.5em;
  }
</style>
