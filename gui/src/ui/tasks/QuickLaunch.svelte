<script lang="ts">
  import { tick } from "svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import AppIcon from "./AppIcon.svelte";
  import IconProgress from "./IconProgress.svelte";
  import DownloadBadge from "./DownloadBadge.svelte";
  import { activities, activityLabel, compactLabel } from "../../app-activity";
  import AppBadge from "./AppBadge.svelte";
  import Icon from "./Icon.svelte";

  import type { AppTile } from "./catalog";
  let {
    library,
    tiles,
    editing,
    blocked = false,
    selected,
    over,
    pin: pinSelected,
    busy,
  }: {
    library: AppLibrary;
    tiles: AppTile[];
    editing: boolean;
    blocked?: boolean;
    selected: string;
    over: string;
    pin: (slot: number, key: string) => void;
    busy: boolean;
  } = $props();
  const canPin = $derived(!!selected && tiles.some((tile) => tile.key === selected));
  let picker: HTMLDialogElement;
  let slot = $state(0);
  let choosing = $state(false);
  let saving = $state(false);
  let error = $state("");
  const order = $derived(library.shortcuts);
  const visible = $derived(editing ? order.length : order.filter(Boolean).length);
  const choices = $derived([...tiles].sort((a, b) => a.title.localeCompare(b.title)));
  const captions: Record<string, string> = { files: "Files", remote: "Remote" };

  async function press(tile: AppTile | undefined, index: number) {
    if (!editing) return tile?.run();
    if (canPin) return pinSelected(index, selected);
    await replace(index);
  }

  export async function replace(index: number) {
    error = "";
    slot = index;
    choosing = true;
    await tick();
    if (!picker?.isConnected) return;
    picker.showModal();
    picker.scrollTop = 0;
  }

  async function pin(key: string) {
    if (saving) return;
    saving = true;
    try {
      if (key !== order[slot]) await library.pin(slot, key);
      picker.close();
    } catch (e) {
      error = String(e);
    } finally {
      saving = false;
    }
  }
</script>

<div inert={blocked} style:--slots={visible} class="dock" class:empty={!visible} class:editing role="group" aria-label="Quick launch">
  {#each order as key, i}
    {@const tile = tiles.find((t) => t.key === key)}
    {#if tile}
      {@const job = activities.get(tile.key)}
      <button
        type="button"
        data-app={tile.key}
        aria-keyshortcuts="Shift+F10"
        class:held={canPin && selected === tile.key}
        data-drop={canPin ? "dock:" + i : undefined}
        class:over={over === "dock:" + i}
        disabled={editing && (busy || (!!selected && !canPin))}
        aria-label={(canPin
          ? "Replace shortcut " + (i + 1) + ", "
          : editing
            ? "Change shortcut " + (i + 1) + ", "
            : "") + tile.title + (job ? ", " + activityLabel(job) : "")}
        aria-busy={job ? true : undefined}
        title={editing ? "Change " + tile.title : job ? tile.title + " · " + activityLabel(job) : tile.title}
        onclick={() => void press(tile, i)}
      >
        <span class="image">
          <AppIcon id={tile.icon} size={42} />
          {#if job}<IconProgress {job}/>
          {:else if !editing && tile.bundle}<DownloadBadge bundle={tile.bundle} size={18}/>{/if}
          {#if tile.sharing?.kind}
            <AppBadge kind={tile.sharing.kind} caption={tile.sharing.caption} corner size={18} />
          {/if}
          {#if editing && (!selected || canPin)}<b><Icon name={canPin ? "pin" : "edit"} size={11} /></b>
          {:else if tile.badge}<b>{tile.badge}</b>{/if}
        </span>
        <span class="caption">{job ? compactLabel(job) : captions[key] ?? tile.title}</span>
      </button>
    {:else if editing}
      <button type="button" data-drop={canPin ? "dock:" + i : undefined}
        class:over={over === "dock:" + i} aria-label={"Add shortcut " + (i + 1)}
        disabled={busy || (!!selected && !canPin)} onclick={() => press(undefined, i)}>
        <span class="vacant"><Icon name="add" size={21} /></span>
        <span class="caption">Add</span>
      </button>
    {/if}
  {/each}
</div>

<dialog bind:this={picker} aria-label="Choose quick launch app" closedby="any" onclose={() => (choosing = false)}>
  {#if choosing}
    <div class="heading">
      <h2>Quick launch</h2>
      <button class="btn small" disabled={saving} aria-label="Close" onclick={() => picker.close()}>×</button>
    </div>
    <p>Choose an app for slot {slot + 1}. Choosing another shortcut swaps the two.</p>
    {#if error}<p role="alert">{error}</p>{/if}
    {#if order[slot]}
      <button class="choice remove" disabled={saving} onclick={() => pin("")}>
        <Icon name="close" size={22} /><span>Remove from Quick launch</span>
      </button>
    {/if}
    {#each choices as tile (tile.key)}
      {@const current = order.indexOf(tile.key)}
      <button
        class="choice"
        aria-label={tile.title}
        aria-pressed={current === slot}
        disabled={saving}
        onclick={() => pin(tile.key)}
      >
        <AppIcon id={tile.icon} size={34} /><span>{tile.title}</span>
        {#if current >= 0}<small>Slot {current + 1}</small>{/if}
      </button>
    {/each}
  {/if}
</dialog>

<style>
  .dock {
    display: grid;
    grid-template-columns: repeat(var(--slots), minmax(0, 1fr));
    align-self: center;
    width: min(100%, calc(var(--slots) * 5.6rem + 10px));
    background: color-mix(in srgb, var(--surface-2) 78%, transparent);
    border: 1px solid color-mix(in srgb, var(--ink) 14%, transparent);
    border-radius: 1.5rem;
    box-shadow:
      inset 0 1px 0 #fff1,
      0 3px 14px #0003;
    backdrop-filter: blur(18px);
    padding: 4px;
    margin-top: 8px;
  }
  .dock.empty { display: none; }
  .vacant {
    display: grid;
    place-items: center;
    width: min(42px, 100%);
    height: 42px;
    border: 1px dashed var(--ink-soft);
    border-radius: 13px;
  }
  .choice.remove { color: var(--accent-ink); }
  .dock button {
    -webkit-touch-callout: none;
    user-select: none;
    -webkit-user-select: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    border-radius: 1.25em;
    background: none;
    color: var(--ink);
    padding: 4px 1px;
    border: 0;
    font: inherit;
    min-width: 0;
  }
  .image {
    position: relative;
    display: flex;
  }
  .caption {
    font-size: clamp(10px, 3.5cqw, 0.82em);
    line-height: 1.15;
    font-weight: 650;
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dock button:hover,
  .choice:hover {
    background: var(--line);
  }
  .dock .over {
    background: var(--accent-soft);
    outline: 2px solid var(--accent-ink);
  }
  .editing button {
    cursor: grab;
    touch-action: none;
  }
  .dock .held { opacity: 0.4; }
  .dock button:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .dock button:active {
    transform: scale(0.95);
  }
  b {
    position: absolute;
    right: -5px;
    top: -4px;
    display: grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    border-radius: 10px;
    background: #bf1466;
    color: white;
    font-size: 11px;
    box-shadow: 0 1px 4px #0006;
  }
  .editing b {
    background: var(--accent-ink);
    color: var(--bg);
  }
  @container launcher (height < 350px) {
    .caption {
      display: none;
    }
    .dock {
      margin-top: 4px;
      padding-block: 0;
    }
  }
  dialog {
    margin: auto;
    width: min(94vw, 26rem);
    max-height: 85dvh;
    padding: 1rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1.25rem;
  }
  dialog::backdrop {
    background: #07061699;
    backdrop-filter: blur(5px);
  }
  .heading,
  .choice {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .heading {
    justify-content: space-between;
  }
  h2 {
    margin: 0;
  }
  p,
  small {
    color: var(--ink-soft);
  }
  [role="alert"] {
    color: var(--warn);
  }
  .choice {
    font: inherit;
    width: 100%;
    border: 0;
    border-radius: 0.7rem;
    background: none;
    color: inherit;
    padding: 0.5rem;
    text-align: left;
  }
  .choice span {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .choice[aria-pressed="true"] {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }
</style>
