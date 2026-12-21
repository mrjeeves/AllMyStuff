<script lang="ts">
  import {appIcon} from "../../fleet-apps";
  import { onMount, tick } from "svelte";
  import { app } from "../../store.svelte";
  import { board, layouts, overviewKey, readBoard, starterKeys, writeBoard, type Board, type Layout } from "../../quick-access";
  import { notifications as alerts } from "../../notifications.svelte";
  import { browserPush } from "../../browser/browser-push.svelte";
  import { notificationStatus, supportsPush } from "../../browser/browser-notifications";
  import { alwaysOnStatus } from "../../always-on";
  import AlwaysOnIllustration from "../settings/AlwaysOnIllustration.svelte";
  import { folderShortcut, kinds, matches, type Item } from "./catalog";
  import { useSupportNumber } from "../../support-number.svelte";
  import type { PerformanceMonitor } from "../../performance-monitor.svelte";
  import PerformancePreview from "../PerformancePreview.svelte";
  import SupportNumberTile from "../SupportNumberTile.svelte";
  import { isMobile, isTauri, pickDriveFolder } from "../../tauri";
  import AppIcon from "./AppIcon.svelte";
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
  const desktop = isTauri() && !isMobile();
  const canPickFolder = desktop;
  const availability = $derived(alwaysOnStatus(app.serviceInfo, app.autostartEnabled));
  const delivery = $derived(notificationStatus({
    permission: alerts.permission, enabled: alerts.prefs.enabled, chat: alerts.prefs.chat,
    closed: alerts.web.closed, supported: supportsPush(), fleet: app.fleetNetworkId,
    online: app.webFleetPeers, push: browserPush.state,
  }));
  function openNotifications(item: Item) {
    if (alerts.permission === "install" && app.browserWorkspace?.addToHomeScreen)
      return app.browserWorkspace.addToHomeScreen();
    if (alerts.permission === "default" || (alerts.permission === "granted" && !alerts.prefs.enabled)) {
      void alerts.set("enabled",true);
      return;
    }
    go(item, true);
  }
  const visible = $derived(current.slots.slice(0, layouts[current.layout]).map((pin, index) => {
    if (!pin) return null;
    const key = overviewKey(pin, index, desktop && !!availability.warning, !!app.browserWorkspace);
    return key === pin.key ? pin : { key, title: resolve(key)?.title ?? "Always On" };
  }));
  const hideKey = "allmystuff.home.widgetsHidden";
  function initiallyHidden() {
    try { return localStorage.getItem(hideKey) === "true"; } catch { return false; }
  }
  let hidden = $state(initiallyHidden());
  function toggle() {
    hidden = !hidden;
    try { localStorage.setItem(hideKey, String(hidden)); } catch { /* Session only. */ }
  }
  const hasHelp = $derived(!hidden && visible.some(pin => pin?.key === "help"));
  const support = useSupportNumber(() => hasHelp);
  onMount(() => {
    if (!desktop) return;
    const refresh = () => { if (!app.settingsOpen) void app.loadAlwaysOn(false); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  });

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
      draft.slots[picking] = { key: item.key, title: item.title, pinned: true };
      resetPicker();
    } else {
      cancel();
      go(item, false);
    }
  }

  async function edit(index: number) {
    draft ??= board(current.layout, current.slots);
    if (swapping !== null) {
      // A swap explicitly pins the two shortcuts the user can see.
      if (swapping !== index) {
        const a = visible[swapping], b = visible[index];
        draft.slots[swapping] = b && { ...b, pinned: true };
        draft.slots[index] = a && { ...a, pinned: true };
      }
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
    <h2>{#if draft}Quick access{:else}
      <button class="disclose" aria-expanded={!hidden} onclick={toggle}>Quick access <Icon name="next" size={14}/></button>
    {/if}</h2>
    {#if draft}
      <button class="edit" onclick={cancel}>Cancel</button>
      <button class="btn small primary" onclick={() => { if (draft) save(draft); cancel(); }}>✓ Done</button>
    {:else if !hidden}
      {@render selector()}
      <button class="edit" onclick={() => draft = board(current.layout, current.slots)}><Icon name="edit" size={14} /> Edit</button>
    {/if}
  </header>

  {#if draft}
    <div class="guide">{@render selector()}<span>{swapping !== null ? "Choose a slot to swap with slot " + (swapping+1) : "Select a slot to change its shortcut"}</span></div>
  {/if}
  {#if !hidden}
  <div class="cards" data-layout={current.layout} class:editing={!!draft}>
    {#each visible as pin, i}
      {@const item = pin && resolve(pin.key)}
      {@const alwaysOn = desktop && item?.shortcut?.id === "always-on"}
      {@const notifications = item?.key === "feature:notifications"}
      {@const big = current.layout === "Spotlight" && i === 0}
      <article data-kind={item?.kind} class:swap={swapping === i}
        class:help={item?.action === "help"} class:performance={item?.shortcut?.id === "performance"}
        class:agents={item?.shortcut?.id === "agents"} data-always-on={alwaysOn ? availability.severity : notifications ? delivery.severity : undefined}>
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
        {:else if item.userApp}
          {@const def = item.userApp.app}
          {@const large = big || current.layout === "Grid"}
          <button class="shortcut" onclick={() => go(item,true)}>
            <AppIcon id={appIcon(def)} size={large ? 52 : 34} />
            <span class="copy"><small class="kind">App · {item.status}</small>
              <strong>{item.title}</strong>
              <small>{(large ? def.overview.large : def.overview.small) || def.description || "Open"}</small>
            </span>
          </button>
        {:else if notifications}
          <button class="setup notification-card" class:big disabled={alerts.busy} onclick={() => openNotifications(item)}>
            <span class="signal" aria-hidden="true">
              <svg viewBox="0 0 100 66" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="50" cy="33" r="30" fill="currentColor" fill-opacity=".08" stroke-opacity=".22" stroke-width="1.4"/>
                <path d="M34 45h32c-1-6-5-7-5-18a11 11 0 0 0-22 0c0 11-4 12-5 18ZM46 50q4 6 8 0M50 13v3" fill="var(--surface)"/>
                {#if delivery.severity==="ready"}
                  <path d="M30 30q0-8 6-14m34 14q0-8-6-14"/>
                {/if}
                <circle cx="67" cy="46" r="11" fill="var(--surface)"/>
                {#if delivery.severity==="ready"}
                  <path d="m62 46 3 3 7-7"/>
                {:else if delivery.severity==="off"}
                  <path d="m63 42 8 8m0-8-8 8"/>
                {:else}
                  <path d="M67 40v6m0 5v.1"/>
                {/if}
              </svg>
            </span>
            <span class="setup-copy">
              <strong>Notifications</strong>
              <small role="status">{delivery.detail}</small>
              <span>{delivery.action} <Icon name="next" size={14}/></span>
            </span>
          </button>
        {:else if alwaysOn}
          <button class="setup" class:big onclick={() => go(item,true)}>
            <span class="signal"><AlwaysOnIllustration severity={availability.severity}/></span>
            <span class="setup-copy">
              <strong>Always {#if availability.severity === "off"}<s>On</s>{:else if availability.severity === "partial"}On?{:else}On{/if}</strong>
              <small>{availability.warning ?? (availability.severity === "ready"
                ? "The service is running and the app opens at sign-in."
                : "Service or startup status unavailable.")}</small>
              <span>{availability.warning ? "Review settings" : "Open settings"} <Icon name="next" size={14}/></span>
            </span>
          </button>
        {:else if item.action === "help"}
          <SupportNumberTile number={support.formatted} {big} onclick={() => go(item,true)}
            pending={support.error || !isTauri() ? "Open Support" : "Connecting…"}
            hint={support.hint} />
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
  .title,.pick,.shortcut,.empty,.performance-link { font:inherit; text-align:left; padding:1em; background:none; border:0; color:var(--ink); width:100%; min-width:0; border-radius:inherit; }
  .cards article[data-always-on] { --tone:var(--always-on-color); container-type:inline-size; }
  .cards article.agents { --tone:var(--m-storage); }
  .cards:not(.editing) article:is([data-always-on],.agents) {
    background:linear-gradient(115deg,color-mix(in srgb,var(--tone) 14%,transparent),transparent 88%),
      color-mix(in srgb,var(--tone) 4%,var(--surface));
    border-color:color-mix(in srgb,var(--tone) 32%,var(--line));
  }
  .cards:not(.editing) article:is([data-always-on],.agents):hover { border-color:var(--tone); }
  .agents .shortcut strong { color:var(--tone); }
  .setup {
    flex:1; display:flex; align-items:center; gap:1.1em; padding:.9em 1.1em; width:100%; min-width:0;
    background:none; border:0; border-radius:inherit; text-align:left; color:var(--tone); font:inherit; cursor:pointer;
  }
  .setup:focus-visible { outline:2px solid var(--tone); outline-offset:2px; }
  .signal { width:min(29%,8em); flex:none; }
  .notification-card svg { display:block; width:100%; }
  .setup-copy { display:grid; gap:.28em; }
  .setup-copy strong { font-size:1.18em; }
  .setup-copy s { text-decoration-thickness:.12em; }
  .setup-copy small { line-height:1.35; color:color-mix(in srgb,var(--ink) 55%,var(--ink-soft)); }
  .setup-copy > span { display:flex; align-items:center; gap:.2em; font-size:.86em; font-weight:650; }
  .setup:hover .setup-copy > span { text-decoration:underline; text-underline-offset:.2em; }
  @container (min-width: 24em) {
    .setup.big { padding:1.5em; font-size:1.16em; }
    .big .signal { width:33%; }
    .big .setup-copy strong { font-size:1.45em; }
  }
  @container (max-width: 19em) {
    .setup { display:grid; grid-template-columns:5em 1fr; gap:.35em .65em; padding:.78em; }
    .signal { width:100%; }
    .setup-copy { display:contents; }
    .setup-copy small,.setup-copy > span { grid-column:1/-1; }
  }
  .cards .performance { --tone:#69c3fb; }
  .tile-head { display:flex; align-items:center; gap:.5em; font-weight:700; }
  .tile-head :global(svg:first-child) { color:var(--tone); }
  .tile-head :global(svg:last-child) { margin-left:auto; color:var(--ink-soft); }
  .performance-link { flex:1; display:grid; grid-template-rows:auto minmax(5.55em,1fr); gap:.22em; padding:.52em; }
  .performance-link .tile-head { padding:.1em .35em; }
  .performance-link :global(.performance-preview) { height:auto; }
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
  .disclose { display:flex; align-items:center; gap:.4em; border:0; padding:.35em 0; background:none; color:inherit; font:inherit; }
  .disclose[aria-expanded=true] :global(svg) { transform:rotate(90deg); }
  header:has(.disclose) { margin-bottom:.35em; min-height:2.4rem; }
  .cards[data-layout]:not(.editing) {
    grid-template-columns:none; grid-auto-flow:column; grid-auto-columns:minmax(min(85%,18em),1fr);
    gap:.8em; overflow-x:auto; overscroll-behavior-x:contain; scroll-snap-type:x proximity; scrollbar-width:thin;
    color:var(--ink); text-shadow:none; padding:2px;
  }
  .cards[data-layout]:not(.editing) article { grid-row:auto; min-height:8.4em; scroll-snap-align:start; }
  .cards[data-layout="Spotlight"]:not(.editing) { grid-template-columns:minmax(min(85%,20em),1.2fr); }
  @container tasks (max-width:37em) {
    header:has(.disclose) .selector { display:none; }
    .cards[data-layout]:not(.editing) { grid-auto-columns:87%; }
    .cards[data-layout="Spotlight"]:not(.editing) { grid-template-columns:87%; }
  }
</style>
