<script lang="ts">
  import { app } from "../../store.svelte";
  import type { MeshCard } from "../../mesh-card";
  import { exportMeshCard } from "../../network-settings";
  import { exportNetworkFile } from "../../tauri";
  import Icon from "./Icon.svelte";
  import MeshCardSummary from "./MeshCardSummary.svelte";

  let {card, text}: {card:MeshCard; text:string} = $props();
  let busy = $state(false), error = $state("");
  let saving = $state(false), saved = $state(false);
  async function download() {
    if (saving) return;
    saving = true;
    error = "";
    try {
      saved = !!await exportNetworkFile(card.mesh + ".network-settings.json",exportMeshCard(card));
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { saving = false; }
  }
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
<div class="invite" class:active>
  <button type="button" class="join" disabled={busy || active || action==="Private mesh"} onclick={accept}>
    <MeshCardSummary mesh={card.mesh} venues={card.venues}/>
    <span class="action">{busy ? "Connecting…" : active ? "Active on this device" : action}</span>
  </button>
  <button type="button" class="download" disabled={saving} onclick={download}>
    <Icon name="download" size={16}/>{saving ? "Saving…" : saved ? "Download again" : "Download mesh"}
  </button>
</div>
{#if error}<small role="alert">{error}</small>{/if}
<style>
  .invite {width:min(18em,100%);box-sizing:border-box;border:1px solid var(--line-strong);border-radius:1em;
    background:var(--surface);color:var(--ink);white-space:normal}
  button {width:100%;background:none;border:0;color:inherit;font:inherit;cursor:pointer;border-radius:1em}
  .join {display:grid;grid-template-columns:minmax(0,1fr);gap:.65em;padding:.9em .9em 0;text-align:left}
  .download {display:flex;align-items:center;justify-content:center;gap:.45em;font-size:.85em;padding:.8em;color:var(--ink-soft)}
  .download:hover {color:var(--accent-ink)}
  .action {text-align:center;border-radius:2em;font-weight:650;color:white;background:#7351cb;padding:.5em .8em;font-size:.9em}
  button:disabled {cursor:default}
  button:enabled:hover .action {background:#805cdb}
  .active .action {background:#19b89822;color:var(--ink)}
  [role=alert] {display:block;color:inherit;max-width:19em;white-space:normal}
</style>
