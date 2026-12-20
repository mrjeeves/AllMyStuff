<script lang="ts">
  import { untrack } from "svelte";
  import { app } from "../../store.svelte";
  import { isTauri } from "../../tauri";
  import { newVenueId, PUBLIC_VENUE_ID, type Venue } from "../../venues";
  import Icon from "./Icon.svelte";
  import { connectionType } from "../../fleet-hubs";
  import { fleetLabel } from "../../claim-destinations";
  import FleetDiagram from "../FleetDiagram.svelte";
  import ClaimDiscovery from "./ClaimDiscovery.svelte";
  import ManagerMeshes from "../settings/ManagerMeshes.svelte";
  import MeshSettings from "../settings/MeshSettings.svelte";
  import VenueSettings from "../settings/VenueSettings.svelte";

  type Kind = "venue" | "mesh";
  type Editor = { id: string; remove: boolean };
  let managing = $state({ venue: false, mesh: false });
  let editors = $state<Record<Kind, Editor | null>>({ venue: null, mesh: null });
  let busy = $state(false);
  let newVenue = $state<Venue | null>(null);
  let joinId = $state("");
  let joinVenue = $state(PUBLIC_VENUE_ID);
  let importInput = $state<HTMLInputElement>();
  // Until the roster arrives, a fleet mesh could look like an ordinary mesh.
  const ready = $derived(app.browserWorkspace ? !!app.identity : !isTauri() || (app.backendConnected && !!app.ownedFleet));

  const canShowClaim = $derived(!!(app.canAddToFleet && !app.publicOffer && (app.browserWorkspace
      ? app.browserFleet && !app.browserFleetStatus.offering && !app.browserFleetStatus.joining
      : app.backendConnected && app.ownedFleet)));

  // A restored task can mount before the desktop node connects.
  $effect(() => {
    if (isTauri() && !app.backendConnected) return;
    untrack(() => {
      void app.refreshNetworkLists();
      void app.loadNetworkConfigs();
      void app.loadOwnedFleet();
    });
  });

  function manage(kind: Kind) {
    managing[kind] = !managing[kind];
    editors[kind] = null;
  }

  function edit(kind: Kind, id: string, remove: boolean) {
    const current = editors[kind];
    editors[kind] = current?.id === id && current.remove === remove ? null : { id, remove };
  }

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    try { await action(); }
    finally { busy = false; }
  }

  async function join() {
    if (!ready) return;
    if (await app.joinNetwork(joinId, [joinVenue])) {
      joinId = "";
      joinVenue = PUBLIC_VENUE_ID;
      app.toast("info", "Mesh joined");
    }
  }

  function importFile() {
    if (!importInput) return;
    const file = importInput.files?.[0];
    importInput.value = "";
    if (file) void run(async () => {
      try { await app.importNetworkSettings(await file.text()); }
      catch (err) { app.toast("warn", "Couldn't read that file. " + String(err)); }
    });
  }
</script>

{#snippet manageButton(kind: Kind)}
  <button class="btn small" aria-pressed={managing[kind]} disabled={busy}
    onclick={() => manage(kind)}>{managing[kind] ? "Done" : kind === "venue" ? "Edit venues" : "Edit meshes"}</button>
{/snippet}

{#snippet controls(kind: Kind, id: string, name: string, enabled: boolean, change: () => Promise<void>,
  protection: "local" | "fleet" | "builtin" | null)}
  <div class="controls">
    {#if !managing[kind] && protection !== "fleet"}
      <button class="toggle" role="switch" aria-checked={enabled} aria-label={name + " " + kind}
        disabled={busy || !ready} onclick={() => run(change)}>
        <span class:on={enabled}>{enabled ? "On" : "Off"}</span><i></i>
      </button>
    {:else}
      <span class:on={enabled}>{protection === "fleet" && enabled ? "Joined" : enabled ? "On" : "Off"}</span>
      {#if managing[kind]}
        {#if !protection}
          <button class="icon trash" title={"Remove " + name} aria-label={"Remove " + name + " " + kind}
            disabled={busy || !ready} onclick={() => edit(kind, id, true)}>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>
          </button>
        {/if}
        {#if protection !== "local"}
          {@const title = protection === "fleet" ? "Open Fleet settings" : name + " " + kind + " settings"}
          <button class="icon" {title} aria-label={title} disabled={busy || !ready}
            aria-expanded={protection === "fleet" ? undefined : editors[kind]?.id === id && !editors[kind]?.remove}
            onclick={() => protection === "fleet" ? app.openSettings("fleet") : edit(kind, id, false)}>
            <Icon name="settings" size={16}/>
          </button>
        {/if}
      {/if}
    {/if}
  </div>
{/snippet}

{#snippet confirm(kind: Kind, name: string, message: string, remove: () => Promise<void>)}
  <div class="confirm">
    <strong>Remove {name}?</strong>
    <p>{message}</p>
    <button class="btn small" disabled={busy} onclick={() => editors[kind] = null}>Cancel</button>
    <button class="btn small danger" disabled={busy || !ready} onclick={() => run(async () => {
      await remove();
      editors[kind] = null;
    })}>Remove {kind}</button>
  </div>
{/snippet}

<div class="columns">
  <section class="join" class:wide={!canShowClaim} aria-label="Join a mesh">
    <header>
      <h2><Icon name="mesh" size={21}/>Join a mesh</h2>
      <button class="btn small" disabled={busy || !ready} onclick={() => importInput?.click()}>Import from file</button>
      <input bind:this={importInput} type="file" accept=".json,application/json" hidden onchange={importFile} />
    </header>
    <form onsubmit={event => { event.preventDefault(); void run(join); }}>
      <label>Mesh name or invite
        <input placeholder="Enter a name or paste an invite" bind:value={joinId} disabled={busy}
          autocomplete="off" spellcheck={false} autocapitalize="none" />
      </label>
      <label>Venue
        <select aria-label="Venue for new mesh" bind:value={joinVenue} disabled={busy}>
          {#each app.venues as venue (venue.id)}<option value={venue.id}>{venue.label}</option>{/each}
        </select>
      </label>
      <button class="btn primary" disabled={busy || !ready}>Join mesh</button>
    </form>
    <p>Invites include the venue. Leave the name blank to create a mesh with a generated name.</p>
  </section>

  {#if canShowClaim}
    <section class="claim" aria-label="Device claiming">
      <h2><Icon name="claim" size={20}/>Device claiming</h2>
      <ClaimDiscovery review={id => app.openClaim(id)} refreshMeshes={false} />
    </section>
  {/if}

  <section aria-label="Meshes">
    <header>
      <h2><Icon name="mesh" size={20}/>Meshes <span>{app.meshRows.length}</span></h2>
      {@render manageButton("mesh")}
    </header>
    <p>Devices on the same mesh can find each other at a shared venue.</p>
    {#each app.meshRows as mesh (mesh.key)}
      {@const detail = mesh.local ? "Local discovery and claiming" : mesh.fleet ? "Private fleet mesh" :
        app.venuesForNetwork(mesh.key).map(v => v.label).join(", ") || "Custom servers"}
      <article class:muted={!mesh.on}>
        <div class="row">
          <span class="symbol" class:fleet={mesh.fleet}><Icon name={mesh.local ? "device" : mesh.fleet ? "sharing" : "mesh"}/></span>
          <div class="title"><strong>{mesh.label}</strong><p title={detail}>{detail}</p></div>
          {@render controls("mesh", mesh.configId, mesh.label, mesh.on, () => app.toggleNetworkEnabled(mesh.configId, !mesh.on),
            mesh.local ? "local" : mesh.fleet ? "fleet" : null)}
        </div>
        {#if ready && !mesh.local && !mesh.fleet && editors.mesh?.id === mesh.configId}
          <div class="panel">
            {#if editors.mesh.remove}
              {@render confirm("mesh", mesh.label, "This device will forget the mesh. You’ll need its name or invite to rejoin.", () => app.leaveNetwork(mesh.configId))}
            {:else}
              {#key mesh.on}<MeshSettings {mesh} />{/key}
            {/if}
          </div>
        {/if}
      </article>
    {:else}
      <p>No meshes configured on this device.</p>
    {/each}
  </section>

  <section class="fleet-overview" aria-label="Fleet">
    <header>
      <h2><Icon name="sharing" size={20}/>Fleet</h2>
      <button class="btn small" onclick={() => app.openSettings("fleet")}><Icon name="settings" size={16}/>Fleet settings</button>
    </header>
    {#if app.ownedFleet?.in_fleet}
      {@const type = connectionType(app.ownedFleet.topology)}
      <div class="identity" style:--tone={type.color}>
        <div class="diagram"><FleetDiagram mode={type.id} /></div>
        <div>
          <p>{fleetLabel(app.fleetName)}</p>
          <strong>{type.label}</strong>
          <p class="online">{app.onlineFleetIds.length} of {app.ownedFleet.members.length} online</p>
        </div>
      </div>
    {:else}
      <p>{ready ? "Claim another device to start your fleet or join an existing fleet in settings." : "Waiting for fleet information…"}</p>
    {/if}
  </section>

  <section aria-label="Venues" class="venues">
    <header>
      <h2><Icon name="sites" size={20}/>Venues <span>{app.venues.length}</span></h2>
      <button class="btn small" aria-expanded={!!newVenue} onclick={() => {
        newVenue = newVenue ? null : { id:newVenueId(), label:"", signaling:[""], stun:[], turn:[] };
      }}>{newVenue ? "Cancel" : "+ Add venue"}</button>
      {@render manageButton("venue")}
    </header>
    <p>Venues are virtual places where devices meet and signal to each other.</p>
    {#if newVenue}
      <div class="panel"><VenueSettings venue={newVenue} creating onClose={() => newVenue = null} /></div>
    {/if}
    {#each app.venues as venue (venue.id)}
      {@const builtin = !!venue.builtin || venue.id === PUBLIC_VENUE_ID}
      {@const enabled = app.isVenueActive(venue.id)}
      {@const names = app.meshRows.filter(m => !m.local && app.venuesForNetwork(m.key).some(v => v.id === venue.id)).map(m => m.label).join(", ")}
      <article class:muted={!enabled}>
        <div class="row">
          <span class="symbol"><Icon name="sites"/></span>
          <div class="title"><strong>{venue.label}</strong><p title={names}>{names || "No meshes assigned"}</p></div>
          {@render controls("venue", venue.id, venue.label, enabled, () => app.toggleVenue(venue.id, !enabled), builtin ? "builtin" : null)}
        </div>
        {#if editors.venue?.id === venue.id}
          <div class="panel">
            {#if editors.venue.remove && !builtin}
              {@render confirm("venue", venue.label, "Meshes using only this venue will reconnect through Public (MyOwnMesh).", async () => {
                await app.deleteVenue(venue.id);
                if (joinVenue === venue.id) joinVenue = PUBLIC_VENUE_ID;
              })}
            {:else}
              <VenueSettings {venue} onClose={() => editors.venue = null} />
            {/if}
          </div>
        {/if}
      </article>
    {/each}
  </section>

  {#if !app.browserWorkspace && app.backendConnected && (app.myFleetRole==="owner" || app.myFleetRole==="manager")}
    {#key app.localId + ":" + app.ownedFleet?.key}<ManagerMeshes/>{/key}
  {/if}
</div>

<style>
  .claim { display:grid; grid-template-columns:minmax(0,1fr); gap:.35em; align-content:start; }
  .identity { display:flex; align-items:center; gap:1em; margin-top:.85em; padding:1em;
    background:radial-gradient(ellipse at left,color-mix(in srgb,var(--tone) 11%,transparent),transparent 80%),var(--bg);
    border:1px solid color-mix(in srgb,var(--tone) 25%,var(--line)); border-radius:.85em; overflow-wrap:anywhere; }
  .diagram { flex:none; width:min(38%,9em); aspect-ratio:100/92; }
  .identity strong { display:block; font-size:1.5em; color:var(--tone); margin:.15em 0; }
  .online { color:var(--ink); font-variant-numeric:tabular-nums; }
  .wide { grid-column:1/-1; }
  .join, .fleet-overview { align-self:stretch; }
  .fleet-overview { display:flex; flex-direction:column; }
  .identity { flex:1; }
  .columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1.1em; align-items:start; }
  section { --color:var(--accent-ink); padding:1.2em; background:var(--surface); min-width:0;
    border:1px solid var(--line-strong); border-radius:1.1em; }
  .venues { --color:var(--c-venue-ink); }
  .join { container-type:inline-size;
    background:radial-gradient(ellipse 55% 220% at 4% 0%,var(--accent-soft),transparent),
      linear-gradient(110deg,var(--surface),var(--surface-2)); }
  header,h2,.row,.controls,.toggle { display:flex; align-items:center; gap:.65em; }
  header { flex-wrap:wrap; gap:.5em; }
  header button[aria-pressed=true] { border-color:var(--accent); color:var(--accent-ink); }
  h2 { flex:1; gap:.5em; white-space:nowrap; }
  h2 :global(svg) { color:var(--color); }
  h2 span { color:var(--ink-soft); font-weight:500; font-size:.77em; }
  p { margin:0; font-size:.92em; line-height:1.45; color:var(--ink-soft); }
  section>p { margin:.55em 0 1.15em; }
  form { display:grid; grid-template-columns:minmax(0,1.55fr) minmax(0,1fr) auto; align-items:end; gap:1em; margin:1em 0 .64em; }
  label { display:grid; min-width:0; gap:.45em; font-weight:600; }
  input:not([type=file]),select,form button { height:2.9em; font:inherit; }
  input:not([type=file]),select { width:100%; min-width:0; font-weight:400; padding:0 .85em; border:1px solid var(--line-strong);
    color:var(--ink); background:var(--bg); border-radius:.65em; }
  input:focus,select:focus { outline:1px solid var(--accent-ink); }
  form button { padding:0 1.7em; justify-content:center; font-weight:700; }
  .join>p { margin:0; }
  article { border:1px solid var(--line); border-radius:.8em; background:var(--bg); }
  article+article,.panel+article { margin-top:.55em; }
  .row { padding:.76em .85em; gap:.85em; }
  .symbol { display:grid; place-items:center; color:var(--color); padding:.55em; border-radius:.68em;
    background:color-mix(in srgb,currentColor 11%,transparent); }
  .symbol.fleet { color:var(--ok); }
  .muted .symbol { color:var(--ink-soft); }
  .title { flex:1; min-width:0; }
  .title strong,.title p { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .title p { font-size:.86em; margin-top:.18em; }
  .controls { font-size:.9em; color:var(--ink-soft); }
  .toggle { color:inherit; border:none; background:none; padding:.5em 0 .5em .5em; font:inherit; }
  .on { color:var(--ok); }
  .toggle i { width:1.95rem; height:1.08rem; background:var(--surface-2); border-radius:var(--r-pill); border:1px solid var(--line-strong); display:flex; align-items:center; padding:2px; }
  .toggle i::before { content:""; width:.68rem; height:.68rem; background:var(--ink-soft); border-radius:50%; }
  .toggle[aria-checked=true] i { border-color:var(--ok); background:var(--ok-soft); justify-content:flex-end; }
  .toggle[aria-checked=true] i::before { background:var(--ok); }
  .toggle:hover i { box-shadow:0 0 0 2px var(--line-strong); }
  .icon { display:grid; place-items:center; width:1.85rem; height:1.85rem; padding:0; color:var(--ink-soft); border:1px solid var(--line-strong); background:var(--surface); border-radius:var(--r-sm); }
  .icon:hover,.icon[aria-expanded=true] { color:var(--accent-ink); border-color:currentColor; background:var(--accent-soft); }
  .trash:hover { color:var(--danger); background:var(--danger-soft); }
  svg { width:1rem; height:1rem; stroke:currentColor; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; fill:none; }
  .panel { background:var(--surface-2); border:1px solid var(--line); padding:1em; border-radius:.8em; overflow-wrap:anywhere; }
  article .panel { border-width:1px 0 0; border-radius:0 0 .8em .8em; }
  .confirm p { margin:.55em 0; }
  @container tasks (max-width:57em) {
    .columns { grid-template-columns:minmax(0,1fr); }
  }
  @container (max-width:43em) {
    form { grid-template-columns:minmax(0,1fr) auto; }
    label:first-child { grid-column:1/-1; }
  }
  @container (max-width:24em) {
    form { grid-template-columns:minmax(0,1fr); gap:.75em; }
  }
  @container tasks (max-width:30em) {
    section,.join { padding:.9em; }
    .venues h2 { flex-basis:100%; }
    .row { padding:.75em; gap:.5em; }
    .symbol { display:none; }
    .controls { gap:.38em; }
  }
</style>
