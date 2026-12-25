<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { PUBLIC_VENUE_ID, unionServers, type ServerSet, type Venue } from "../../venues";
  import ServerFields from "./ServerFields.svelte";

  let { venue, onClose, creating = false }: { venue: Venue; onClose: () => void; creating?: boolean } = $props();
  const fixed = $derived(venue.builtin || venue.id === PUBLIC_VENUE_ID);
  // Edit a copy so Done or closing the gear never applies an unfinished draft.
  let label = $state("");
  let servers = $state<ServerSet>({ signaling: [], stun: [], turn: [] });
  let busy = $state(false);
  let fetched = $state(false);
  onMount(() => {
    label = venue.label;
    const { signaling, stun, turn } = $state.snapshot(venue);
    servers = { signaling, stun, turn };
  });

  async function save() {
    if (!label.trim() || busy || fixed || venue.url) return;
    busy = true;
    try {
      const normalized = unionServers([{ ...venue, ...$state.snapshot(servers) }]);
      await app.saveVenue({ id: venue.id, label: label.trim(), ...normalized });
      onClose();
    } finally { busy = false; }
  }

  async function refresh() {
    busy = true;
    try { fetched = await app.refreshVenue(venue.id); }
    finally { busy = false; }
  }
</script>

<div class="venue-settings">
  {#if fixed || venue.url}
    <p>{fixed ? "Built-in venue. To use different servers, add a venue or edit an individual mesh." : venue.url}</p>
    <dl>
      {#each venue.signaling as url}<dt>Nostr Venue</dt><dd>{url}</dd>{/each}
      <dt>STUN</dt><dd>{venue.stun.join(", ") || "None"}</dd>
      <dt>TURN</dt><dd>{venue.turn.map(t => t.url).join(", ") || "None"}</dd>
    </dl>
    {#if venue.url}
      <button class="btn small" disabled={busy} onclick={refresh}>{busy ? "Refreshing…" : fetched ? "Refreshed ✓" : "Refresh servers"}</button>
    {/if}
  {:else}
    <label>Venue name<input bind:value={label} placeholder="Name this venue" /></label>
    {#if creating}<p>One signaling address per Venue. New custom meshes keep public Nostr fallback off.</p>{/if}
    <ServerFields single={creating || venue.signaling.length === 1} bind:signaling={servers.signaling} bind:stun={servers.stun} bind:turn={servers.turn} />
    {#if !creating}<p>Saving reconnects the meshes using this venue.</p>{/if}
    <div class="actions">
      <button class="btn small" disabled={busy} onclick={onClose}>Cancel</button>
      <button class="btn small primary" disabled={busy || !label.trim() || !servers.signaling.some(s => s.trim())}
        onclick={save}>{busy ? "Saving…" : creating ? "Add venue" : "Save venue"}</button>
    </div>
  {/if}
</div>

<style>
  .venue-settings { font-size:.82rem; overflow-wrap:anywhere; }
  .actions { display:flex; justify-content:flex-end; gap:.4rem; margin-top:.6rem; }
  label { display:grid; gap:.3rem; font-weight:600; }
  input { padding:.4rem .55rem; font:inherit; min-width:0; border:1px solid var(--line-strong);
    border-radius:var(--r-sm); color:var(--ink); background:var(--bg); }
  dl { display:grid; grid-template-columns:auto 1fr; gap:.45rem .8rem; }
  dt,p { color:var(--ink-soft); }
  p { margin:.4rem 0; line-height:1.45; }
  dd { margin:0; font-family:var(--mono); }
</style>
