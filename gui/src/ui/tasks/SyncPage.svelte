<script lang="ts">
  import type { AppLibrary } from "../../app-library.svelte";
  import type { PageSelection } from "../../page-frames";
  import Icon from "./Icon.svelte";

  let { library, layouts }: { library: AppLibrary; layouts: () => void } = $props();
  let dialog: HTMLDialogElement;
  let selection = $state.raw<PageSelection>();
  let choices = $state.raw<ReturnType<AppLibrary["pageChoices"]>>([]);
  let selected = $state<string[]>([]);
  let active = $state("");
  let busy = $state(false);
  let error = $state("");
  const current = $derived(library.layouts.find((l) => l.id === active)?.name ?? "Home");
  const linked = $derived(choices.some((c) => c.checked));
  const changed = $derived(choices.some((c) => c.checked !== selected.includes(c.id)));

  export function open(page: PageSelection) {
    error = "";
    selection = page;
    active = library.activeLayout;
    choices = library.pageChoices(page.frame);
    selected = choices.filter((c) => c.checked).map((c) => c.id);
    dialog.showModal();
  }
  async function save(release = false) {
    if (busy || !selection) return;
    busy = true;
    try {
      if (
        active !== library.activeLayout ||
        JSON.stringify(choices) !== JSON.stringify(library.pageChoices(selection.frame))
      )
        throw Error("Layouts changed. Reopen Sync Page to review them.");
      if (release) await library.releasePage(selection.frame);
      else await library.syncPage(selection, selected);
      dialog.close();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="sync-page-title"
  oncancel={(e) => {
    if (busy) e.preventDefault();
  }}
>
  {#if selection}
    <header>
      <span class="mark"><Icon name="refresh" size={22} /></span>
      <div>
        <h2 id="sync-page-title">Sync Page</h2>
        <p>{current} · Page {selection.index + 1}</p>
      </div>
    </header>
    {#if choices.length}
      <p>
        Keep these apps and widgets together on one page. Changes in any selected layout update the others.
      </p>
      <fieldset disabled={busy}>
        <legend>Sync with</legend>
        {#each choices as item (item.id)}
          <label class:checked={selected.includes(item.id)}>
            <Icon name="apps" size={18} />
            <span
              >{item.name}{#if item.busy}<small>Linked to another layout</small>{/if}</span
            >
            <input type="checkbox" value={item.id} bind:group={selected} disabled={item.busy} />
          </label>
        {/each}
      </fieldset>
      <p class="note">
        {#if linked}Uncheck a layout to leave it with its own copy.{:else}On smaller screens, scroll down to
          see the whole page.{/if} Quick launch stays separate.
      </p>
    {:else}
      <p>Save another layout first. Then you can keep this page in sync across both layouts.</p>
    {/if}
    {#if selection.frame && !linked}
      <button class="btn small" disabled={busy} onclick={() => save(true)}>Return to regular pages</button>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    <footer>
      <button class="btn" disabled={busy} onclick={() => dialog.close()}>Cancel</button>
      {#if choices.length}
        <button class="btn primary" disabled={busy || !changed} onclick={() => save()}
          >{busy ? "Saving…" : selected.length ? "Save" : "Stop syncing"}</button
        >
      {:else}
        <button
          class="btn primary"
          onclick={() => {
            dialog.close();
            layouts();
          }}>Open Layouts</button
        >
      {/if}
    </footer>
  {/if}
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    border-radius: 1.3rem;
    margin: auto;
    padding: clamp(1rem, 4vw, 1.5rem);
    width: min(26rem, 92vw);
    max-height: 90dvh;
    box-shadow: var(--shadow-lg);
    overflow: auto;
    overscroll-behavior: contain;
  }
  dialog::backdrop {
    background: #060514ac;
  }
  header,
  footer,
  label,
  .mark {
    display: flex;
    align-items: center;
    gap: 0.8rem;
  }
  h2 {
    font-size: 1.3rem;
    margin: 0;
  }
  .mark {
    justify-content: center;
    flex: none;
    width: 2.9rem;
    height: 2.9rem;
    border-radius: 1rem;
    color: var(--accent-ink);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  p,
  small {
    color: var(--ink-soft);
    line-height: 1.42;
    font-size: 0.93rem;
    overflow-wrap: anywhere;
  }
  header p {
    margin: 0.1rem 0 0;
    color: var(--accent-ink);
  }
  fieldset {
    margin: 1.1rem 0 0;
    padding: 0;
    border: 0;
    min-width: 0;
    max-height: 36dvh;
    overflow: auto;
  }
  legend {
    font-weight: 700;
    padding: 0 0 0.55rem;
  }
  label {
    border: 1px solid var(--line-strong);
    border-radius: 0.9rem;
    padding: 0.8rem;
    cursor: pointer;
    margin-bottom: 0.4rem;
  }
  .checked {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  label span {
    flex: 1;
    overflow-wrap: anywhere;
    font-weight: 600;
  }
  small {
    display: block;
    font-weight: 400;
  }
  input {
    width: 1.25rem;
    height: 1.25rem;
    accent-color: var(--accent);
    cursor: pointer;
  }
  .note {
    font-size: 0.86rem;
    margin: 0.45rem 0 1rem;
  }
  [role="alert"] {
    color: var(--warn);
  }
  footer {
    justify-content: flex-end;
    flex-wrap: wrap;
    margin-top: 1.25rem;
    gap: 0.55rem;
  }
</style>
