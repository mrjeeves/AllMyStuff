<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import { validGroupName, type AppGroup } from "../../app-layout";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";
  import AppBackground from "./AppBackground.svelte";
  import AppWallpaper from "./AppWallpaper.svelte";
  import { appDrag, type Drag } from "./app-drag";
  type Tile = {
    key: string;
    icon: string;
    title: string;
    detail?: string;
    run: () => void;
    user?: boolean;
    badge?: number;
  };
  type Folder = {
    key: string;
    title: string;
    detail: string;
    group: AppGroup;
    items: Tile[];
    badge: number;
    user?: boolean;
  };
  let {
    library,
    tiles,
    fleet,
    manage,
    actions,
  }: { library: AppLibrary; tiles: Tile[]; fleet: boolean; manage: () => void; actions: Snippet } = $props();
  let dialog = $state<HTMLDialogElement>(),
    input = $state<HTMLInputElement>();
  let opened = $state(""),
    editing = $state(false),
    name = $state(""),
    selection = $state<string[]>([]);
  let original = $state.raw<AppGroup>(),
    drag = $state.raw<Drag | null>(null),
    busy = $state(false),
    error = $state("");
  const byKey = $derived(new Map(tiles.map((t) => [t.key, t])));
  const grouped = $derived(new Map(library.groups.flatMap((g) => g.members.map((key) => [key, g] as const))));
  const cards = $derived.by(() => {
    const result: (Tile | Folder)[] = [];
    for (const t of tiles) {
      const group = grouped.get(t.key);
      if (!group) result.push(t);
      else if (group.members[0] === t.key) {
        const items = group.members.map((k) => byKey.get(k)!);
        result.push({
          key: group.id,
          title: group.name,
          detail: items.length + " apps",
          badge: items.reduce((n, i) => n + (i.badge ?? 0), 0),
          group,
          items,
          user: t.user,
        });
      }
    }
    return result;
  });
  const free = $derived(tiles.filter((t) => !grouped.has(t.key)));
  const current = $derived(library.groups.find((g) => g.id === opened));
  const hasUsers = $derived(tiles.some((t) => t.user));
  const custom = $derived(!("preset" in library.background) || library.background.preset !== "Default");
  function open(group: AppGroup) {
    error = "";
    editing = false;
    opened = group.id;
    dialog?.showModal();
  }
  async function edit(group?: AppGroup, members?: string[]) {
    original = group;
    name = group?.name ?? "New group";
    selection = members ?? group?.members.slice() ?? [];
    editing = true;
    error = "";
    dialog?.showModal();
    await tick();
    input?.select();
  }
  async function save(group: AppGroup | undefined, title: string, members: string[]) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await library.saveGroup(group, title, members);
      dialog?.close();
    } catch (err) {
      error = String(err);
    } finally {
      busy = false;
    }
  }
  function drop(from: string, to: string) {
    const destination = cards.find((t) => t.key === to);
    if (!destination || !free.some((t) => t.key === from)) return;
    if ("group" in destination) {
      const group = destination.group;
      void save(group, group.name, [...group.members, from]);
    } else void edit(undefined, [to, from]);
  }
  function dismiss() {
    opened = "";
    editing = false;
    original = undefined;
    selection = [];
    error = "";
  }
</script>

<section class="canvas" class:custom>
  {#if custom}<AppWallpaper value={library.background} />{/if}
  <div
    class="launcher"
    use:appDrag={{ enabled: () => library.ready && !busy && !dialog?.open, paint: (v) => (drag = v), drop }}
  >
    <div class="head">
      <h1>Apps</h1>
      <div class="actions tools">
        <button
          class="btn small"
          title="New group"
          aria-label="New group"
          disabled={!library.ready || free.length < 2 || busy}
          onclick={() => edit()}
        >
          <Icon name="newFolder" size={17} /><span>New group</span>
        </button>
        <AppBackground {library} {fleet} />
        <button class="btn small" title="Manage apps" aria-label="Manage apps" onclick={manage}>
          <Icon name="edit" size={16} /><span>Manage apps</span>
        </button>
      </div>
    </div>
    {#if error && !dialog?.open}<p role="alert">{error}</p>{/if}
    {@render grid(false)}
    <div class="head user">
      <h2>User apps</h2>
      <div class="actions">{@render actions()}</div>
    </div>
    {#if library.error}<p role="alert">{library.error}</p>
    {:else if !library.ready}<p role="status">Loading apps…</p>
    {:else if !hasUsers}<p>Create a fleet app or open an invitation from someone else.</p>
    {:else if !cards.some((t) => t.user)}<p>Your installed apps are in groups above.</p>
    {:else}{@render grid(true)}{/if}
  </div>
</section>

{#snippet grid(user: boolean)}
  <div class="grid">
    {#each cards.filter((t) => !!t.user === user) as card (card.key)}
      <button
        class="tile"
        class:over={drag?.over === card.key}
        class:held={drag?.key === card.key}
        aria-label={"group" in card ? card.title + " group" : card.title}
        aria-describedby={"app-detail-" + card.key}
        data-app={"group" in card ? undefined : card.key}
        data-drop={card.key}
        onclick={() => ("group" in card ? open(card.group) : card.run())}
      >
        <span class="art">
          {#if "group" in card}
            <span class="folder" class:many={card.items.length > 4}>
              {#each card.items.slice(0, 9) as item}<AppIcon
                  id={item.icon}
                  size={card.items.length > 4 ? 14 : 21}
                />{/each}
            </span>
          {:else}
            <AppIcon id={card.icon} size={58} />
          {/if}
          {#if card.badge}<b>{card.badge}</b>{/if}
        </span>
        <strong>{card.title}</strong><small id={"app-detail-" + card.key}>{card.detail}</small>
      </button>
    {/each}
  </div>
{/snippet}

{#if drag && byKey.has(drag.key)}
  <div class="ghost" style:left={drag.x + "px"} style:top={drag.y + "px"}>
    <AppIcon id={byKey.get(drag.key)!.icon} size={64} />
  </div>
{/if}

<dialog bind:this={dialog} aria-labelledby="group-title" onclose={dismiss} closedby="any">
  <div class="head">
    <h2 id="group-title">{editing ? (original ? "Edit group" : "New group") : (current?.name ?? "App group")}</h2>
    <div class="actions">
      {#if current && !editing}<button class="btn small" onclick={() => edit(current)}>Edit</button>{/if}
      <button class="btn small close" aria-label="Close group" onclick={() => dialog?.close()}>×</button>
    </div>
  </div>
  {#if editing}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        if (validGroupName(name) && selection.length >= 2) void save(original, name, selection);
      }}
    >
      <input
        type="text"
        aria-label="Group name"
        bind:this={input}
        bind:value={name}
        maxlength="40"
        placeholder="Group name"
        required
      />
      <p>
        {original
          ? "Uncheck an app to move it out."
          : "Choose at least two apps, or drag one app onto another in Apps."}
        {fleet ? "Groups sync with this fleet." : "Groups stay on this device."}
      </p>
      <div class="options">
        {#each tiles.filter((t) => !grouped.has(t.key) || original?.members.includes(t.key)) as t (t.key)}
          <label
            ><AppIcon id={t.icon} size={32} /><span>{t.title}</span><input
              type="checkbox"
              bind:group={selection}
              value={t.key}
            /></label
          >
        {/each}
      </div>
      {#if original}<p>
          {selection.length < 2 ? "A group needs two apps. " : ""}Ungroup keeps every app and its data.
        </p>{/if}
      <div class="buttons">
        {#if original}<button
            type="button"
            class="btn"
            disabled={busy}
            onclick={() => original && save(original, original.name, [])}>Ungroup</button
          >{/if}
        <button class="btn primary" disabled={busy || !validGroupName(name) || selection.length < 2}
          >{original ? "Save" : "Create group"}</button
        >
      </div>
    </form>
  {:else if current}
    <div class="grid inside" class:pair={current.members.length === 2}>
      {#each current.members as key}
        {@const tile = byKey.get(key)}
        {#if tile}
          <button
            class="tile"
            aria-label={tile.title}
            onclick={() => {
              dialog?.close();
              tile.run();
            }}
          >
            <span class="art"
              ><AppIcon id={tile.icon} size={52} />{#if tile.badge}<b>{tile.badge}</b>{/if}</span
            ><strong>{tile.title}</strong>
          </button>
        {/if}
      {/each}
    </div>
  {:else if opened}<p>This group is no longer available.</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
</dialog>

<style>
  .canvas {
    min-height: 100%;
    position: relative;
    isolation: isolate;
  }
  .launcher {
    position: relative;
    max-width: 82em;
    margin: auto;
    padding: clamp(1em, 4cqw, 2.6em);
  }
  .head,
  .actions,
  .buttons {
    display: flex;
    align-items: center;
    gap: 0.7em;
    flex-wrap: wrap;
  }
  .head {
    justify-content: space-between;
    margin-bottom: 1.45em;
  }
  .head h2 {
    flex: 1;
    min-width: 4em;
    overflow-wrap: anywhere;
  }
  .buttons {
    justify-content: space-between;
    margin-top: 1rem;
  }
  .buttons .primary {
    margin-left: auto;
  }
  h1,
  h2 {
    margin: 0;
    letter-spacing: -0.035em;
  }
  h1 {
    font-size: 1.95em;
  }
  h2 {
    font-size: 1.42em;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1em 0.35em;
  }
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    background: none;
    border: none;
    border-radius: 1em;
    padding: 1.15em 0.35em;
    color: var(--ink);
    min-width: 0;
    font: inherit;
    gap: 0.25em;
    overflow-wrap: anywhere;
  }
  .tile strong {
    font-size: 1.08em;
  }

  .tile {
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    touch-action: manipulation;
  }
  .tile:hover,
  .options label:hover {
    background: var(--surface-2);
  }
  .tile.held {
    opacity: 0.4;
  }
  .tile.over {
    outline: 2px solid var(--accent-ink);
    background: var(--accent-soft);
  }
  .folder {
    display: grid;
    box-sizing: border-box;
    padding: 6px;
    gap: 2px;
    align-content: start;
    justify-content: center;
    grid-template-columns: repeat(2, 21px);
    height: 58px;
    width: 58px;
    border-radius: 24%;
    background: linear-gradient(145deg, #b5c4ff50, #b0a7ce35);
    box-shadow:
      inset 0 1px 1px #fff4,
      inset 0 -1px 2px #0003,
      0 3px 8px #09062130;
  }
  .folder.many {
    grid-template-columns: repeat(3, 14px);
  }
  .folder :global(svg) {
    pointer-events: none;
  }
  .ghost {
    position: fixed;
    transform: translate(-50%, -74%) rotate(5deg);
    filter: drop-shadow(0 6px 12px #0009);
    pointer-events: none;
    z-index: 55;
  }
  .art {
    position: relative;
    display: flex;
    margin-bottom: 0.65em;
  }
  .art b {
    position: absolute;
    top: -0.45em;
    right: -0.6em;
    min-width: 1.8em;
    border-radius: 1em;
    padding: 0.28em 0.4em;
    background: #bf1466;
    color: white;
    font-size: 0.92em;
    border: 2px solid var(--bg);
  }
  .user {
    margin-top: 1.35em;
    margin-bottom: 0.55em;
    padding-top: 1.4em;
    border-top: 1px solid var(--line-strong);
  }

  small,
  p {
    display: block;
    color: var(--ink-soft);
    line-height: 1.45;
  }
  small {
    font-size: 0.93em;
  }
  .custom .launcher {
    color: white;
    text-shadow: 0 1px 4px #0009;
  }
  .custom .tile,
  .custom .tile small,
  .custom p {
    color: white;
    text-shadow: 0 1px 4px #000a;
  }
  .custom .tile:hover {
    background: #18152a70;
  }
  .custom .user {
    border-color: #ffffff38;
  }
  [role="alert"] {
    color: var(--warn);
  }
  dialog {
    margin: auto;
    max-height: 90dvh;
    width: min(32rem, 94vw);
    padding: 1.2rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: 1.35rem;
  }
  dialog::backdrop {
    background: #060514ac;
    backdrop-filter: blur(7px);
  }
  .inside {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    font-size: 0.83rem;
  }
  .close {
    font-size: 1.2rem;
    height: 2.05rem;
    width: 2.05rem;
    padding: 0;
    justify-content: center;
  }
  dialog h2 {
    font-size: 1.3rem;
  }
  dialog p {
    font-size: 0.9rem;
  }
  input[type="text"] {
    width: 100%;
    font: inherit;
    font-size: 1rem;
    padding: 0.7rem;
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: 0.75rem;
    color: inherit;
  }
  .options {
    max-height: 41dvh;
    overflow: auto;
    border-radius: 0.9rem;
    background: var(--bg);
  }
  .options label {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.55rem 0.8rem;
    cursor: pointer;
    border-bottom: 1px solid var(--line);
  }
  .options label span {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .options input {
    accent-color: var(--accent);
    width: 1.1rem;
    height: 1.1rem;
  }
  @container tasks (max-width:42em) {
    .tools button > span {
      display: none;
    }
    .tools button,
    .tools :global(button[title="Background"]) {
      width: 2.5rem;
      height: 2.5rem;
      padding: 0;
      justify-content: center;
    }
  }
  @container tasks (max-width:40em) {
    .grid:not(.inside) {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  @container tasks (max-width:31em) {
    .grid:not(.inside) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.3em;
    }
    .actions {
      gap: 0.4em;
    }
    .tile {
      padding: 0.85em 0.25em;
    }
    .tile small {
      display: none;
    }
    .head {
      margin-bottom: 0.75em;
    }
    .user {
      margin-top: 0.85em;
      padding-top: 1em;
    }
    .art {
      margin-bottom: 0.35em;
    }
  }
  .inside.pair {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  @media (max-width: 445px) {
    .inside {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
