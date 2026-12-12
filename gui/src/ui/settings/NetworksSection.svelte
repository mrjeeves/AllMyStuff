<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { isTauri } from "../../tauri";
  import { newVenueId, PUBLIC_VENUE_ID, type Venue } from "../../venues";
  import MeshSettings from "./MeshSettings.svelte";
  import VenueSettings from "./VenueSettings.svelte";

  type Kind = "venue" | "mesh";
  type Editor = { id: string; remove: boolean };
  let managing = $state({ venue: false, mesh: false });
  let editors = $state<Record<Kind, Editor | null>>({ venue: null, mesh: null });
  let busy = $state(false);
  let newVenue = $state<Venue | null>(null);
  let joining = $state(false);
  let joinId = $state("");
  let joinVenue = $state(PUBLIC_VENUE_ID);
  let importInput = $state<HTMLInputElement>();
  // Until the roster arrives, a fleet mesh could look like an ordinary mesh.
  const ready = $derived(!isTauri() || (app.backendConnected && !!app.ownedFleet));

  onMount(() => {
    void app.refreshNetworkLists();
    void app.loadNetworkConfigs();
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
    if (await app.joinNetwork(joinId, [joinVenue])) {
      joinId = "";
      joinVenue = PUBLIC_VENUE_ID;
      joining = false;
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
    onclick={() => manage(kind)}>{managing[kind] ? "Done" : kind === "venue" ? "Manage venues" : "Manage meshes"}</button>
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
            <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M10 2h4l.6 2.5 2 .9 2.2-1.3 2.9 3-1.4 2.1.8 1.9 1.9.4v3l-2.4.5-.8 1.9 1.2 2-2.9 2.8-2.1-1.3-1.9.7-.5 1.9h-3.3l-.6-2.3-2-.8-2 1.3-2.8-2.9 1.3-2.1-.8-1.9L1 13.6v-3.3l2.5-.6.8-1.8L3 5.8 5.9 3l2 1.3 1.7-.7z"/></svg>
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

<h3>Networking</h3>
<section aria-label="Venues">
  <header>
    <h4>Venues</h4>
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
    <article>
      <div class="row">
        <div class="title"><strong>{venue.label}</strong><p title={names}>{names || "No meshes assigned"}</p></div>
        {@render controls("venue", venue.id, venue.label, enabled, () => app.toggleVenue(venue.id, !enabled), builtin ? "builtin" : null)}
      </div>
      {#if editors.venue?.id === venue.id}
        <div class="panel">
          {#if editors.venue.remove && !builtin}
            {@render confirm("venue", venue.label, "Meshes using only this venue will reconnect through Public (MyOwnMesh).", () => app.deleteVenue(venue.id))}
          {:else}
            <VenueSettings {venue} onClose={() => editors.venue = null} />
          {/if}
        </div>
      {/if}
    </article>
  {/each}
</section>

<section aria-label="Meshes">
  <header>
    <h4>Meshes</h4>
    <button class="btn small" aria-expanded={joining} onclick={() => joining = !joining}>{joining ? "Cancel" : "+ Join mesh"}</button>
    {@render manageButton("mesh")}
  </header>
  <p>Devices on the same mesh can find each other at a shared venue.</p>
  {#if joining}
    <div class="panel">
      <strong>Join or create a mesh</strong>
      <input aria-label="Mesh name or invite" placeholder="Mesh name or invite, or leave blank to generate a name"
        bind:value={joinId} onkeydown={e => { if (e.key === "Enter" && ready) void run(join); }} />
      <div class="join">
        <select aria-label="Venue for new mesh" bind:value={joinVenue}>
          {#each app.venues as venue (venue.id)}<option value={venue.id}>{venue.label}</option>{/each}
        </select>
        <button class="btn small" disabled={busy || !ready} onclick={() => importInput?.click()}>Import</button>
        <input bind:this={importInput} type="file" accept=".json,application/json" hidden onchange={importFile} />
        <button class="btn small primary" disabled={busy || !ready} onclick={() => run(join)}>Join</button>
      </div>
      <p>Invites include the mesh’s venue.</p>
    </div>
  {/if}
  {#each app.meshRows as mesh (mesh.key)}
    {@const detail = mesh.local ? "Local discovery and claiming" : mesh.fleet ? "Private fleet mesh" :
      app.venuesForNetwork(mesh.key).map(v => v.label).join(", ") || "Custom servers"}
    <article>
      <div class="row">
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

<style>
  h3,h4,p { margin:0; }
  h3 { font-size:1.2rem; margin-bottom:1rem; }
  h4 { flex:1; font-size:1rem; }
  p { font-size:.8rem; line-height:1.4; color:var(--ink-soft); }
  section { display:grid; gap:.46rem; grid-template-columns:minmax(0,1fr); }
  section+section { margin-top:1.3rem; }
  header,.row,.controls,.toggle,.join { display:flex; align-items:center; gap:.4rem; }
  header,.join { flex-wrap:wrap; }
  header button[aria-pressed=true] { border-color:var(--accent); color:var(--accent-ink); }
  article { background:var(--bg); border:1px solid var(--line); border-radius:var(--r-md); }
  .row { padding:.5rem .65rem; }
  .title { flex:1; min-width:0; }
  .title strong,.title p { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  strong { font-size:.9rem; }
  .title p { font-size:.74rem; }
  .controls,.toggle { font-size:.76rem; color:var(--ink-soft); }
  .on { color:var(--ok); }
  .toggle { border:none; background:none; padding:.4rem .1rem .4rem .5rem; }
  .toggle i { width:1.95rem; height:1.08rem; background:var(--surface-2); border-radius:var(--r-pill); border:1px solid var(--line-strong); display:flex; align-items:center; padding:2px; }
  .toggle i::before { content:""; width:.68rem; height:.68rem; background:var(--ink-soft); border-radius:50%; }
  .toggle[aria-checked=true] i { border-color:var(--ok); background:var(--ok-soft); justify-content:flex-end; }
  .toggle[aria-checked=true] i::before { background:var(--ok); }
  .toggle:hover i { box-shadow:0 0 0 2px var(--line-strong); }
  .icon { display:grid; place-items:center; width:1.85rem; height:1.85rem; padding:0; color:var(--ink-soft); border:1px solid var(--line-strong); background:var(--surface); border-radius:var(--r-sm); }
  .icon:hover,.icon[aria-expanded=true] { color:var(--accent-ink); border-color:currentColor; background:var(--accent-soft); }
  .trash:hover { color:var(--danger); background:var(--danger-soft); }
  svg { width:1rem; height:1rem; stroke:currentColor; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; fill:none; }
  .panel { background:var(--surface-2); border:1px solid var(--line); padding:.8rem; border-radius:var(--r-md); overflow-wrap:anywhere; }
  article .panel { border-width:1px 0 0; border-radius:0 0 var(--r-md) var(--r-md); }
  .panel>input,select { display:block; padding:.45rem; min-width:0; font-size:.82rem; border:1px solid var(--line-strong);
    border-radius:var(--r-sm); background:var(--bg); color:var(--ink); }
  .panel>input { width:100%; margin:.55rem 0; }
  select { flex:1; }
  .panel>p,.confirm p { margin:.4rem 0; }
</style>
