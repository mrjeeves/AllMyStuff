<script lang="ts">
  import { untrack } from "svelte";
  import { app } from "../../store.svelte";
  import { isTauri, lanBridgeStatus } from "../../tauri";
  import BrowserPairing from "../settings/BrowserPairing.svelte";
  import { newVenueId, PUBLIC_VENUE_ID, type Venue } from "../../venues";
  import JoinVenues from "./JoinVenues.svelte";
  import FleetVenueReview from "../settings/FleetVenueReview.svelte";
  import Icon from "./Icon.svelte";
  import { connectionType } from "../../fleet-hubs";
  import { fleetLabel } from "../../claim-destinations";
  import FleetDiagram from "../FleetDiagram.svelte";
  import ClaimDiscovery from "./ClaimDiscovery.svelte";
  import FleetBridges from "../settings/FleetBridges.svelte";
  import MeshSettings from "../settings/MeshSettings.svelte";
  import VenueSettings from "../settings/VenueSettings.svelte";

  type Kind = "venue" | "mesh";
  type Editor = { id: string; remove: boolean };
  let managing = $state({ venue: false, mesh: false });
  let editors = $state<Record<Kind, Editor | null>>({ venue: null, mesh: null });
  let busy = $state(false);
  let newVenue = $state<Venue | null>(null);
  let joinId = $state("");
  let chosen = $state<string[] | null>(null);
  const selected = $derived(chosen ?? app.venues.map(v => v.id));
  const showManagers = $derived(!app.browserWorkspace && app.backendConnected
    && (app.myFleetRole === "owner" || app.myFleetRole === "manager"));
  const invite = $derived(joinId.includes("#"));
  type Mesh = (typeof app.meshRows)[number];
  const rows = $derived(app.meshRows.filter(m => !m.key.startsWith("amsclaim-")).map(mesh => ({
    mesh, ids: app.meshVenuesForRow(mesh).map(v => v.id),
  })));
  // Keep the private fleet pinned above discovery meshes, even when off.
  const listed = $derived([
    ...rows.filter(r => r.mesh.fleet),
    ...rows.filter(r => !r.mesh.local && !r.mesh.fleet && r.ids.length),
  ]);
  type Copy = { key: string; venue: string };
  let hovered = $state<Copy | null>(null);
  let unlocking = $state<Copy | null>(null);
  let fleetChange = $state("");
  const fleet = $derived(rows.find(r => r.mesh.fleet));
  const fleetVenues = $derived(app.venues.filter(v => fleet?.ids.includes(v.id)));
  // Invalidate the review if the owner, fleet, venue or selection changes.
  const fleetVersion = $derived(JSON.stringify([app.localId, fleet?.mesh.key, app.isFleetOwner, fleetVenues]));
  let importInput = $state<HTMLInputElement>();
  let bridge = $state<Awaited<ReturnType<typeof lanBridgeStatus>>>();
  $effect(() => {
    if (!isTauri() || app.browserWorkspace || !app.backendConnected) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const current = await lanBridgeStatus();
        if (alive) bridge = current;
      } catch { return; } // Older hosts have no bridge.
      if (alive) timer = setTimeout(refresh, 30_000);
    }
    void refresh();
    return () => {alive=false; clearTimeout(timer);};
  });
  // Until the roster arrives, a fleet mesh could look like an ordinary mesh.
  const ready = $derived(app.browserWorkspace ? !!app.identity : !isTauri() || (app.backendConnected && !!app.ownedFleet));

  const canShowClaim = $derived(!!((app.canAddToFleet || app.canRequestLocalClaim) && !app.publicOffer && (app.browserWorkspace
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
    unlocking = hovered = null;
    fleetChange = "";
    managing[kind] = !managing[kind];
    editors[kind] = null;
  }

  function edit(kind: Kind, id: string, remove: boolean) {
    const current = editors[kind];
    editors[kind] = current?.id === id && current.remove === remove ? null : { id, remove };
  }

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    unlocking = hovered = null;
    fleetChange = "";
    busy = true;
    try { await action(); }
    finally { busy = false; }
  }

  async function join() {
    if (!ready) return;
    if (await app.joinNetwork(joinId, selected)) {
      joinId = "";
      chosen = null;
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
  protection: "local" | "builtin" | null)}
  <div class="controls">
    {#if !managing[kind]}
      <button class="toggle" role="switch" aria-checked={enabled} aria-label={name + " " + kind}
        disabled={busy || !ready} onclick={() => run(change)}>
        <span class:on={enabled}>{enabled ? "On" : "Off"}</span><i></i>
      </button>
    {:else}
      <span class:on={enabled}>{enabled ? "On" : "Off"}</span>
      {#if !protection}
        <button class="icon trash" title={"Remove " + name} aria-label={"Remove " + name + " " + kind}
          disabled={busy || !ready} onclick={() => edit(kind, id, true)}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>
        </button>
      {/if}
      {#if protection !== "local"}
        {@const title = name + " " + kind + " settings"}
        <button class="icon" {title} aria-label={title} disabled={busy || !ready}
          aria-expanded={editors[kind]?.id === id && !editors[kind]?.remove}
          onclick={() => edit(kind, id, false)}>
          <Icon name="settings" size={16}/>
        </button>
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

{#snippet meshRow(mesh: Mesh, ids: string[], venue?: Venue)}
  {@const id = venue?.id ?? ""}
  {@const rowId = JSON.stringify([mesh.configId, id])}
  {@const prefs = app.switchesFor(mesh)}
  {@const scoped = !!venue && !mesh.fleet}
  {@const assigned = ids.includes(id)}
  {@const enabled = venue ? assigned && (mesh.fleet || (!prefs.paused && !prefs.off.includes(id))) : mesh.on}
  {@const locked = scoped && assigned && !prefs.unlocked.includes(id)}
  {@const related = locked && hovered?.key === mesh.key && hovered.venue !== id}
  {@const pending = unlocking?.key === mesh.key && unlocking.venue === id}
  {@const reviewId = mesh.fleet ? JSON.stringify([fleetVersion, venue]) : ""}
  <article class="mesh" class:private-fleet={mesh.fleet} class:muted={!enabled} class:locked class:related
    class:dim={venue && !app.isVenueActive(id)} aria-label={mesh.label}>
    <div class="row">
      <span class="symbol" class:fleet={mesh.fleet}>
        <Icon name={mesh.local ? "device" : mesh.fleet ? "sharing" : "mesh"} size={17}/>
      </span>
      <div class="title">
        <strong title={mesh.label}>{mesh.label}</strong>
        {#if mesh.local}<p>Show nearby devices in Devices</p>
        {:else if !venue}<p>Custom servers</p>
        {:else if mesh.fleet}<p>{ids.length ? "Private fleet mesh" : "Custom fleet servers"}</p>
        {:else if !app.isVenueActive(id)}<p>Venue paused</p>{/if}
      </div>
      {#if mesh.fleet && venue}
        <div class="controls" class:restricted={!app.isFleetOwner} title={app.isFleetOwner ? "Change this venue for your whole fleet" : "Owners only"}>
          {#if !app.isFleetOwner}<Icon name="lock" size={15}/>{/if}
          <button class="toggle" role="switch" aria-checked={enabled} aria-label={mesh.label + " at " + venue.label}
            disabled={busy || !ready || !app.isFleetOwner || !app.networkConfig(mesh.configId)}
            onclick={() => {
              unlocking = null;
              fleetChange = fleetChange === reviewId ? "" : reviewId;
            }}>
            <span class:on={enabled}>{enabled ? "On" : "Off"}</span><i></i>
          </button>
        </div>
      {:else if mesh.fleet}
        <span class="on">Joined</span>
      {:else}
        {#if scoped && !managing.mesh}
          {@const title = locked ? "Sync Lock is on. Locked copies of this mesh switch together." : "Turn on Sync Lock. This venue will match the other locked switches."}
          <button class="icon sync" class:linked={locked} aria-pressed={locked} {title}
            aria-label={"Sync Lock for " + mesh.label + " at " + venue?.label} disabled={busy || !ready}
            onmouseenter={() => hovered = {key:mesh.key, venue:id}} onmouseleave={() => hovered = null}
            onfocus={() => hovered = {key:mesh.key, venue:id}} onblur={() => hovered = null}
            onclick={() => {
              fleetChange = "";
              if (locked) unlocking = pending ? null : {key:mesh.key, venue:id};
              else void run(() => app.changeMeshVenue(mesh.key, id, "lock"));
            }}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2 11A10 10 0 0 1 20 6 M20 2v4h-4 M22 13A10 10 0 0 1 4 18 M4 22v-4h4"/>
              <rect x="8" y="11" width="8" height="6.5" rx="1.25"/>
              <path d={locked ? "M9.5 11V9a2.5 2.5 0 0 1 5 0v2" : "M9.5 11V9a2.5 2.5 0 0 1 5-1"}/>
            </svg>
          </button>
        {/if}
        {@render controls("mesh", rowId, mesh.label, enabled, () => scoped
          ? app.changeMeshVenue(mesh.key, id, "toggle") : app.toggleNetworkEnabled(mesh.configId, !mesh.on), mesh.local ? "local" : null)}
      {/if}
    </div>
    {#if pending && locked}
      <div class="panel confirm">
        <strong>Unlock at {venue?.label}?</strong>
        <p>This device could stay visible here when you turn off {mesh.label} elsewhere.</p>
        <button class="btn small" disabled={busy} onclick={() => unlocking = null}>Cancel</button>
        <button class="btn primary small" disabled={busy || !ready}
          onclick={() => run(() => app.changeMeshVenue(mesh.key, id, "unlock"))}>Unlock</button>
      </div>
    {:else if ready && mesh.fleet && venue && app.isFleetOwner && fleetChange === reviewId}
      <div class="review-area">
        {#if enabled && ids.length === 1}
          <strong role="status">Keep one Fleet Venue on. Turn on another venue before removing {venue.label}.</strong>
          <button class="btn small" onclick={() => fleetChange = ""}>Got it</button>
        {:else}
          <FleetVenueReview removed={enabled ? [venue] : []} added={enabled ? [] : [venue]} replacing={!ids.length}
            cancel={() => fleetChange = ""}
            proceed={() => run(() => app.setNetworkVenues(mesh.configId, enabled ? ids.filter(v => v !== id) : [...ids, id]))} />
        {/if}
      </div>
    {:else if ready && !mesh.local && !mesh.fleet && editors.mesh?.id === rowId}
      <div class="panel">
        {#if editors.mesh.remove}
          {@render confirm("mesh", mesh.label, app.inFleet ? "Deletes this mesh from every device in your fleet, including offline devices when they reconnect. To leave only on this device, switch it off." : "This device will forget this mesh at every venue.", () => app.leaveNetwork(mesh.configId))}
        {:else}
          {#key mesh.on}<MeshSettings {mesh} />{/key}
        {/if}
      </div>
    {/if}
  </article>
{/snippet}

<div class="columns">
  {#if app.browserWorkspace}
    <section class="lan" aria-label="Device pairing"><BrowserPairing /></section>
  {/if}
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
      <button class="btn primary" disabled={busy || !ready || (!invite && !selected.some(id => app.venueById(id) && app.isVenueActive(id)))}>Join mesh</button>
      {#if !invite}
        <JoinVenues bind:ids={() => selected, ids => chosen = ids} disabled={busy} />
      {/if}
    </form>
    <p>{invite ? "This invite supplies its own venues." : "Leave the name blank to generate one."} {app.inFleet ? "Joins here. Other fleet devices save the mesh and its venue settings switched off." : "This device will be visible on the mesh."}</p>
  </section>

  {#if canShowClaim}
    <section class="claim" aria-label="Device claiming">
      <h2><Icon name="claim" size={20}/>Device claiming</h2>
      <ClaimDiscovery review={id => app.openClaim(id)} refreshMeshes={false} />
    </section>
  {/if}

  <section aria-label="Venues" class="venues">
    <header>
      <h2><Icon name="sites" size={20}/>Venues &amp; meshes</h2>
      <button class="btn small" aria-expanded={!!newVenue} onclick={() => {
        newVenue = newVenue ? null : { id:newVenueId(), label:"", signaling:[""], stun:[], turn:[] };
      }}>{newVenue ? "Cancel" : "+ Add venue"}</button>
    </header>
    {#if bridge && app.backendConnected}
      <details class="lan-status">
        <summary>Local network · {bridge.disabled ? "Off" : bridge.links.some(link=>link.host) ? "Hosting ams.local" :
          bridge.links.length ? "Standby" : "Looking for a private network"}</summary>
        {#each bridge.links as link}
          <p>{link.ip} · {link.host ? "This device" : "Bridge " + link.leader}
            {#if link.host} · {link.browsers} {link.browsers === 1 ? "browser" : "browsers"}{/if}
            · Next review in {Math.ceil(link.next/60)} min</p>
        {/each}
        <p>Nearby devices can find each other. Access still requires approval or existing permissions.</p>
      </details>
    {/if}
    <div class="tools">
      {@render manageButton("venue")}
      {@render manageButton("mesh")}
    </div>
    {#each rows.filter(r => !r.ids.length && !r.mesh.fleet) as {mesh,ids} (mesh.key)}
      {@render meshRow(mesh, ids)}
    {/each}
    {#if newVenue}
      <div class="panel"><VenueSettings venue={newVenue} creating onClose={() => newVenue = null} /></div>
    {/if}
    {#each app.venues as venue (venue.id)}
      {@const builtin = !!venue.builtin || venue.id === PUBLIC_VENUE_ID}
      {@const enabled = app.isVenueActive(venue.id)}
      {@const assigned = listed.filter(r => r.ids.includes(venue.id))}
      {@const count = assigned.filter(({mesh}) => mesh.fleet || (!app.switchesFor(mesh).paused && !app.switchesFor(mesh).off.includes(venue.id))).length}
      <article class="venue" class:paused={!enabled} aria-label={venue.label}>
        <div class="row venue-title">
          <span class="symbol"><Icon name="sites"/></span>
          <div class="title"><strong title={venue.label}>{venue.label}</strong>
            <p><span>{venue.signaling.length > 1 ? venue.signaling.length + " Nostr Venues" : "Nostr Venue"}</span> · {listed.length ? count + " of " + listed.length + " on" : "No meshes"}</p>
          </div>
          {@render controls("venue", venue.id, venue.label, enabled, () => app.toggleVenue(venue.id, !enabled), builtin ? "builtin" : null)}
        </div>
        {#if venue.signaling.length > 1}
          {#each venue.signaling as endpoint}<div class="venue-endpoint">Nostr · {endpoint}</div>{/each}
        {/if}
        {#if editors.venue?.id === venue.id}
          <div class="panel">
            {#if editors.venue.remove && !builtin}
              {#if assigned.length}
                <p>Move or leave the meshes using this venue before removing it.</p>
                <button class="btn small" onclick={() => editors.venue = null}>Close</button>
              {:else}
                {@render confirm("venue", venue.label, "Remove this venue from this device.", () => app.deleteVenue(venue.id))}
              {/if}
            {:else}
              <VenueSettings {venue} onClose={() => editors.venue = null} />
            {/if}
          </div>
        {/if}
        {#if listed.length}
          <div class="nested">
            {#each listed as {mesh,ids} (mesh.key)}
              <div class="branch">{@render meshRow(mesh, ids, venue)}</div>
            {/each}
          </div>
        {/if}
      </article>
    {/each}
    <p class="foot">Sync Lock links matching mesh switches. A venue switch pauses discovery on this device. Only owners can change Fleet Venues.</p>
  </section>

  <div class="stack">
  <section class="fleet-overview" aria-label="Fleet">
    <header>
      <h2><Icon name="sharing" size={20}/>Fleet</h2>
      <button class="btn small" onclick={() => app.openSettings("fleet")}><Icon name="settings" size={16}/>Fleet settings</button>
    </header>
    {#if app.ownedFleet?.in_fleet}
      {@const type = connectionType(app.ownedFleet.topology)}
      <button class="identity" style:--tone={type.color} onclick={() => app.openSettings("fleet", "connections")}>
        <span class="diagram"><FleetDiagram mode={type.id} /></span>
        <span class="overview">
          <span>{fleetLabel(app.fleetName)}</span>
          <strong>{type.label}</strong>
          <span class="online">{app.onlineFleetIds.length} of {app.ownedFleet.members.length} online</span>
        </span>
        <Icon name="next" size={18}/>
      </button>
    {:else}
      <p>{ready ? "Claim another device to start your fleet or join an existing fleet in settings." : "Waiting for fleet information…"}</p>
    {/if}
  </section>

  {#if showManagers || app.direct.links.length}
    {#key app.localId + ":" + app.ownedFleet?.key + ":" + showManagers}
      <FleetBridges {showManagers}/>
    {/key}
  {/if}
  </div>
</div>

<style>
  .venue-endpoint { color:var(--ink-soft); font-size:.8rem; padding:.2rem 1rem; overflow-wrap:anywhere; }
  .lan-status { margin:.7em 0; padding:.75em; border:1px solid var(--line); border-radius:.85em; }
  .lan-status summary { cursor:pointer; font-weight:650; }
  .review-area { padding:0 .75em .2em; }
  .review-area>strong { display:block; line-height:1.5; font-size:.9em; margin:.4em 0; color:var(--c-venue-ink); }
  .review-area>button { margin-bottom:.55em; }
  .stack { display:grid; grid-template-columns:minmax(0,1fr); gap:1.1em; min-width:0; }
  .tools { display:flex; gap:.5em; flex-wrap:wrap; margin:.75em 0 1em; }
  .venue {
    --edge:color-mix(in srgb,var(--color) 34%,var(--line));
    background:color-mix(in srgb,var(--surface-2) 58%,var(--surface));
    border-color:var(--edge);
    border-radius:1em;
  }
  .venue + .venue { margin-top:1em; }
  .venue.paused { --color:var(--ink-soft); }
  .venue-title {
    background:linear-gradient(105deg,color-mix(in srgb,var(--color) 12%,var(--surface-2)),var(--surface-2) 80%);
    border-radius:1em 1em 0 0;
    border-bottom:1px solid var(--edge);
  }
  .venue-title:last-child { border-radius:1em; border-bottom:0; }
  .venue-title .title strong { font-size:1.16em; }
  .venue-title .title span { font-weight:700; color:var(--color); }
  .venue-title .symbol { border:1px solid var(--edge); padding:.6em; }
  .mesh { --color:var(--accent-ink); }
  .nested { --indent:1.25em; padding:0 .68em .7em calc(var(--indent) * 2); }
  .branch { position:relative; padding-top:.6em; }
  .branch::before,.branch:not(:last-child)::after {
    content:""; position:absolute; left:calc(-1 * var(--indent)); width:var(--indent);
    border-left:1.5px solid var(--edge); pointer-events:none;
  }
  .branch::before { top:0; height:2.45em; border-bottom:1.5px solid var(--edge); border-bottom-left-radius:.62em; }
  .branch:not(:last-child)::after { top:1.82em; bottom:0; }
  .mesh.private-fleet {
    background:linear-gradient(100deg,color-mix(in srgb,var(--ok) 7%,var(--bg)),var(--bg) 85%);
    border-color:color-mix(in srgb,var(--ok) 31%,var(--line));
  }
  .private-fleet .title strong { font-size:1.07em; }
  .private-fleet:not(.muted) .title p { color:var(--ok); }
  .mesh .row { gap:.65em; padding:.55em .74em; transition:opacity .2s; }
  .mesh.dim>.row { opacity:.7; }
  .mesh.muted .title strong { color:var(--ink-soft); }
  .mesh.locked { border-color:color-mix(in srgb,var(--accent-ink) 29%,var(--line)); }
  .mesh.related { filter:grayscale(1); animation:linked 3.4s ease-in-out infinite; }
  .icon.sync { width:2.12rem; height:2.12rem; }
  .sync svg { width:1.45rem; height:1.45rem; }
  .sync.linked { color:var(--accent-ink); background:var(--accent-soft); border-color:transparent; }
  .sync.linked:hover { border-color:currentColor; }
  .venues .foot { font-size:.84em; margin:.85em 0 0; }
  @keyframes linked {
    0%,100% { box-shadow:0 0 0 1px #ffffff29; opacity:.7; }
    50% { box-shadow:0 0 0 2px #ffffff85,0 0 12px #ffffff25; opacity:1; }
  }
  @media (prefers-reduced-motion:reduce) {
    .mesh.related { animation:none; outline:2px solid var(--ink-soft); }
  }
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
  .identity { flex:1; width:100%; font:inherit; color:var(--ink-soft); text-align:left; cursor:pointer; }
  .identity .overview { min-width:0; flex:1; }
  .identity:hover, .identity:focus-visible { color:var(--ink); border-color:var(--tone); }
  .identity:focus-visible { outline:2px solid var(--tone); outline-offset:2px; }
  .columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1.1em; align-items:start; }
  section { --color:var(--accent-ink); padding:1.2em; background:var(--surface); min-width:0;
    border:1px solid var(--line-strong); border-radius:1.1em; }
  .lan { grid-column:1 / -1; padding:.9em 1.1em; }
  .venues { --color:var(--c-venue-ink); }
  .join { container-type:inline-size;
    background:radial-gradient(ellipse 55% 220% at 4% 0%,var(--accent-soft),transparent),
      linear-gradient(110deg,var(--surface),var(--surface-2)); }
  header,h2,.row,.controls,.toggle { display:flex; align-items:center; gap:.65em; }
  header { flex-wrap:wrap; gap:.5em; }
  .tools button[aria-pressed=true] { border-color:var(--accent); color:var(--accent-ink); }
  h2 { flex:1; gap:.5em; white-space:nowrap; }
  h2 :global(svg) { color:var(--color); }
  p { margin:0; font-size:.92em; line-height:1.45; color:var(--ink-soft); }
  section>p { margin:.55em 0 1.15em; }
  form { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:end; gap:1em; margin:1em 0 .64em; }
  label { display:grid; min-width:0; gap:.45em; font-weight:600; }
  input:not([type=file]),form button { height:2.9em; font:inherit; }
  input:not([type=file]) { width:100%; min-width:0; font-weight:400; padding:0 .85em; border:1px solid var(--line-strong);
    color:var(--ink); background:var(--bg); border-radius:.65em; }
  input:focus { outline:1px solid var(--accent-ink); }
  form button { padding:0 1.7em; justify-content:center; font-weight:700; }
  form :global(.choices) { grid-column:1/-1; }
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
  .restricted .toggle { pointer-events:none; }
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
  @container (max-width:24em) {
    form { grid-template-columns:minmax(0,1fr); gap:.75em; }
  }
  @container tasks (max-width:30em) {
    section,.join { padding:.9em; }
    .venues h2 { flex-basis:100%; }
    .nested { --indent:.67em; padding-right:.35em; padding-bottom:.4em; }
    .venue-title .symbol { display:grid; padding:.3em; }
    .venue-title .title strong { white-space:normal; overflow-wrap:anywhere; font-size:1.06em; }
    .mesh .title strong { white-space:normal; overflow-wrap:anywhere; }
    .mesh .title p { white-space:normal; }
    .mesh .row { gap:.35em; }
    .mesh .row,.row { padding:.6em; gap:.5em; }
    .symbol { display:none; }
    .controls { gap:.38em; }
  }
</style>
