<script lang="ts">
  import { app } from "../../store.svelte";
  import type { MeshCard } from "../../mesh-card";
  import { exportMeshCard } from "../../network-settings";
  import { exportNetworkFile } from "../../tauri";
  import Icon from "./Icon.svelte";
  import MeshCardSummary from "./MeshCardSummary.svelte";

  let {card, text}: {card:MeshCard; text:string} = $props();
  let busy = $state(false), error = $state("");
  let saving = $state(false);
  async function download() {
    if (saving) return;
    saving = true;
    error = "";
    try {
      if (await exportNetworkFile(card.mesh + ".network-settings.json", exportMeshCard(card))) {
        app.toast("ok", app.browserWorkspace ? "Mesh download started" : "Mesh exported");
      }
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
<div class="invite" role="group" aria-label={"Mesh invitation " + card.mesh}>
  <MeshCardSummary mesh={card.mesh} venues={card.venues}/>
  <button type="button" class:active disabled={busy || active || action==="Private mesh"} onclick={accept}>
    {#if action==="Join Mesh"}<Icon name="add" size={16}/>
    {:else if action==="Activate Mesh"}<Icon name="power" size={16}/>{/if}
    {busy ? "Connecting…" : active ? "Active on this device" : action}
  </button>
  <span class="or">OR:</span>
  <button type="button" disabled={saving} onclick={download}>
    <Icon name="download" size={16}/>{saving ? "Exporting…" : "Export Mesh"}
  </button>
</div>
{#if error}<small role="alert">{error}</small>{/if}
<style>
  .invite {display:grid;grid-template-columns:minmax(0,1fr);gap:.55em;padding:.9em;
    width:min(18em,100%);box-sizing:border-box;border:1px solid var(--line-strong);border-radius:1em;
    background:var(--surface);color:var(--ink);white-space:normal}
  button {display:flex;align-items:center;justify-content:center;gap:.45em;
    min-height:2.75em;padding:.5em .8em;border:0;border-radius:2em;cursor:pointer;
    font:inherit;font-size:.9em;font-weight:650;color:white;background:#7351cb}
  button:enabled:hover {background:#805cdb}
  button:disabled {cursor:default}
  button.active {background:#19b89822;color:var(--ink)}
  .or {display:flex;align-items:center;gap:.8em;font-size:.75em;font-weight:650;color:var(--muted)}
  .or::before,.or::after {content:"";flex:1;height:1px;background:var(--line-strong)}
  [role=alert] {display:block;color:inherit;max-width:19em;white-space:normal}
</style>
