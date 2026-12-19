<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { appearance, automatic, deviceArt, previewAppearance, saveAppearance } from "../device-appearance.svelte";
  import { iconGroups, palette, type Appearance } from "../device-map";
  import { displayName, type MeshNode } from "../types";
  import DeviceArt from "./DeviceArt.svelte";

  let { node }: { node: MeshNode } = $props();
  let dialog: HTMLDialogElement;
  let draft = $state<Appearance>({ icon: "desktop" });
  let error = $state("");
  let saving = $state(false);
  let scope = $state<string>();
  let reset = $state(false);
  onMount(() => {
    scope = app.deviceStyles?.scope;
    draft = { ...deviceArt(node) };
    dialog.showModal();
    return previewAppearance(node, () => draft);
  });
  function choose(channel: "color" | "trim", color?: string) {
    reset = false;
    draft[channel] = color;
    if (!draft.color) draft.trim = undefined;
  }
  async function save() {
    if (saving) return;
    saving = true;
    try { await saveAppearance(node, reset ? null : { ...draft }, scope); }
    catch (reason) { error = reason instanceof Error ? reason.message : String(reason); }
    finally { saving = false; }
  }
</script>
<dialog bind:this={dialog} aria-label="Device appearance" onclose={() => appearance.editing = null}>
  <header>
    <div class="sample"><DeviceArt art={draft}/></div>
    <div><h3>{displayName(node)}</h3><small>{scope ? "Visible to everyone who can see this device" : "Shown on this device only"}</small></div>
    <button class="btn small" aria-label="Close" onclick={() => dialog.close()}>✕</button>
  </header>
  <section inert={saving}>
    {#each Object.entries(iconGroups) as [category, choices]}
      <div class="choices" role="group" aria-label={category}>
        <strong>{category}</strong>
        {#each Object.entries(choices) as [icon, label]}
          <button title={label} aria-label={label} aria-pressed={draft.icon === icon}
            onclick={() => { draft.icon = icon; reset = false; }}>
            <DeviceArt art={{...draft, icon}}/>
          </button>
        {/each}
      </div>
    {/each}
    {#snippet colors(channel: "color" | "trim", label: string)}
      <div class="colors" role="group" aria-label={label}>
        <strong>{label}</strong>
        <button title="Automatic {label}" aria-pressed={!draft[channel]} onclick={() => choose(channel)}>∕</button>
        {#each palette as color}
          <button title={color} aria-label="{label} {color}" aria-pressed={draft[channel] === color}
            style:background={color} onclick={() => choose(channel, color)}></button>
        {/each}
        <input type="color" title="Custom {label}" aria-label="Custom {label}" value={draft[channel] ?? "#a6adc8"}
          oninput={e => choose(channel, e.currentTarget.value)} />
      </div>
    {/snippet}
    {@render colors("color", "Color")}
    {#if draft.color}{@render colors("trim", "Trim")}{/if}
    {#if error}<p role="alert">{error}</p>{/if}
  </section>
  <footer>
    <button class="btn small" disabled={saving} onclick={() => { draft = automatic(node); reset = true; }}>Use default</button>
    <button class="btn primary" disabled={saving} onclick={save}>{saving ? "Saving…" : "Done"}</button>
  </footer>
</dialog>
<style>
  dialog { width:min(440px,96vw); max-height:94vh; padding:0; border:1px solid var(--line-strong); border-radius:18px; background:var(--surface); color:var(--ink); box-shadow:var(--shadow-lg); }
  dialog::backdrop {background:#06051152}
  header,footer {position:sticky; background:var(--surface); display:flex; align-items:center; gap:12px; padding:12px 16px; z-index:1}
  header {top:0;border-bottom:1px solid var(--line)}
  header div {min-width:0}
  .sample {width:62px;height:54px;flex:none}
  h3 {margin:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis}
  small,strong {color:var(--ink-dim);font-size:.83rem}
  header button {margin-left:auto}
  section {padding:12px}
  .choices,.colors {display:grid;grid-template-columns: minmax(54px,1.5fr) repeat(5,1fr);align-items:center;gap:4px;margin-bottom:4px}
  section button {background:transparent;border:1px solid transparent; border-radius:9px;padding:5px;cursor:pointer;color:inherit;min-width:0}
  .choices button {height:48px}
  .choices button:hover {background:var(--surface-2)}
  .choices button[aria-pressed=true] {border-color:var(--accent); background:var(--accent-soft)}
  .colors {grid-template-columns: minmax(48px,1fr) repeat(12,minmax(0,24px));gap:3px;margin-top:12px}
  .colors button,.colors input {padding:0;width:100%;aspect-ratio:1;height:auto;border-radius:50%;border:1px solid var(--line-strong);cursor:pointer}
  .colors :is(button:hover,[aria-pressed=true]) {outline:1px solid var(--ink);outline-offset:1px}
  footer {bottom:0;justify-content:space-between;border-top:1px solid var(--line)}
  @media(max-width:400px){.colors{grid-template-columns:repeat(6,1fr);gap:6px}.colors strong{grid-column:1/-1}.colors button,.colors input{width:27px}}
</style>
