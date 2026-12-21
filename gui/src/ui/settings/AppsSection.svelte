<script lang="ts">
  import { app, type SettingsTab } from "../../store.svelte";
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
    type Mode,
  } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import { permissions } from "../../app-permissions.svelte";
  import { appOptions, builtInKey } from "../../app-options.svelte";
  import {
    declared,
    labels,
    permissionTitle,
    identifying,
    subject,
    type Permission,
  } from "../../app-permissions";
  import AppIcon from "../tasks/AppIcon.svelte";
  import Icon from "../tasks/Icon.svelte";
  import GrantDuration from "./GrantDuration.svelte";
  import AppPermissionsSection from "./AppPermissionsSection.svelte";

  let { library }: { library: AppLibrary } = $props();
  const selected = $derived(app.appSettingsTarget);
  const builtin = $derived(appIds.find((id) => builtInKey(id) === selected));
  const record = $derived(library.installed.find((r) => appKey(r.app.id) === selected));
  const hostName = (id: string) => (app.isMe(id) ? "This device" : (app.machineByAnyId(id)?.label ?? id));
  const key = $derived(record && subject(record, app.localId, app.fleetNetworkId));
  const settings = $derived<Partial<Record<BuiltIn, SettingsTab>>>({
    rooms: "chat",
    devices: "devices",
    files: !isMobile() || app.browserWorkspace ? "files" : undefined,
    performance: !isMobile() && !app.browserWorkspace ? "performance" : undefined,
  });
  const tab = $derived(builtin && settings[builtin]);
  const names = Object.keys(labels) as Permission[];
  let problem = $state(""),
    busy = $state(false);
  function show(id: string) {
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

{#if selected}
  <button class="back" onclick={() => show("")}><Icon name="back" size={17} /> Apps</button>
{/if}
{#if selected === "permissions"}
  <AppPermissionsSection />
{:else if record || builtin}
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
  {#if record}
    <h3>Permissions on this device</h3>
    <section>
      {#each names.filter((p) => declared(record!, p)) as permission}
        {@const saved = permissions.preferences.choices.find(
          (c) => c.subject === key && c.permission === permission
        )}
        {@const privateName = identifying(permission)}
        <div class="row">
          <span
            >{permissionTitle(record!, permission)}
            {#if privateName}<small>{record.app.requests[permission as "fleet.name" | "device.name"]}</small>{/if}
            <small
              >{permissions.preferences.mode === "block"
                ? "Blocked by policy"
                : !saved
                  ? "Ask when requested"
                  : saved.expires
                    ? (saved.allowed ? "Allowed until " : "Blocked until ") +
                      new Date(saved.expires).toLocaleString()
                    : saved.allowed
                      ? "Allowed indefinitely"
                      : "Blocked indefinitely"}</small
            >
          </span>
          {#if saved}
            <GrantDuration
              value={saved.duration}
              label={permissionTitle(record!, permission) + " duration"}
              change={(v) => permissions.changeDuration(saved, v)}
            />
            <button class="btn small" onclick={() => permissions.forget(saved)}>Forget</button>
          {:else if permissions.preferences.mode === "ask" && key}
            <button
              class="btn small"
              aria-label={"Block " + permissionTitle(record!, permission)}
              onclick={() =>
                permissions.remember({
                  subject: key!,
                  appId: record!.app.id,
                  name: record!.app.name,
                  permission,
                  allowed: false,
                })}>Block</button
            >
          {/if}
        </div>
      {:else}<p>No additional permissions requested.</p>{/each}
    </section>
    {#if permissions.preferences.choices.some((c) => c.subject === key)}<p>
        A new duration starts today. Choose <strong>Forget</strong> to let the app ask again.
      </p>{/if}
  {/if}
  <h3>On this device</h3>
  <section>
    {#if !record || record.app.overview.recent}{@render toggle("Show in Recent", "recent")}{/if}
    {#if record?.app.overview.attention && record.app.view !== "room"}{@render toggle(
        "Show in Needs attention",
        "attention"
      )}{/if}
    {#if record?.app.view === "checklist"}{@render toggle("Show completed items", "completed")}{/if}
    {#if !isMobile() && !app.browserWorkspace && (!builtin || (windowApp(builtin) && builtin !== "performance"))}
      {@render toggle(
        "Open in the main window when visible",
        "inline",
        record ? record.app.desktop === "main-if-open" : builtin === "sites"
      )}
    {/if}
    {#if tab}
      <button class="row" onclick={() => app.openSettings(tab)}
        ><span>{pages[builtin!]} settings</span><Icon name="next" size={17} /></button
      >
    {/if}
  </section>
  {#if record}
    <h3>Connections</h3>
    <section>
      {#if record.app.view === "room"}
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
        {#if canEmbedWebApp() && offersBrowser(record) && !(app.browserWorkspace && client.server)}
          {@render toggle("Open in external browser", "external", !!client.external)}
        {/if}
        {#if client.alternative && offersBinary(record)}{@render toggle(
            "Prefer the desktop program",
            "native",
            client.kind === "binary"
          )}{/if}
        {#if client.server}<div class="row">
            <span
              >Service<small
                >{record.binding
                  ? hostName(record.binding.host) + " · Port " + record.binding.site.slice(4)
                  : "Choose a server in Manage apps"}</small
              ></span
            >
          </div>{/if}
        {#if record.folder}<div class="row">
            <span>Shared folder<small>{hostName(record.folder.host)} · {record.folder.id}</small></span>
          </div>{/if}
        {#if client.routes}<div class="row">
            <span>Chat links<small>{client.routes.join(", ")}</small></span>
          </div>{/if}
      {:else if record.app.view === "service"}
        <div class="row">
          <span
            >Service<small
              >{record.binding
                ? hostName(record.binding.host) + " · Port " + record.binding.site.slice(4)
                : "Choose a server in Manage apps"}</small
            ></span
          >
        </div>
      {:else}
        <div class="row"><span>{app.fleetNetworkId ? "One private fleet mesh" : "Local checklist"}</span></div>
      {/if}
    </section>
    {#if record.instance && !app.browserWorkspace}
      {#if (record.binding && !app.isMe(record.binding.host) && (record.app.client?.server || record.app.setup)) || record.attachments?.services.some((s) => !app.isMe(s.host))}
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
      {#if !isMobile() && record.attachments?.drives.some((d) => !app.isMe(d.host))}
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
    {/if}
    <p>
      {visibilityLabel(record.app)} · {record.app.visibility === "public"
        ? "Anyone can share this app."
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
  {/if}
  {#if problem || permissions.error || appOptions.error}<p role="alert">
      {problem || permissions.error || appOptions.error}
    </p>{/if}
{:else}
  <h2>Apps</h2>
  <section>
    <button class="row" onclick={() => show("permissions")}
      ><Icon name="settings" /><span
        >App permissions<small>Choose when apps ask and how long access lasts</small></span
      ><Icon name="next" size={17} /></button
    >
  </section>
  <h3>User apps</h3>
  <section>
    {#each library.installed as entryRecord}
      {@render entry(
        appKey(entryRecord.app.id),
        entryRecord.app.name,
        appIcon(entryRecord.app),
        [visibilityLabel(entryRecord.app), entryRecord.app.description].filter(Boolean).join(" · ")
      )}
    {:else}
      <div class="row">
        <small
          >{library.error ||
            (library.ready ? "Choose Install on Home to add a user app." : "Loading apps…")}</small
        >
      </div>
    {/each}
  </section>
  <h3>Built-in apps</h3>
  <section>
    {#each appIds as id}{@render entry(builtInKey(id), pages[id], id)}{/each}
  </section>
{/if}

<style>
  details {
    padding: 0.6em 0.8em;
    overflow-wrap: anywhere;
    font-size: 0.95em;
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
  .row,
  .back {
    display: flex;
    align-items: center;
    gap: 0.8em;
  }
  .identity {
    margin: 1.4em 0;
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
  button.row,
  .back {
    border: 0;
    background: none;
    color: var(--ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .back {
    color: var(--accent-ink);
    padding: 0.4em 0;
    gap: 0.3em;
  }
  button.row:hover {
    background: var(--surface-2);
  }
  .row input {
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
  .row input:checked {
    background: var(--accent);
  }
  .row input::before {
    content: "";
    display: block;
    background: white;
    border-radius: 50%;
    height: 100%;
    aspect-ratio: 1;
  }
  .row input:checked::before {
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
