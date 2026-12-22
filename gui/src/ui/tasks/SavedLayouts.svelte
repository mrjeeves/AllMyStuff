<script lang="ts">
  import type { AppLibrary } from "../../app-library.svelte";
  import AppWallpaper from "./AppWallpaper.svelte";
  import Icon from "./Icon.svelte";

  let { library, close, dismiss, editBackground }: {
    library: AppLibrary; close: () => void; dismiss: () => void; editBackground: (id: string) => void;
  } = $props();
  let action = $state<"new" | "rename" | "delete" | "">("");
  let id = $state(""),
    name = $state(""),
    error = $state(""),
    busy = $state(false);
  let input = $state<HTMLInputElement>();

  function start(next: typeof action, target = "", label = "") {
    action = next;
    id = target;
    name = label;
    error = "";
    if (next === "new" || next === "rename") requestAnimationFrame(() => input?.select());
  }
  async function submit() {
    if (busy) return;
    busy = true;
    try {
      if (action === "delete") await library.deleteLayout(id);
      else await library.saveLayout(name, id);
      start("");
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="layouts" role="group" aria-label="Saved layouts">
  <button class="btn" onclick={close}><Icon name="back" size={16} /> Layouts</button>
  {#if action}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {#if action === "delete"}
        <strong>Delete {name} for everyone?</strong>
        <p>Devices using it will return to Home. Apps and their data stay in place.</p>
      {:else}
        <label
          >{action === "new" ? "Save current layout as" : "Rename for everyone"}
          <input bind:this={input} bind:value={name} maxlength="40" placeholder="Studio" required />
        </label>
        {#if action === "new"}<p>This copy becomes the default on this device.</p>{/if}
      {/if}
      <div class="row">
        <button class="btn" type="button" disabled={busy} onclick={() => start("")}>Cancel</button>
        <button class="btn primary" disabled={busy || !name.trim()}
          >{action === "delete" ? "Delete" : "Save"}</button
        >
      </div>
    </form>
  {:else}
    <p>Choose a layout for this device. Tap its thumbnail to change the background for everyone using it.</p>
    {#each [{ id: "", name: "Home" }, ...library.layouts] as item (item.id)}
      <div class="row">
        <button class="swatch" aria-label={"Change background for " + item.name}
          title={"Change background for " + item.name} onclick={() => editBackground(item.id)}>
          <AppWallpaper value={library.backgroundFor(item.id)} miniature />
        </button>
        <button
          class="btn pick"
          aria-pressed={library.activeLayout === item.id}
          onclick={() => {
            try {
              library.selectLayout(item.id);
              dismiss();
            } catch (e) {
              error = String(e);
            }
          }}
        >
          <span>{item.name}</span>
          {#if library.activeLayout === item.id}<span aria-hidden="true">✓</span>{/if}
        </button>
        {#if item.id}
          <button
            class="btn icon"
            aria-label={"Rename " + item.name}
            onclick={() => start("rename", item.id, item.name)}><Icon name="edit" size={16} /></button
          >
          <button
            class="btn icon"
            aria-label={"Delete " + item.name}
            onclick={() => start("delete", item.id, item.name)}><Icon name="trash" size={16} /></button
          >
        {/if}
      </div>
    {/each}
    <button class="btn" onclick={() => start("new")}><Icon name="add" size={18} />Save current layout</button>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
  .layouts,
  form,
  label {
    display: grid;
    gap: 0.6rem;
    min-width: 0;
  }
  .layouts {
    padding: 0.35rem;
  }
  .row {
    display: flex;
    gap: 0.3rem;
  }
  .btn {
    min-height: 44px;
    justify-content: flex-start;
  }
  .pick {
    flex: 1;
    min-width: 0;
    justify-content: space-between;
  }
  .swatch {
    position: relative;
    flex: 0 0 44px;
    min-height: 44px;
    overflow: hidden;
    border: 1px solid var(--line-strong);
    border-radius: .75rem;
    background: var(--bg);
  }
  .swatch:is(:hover, :focus-visible) { border-color: var(--accent); }
  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pick[aria-pressed="true"] {
    border-color: var(--accent);
  }
  .icon {
    width: 42px;
    justify-content: center;
  }
  p {
    font-size: 0.87rem;
    color: var(--ink-soft);
    line-height: 1.45;
    margin: 0.25rem;
  }
  form {
    padding: 0.4rem;
  }
  input {
    width: 100%;
    min-width: 0;
    min-height: 42px;
    border-radius: 0.7rem;
    border: 1px solid var(--line-strong);
    padding: 0.6rem;
    background: var(--surface-2);
    font: inherit;
    color: var(--ink);
  }
  strong {
    overflow-wrap: anywhere;
  }
</style>
