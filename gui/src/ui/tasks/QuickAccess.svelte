<script lang="ts">
  import { tick } from "svelte";
  import { app } from "../../store.svelte";
  import { board, layouts, readBoard, starterKeys, writeBoard, type Board, type Layout } from "../../quick-access";
  import { folderShortcut, kinds, matches, type Item } from "./catalog";
  import { useSupportNumber } from "../../support-number.svelte";
  import type { PerformanceMonitor } from "../../performance-monitor.svelte";
  import PerformancePreview from "../PerformancePreview.svelte";
  import { isMobile, isTauri, pickDriveFolder } from "../../tauri";
  import Icon from "./Icon.svelte";
  import DriveUsageMeter from "../DriveUsageMeter.svelte";
  import Displays from "./Displays.svelte";

  let { items, resolve, go, performanceMonitor, query = $bindable("") }: {
    performanceMonitor: PerformanceMonitor;
    resolve: (key: string) => Item | undefined;
    items: Item[]; go: (item: Item, direct: boolean, source?: string) => void; query?: string;
  } = $props();

  function load() {
    try { return readBoard(localStorage); } catch { return null; }
  }
  let saved = $state<Board | null>(load());
  let draft = $state<Board | null>(null);
  let picking = $state<number | null>(null);
  let swapping = $state<number | null>(null);
  let filter = $state("All");
  let search = $state("");
  let limit = $state(50);
  let field = $state<HTMLInputElement>();
  const choices = Object.keys(layouts) as Layout[];
  const current = $derived(draft ?? saved ?? board("Spotlight", starterKeys.map(key => {
    const item = resolve(key);
    return item ? { key, title: item.title } : null;
  })));
  const visible = $derived(current.slots.slice(0, layouts[current.layout]));
  const hasHelp = $derived(visible.some(pin => pin?.key === "help"));
  const support = useSupportNumber(() => hasHelp);
  const canPickFolder = isTauri() && !isMobile();

  async function chooseFolder() {
    const slot = picking;
    const path = await pickDriveFolder("Pin a folder to Quick access");
    if (!path || slot === null || slot !== picking) return;
    const item = folderShortcut(path);
    if (item) select(item);
    else app.toast("warn", "Choose a local folder or pin a mapped drive.");
  }
  const results = $derived.by(() => {
    const term = (picking === null ? query : search).trim().toLowerCase();
    const rows = items.filter(item => (filter === "All" || item.kind === filter) && matches(item, term));
    // Enter should open Services for both "Services" and its old name
    // "Sites", even when an individual share also contains the word.
    if (term) {
      const exact = rows.findIndex(item => item.shortcut && (item.title.toLowerCase() === term
        || item.shortcut.id.replaceAll("-", " ") === term));
      if (exact > 0) rows.unshift(...rows.splice(exact, 1));
    }
    return rows;
  });

  function changeLayout(layout: Layout) {
    swapping = null;
    const value = board(layout, current.slots);
    if (draft) draft = value;
    else save(value);
  }

  function save(value: Board) {
    saved = board(value.layout, value.slots);
    try { writeBoard(localStorage, saved); }
    catch { app.toast("warn", "Quick access changes will only last for this session."); }
  }

  function chooseDisplay(index: number, source: string) {
    const value = board(current.layout, current.slots);
    const slot = value.slots[index];
    if (slot) slot.source = source;
    save(value);
  }

  function resetPicker() {
    picking = null;
    search = query = "";
    filter = "All";
    limit = 50;
  }

  export function cancel() {
    draft = null;
    swapping = null;
    resetPicker();
  }

  export function firstResult() {
    if (query.trim() && results.length && picking === null) select(results[0]);
  }

  function select(item: Item) {
    if (draft && picking !== null) {
      draft.slots[picking] = { key: item.key, title: item.title };
      resetPicker();
    } else {
      cancel();
      go(item, false);
    }
  }

  async function edit(index: number) {
    draft ??= board(current.layout, current.slots);
    if (swapping !== null) {
      const a = draft.slots[swapping];
      draft.slots[swapping] = draft.slots[index];
      draft.slots[index] = a;
      swapping = null;
      return;
    }
    resetPicker();
    picking = index;
    await tick();
    field?.focus();
  }

  function escape(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    if (picking !== null || query) resetPicker();
    else cancel();
  }
</script>

<svelte:window onkeydown={escape} />

{#snippet selector()}
  <div class="selector" role="group" aria-label="Quick access layout">
    {#each choices as layout}
      <button aria-label={layout} title={layout} aria-pressed={current.layout === layout} onclick={() => changeLayout(layout)}>
        <span class="diagram" data-layout={layout} aria-hidden="true">
          {#each Array(layouts[layout]) as _}<i></i>{/each}
        </span>
        {#if draft}{layout}{/if}
      </button>
    {/each}
  </div>
{/snippet}

{#if picking !== null || query.trim()}
  <section class="picker" aria-label="Choose shortcut">
    <header>
      <button class="btn small" aria-label="Back" onclick={resetPicker}>←</button>
      <h2>{picking !== null ? "Choose for slot " + (picking+1) : "Search results"}</h2>
      {#if picking !== null}
        <input type="search" bind:this={field} placeholder="Find a shortcut" aria-label="Find a shortcut"
          bind:value={search} oninput={() => limit = 50}
          onkeydown={e => { if (e.key === "Enter" && results.length) select(results[0]); }} />
      {/if}
    </header>
    <div class="task-filters">
      {#if picking !== null && canPickFolder}
        <button class="folder" onclick={chooseFolder}>＋ Choose a folder…</button>
      {/if}
      {#each ["All", ...kinds] as kind}
        <button aria-pressed={kind === filter} onclick={() => { filter = kind; limit = 50; }}>{kind}</button>
      {/each}
    </div>
    <div class="results">
      {#each results.slice(0,limit) as item}
        <button class="pick" onclick={() => select(item)}>
          <span class="symbol" data-kind={item.kind}><Icon name={item.icon ?? item.kind} size={24} /></span>
          <span class="copy"><strong>{item.title}</strong><small>{[item.group?.label, item.detail, item.status].filter(Boolean).join(" · ")}</small></span>
          <Icon name={picking === null ? "next" : "add"} />
        </button>
      {:else}
        <p>No matching shortcuts</p>
      {/each}
    </div>
    {#if results.length > limit}<button class="btn small" onclick={() => limit += 50}>Show more</button>{/if}
  </section>
{:else}
  <header>
    <h2>Quick access</h2>
    {#if draft}
      <button class="edit" onclick={cancel}>Cancel</button>
      <button class="btn small primary" onclick={() => { if (draft) save(draft); cancel(); }}>✓ Done</button>
    {:else}
      {@render selector()}
      <button class="edit" onclick={() => draft = board(current.layout, current.slots)}><Icon name="edit" size={14} /> Edit</button>
    {/if}
  </header>

  {#if draft}
    <div class="guide">{@render selector()}<span>{swapping !== null ? "Choose a slot to swap with slot " + (swapping+1) : "Select a slot to change its shortcut"}</span></div>
  {/if}
  <div class="cards" data-layout={current.layout} class:editing={!!draft}>
    {#each visible as pin, i}
      {@const item = pin && resolve(pin.key)}
      {@const big = current.layout === "Spotlight" && i === 0}
      <article data-kind={item?.kind} class:swap={swapping === i} class:hero={big}
        class:help={item?.action === "help"} class:performance={item?.shortcut?.id === "performance"}
        class:agents={item?.shortcut?.id === "agents"}>
        {#if draft}
          <div class="tools">
            Slot {i+1}
            <button aria-label={"Swap slot " + (i+1)} title="Swap" aria-pressed={swapping === i}
              onclick={() => { if (swapping === null) swapping = i; else void edit(i); }}>⇄</button>
            <button aria-label={"Clear slot " + (i+1)} disabled={!pin} title="Clear"
              onclick={() => { if (draft) draft.slots[i] = null; swapping = null; }}>×</button>
          </div>
          <button class="pick" aria-label={"Change slot " + (i+1)} onclick={() => edit(i)}>
            <span class="symbol"><Icon name={item?.icon ?? item?.kind ?? "add"} size={24} /></span>
            <span class="copy"><strong>{item?.title ?? pin?.title ?? "Add shortcut"}</strong>
              <small>{item?.kind ?? (pin ? "Unavailable" : "")}</small></span><Icon name="next" />
          </button>
        {:else if !item || !pin}
          <button class="empty" onclick={() => edit(i)}>
            <Icon name={pin ? "edit" : "add"} />
            <span>{pin ? pin.title : "Add shortcut"}</span>
            {#if pin}<small>Unavailable · Change</small>{/if}
          </button>
        {:else if item.action === "help"}
          <button class="get-help" onclick={() => go(item,true)}>
            <span class="tile-head"><Icon name="support" size={21} />Get help<Icon name="next" size={16} /></span>
            <span class="number-block">
              <small>Your support number</small>
              {#if support.formatted}
                <strong>{support.formatted}</strong>
              {:else}
                <span>{support.error || !isTauri() ? "Open Support" : "Connecting…"}</span>
              {/if}
            </span>
            {#if big}<small>Share this number with someone you trust.</small>{/if}
          </button>
        {:else if item.shortcut?.id === "performance"}
          <button class="performance-link" aria-label="Open Performance" onclick={() => go(item,true)}>
            <span class="tile-head"><Icon name="performance" size={18}/>Performance<Icon name="next" size={15}/></span>
            <PerformancePreview history={performanceMonitor.history} temperatures={performanceMonitor.temperatures}
              scope={performanceMonitor.scope} />
          </button>
        {:else if item.page === "remote" && item.node}
          {@const node = item.node}
          {@const access = app.consoleAccess(node)}
          <div class="device">
            <button class="title" onclick={() => go(item, false)}>
              <span class="symbol"><Icon name={item.kind} /></span><strong>{item.title}</strong><Icon name="next" size={13} />
              <small class:live={node.online}>● {item.status}</small>
            </button>
            <div class="screen-line" class:large={big || current.layout === "Grid"}>
              {#if access.remote}
                <Displays {node} source={pin.source} compact={!big && current.layout !== "Grid"}
                  choose={key => chooseDisplay(i,key)} />
              {:else}<small>{item.detail}</small>{/if}
              <button class="btn primary small" disabled={!node.online} onclick={() => go(item,true,pin.source)}>
                {access.remote ? "Connect" : "Open"} ↗</button>
            </div>
          </div>
        {:else}
          <button class="shortcut" onclick={() => go(item,true)} title={item.detail}>
            <span class="symbol art"><Icon name={item.icon ?? item.action ?? item.kind} size={big ? 65 : 43} /></span>
            <span class="copy">
              <small class="kind">{item.shortcut && "settings" in item.shortcut ? "Settings" : item.kind === "KVMs" ? "Hardware KVM" : item.kind === "Support" ? "Support" : item.kind.slice(0,-1)}
                {#if item.status}<span class:live={item.live}>● {item.status}</span>{/if}
              </small>
              <strong>{item.title}</strong><small>{item.mapping ? app.siteUrl(item.mapping) : item.detail}</small>
              {#if item.capacity}
                <DriveUsageMeter name={item.title} used={item.capacity.used} total={item.capacity.total} />
                <small>{item.capacity.summary}</small>
              {/if}
            </span><Icon name="next" size={16} />
          </button>
        {/if}
      </article>
    {/each}
  </div>
{/if}

<style>
  header,.guide,.tools,.title,.pick,.shortcut,.selector,.edit,.screen-line { display:flex; align-items:center; gap:.6em; }
  header,.guide { flex-wrap:wrap; margin-bottom:.72em; }
  header h2 { flex:1; white-space:nowrap; }
  header input { width:min(22em,100%); padding:.65em .8em; color:var(--ink); border-radius:.6em;
    background:var(--bg); border:1px solid var(--line-strong); font:inherit; }
  header input:focus { outline:1px solid var(--accent-ink); }
  .guide { justify-content:space-between; color:var(--ink-soft); font-size:.94em; }
  .selector { border:1px solid var(--line-strong); background:var(--bg); padding:.2em; gap:.12em; border-radius:.6em; }
  .selector button,.edit,.tools button { display:flex; align-items:center; gap:.45em; border:0; background:none; color:var(--ink-soft); border-radius:.42em; padding:.44em .65em; }
  .selector button:hover,.edit:hover,.tools button:hover { color:var(--ink); background:var(--surface-2); }
  .selector button[aria-pressed=true],.tools button[aria-pressed=true] { background:var(--accent-soft); color:var(--accent-ink); box-shadow:inset 0 0 0 1px #f84aae44; }
  .diagram,.cards,.results { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1em; }
  .diagram { width:1.4em; height:1em; gap:2px; grid-template-rows:1fr 1fr; }
  .diagram i { background:currentColor; border-radius:1px; }
  [data-layout=Spotlight] > :first-child { grid-row:span 2; }
  .cards[data-layout=Spotlight] { grid-template-columns:minmax(0,1.1fr) minmax(0,1fr); }
  [data-layout=Compact] { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .cards[data-layout=Compact] { gap:.7em; }
  article,.picker { border:1px solid var(--line-strong); border-radius:1.1em; background:var(--surface); min-width:0; }
  .cards:not(.editing) article { display:flex; flex-direction:column; min-height:8.1em;
    background:radial-gradient(ellipse farthest-corner at bottom left,color-mix(in srgb,var(--tone,var(--ink-soft)) 16%,transparent),transparent 90%),var(--surface);
    border-color:color-mix(in srgb,var(--tone,var(--ink-soft)) 15%,var(--line)); }
  .cards[data-layout=Grid] article { min-height:13em; }
  .cards:not(.editing) article:hover,.cards article.swap { border-color:var(--accent); }
  .title,.pick,.shortcut,.empty,.get-help,.performance-link { font:inherit; text-align:left; padding:1em; background:none; border:0; color:var(--ink); width:100%; min-width:0; border-radius:inherit; }
  .cards .agents { --tone:#bc9bff; }
  .cards .performance { --tone:#69c3fb; }
  .tile-head { display:flex; align-items:center; gap:.5em; font-weight:700; }
  .tile-head :global(svg:first-child) { color:var(--tone); }
  .tile-head :global(svg:last-child) { margin-left:auto; color:var(--ink-soft); }
  .performance-link { flex:1; display:grid; grid-template-rows:auto minmax(5.55em,1fr); gap:.22em; padding:.52em; }
  .performance-link .tile-head { padding:.1em .35em; }
  .performance-link :global(.performance-preview) { height:auto; }
  .get-help { flex:1; display:flex; flex-direction:column; align-items:stretch; justify-content:space-between;
    gap:.58em; container-type:inline-size; overflow:hidden; position:relative; isolation:isolate; }
  .hero .get-help { padding:1.5em; background:linear-gradient(125deg,#fa219612,transparent 75%); }
  .hero .get-help::before { content:""; position:absolute; right:-26%; bottom:-78%; width:88%; aspect-ratio:1; border-radius:50%;
    border:1px solid #fc64b222; box-shadow:0 0 0 1.65em #fa329009,0 0 0 3.6em #fa329007,0 0 0 5.8em #fa329005; z-index:-1; }
  .hero .tile-head { font-size:1.18em; }
  .get-help small { font-size:.91em; }
  .number-block { display:grid; gap:.22em; margin-block:auto; }
  .number-block small { color:var(--accent-ink); font-weight:600; }
  .number-block strong { font-size:min(14.3cqi,2.1em); font-variant-numeric:tabular-nums; letter-spacing:-.025em; line-height:1.1; white-space:nowrap; }
  .hero .number-block strong { font-size:min(14.3cqi,3.85em); }
  .number-block > span { font-weight:600; }
  .device { display:flex; flex-direction:column; gap:.6em; padding:1em; flex:1; min-width:0; }
  .device { color:var(--ink); }
  .title { padding:0; gap:.38em; }
  .title strong,.shortcut strong { font-size:1.13em; }
  .title strong,.copy>* { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .title small { margin-left:auto; white-space:nowrap; }
  .title:hover strong { color:var(--accent-ink); }
  .screen-line { flex:1; flex-wrap:wrap; justify-content:space-between; }
  .screen-line.large { display:grid; grid-template-columns:minmax(0,1fr) auto; grid-template-rows:1fr auto; }
  .large :global(.landscape) { grid-column:1/-1; height:100%; }
  .large :global(.readout) { align-self:end; }
  .large .btn { grid-column:2; grid-row:2; }
  .large :global(.readout:first-child) { grid-row:2; }
  .large :global(small) { grid-column:1/-1; }
  .shortcut,.empty { flex:1; gap:1em; }
  .empty { text-align:center; display:grid; place-content:center; justify-items:center; gap:.5em; color:var(--ink-soft); overflow-wrap:anywhere; }
  .symbol,.kind { color:var(--tone,var(--accent-ink)); }
  .symbol { display:flex; }
  .art { filter:drop-shadow(0 5px 6px #03031799); }
  .art :global(svg) { stroke-width:1.3; fill:color-mix(in srgb,currentColor 25%,transparent); }
  .copy { min-width:0; display:grid; flex:1; gap:.23em; }
  small,.guide span { font-size:.88em; color:var(--ink-soft); }
  .kind span { color:var(--ink-soft); margin-left:.4em; }
  .live,.kind .live { color:var(--ok); }
  .tools { padding:.6em .7em 0 1em; font-size:.9em; color:var(--ink-soft); }
  .tools button { font-size:1.3em; padding:.18em .4em; }
  .tools button:first-child { margin-left:auto; }
  .picker { padding:1em; }
  .picker .pick { border-radius:.6em; }
  .results { max-height:24em; overflow:auto; gap:.1em; }
  .pick { padding:.85em; }
  .pick:hover { background:var(--surface-2); }
  @container tasks (max-width: 48em) {
    .cards[data-layout=Compact] { grid-template-columns:repeat(2,minmax(0,1fr)); }
    .shortcut { gap:.6em; }
  }
  @container tasks (max-width: 37em) {
    .cards[data-layout], .results { grid-template-columns:minmax(0,1fr); }
    .cards[data-layout=Spotlight] > :first-child { grid-row:auto; }
  }
</style>
