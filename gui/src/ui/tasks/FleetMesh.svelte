<script lang="ts">
  import { untrack } from "svelte";
  import { fleetsOnMesh, type FleetFinder } from "../../fleet-finder";
  import { canonicalNetworkId } from "../../network-phrase";
  import { app } from "../../store.svelte";
  import { isTauri } from "../../tauri";
  import { decodeInviteVenues } from "../../venue-settings";
  import { PUBLIC_VENUE_ID } from "../../venues";
  import Icon from "./Icon.svelte";

  // Chat and Sharing drill into fleet results. During device discovery,
  // stay in the picker and let the live claim list show incoming offers.
  let { selected = $bindable(""), finder, caption }: {
    selected?: string; finder?: FleetFinder; caption?: string;
  } = $props();

  let name = $state("");
  let venue = $state(PUBLIC_VENUE_ID);
  let busy = $state(false);
  let error = $state("");
  let status = $state<HTMLElement>();
  const ready = $derived(app.browserWorkspace ? !!app.identity : !isTauri() || (app.backendConnected && !!app.ownedFleet));
  const saved = $derived(app.discoveryMeshes);
  const mesh = $derived(saved.find(m => m.key === selected && m.on));
  const results = $derived(mesh && finder ? fleetsOnMesh(finder.fleets, mesh, id => app.machineByAnyId(id)?.networks) : []);

  $effect(() => {
    if (isTauri() && !app.backendConnected) return;
    untrack(() => {
      void app.refreshNetworkLists();
      void app.loadNetworkConfigs();
      void app.loadOwnedFleet();
    });
  });
  $effect(() => {
    if (selected && finder) status?.focus();
  });

  async function connect(existing?: typeof saved[number]) {
    if (busy || !ready) return;
    busy = true;
    error = "";
    try {
      if (existing) {
        if (!existing.on) await app.toggleNetworkEnabled(existing.configId, true);
        if (!saved.some(m => m.key === existing.key && m.on)) {
          error = "Couldn’t turn on that mesh. Check Networking and try again.";
          return;
        }
        selected = existing.key;
      } else {
        const raw = name.trim();
        const hash = raw.indexOf("#");
        const key = canonicalNetworkId(hash < 0 ? raw : raw.slice(0, hash));
        if (hash >= 0 && !decodeInviteVenues(raw.slice(hash + 1))) {
          error = "This invite looks incomplete. Paste the full invite again.";
          return;
        }
        if (key.length < 3 || key.length > 64) {
          error = "Use a mesh name with 3 to 64 letters, numbers or hyphens.";
          return;
        }
        if (app.meshRows.some(m => m.key === key)) {
          error = "That mesh is already saved. Choose it above or check Networking.";
          return;
        }
        if (!await app.joinNetwork(raw, [venue])) {
          error = "Couldn’t join. Check the mesh name or invite and try again.";
          return;
        }
        selected = key;
        name = "";
      }
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
</script>

{#if selected && finder}
  <p tabindex="-1" bind:this={status} role="status">
    {#if mesh}<strong>{mesh.label}</strong> is on. {results.length ? `These fleets are visible in ${finder.destination}.` : "No other fleets are visible yet."}
    {:else}Waiting for the mesh to come online…{/if}
  </p>
  {#if results.length}
    <div class="list">
      {#each results as fleet (fleet.key)}
        <div class="row">
          <span class="initials">{fleet.title.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase()}</span>
          <div><strong>{fleet.title}{fleet.hint ? ' · ' + fleet.hint : ''}</strong><small>{fleet.peers.length} {fleet.peers.length === 1 ? "device" : "devices"}</small></div>
          <button class="btn small" onclick={() => finder?.open(fleet.key)}>{caption}</button>
        </div>
      {/each}
    </div>
  {/if}
  <small>Still missing someone? Check that they’re online and using the same mesh.</small>
{:else}
  <p>Use the same mesh name and venue as the other {finder ? "fleet" : "device"}, or paste an invite.</p>
  {#if saved.length}
    <h3>Saved meshes</h3>
    <div class="list">
      {#each saved as row (row.key)}
        <button class="row" class:current={!finder && row.on} disabled={!ready || busy || (!finder && row.on)} onclick={() => connect(row)}>
          <Icon name="mesh" size={20}/>
          <span><strong>{row.label}</strong><small>{row.local ? "On this network" :
            app.venuesForNetwork(row.key).map(v => v.label).join(", ") || "Custom servers"}</small></span>
          {#if row.on}<span class="on"><span aria-hidden="true">●</span> On {#if finder}<Icon name="next" size={15}/>{/if}</span>
          {:else}<span class="btn small">Turn on</span>{/if}
        </button>
      {/each}
    </div>
    <small class="divider">or join a mesh</small>
  {/if}
  <form onsubmit={e => {e.preventDefault(); void connect();}}>
    <label>Mesh name or invite
      <input bind:value={name} disabled={busy} placeholder="Enter a name or paste an invite"
        spellcheck={false} autocomplete="off" autocapitalize="none" oninput={() => error = ""}/>
    </label>
    <div class="join">
      {#if name.includes("#")}
        <small>Venue included in the invite</small>
      {:else}
        <label>Venue
          <select bind:value={venue} disabled={busy}>
            {#each app.venues as option (option.id)}<option value={option.id}>{option.label}</option>{/each}
          </select>
        </label>
      {/if}
      <button class="btn primary" disabled={busy || !ready || !name.trim()}>Join mesh</button>
    </div>
  </form>
  {#if !finder && mesh && !busy && !error}
    <p role="status">{mesh.label} is on. Make the new device claimable there.</p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if !ready || busy}<p role="status">{busy ? "Connecting to the mesh…" : "Waiting for AllMyStuff to connect…"}</p>{/if}
  <small class="note"><Icon name="eye" size={15}/>Others on the mesh can see your device.</small>
{/if}

<style>
  p,small {color:var(--ink-soft);line-height:1.45}
  p {font-size:.92em;margin:0 0 1.2em;outline:none}
  p[role="alert"],form + p {color:#ffbc75;margin:1em 0 0}
  small {display:block;font-size:.85em}
  label,h3 {font-size:.88em;font-weight:600;margin:0}
  .list {max-height:min(31dvh,14em);overflow:auto;border-radius:12px;background:var(--bg);
    border:1px solid var(--line-strong);margin:.55em 0 1em}
  .row,.note,.divider,.on,.join,.join label {display:flex;align-items:center;gap:.7em}
  .row {padding:.82em .9em;text-align:left;width:100%;font-size:.94em;color:#53e1ce}
  button.row {background:transparent;border:0;font-family:inherit}
  button.row:disabled {opacity:.65;cursor:wait}
  .row + .row {border-top:1px solid var(--line-strong)}
  button.row.current {opacity:1;cursor:default}
  button.row:enabled:hover,button.row:focus-visible {background:var(--surface-2)}
  .row > :nth-child(2) {flex:1;min-width:0;color:var(--ink);overflow-wrap:anywhere}
  .initials {border-radius:11px;background:#53e1ce19;display:grid;place-items:center;width:2.4em;height:2.4em;font-weight:bold}
  .on {font-size:.86em;color:var(--ok);gap:4px}
  .divider {margin-block:1.1em}
  .divider::before,.divider::after {content:"";flex:1;height:1px;background:var(--line-strong)}
  .join {margin-top:12px;justify-content:space-between;flex-wrap:wrap}
  .join label {flex:1;min-width:min(100%,170px);font-weight:normal;color:var(--ink-soft)}
  input,select {padding:.7em;border-radius:10px;border:1px solid var(--line-strong);background:var(--bg);color:var(--ink);font:inherit}
  input {display:block;margin-top:8px;width:100%;font-weight:400;font-size:1.13em}
  select {min-width:0;max-width:70%;font-size:.94em;background:var(--surface-2)}
  .note {margin-top:1em}
</style>
