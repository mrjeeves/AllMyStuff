<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import { validGroupName, pageLayout, type AppGroup } from "../../app-layout";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";
  import AppBackground from "./AppBackground.svelte";
  import { appDrag, type Drag } from "./app-drag";
  type Tile = {
    key: string;
    icon: string;
    title: string;
    detail?: string;
    run: () => void;
    badge?: number;
  };
  type Folder = {
    key: string;
    title: string;
    detail: string;
    group: AppGroup;
    items: Tile[];
    badge: number;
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
        const items = library.arrange(
          group.members.map((k) => byKey.get(k)!),
          true
        );
        result.push({
          key: group.id,
          title: group.name,
          detail: items.length + " apps",
          badge: items.reduce((n, i) => n + (i.badge ?? 0), 0),
          group,
          items,
        });
      }
    }
    return library.arrange(result);
  });
  const free = $derived(tiles.filter((t) => !grouped.has(t.key)));
  const folder = $derived(cards.find((t): t is Folder => "group" in t && t.key === opened));
  const current = $derived(folder?.group);
  let strip = $state<HTMLDivElement>();
  let width = $state(0);
  let area = $state<DOMRectReadOnly>();
  let page = $state(0);
  const layout = $derived(pageLayout(area?.width ?? 0, area?.height ?? 0));
  const count = $derived(Math.max(1, Math.ceil(cards.length / layout.size)));
  const pages = $derived(
    Array.from({ length: count }, (_, i) => cards.slice(i * layout.size, (i + 1) * layout.size))
  );
  function goTo(index: number, restore = false) {
    if (!strip || !width || strip.clientWidth !== Math.round(width)) return;
    const next = Math.max(0, Math.min(count - 1, index));
    if (!restore || next !== index) library.launcherOffset = next * layout.size;
    page = next;
    strip.scrollLeft = next * strip.getBoundingClientRect().width;
  }
  function scrolled() {
    // Ignore scroll events from the previous orientation until the grid
    // has reflowed. They can otherwise overwrite the visible app's index.
    if (!strip || !width || strip.clientWidth !== Math.round(width)) return;
    const next = Math.max(
      0,
      Math.min(count - 1, Math.round(strip.scrollLeft / strip.getBoundingClientRect().width))
    );
    if (next !== page) {
      library.launcherOffset = next * layout.size;
      page = next;
    }
  }
  // Keep the same app in view across rotation and when returning from an app.
  $effect(() => {
    if (!width || !area || !library.ready) return;
    const key = library.reveal;
    const target = key ? cards.findIndex((t) => t.key === key) : -1;
    if (target >= 0) {
      library.launcherOffset = target;
      library.reveal = "";
    }
    goTo(Math.floor(library.launcherOffset / layout.size), true);
  });
  function pageKey(e: KeyboardEvent) {
    if (
      count < 2 ||
      dialog?.open ||
      !strip ||
      !(e.target instanceof Element) ||
      !e.target.closest(".page-controls,.pages")
    )
      return;
    const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!delta || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const tile = e.target.closest(".tile");
    goTo(page + delta);
    if (tile)
      void tick().then(() =>
        strip
          ?.querySelectorAll<HTMLElement>(".grid")
          [page]?.querySelector<HTMLButtonElement>("button")
          ?.focus({ preventScroll: true })
      );
  }
  const edge = $derived.by(() => {
    if (!drag || !strip || opened || count < 2) return 0;
    const r = strip.getBoundingClientRect();
    if (drag.y < r.top || drag.y > r.bottom) return 0;
    return drag.x < r.left + 22 && page > 0 ? -1 : drag.x > r.right - 22 && page < count - 1 ? 1 : 0;
  });
  $effect(() => {
    if (!edge) return;
    const next = page + edge;
    const timer = setTimeout(() => goTo(next), 550);
    return () => clearTimeout(timer);
  });

  const custom = $derived(library.customBackground);
  let arranging = $state(false),
    moving = $state(""),
    notice = $state("");
  const contents = $derived(folder?.items ?? []);
  const selected = $derived((opened ? contents : cards).find((t) => t.key === moving));
  function setArranging(on: boolean) {
    moving = notice = error = "";
    arranging = on;
  }
  async function update(change: () => Promise<void>, message: string) {
    if (busy) return;
    busy = true;
    error = moving = notice = "";
    try {
      await change();
      notice = message;
    } catch (err) {
      error = String(err);
    } finally {
      busy = false;
    }
  }
  function move(from: string, to: string) {
    const entries = opened ? contents : cards;
    const source = entries.find((t) => t.key === from);
    if (!source || from === to || library.automatic) {
      moving = notice = "";
      return;
    }
    const keys = entries.map((t) => t.key);
    if (!keys.includes(to)) return;
    void update(
      () => library.move(keys, from, to, !!opened),
      source.title + " moved to position " + (keys.indexOf(to) + 1) + "."
    );
  }
  function activate(card: Tile | Folder) {
    if (arranging) {
      if (busy || library.automatic) return;
      if (selected) move(selected.key, card.key);
      else {
        notice = "";
        moving = card.key;
      }
    } else if ("group" in card) open(card.group);
    else {
      if (opened) dialog?.close();
      card.run();
    }
  }
  function canDrag() {
    return library.ready && !busy && (!arranging || !library.automatic);
  }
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
    if (arranging) return move(from, to);
    const destination = cards.find((t) => t.key === to);
    if (!destination || !free.some((t) => t.key === from)) return;
    if ("group" in destination) {
      const group = destination.group;
      void save(group, group.name, [...group.members, from]);
    } else void edit(undefined, [to, from]);
  }
  function dismiss() {
    if (arranging) setArranging(false);
    opened = "";
    editing = false;
    original = undefined;
    selection = [];
    error = "";
  }
</script>

<svelte:window onkeydown={pageKey} />
<section class="canvas" class:custom bind:contentRect={area}>
  <div
    class="launcher"
    use:appDrag={{ enabled: () => canDrag() && !dialog?.open, paint: (v) => (drag = v), drop }}
  >
    <div class="head">
      <h1>Apps</h1>
      {#if !arranging || opened}<div class="actions tools">
          {@render arrangeButton()}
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
        </div>{/if}
    </div>
    {#if arranging && !opened}{@render orderBar()}{/if}
    {#if error && !dialog?.open}<p role="alert">{error}</p>{/if}
    {#if library.error}<p role="alert">{library.error}</p>
    {:else if !library.ready}<p role="status">Loading apps…</p>{/if}
    <div
      class="pages"
      role="region"
      aria-label="App pages"
      bind:this={strip}
      bind:clientWidth={width}
      onscroll={scrolled}
    >
      {#each pages as items, i}
        <div
          class="grid"
          style:--columns={layout.columns}
          style:--rows={layout.size / layout.columns}
          role="group"
          aria-label={"Page " + (i + 1) + " of " + count}
          inert={i !== page}
        >
          {@render icons(items)}
        </div>
      {/each}
    </div>
    {#if count > 1}
      <div class="page-controls" role="group" aria-label="Change app page">
        <button class="previous" aria-label="Previous page" disabled={page === 0} onclick={() => goTo(page - 1)}
          ><Icon name="next" size={16} /></button
        >
        {#if count <= 7}
          {#each pages as _, i}
            <button
              class="dot"
              aria-current={i === page ? "page" : undefined}
              aria-label={"Go to page " + (i + 1)}
              onclick={() => goTo(i)}
            ></button>
          {/each}
        {:else}
          <span>{page + 1} / {count}</span>
        {/if}
        <button aria-label="Next page" disabled={page === count - 1} onclick={() => goTo(page + 1)}
          ><Icon name="next" size={16} /></button
        >
      </div>
    {/if}
    {#if !arranging || opened}<div class="actions app-actions" role="group" aria-label="App actions">
        {@render actions()}
      </div>{/if}
  </div>
</section>

{#snippet arrangeButton()}
  <button
    class="btn small"
    title="Arrange"
    aria-label="Arrange"
    disabled={!library.ready || busy}
    onclick={() => setArranging(true)}
  >
    <Icon name="transfer" size={16} /><span>Arrange</span>
  </button>
{/snippet}

{#snippet orderBar()}
  <div class="order">
    <div class="actions">
      <div class="modes" role="group" aria-label="App order">
        {#each [false, true] as automatic}
          <button
            class="btn small"
            aria-pressed={automatic === library.automatic}
            disabled={busy}
            onclick={() => {
              if (automatic !== library.automatic) void update(() => library.setAutomatic(automatic), "");
            }}
          >
            {automatic ? "Auto A–Z" : "Manual"}
          </button>
        {/each}
      </div>
      <button class="btn primary small" disabled={busy} onclick={() => setArranging(false)}>Done</button>
    </div>
    <p role="status">
      {#if library.automatic}
        Apps and groups stay alphabetical. Switch to Manual to restore your order.
      {:else if notice}{notice}
      {:else if selected}Choose a new spot for <strong>{selected.title}</strong> or tap it again to cancel.
      {:else}Drag to move, or tap an icon and then its new spot.{#if count > 1 && !opened}
          You can change pages between taps.{/if}{/if}
      {fleet ? "Order syncs with your fleet." : "Order stays on this device."}
    </p>
  </div>
{/snippet}

{#snippet folderArt(card: Folder)}
  <span class="folder" class:many={card.items.length > 4}>
    {#each card.items.slice(0, 9) as item}<AppIcon id={item.icon} size={card.items.length > 4 ? 14 : 21} />{/each}
  </span>
{/snippet}

{#snippet icons(items: (Tile | Folder)[])}
  {#each items as card (card.key)}
    <button
      class="tile"
      class:over={drag?.over === card.key}
      class:held={drag?.key === card.key}
      aria-label={"group" in card ? card.title + " group" : card.title}
      aria-describedby={"app-detail-" + card.key}
      data-app={(!arranging || opened) && "group" in card ? undefined : card.key}
      disabled={arranging && !opened && (library.automatic || busy)}
      aria-pressed={arranging && !opened && !library.automatic ? selected?.key === card.key : undefined}
      data-drop={card.key}
      onclick={() => activate(card)}
    >
      <span class="art">
        {#if "group" in card}
          {@render folderArt(card)}
        {:else}
          <AppIcon id={card.icon} size={58} />
        {/if}
        {#if card.badge}<b>{card.badge}</b>{/if}
      </span>
      <strong>{card.title}</strong><small id={"app-detail-" + card.key}>{card.detail}</small>
    </button>
  {/each}
{/snippet}

{#snippet ghost()}
  {#if drag}
    {@const tile = byKey.get(drag.key) ?? cards.find((t) => t.key === drag?.key)}
    <div class="ghost" style:left={drag.x + "px"} style:top={drag.y + "px"}>
      {#if tile}{#if "group" in tile}{@render folderArt(tile)}{:else}<AppIcon
            id={tile.icon}
            size={64}
          />{/if}{/if}
    </div>
  {/if}
{/snippet}
{#if !opened}{@render ghost()}{/if}

<dialog bind:this={dialog} aria-labelledby="group-title" onclose={dismiss} closedby="any">
  <div class="head">
    <h2 id="group-title">{editing ? (original ? "Edit group" : "New group") : (current?.name ?? "App group")}</h2>
    <div class="actions">
      {#if current && !editing && !arranging}{@render arrangeButton()}<button
          class="btn small"
          onclick={() => edit(current)}>Edit</button
        >{/if}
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
    {#if arranging}{@render orderBar()}{/if}
    <div
      class="grid inside"
      class:pair={contents.length === 2}
      use:appDrag={{ enabled: () => arranging && canDrag(), paint: (v) => (drag = v), drop: move }}
    >
      {#each contents as tile (tile.key)}
        <button
          class="tile"
          class:over={drag?.over === tile.key}
          class:held={drag?.key === tile.key}
          data-app={tile.key}
          data-drop={tile.key}
          disabled={arranging && (library.automatic || busy)}
          aria-pressed={arranging && !library.automatic ? selected?.key === tile.key : undefined}
          aria-label={tile.title}
          onclick={() => activate(tile)}
        >
          <span class="art"
            ><AppIcon id={tile.icon} size={52} />{#if tile.badge}<b>{tile.badge}</b>{/if}</span
          ><strong>{tile.title}</strong>
        </button>
      {/each}
    </div>
    {@render ghost()}
  {:else if opened}<p>This group is no longer available.</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
</dialog>

<style>
  @media (min-height: 580px) {
    .order {
      position: sticky;
      top: 0.4rem;
      z-index: 2;
      box-shadow: 0 3px 12px #0002;
    }
    .tile[aria-pressed] {
      scroll-margin-top: 10rem;
    }
  }
  .order {
    background: var(--surface);
    color: var(--ink);
    text-shadow: none;
    border-radius: 1rem;
    border: 1px solid var(--line-strong);
    padding: 0.8rem;
    margin: 0 0 1rem;
  }
  .order .actions {
    justify-content: space-between;
    gap: 0.35rem;
  }
  .modes {
    display: flex;
    padding: 3px;
    border-radius: 2rem;
    background: var(--bg);
  }
  .modes button {
    background: none;
    border-color: transparent;
    box-shadow: none;
    padding-inline: 0.75em;
  }
  .modes button[aria-pressed="true"] {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }
  .order p,
  .custom .order p {
    color: var(--ink-soft);
    text-shadow: none;
    font-size: 0.9rem;
    margin: 0.6rem 0 0;
    overflow-wrap: anywhere;
  }
  .tile[aria-pressed="false"] {
    box-shadow: inset 0 0 0 1px var(--line-strong);
  }
  .custom .tile[aria-pressed="false"] {
    box-shadow: inset 0 0 0 1px #ffffff40;
  }
  .tile[aria-pressed="true"] {
    outline: 2px solid var(--accent-ink);
    background: var(--accent-soft);
  }
  .tile:disabled {
    opacity: 1;
    cursor: default;
  }
  /* Measure the available content box independently of the page count.
     The workspace can still scroll for larger text or arrangement controls. */
  .canvas {
    container: launcher / size;
    height: 100%;
    padding-bottom: env(safe-area-inset-bottom, 0px);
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
  .pages {
    display: flex;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
    margin-inline: -0.25rem;
  }
  .pages::-webkit-scrollbar {
    display: none;
  }
  .pages .grid {
    flex: 0 0 100%;
    box-sizing: border-box;
    scroll-snap-align: start;
    scroll-snap-stop: always;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    align-content: start;
    padding: 0.25rem;
    min-width: 0;
  }
  .page-controls,
  .app-actions {
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .page-controls {
    width: fit-content;
    margin: 0.55rem auto 0;
    border-radius: 2rem;
    padding: 0 0.25rem;
    color: var(--ink);
    background: var(--surface);
    font-size: 0.85rem;
  }
  .page-controls button {
    width: 2.4rem;
    height: 2.4rem;
    display: grid;
    place-items: center;
    background: none;
    border: 0;
    border-radius: 50%;
    cursor: pointer;
    color: inherit;
    padding: 0;
  }
  .page-controls button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .page-controls .previous {
    transform: rotate(180deg);
  }
  .page-controls .dot {
    width: clamp(1rem, 5cqw, 1.6rem);
  }
  .dot::after {
    content: "";
    width: 7px;
    height: 7px;
    background: var(--ink-soft);
    opacity: 0.5;
    border-radius: 50%;
  }
  .dot[aria-current]::after {
    opacity: 1;
    background: var(--accent-ink);
    width: 10px;
    height: 10px;
  }
  .app-actions {
    margin-top: 1.5rem;
    gap: 0.75rem;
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
  @container tasks (max-width:49em) {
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
  @container tasks (max-width:35em) {
    .app-actions {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      width: 100%;
      gap: 0.45em;
    }
  }
  @container launcher (width < 500px) or (height < 550px) {
    .launcher {
      --gutter: clamp(4px, 2cqh, 10px);
      display: flex;
      flex-direction: column;
      min-height: 100%;
      padding: var(--gutter) clamp(8px, 3.5cqw, 16px);
    }
    .launcher .head {
      margin-bottom: min(8px, var(--gutter));
      gap: 4px;
    }
    h1 {
      font-size: clamp(20px, 16cqw - 17px, 1.95em);
    }
    .pages {
      flex: 1 0 auto;
    }
    .pages .grid {
      grid-template-rows: repeat(var(--rows), minmax(max-content, 1fr));
      gap: 0 4px;
      padding-block: 4px;
    }
    .page-controls {
      margin-top: min(6px, var(--gutter));
    }
    .page-controls button {
      height: 40px;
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
    .app-actions {
      margin-top: min(8px, var(--gutter));
    }
    .pages .tile strong {
      max-width: 100%;
      text-wrap: balance;
      font-size: 0.92em;
      line-height: 1.2;
    }
    .pages .tile {
      padding: 6px 4px;
      gap: 6px;
    }
    .pages .art {
      margin-bottom: 0;
    }
    .art {
      margin-bottom: 0.35em;
    }
  }
  .inside.pair {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  @container tasks (width < 360px) {
    .tools {
      gap: 4px;
    }
    .tools button,
    .tools :global(button[title="Background"]) {
      width: 40px;
      height: 40px;
    }
  }
  @container tasks (width < 250px) {
    .tools {
      gap: 2px;
    }
  }
  @media (max-width: 445px) {
    .inside {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
