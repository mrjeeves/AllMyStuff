<script lang="ts">
  import { app } from "../../store.svelte";
  let { ids = $bindable<string[]>(), disabled }: { ids: string[]; disabled: boolean } = $props();
</script>

<div class="choices" role="group" aria-label="Venues for new mesh">
  <span>Venues</span>
  {#each app.venues as venue (venue.id)}
    {@const checked = ids.includes(venue.id)}
    <button type="button" class="btn small" aria-pressed={checked} {disabled}
      onclick={() => ids = checked ? ids.filter(id => id !== venue.id) : [...ids, venue.id]}>
      {#if checked}<span aria-hidden="true">✓</span>{/if}{venue.label}{app.isVenueActive(venue.id) ? "" : " (off)"}
    </button>
  {/each}
  {#if !ids.some(id => app.venueById(id) && app.isVenueActive(id))}
    <small role="status">Choose at least one active venue.</small>
  {/if}
</div>

<style>
  .choices { display:flex; flex-wrap:wrap; align-items:center; gap:.4em; min-width:0; }
  .choices>span { color:var(--ink-soft); font-size:.88em; font-weight:600; margin-right:.35em; }
  button { white-space:normal; overflow-wrap:anywhere; }
  button[aria-pressed=true] { background:var(--c-venue-soft); color:var(--c-venue-ink); border-color:var(--c-venue); }
  small { color:var(--ink-soft); }
</style>
