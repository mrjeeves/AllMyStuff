<script lang="ts">
  import { libraryView } from "../../library-window.svelte";
  import { app } from "../../store.svelte";
  import type { Installation } from "../../fleet-apps";
  import type { SwitchReview, SwitchData } from "../../library-switch";
  let { review, next, fleet, disabled, data = $bindable() }: {
    review: SwitchReview; next: Installation; fleet: boolean; disabled: boolean; data: SwitchData;
  } = $props();
  const old = $derived(review.previous);
  const sender = $derived(old.receivedFrom);
  const previousSource = $derived(sender
    ? libraryView.current.fleets.find(f=>f.apps.some(a=>a.device===sender))?.title
      ?? app.machineByAnyId(sender)?.label ?? review.from
    : review.from);
  const compatible = $derived(old.app.view === next.app.view);
</script>

<section aria-label="Change update source">
  <div class="route">
    <span>Installed</span><b>{previousSource} · v{old.app.version}</b>
    <span>Switch to</span><b>{review.to} · v{next.app.version}</b>
  </div>
  <p>{fleet ? "Switches your whole fleet." : "Switches this device."} Future updates come from {review.to}.</p>
  {#if old.source === "own" || old.customizedFrom}
    <p class="warning">This replaces {old.source === "own" ? "your original" : "your edited copy"} of {old.app.name}. Save a copy first if you want both.</p>
  {:else if old.app.name!==next.app.name}
    <p class="warning">This replaces {old.app.name} with {next.app.name}.</p>
  {/if}
  {#if old.binding || old.folder || old.attachments}
    <p>Set up connections again after switching.</p>
  {/if}
  <fieldset {disabled}>
    <legend>App data</legend>
    <label class:chosen={data==="keep"}>
      <input type="radio" value="keep" bind:group={data} disabled={!compatible}/>
      <span><b>Keep data</b>
        <small>{!compatible ? "These apps use different types of data." : old.app.view==="checklist"
          ? "This copy can read and change your list."
          : "This copy can read and change your saves and documents."}</small>
      </span>
    </label>
    <label class:chosen={data==="clear"} class:clear={data==="clear"}>
      <input type="radio" value="clear" bind:group={data}/>
      <span><b>Clear data</b>
        <small>{old.app.view==="checklist" ? "Erase your checklist" : "Erase this app’s saves and documents"} and start over.</small>
      </span>
    </label>
  </fieldset>
</section>
<style>
  section {margin-block:1rem;overflow-wrap:anywhere}
  .route {border:1px solid var(--line);border-radius:1rem;background:var(--surface-2);
    display:grid;grid-template-columns:auto 1fr;gap:.5rem 1rem;padding:.86rem 1rem;align-items:baseline}
  .route span, small, p {color:var(--ink-soft);font-size:.88em}
  .route b {text-align:right}
  .route b:last-child {color:var(--link)}
  p {margin:.6em .2em;line-height:1.4}
  .warning,.clear b {color:#ffca7d}
  fieldset {border:0;padding:0;margin:1rem 0 0;min-width:0}
  legend {font-weight:700}
  label {display:flex;align-items:center;gap:.85rem;border:1px solid var(--line);border-radius:.92rem;
    padding:.76rem .94rem;margin-top:.5rem;cursor:pointer}
  label:has(input:disabled) {opacity:.6;cursor:default}
  .chosen {border-color:var(--accent);background:var(--accent-soft)}
  .chosen.clear {border-color:#e6ad62;background:#f1a44512}
  input {accent-color:var(--accent);width:1.1rem;height:1.1rem;flex:none;margin:0}
  small {display:block;line-height:1.35;margin-top:.15em}
</style>
