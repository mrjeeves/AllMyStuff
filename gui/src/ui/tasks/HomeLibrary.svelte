<script lang="ts">
  import { tick } from "svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { AppGroup } from "../../app-layout";
  import type { AppTile } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import { mayShare } from "../../fleet-apps";

  let { library, tiles, fleet, shareApp }: {
    library: AppLibrary; tiles: AppTile[]; fleet: boolean;
    shareApp:(id:string) => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let query = $state("");
  let busy = $state(false);
  let showing = $state(false);
  let error = $state("");
  let target = $state.raw<{ key: string; title: string; group?: AppGroup }>();
  const matches = $derived(
    tiles.filter(t => t.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
      .sort((a, b) => a.title.localeCompare(b.title))
  );

  export async function show(card?: typeof target) {
    if (busy) return;
    target = card;
    showing = true;
    query = error = "";
    await tick();
    if (!dialog?.isConnected) return;
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  async function apply(change: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await change();
      dialog.close();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="library-title" closedby="any" onclose={() => { showing = false; target = undefined; }}>
  {#if target}
    {@const card = target}
    <h2 id="library-title">{card.group ? "Ungroup" : "Remove"} “{card.title}”{card.group ? "?" : " from Home?"}</h2>
    <p>
      {card.group
        ? "The apps will appear separately on Home."
        : "The app stays installed. Open it or add it back from Apps → App Library."}
      {fleet ? "Changes sync across devices using this layout or a linked page." : "This changes the current layout."}
    </p>
    <div class="actions">
      <button class="btn" disabled={busy} onclick={() => dialog.close()}>Cancel</button>
      <button class="btn primary" disabled={busy}
        onclick={() => apply(() => card.group
          ? library.saveGroup(card.group, card.title, [])
          : library.showOnHome(card.key, false))}>
        {card.group ? "Ungroup" : "Remove from Home"}
      </button>
    </div>
  {:else if showing}
    <div class="actions">
      <h2 id="library-title">App Library</h2>
      <button class="btn small" onclick={() => dialog.close()}>Done</button>
    </div>
    <input type="search" aria-label="Search App Library" placeholder="Search apps" bind:value={query} />
    <div class="list">
      {#each matches as tile (tile.key)}
        <div class="entry">
          <button class="launch" disabled={busy} onclick={() => { dialog.close(); tile.run(); }}>
            <AppIcon id={tile.icon} size={38} />
            <span>{tile.title}</span>
          </button>
          {#if tile.sharing && mayShare(tile.sharing.record)}
            <button class="btn small" aria-label={"Share " + tile.title} disabled={busy}
              onclick={() => { dialog.close(); shareApp(tile.sharing!.record.app.id); }}>Share</button>
          {/if}
          {#if library.hidden.has(tile.key)}
            <button class="btn small" disabled={busy} aria-label={"Add " + tile.title + " to Home"}
              onclick={() => apply(() => library.showOnHome(tile.key, true))}>Add to Home</button>
          {/if}
        </div>
      {:else}
        <p>No matching apps</p>
      {/each}
    </div>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</dialog>

<style>
  dialog {
    margin: auto;
    width: min(28rem, 94vw);
    max-height: 90dvh;
    padding: 1.1rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1.35rem;
  }
  dialog::backdrop { background: #060514ac; backdrop-filter: blur(7px); }
  h2 { margin: 0; font-size: 1.25rem; overflow-wrap: anywhere; }
  .actions, .entry, .launch {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }
  .actions { flex-wrap: wrap; }
  input {
    width: 100%;
    margin: 1rem 0 0.5rem;
    border: 1px solid var(--line-strong);
    border-radius: 0.8rem;
    padding: 0.75rem;
    background: var(--bg);
    font: inherit;
    color: inherit;
  }
  .list { max-height: 55dvh; overflow-y: auto; }
  .entry { border-bottom: 1px solid var(--line); }
  .launch {
    flex: 1;
    justify-content: flex-start;
    border: 0;
    border-radius: 0.7rem;
    color: inherit;
    background: none;
    padding: 0.5rem 0.25rem;
    font: inherit;
    font-weight: 600;
    text-align: start;
    overflow-wrap: anywhere;
  }
  .launch:focus-visible { outline-offset: -2px; }
  .launch:hover { background: var(--surface-2); }
</style>
