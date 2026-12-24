<script lang="ts">
  import { app } from "../../store.svelte";
  import type { MeshCard } from "../../mesh-card";
  import MeshCardSummary from "./MeshCardSummary.svelte";

  let {card, text}: {card:MeshCard; text:string} = $props();
  let busy = $state(false), error = $state("");
  const action = $derived(app.meshCardAction(card));
  const active = $derived(action === "Active");
  async function accept() {
    if (busy) return;
    busy = true;
    error = "";
    try { await app.acceptMeshCard(text); }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  }
</script>
<button class="invite" class:active disabled={busy || active || action==="Private mesh"} onclick={accept}>
  <MeshCardSummary mesh={card.mesh} venues={card.venues}/>
  <span class="action">{busy ? "Connecting…" : active ? "Active on this device" : action}</span>
</button>
{#if error}<small role="alert">{error}</small>{/if}
<style>
  .invite {display:grid;grid-template-columns:minmax(0,1fr);gap:.65em;
    text-align:left;width:min(18em,100%);padding:.9em;border:1px solid var(--line-strong);border-radius:1em;
    background:var(--surface);color:var(--ink);font:inherit;white-space:normal;cursor:pointer}
  .action {text-align:center;border-radius:2em;font-weight:650;color:white;background:#7351cb;padding:.5em .8em;font-size:.9em}
  button:disabled {cursor:default}
  button:enabled:hover .action {background:#805cdb}
  .active .action {background:#19b89822;color:var(--ink)}
  [role=alert] {display:block;color:inherit;max-width:19em;white-space:normal}
</style>
