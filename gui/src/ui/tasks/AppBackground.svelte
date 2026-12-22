<script lang="ts">
  import { backgrounds, preparePhoto, type Background } from "../../app-layout";
  import type { AppLibrary } from "../../app-library.svelte";
  import AppWallpaper from "./AppWallpaper.svelte";
  import Icon from "./Icon.svelte";
  let { library, fleet, trigger = true }: { library: AppLibrary; fleet: boolean; trigger?: boolean } = $props();
  let dialog = $state<HTMLDialogElement>(),
    picker = $state<HTMLInputElement>();
  let draft = $state.raw<Background>({ preset: "Default" }),
    busy = $state(false),
    error = $state("");
  let revision = 0;
  let target = $state.raw<ReturnType<AppLibrary["editBackground"]>>();
  export function open(id = library.activeLayout) {
    target = library.editBackground(id);
    draft = target.value;
    error = "";
    dialog?.showModal();
  }
  async function photo(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const token = ++revision;
    busy = true;
    error = "";
    try {
      const value = await preparePhoto(file);
      if (token === revision) draft = value;
    } catch (err) {
      if (token === revision)
        error = err instanceof DOMException ? "Couldn’t open this photo. Try another." : String(err);
    } finally {
      if (token === revision) busy = false;
    }
  }
  async function apply() {
    if (busy || !target) return;
    busy = true;
    try {
      await target.save(draft);
      dialog?.close();
    } catch (err) {
      error = String(err);
    } finally {
      busy = false;
    }
  }
</script>

{#if trigger}
  <button class="btn small" disabled={!library.ready} aria-label="Background" title="Background" onclick={() => open()}
    ><Icon name="picture" size={17} /><span>Background</span></button
  >
{/if}
<dialog
  bind:this={dialog}
  aria-label="AllMyStuff background"
  onclose={() => {
    revision++;
    busy = false;
    target = undefined;
    draft = { preset: "Default" };
  }}
>
  <h2>Background for <bdi>{target?.name}</bdi></h2>
  <div class="preview"><AppWallpaper value={draft} /></div>
  <div class="options">
    {#each backgrounds as preset}
      <button
        disabled={busy}
        aria-pressed={"preset" in draft && draft.preset === preset}
        onclick={() => {
          draft = { preset };
          error = "";
        }}
      >
        <span class="sample"><AppWallpaper value={{ preset }} miniature /></span>{preset}
      </button>
    {/each}
  </div>
  <input
    hidden
    bind:this={picker}
    type="file"
    accept="image/jpeg,image/png,image/webp"
    onchange={(e) => photo(e.currentTarget)}
  />
  <button class="btn small" disabled={busy} onclick={() => picker?.click()}
    ><Icon name="photos" size={16} />Choose photo</button
  >
  <p>
    {fleet
      ? "Applies to every device using this layout. Other layouts keep their own backgrounds."
      : "Applies only to this layout on this device."}
    {#if "photo" in draft}
      {fleet
        ? "Your fleet receives a resized copy without the original file name or photo metadata."
        : "A resized copy stays on this device."}{/if}
  </p>
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="buttons">
    <button class="btn" onclick={() => dialog?.close()} disabled={busy}>Cancel</button>
    <button class="btn primary" disabled={busy} onclick={apply}
      >{busy ? "Working…" : "Apply to layout"}</button
    >
  </div>
</dialog>

<style>
  dialog {
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1.35rem;
    margin: auto;
    width: min(27rem, 94vw);
    padding: 1.35rem;
    max-height: 90dvh;
  }
  dialog::backdrop {
    background: #060514aa;
  }
  .preview,
  .sample {
    display: block;
    position: relative;
    overflow: hidden;
    border-radius: 0.7rem;
  }
  .preview {
    height: clamp(5rem, 20dvh, 11rem);
    border: 1px solid var(--line-strong);
  }
  h2 {
    margin: 0 0 0.8rem;
    overflow-wrap: anywhere;
    font-size: 1.25rem;
  }
  .options {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.65rem;
    margin: 1rem 0;
  }
  .sample {
    height: clamp(2.3rem, 6dvh, 3.5rem);
    margin: 0.22rem;
    border: 1px solid #ffffff30;
  }
  .options button {
    background: none;
    border: 0;
    color: var(--ink-soft);
    padding: 0;
    font-size: 0.86rem;
  }
  .options button[aria-pressed="true"] {
    color: var(--ink);
  }
  [aria-pressed="true"] .sample {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 0.6rem;
    flex-wrap: wrap;
  }
  p {
    color: var(--ink-soft);
    line-height: 1.4;
    font-size: 0.9rem;
  }
  [role="alert"] {
    color: var(--warn);
  }
  @container tasks (max-width:49em) {
    button.btn.small > span {
      display: none;
    }
  }
</style>
