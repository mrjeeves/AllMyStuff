<script lang="ts">
  import { app } from "../store.svelte";
  import Icon from "./tasks/Icon.svelte";

  let { offering, startFleet }: { offering: boolean; startFleet: () => void } = $props();
  const id = $props.id();
  let busy = $state(false);

  async function toggleOffer() {
    if (busy || app.inFleet) return;
    busy = true;
    try { await app.setLocalClaimable(!offering); }
    finally { busy = false; }
  }
</script>

<div class="fleet-choices" role="group" aria-label="Set up this device">
  <button class:active={offering} disabled={busy} aria-describedby={id+"-join"}
    aria-label={offering ? "Stop offering" : "Make claimable"} onclick={e => {e.stopPropagation(); void toggleOffer()}}>
    <Icon name="claim" size={16}/>
    <span>{offering ? "Stop offering" : "Make claimable"}<small id={id+"-join"}>{offering ? "Ready to join" : "Join an existing fleet"}</small></span>
  </button>
  <button disabled={busy || offering || !app.canClaimDevice} aria-haspopup="dialog"
    aria-label="Start fleet" aria-describedby={id+"-start"} onclick={e => {e.stopPropagation(); startFleet()}}>
    <Icon name="add" size={16}/>
    <span>Start fleet<small id={id+"-start"}>{offering ? "Stop offering first" : "Own a new fleet"}</small></span>
  </button>
</div>

<style>
  .fleet-choices {
    display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr));
    gap:.35rem; width:100%; margin-top:.45rem;
  }
  button {
    display:flex; align-items:center; text-align:left; gap:.5em;
    border:1px solid var(--line-strong); border-radius:var(--r-sm);
    background:var(--surface); color:var(--accent-ink); cursor:pointer;
    padding:.5em .65em; font:inherit; font-size:calc(.8 * var(--ui-font-unit,1rem)); font-weight:650;
  }
  button:hover:not(:disabled),button.active { border-color:var(--accent); background:var(--accent-soft); }
  button:disabled { opacity:.55; cursor:default; }
  span { min-width:0; overflow-wrap:anywhere; }
  small { display:block; font-size:.9em; font-weight:400; color:var(--ink-soft); line-height:1.35; }
</style>
