<script lang="ts">
  import type { Venue } from "../../venues";

  let { removed, added, replacing = false, cancel, proceed }: {
    removed: Venue[]; added: Venue[]; replacing?: boolean;
    cancel: () => void; proceed: () => void;
  } = $props();
  const warning = $derived(replacing || !!removed.length);
</script>

<div class="review" class:warning role="alert">
  {#if warning}
    <strong>{removed.length ? "Remove " + removed.map(v => v.label).join(", ") + " from the fleet?" : "Replace the fleet’s current servers?"}</strong>
    <p><b>Devices that rely on {removed.length === 1 ? "this venue" : "these servers"} may disappear from view and lose remote access.</b>
      Make sure they can connect through another venue first. Roles and permissions stay the same.</p>
    {#if added.length}<p>New visibility at {added.map(v => v.label).join(", ")}.</p>{/if}
  {:else}
    <strong>Make your fleet discoverable at {added.map(v => v.label).join(", ")}?</strong>
    <p>All fleet devices will reconnect. Joining the venue alone gives others no access.</p>
  {/if}
  <div class="actions">
    <button class="btn small" onclick={cancel}>Cancel</button>
    <button class="btn small" class:danger={warning} class:primary={!warning} onclick={proceed}>Continue</button>
  </div>
</div>

<style>
  .review { margin:.7em 0; padding:.85em; border:1px solid var(--line-strong); border-radius:.7em; background:var(--bg); overflow-wrap:anywhere; }
  .review p { font-size:.92em; color:var(--ink); line-height:1.45; margin:.5em 0; }
  .warning { border-color:var(--c-venue); }
  .warning strong,.warning b { font-weight:800; color:var(--c-venue-ink); }
  .actions { display:flex; gap:.5em; flex-wrap:wrap; }
</style>
