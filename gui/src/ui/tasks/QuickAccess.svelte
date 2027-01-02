<script lang="ts">
  import {appIcon,mayShare} from "../../fleet-apps";
  import { memberKey } from "../../app-layout";
  import IconProgress from "./IconProgress.svelte";
  import { activities, activityLabel } from "../../app-activity";
  import { canPreview, snapshotEnabled, snapshotKey, setSnapshot, clearSnapshot } from "../../widget-snapshot";
  import WidgetSnapshot from "./WidgetSnapshot.svelte";
  import AppWidget from "./AppWidget.svelte";
  import ChecklistWidget from "./ChecklistWidget.svelte";
  import WorkspaceWidget from "./WorkspaceWidget.svelte";
  import AppBadge from "./AppBadge.svelte";
  import { directions, type AppDirection, type AppSharing } from "../../app-relationships";
  import { onMount, tick, untrack, type Snippet } from "svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import { app } from "../../store.svelte";
  import { isBuiltIn } from "../../task-navigation";
  import { layouts, overviewKey, readBoard, starterKeys, type Shortcut } from "../../quick-access";
  import { notifications as alerts } from "../../notifications.svelte";
  import { browserPush } from "../../browser/browser-push.svelte";
  import { notificationStatus, supportsPush } from "../../browser/browser-notifications";
  import { alwaysOnStatus } from "../../always-on";
  import AlwaysOnIllustration from "../settings/AlwaysOnIllustration.svelte";
  import { folderShortcut, kinds, matches, type Item } from "./catalog";
  import { useSupportNumber } from "../../support-number.svelte";
  import type { PerformanceMonitor } from "../../performance-monitor.svelte";
  import PerformancePreview from "../PerformancePreview.svelte";
  import AppStatus from "./AppStatus.svelte";
  import RecentWidget from "./RecentWidget.svelte";
  import SupportNumberTile from "../SupportNumberTile.svelte";
  import { isMobile, isTauri, pickDriveFolder } from "../../tauri";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";
  import DriveUsageMeter from "../DriveUsageMeter.svelte";
  import Displays from "./Displays.svelte";

  import { importWidgets, readWidgets, overlayWidgets, widgetKey, type Widget, type WidgetBoard } from "../../widget-grid";
  let { library, children, items, resolve, go, recentItems, clearRecent, performanceMonitor, sharing, shareApp, overview, query = $bindable("") }: {
    sharing: Map<string, AppSharing>;
    shareApp: (id:string) => void;
    overview: (kind?:AppDirection) => void;
    library: AppLibrary;
    children: Snippet<[WidgetBoard]>;
    performanceMonitor: PerformanceMonitor;
    recentItems: Item[];
    clearRecent: () => void;
    resolve: (key: string) => Item | undefined;
    items: Item[]; go: (item: Item, direct: boolean, source?: string) => void; query?: string;
  } = $props();

  const status: Item = {
    key:"feature:app-status",title:"App Status",kind:"Tasks",page:"home",filter:"",icon:"performance",
    detail:"Updates, devices ready to claim, Always On and Agents",
  };
  const recent: Item = {
    key:"feature:recent",title:"Recent",kind:"Tasks",page:"home",filter:"",icon:"recent",
    detail:"Apps, devices and files you opened on this device",
  };
  const shareSummary: Item = {
    key:"feature:app-sharing", title:"App sharing", kind:"Apps", page:"home", filter:"", icon:"sharing",
    detail:"Apps shared with me, by me or both ways",
  };
  const widgets = [status, recent, shareSummary];
  const counts = $derived.by(() => {
    const totals = { inc:0, out:0, both:0 };
    for (const entry of sharing.values()) if (entry.kind) totals[entry.kind]++;
    return totals;
  });
  const widgetItem = (key: string) => widgets.find(item => item.key === key) ?? resolve(key);
  let hiddenPins = $state.raw<Widget[]>([]);
  // TasksWorkspace keys this component by fleet. A legacy device layout
  // is imported into the first scope only, never copied into another fleet.
  const scope = untrack(() => app.fleetNetworkId ?? "");
  const cacheKey = widgetKey + ":" + scope;
  function load() {
    try {
      const scoped = readWidgets(localStorage.getItem(cacheKey));
      if (scoped) return scoped;
      const migrated = localStorage.getItem(widgetKey + ":migrated");
      if (migrated !== null && migrated !== scope) return null;
      const pins = readWidgets(localStorage.getItem(widgetKey));
      if (pins) return pins;
      const old = readBoard(localStorage);
      if (localStorage.getItem("allmystuff.home.widgetsHidden") === "true") {
        if (old) hiddenPins = importWidgets(old, layouts[old.layout]);
        return [];
      }
      if (old) return importWidgets(old, layouts[old.layout]);
    } catch { /* Use defaults until storage is available. */ }
    return null;
  }
  let local = $state.raw<Widget[] | null>(null);
  const saved = $derived(library.widgets ? overlayWidgets(library.widgets,local ?? []) : local);
  let migrated = false;
  $effect(() => {
    if (!library.ready || migrated || (app.fleetNetworkId ?? "") !== scope) return;
    migrated = true;
    untrack(() => {
      local = load();
      if (!local) return;
      try { localStorage.setItem(widgetKey + ":migrated",scope); } catch {}
      if (!library.widgets) void save(local);
      else cache(overlayWidgets(library.widgets,local));
    });
  });
  const pins = $derived(saved ?? starterKeys.flatMap((key,index): Widget[]=>{
    const item = widgetItem(key);
    return item ? [{
      id:"slot-"+index, pin:{key,title:item.title}, size:"small",
      page:0,row:0,column:index * 2,
    }] : [];
  }));
  let dialog: HTMLDialogElement;
  let editing = $state<Widget | null>(null);
  let draft = $state<Widget | null>(null);
  const previewApp = $derived(draft && widgetItem(content(draft).key)?.userApp);
  let automatic = $state<boolean>();
  let pending: {id: string; key: string; enabled: boolean} | undefined;
  let place: ((widget: Widget) => void) | undefined = $state();
  let filter = $state("All");
  let search = $state("");
  let limit = $state(50);
  let field = $state<HTMLInputElement>();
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

  function content(w: Widget): Shortcut {
    const key = overviewKey(w.pin, w.id === "slot-2" ? 2 : -1, desktop && !!availability.warning, !!app.browserWorkspace);
    return key === w.pin.key ? w.pin : { key, title: resolve(key)?.title ?? "Always On" };
  }
  function name(w: Widget) {
    const pin = content(w);
    return widgetItem(pin.key)?.title ?? pin.title;
  }
  const hasHelp = $derived(pins.some(w => w.pin.key === "help") || draft?.pin.key === "help");
  const support = useSupportNumber(() => hasHelp);
  onMount(() => {
    if (!desktop) return;
    const refresh = () => { if (!app.settingsOpen) void app.loadAlwaysOn(false); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  });

  async function chooseFolder() {
    const target = place;
    const path = await pickDriveFolder("Choose a folder for Home");
    if (!path || !target || target !== place || !dialog.open) return;
    const item = folderShortcut(path);
    if (item) select(item);
    else app.toast("warn", "Choose a local folder or pin a mapped drive.");
  }
  const results = $derived.by(() => {
    const term = (place ? search : query).trim().toLowerCase();
    const rows = (place ? [...widgets, ...items] : items).filter(item => (filter === "All" || item.kind === filter) && matches(item, term));
    // Enter should open Services for both "Services" and its old name
    // "Sites", even when an individual share also contains the word.
    if (term) {
      const exact = rows.findIndex(item => item.shortcut && (item.title.toLowerCase() === term
        || item.shortcut.id.replaceAll("-", " ") === term));
      if (exact > 0) rows.unshift(...rows.splice(exact, 1));
    }
    return rows;
  });

  function cache(value: Widget[]) {
    local = value;
    try { localStorage.setItem(cacheKey, JSON.stringify(value)); }
    catch { app.toast("warn", "Device-only widget choices will last for this session."); }
  }
  async function save(value: Widget[], placement?: {id:string; frame:string}) {
    if ((app.fleetNetworkId ?? "") !== scope) return false;
    try {
      const choice = placement && pending?.id === placement.id ? pending : undefined;
      const removed = pins.flatMap(({pin}) => {
        if (value.some(w => w.pin.key === pin.key)) return [];
        const record = widgetItem(pin.key)?.userApp;
        return record && canPreview(record) ? [snapshotKey(record)] : [];
      });
      await library.saveWidgets(value, saved === null ? pins : undefined, placement);
      if (choice) {
        pending = undefined;
        await setSnapshot(choice.key, choice.enabled).catch(error => app.toast("warn", error.message));
      }
      for (const key of removed) {
        void clearSnapshot(key).catch(error => app.toast("warn",error.message));
      }
      cache(value);
      return true;
    } catch(error) {
      app.toast("warn", "Couldn’t save widgets. " + String(error));
      return false;
    }
  }
  function chooseDisplay(id: string, source: string) {
    cache(pins.map(w => w.id === id ? {...w,pin:{...w.pin,source}} : w));
  }
  function resetPicker() {
    search = query = "";
    filter = "All";
    limit = 50;
  }
  export function cancel() {
    dialog?.close();
    editing = draft = null;
    place = undefined;
    resetPicker();
  }
  export function firstResult() {
    if (query.trim() && results.length && !place) select(results[0]);
  }
  function select(item: Item) {
    if (!place) {
      cancel();
      go(item,false);
      return;
    }
    automatic = undefined;
    draft = {
      ...(editing ?? { id: crypto.randomUUID(), size: "small", page: 0, column: 0, row: 0 }),
      pin: { key: item.key, title: item.title, pinned: true },
    };
    void tick().then(() => dialog.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus());
  }
  async function configure(w: Widget | null, choose: (w: Widget) => void, pin?: Shortcut) {
    resetPicker();
    automatic = pending = undefined;
    editing = w;
    draft = pin ? { id: crypto.randomUUID(), size: "small", page: 0, column: 0, row: 0, pin } : w;
    place = choose;
    await tick();
    dialog.showModal();
    if (!isMobile()) field?.focus();
  }
  function confirm() {
    if (!draft) return;
    if (previewApp && canPreview(previewApp) && automatic !== undefined)
      pending = {id:draft.id, key:snapshotKey(previewApp), enabled:automatic};
    place?.(draft);
    dialog.close();
  }
</script>

<svelte:window onkeydown={e => { if (e.key === "Escape" && !place && query) resetPicker(); }} />
{@render children({pins, name, starter:saved===null, render:widget, results:searchResults, configure, save})}

{#snippet searchResults()}
  {#if query.trim() && !place}
    <section class="picker" aria-label="Search results">
      <header><h2>Search results</h2><button class="btn small" onclick={resetPicker}>Close</button></header>
      {@render choices()}
    </section>
  {/if}
{/snippet}

<dialog bind:this={dialog} closedby="any" onclose={cancel} aria-labelledby="widget-title">
  <header>
    <h2 id="widget-title">{editing ? "Edit widget" : "Add widget"}</h2>
    <button class="btn small" onclick={cancel}>Cancel</button>
  </header>
  {#if draft}
    <div class="preview" inert>
      <div class:large={draft.size==="large"}>{@render widget(draft,false)}</div>
    </div>
    <div class="sizes" role="group" aria-label="Widget size">
      {#each ["small","large"] as size}
        <button aria-pressed={draft.size===size} onclick={()=>{ if(draft) draft = {...draft,size:size==="large"?"large":"small"}; }}>
          <i class:large={size==="large"}></i>{size==="small" ? "Small" : "Large"}
        </button>
      {/each}
    </div>
    {#if previewApp && canPreview(previewApp)}
      <label class="automatic">
        <input type="checkbox" role="switch" checked={automatic ?? snapshotEnabled(previewApp)}
          onchange={e => automatic = e.currentTarget.checked} />
        <span>Automatically update snapshot and widget
          <small>Open the app to show its latest details here. Snapshots go to Fleetfiles → Desktop → Widget snapshots. Anyone with folder access can see them. Turn off to stop capture and hide previews here.</small>
        </span>
      </label>
    {/if}
    <footer>
      <button class="btn small" onclick={()=>{ draft=null; }}>Change</button>
      {#if editing}
        <button class="btn small remove" onclick={()=>{save(pins.filter(w=>w.id!==editing?.id));cancel();}}>Remove</button>
      {/if}
      <button class="btn primary" onclick={confirm}>{editing ? "Save" : "Choose position"}</button>
    </footer>
  {:else if place}
    <input type="search" bind:this={field} placeholder="Find a widget" aria-label="Find a widget"
      bind:value={search} oninput={() => limit = 50}
      onkeydown={e => { if (e.key === "Enter" && results.length) select(results[0]); }} />
    {#if hiddenPins.length && !pins.length && !search}
      <button class="btn small restore" onclick={()=>{ save(hiddenPins); cancel(); }}>Restore hidden Quick access widgets</button>
    {/if}
    {@render choices()}
  {/if}
</dialog>

{#snippet choices()}
    <div class="task-filters">
      {#if place && canPickFolder}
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
          <Icon name={place ? "add" : "next"} />
        </button>
      {:else}
        <p>No matching shortcuts</p>
      {/each}
    </div>
    {#if results.length > limit}<button class="btn small" onclick={() => limit += 50}>Show more</button>{/if}
{/snippet}

{#snippet widget(w: Widget, wide: boolean)}
  {@const pin = content(w)}
  {@const item = widgetItem(pin.key)}
  {@const big = w.size === "large" && !wide}
      {@const alwaysOn = desktop && item?.shortcut?.id === "always-on"}
      {@const notifications = item?.key === "feature:notifications"}
      <article data-kind={item?.kind} class:big aria-label={item?.title ?? pin.title}
        class:help={item?.action === "help"} class:performance={item?.shortcut?.id === "performance"}
        class:agents={item?.shortcut?.id === "agents"} data-always-on={alwaysOn ? availability.severity : notifications ? delivery.severity : undefined}>
        {#if !item}
          <div class="empty">
            <Icon name="edit" />
            <strong>{pin.title}</strong><small>Unavailable · Edit in Arrange</small>
          </div>
        {:else if item === recent}
          <RecentWidget items={recentItems} large={w.size === "large"} {wide} clear={clearRecent} {go} />
        {:else if item === status}
          <AppStatus {big} warning={desktop ? availability.warning : null} />
        {:else if item === shareSummary}
          <div class="sharing-summary">
            <button onclick={() => overview()}><Icon name="sharing" size={17}/>App sharing<Icon name="next" size={14}/></button>
            {#each (Object.keys(directions) as AppDirection[]) as kind}
              <button onclick={() => overview(kind)}>
                <AppBadge {kind} size={19}/>{directions[kind]}<span>{counts[kind]}</span>
              </button>
            {/each}
          </div>
        {:else if item.userApp}
          {@const record = item.userApp}
          {@const def = record.app}
          {@const entry = sharing.get(def.id)}
          {@const large = w.size === "large"}
          {@const job = activities.get(memberKey(record))}
          {@const preview = !item.warning && canPreview(record) && ((draft === w ? automatic : undefined) ?? snapshotEnabled(record))}
          {#if def.view==="checklist" && !job}
            <ChecklistWidget {record} {library} {large} open={() => go(item,true)}/>
          {:else}
            <AppWidget {record} {library} {large} enabled={preview && !job} open={() => go(item,true)}>
              <button class="shortcut" aria-busy={job ? true : undefined} aria-label={job && item.title + ", " + activityLabel(job)}
                title={job && activityLabel(job)} onclick={() => go(item,true)}>
                {#if preview}
                  <WidgetSnapshot {record} {library} />
                {/if}
                <span class="app-art">
                  <AppIcon id={appIcon(def)} size={large ? 52 : 36} />
                  {#if job}<IconProgress {job}/>{/if}
                  {#if entry?.kind}<AppBadge kind={entry.kind} caption={entry.caption} corner size={18}/>{/if}
                </span>
                <span class="copy">
                  <strong>{item.title}</strong>
                  <small>{job ? activityLabel(job) : item.warning || (record.binding && app.machineByAnyId(record.binding.host)?.label
                    ? "Hosted on " + app.machineByAnyId(record.binding.host)?.label : item.status)}</small>
                  {#if entry?.kind}<span class="connection">{entry.caption}</span>{/if}
                  {#if large}<small>{def.overview.large || def.description}</small>{/if}
                </span>
              </button>
            </AppWidget>
          {/if}
          {#if mayShare(record)}
            <button class="widget-share" aria-label="Share" title="Share app" onclick={() => shareApp(def.id)}>
              <span><Icon name="sharing" size={14}/></span>
            </button>
          {/if}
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
        {:else if item.shortcut && ["devices","settings","remote-control","files","sites","library"].includes(item.shortcut.id)}
          <WorkspaceWidget {item} {items} large={w.size==="large"} {go} />
        {:else if item.page === "remote" && item.node}
          {@const node = item.node}
          {@const access = app.consoleAccess(node)}
          <div class="device">
            <button class="title" onclick={() => go(item, false)}>
              <span class="symbol"><Icon name={item.kind} /></span><strong>{item.title}</strong><Icon name="next" size={13} />
              <small class:live={node.online}>● {item.status}</small>
            </button>
            <div class="screen-line" class:large={w.size==="large"} class:wide={wide && w.size==="large"}>
              {#if access.remote}
                <Displays {node} source={pin.source} compact={w.size==="small"}
                  choose={key => chooseDisplay(w.id,key)} />
              {:else}<small>{item.detail}</small>{/if}
              <button class="btn primary small" disabled={!node.online} onclick={() => go(item,true,pin.source)}>
                {access.remote ? "Connect" : "Open"} ↗</button>
            </div>
          </div>
        {:else}
          <button class="shortcut" onclick={() => go(item,true)} title={item.detail}>
            <span class="symbol art"><Icon name={item.icon ?? item.action ?? item.kind} size={big ? 65 : 43} /></span>
            <span class="copy">
              <small class="kind">{item.shortcut && "settings" in item.shortcut ? "Settings" : item.shortcut && "task" in item.shortcut && isBuiltIn(item.shortcut.task) ? "App" : item.kind === "KVMs" ? "Hardware KVM" : item.kind === "Support" ? "Support" : item.kind.slice(0,-1)}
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
{/snippet}

<style>
  header,footer,.title,.pick,.shortcut,.sizes,.sizes button,.screen-line { display:flex; align-items:center; gap:.6em; }
  header { margin-bottom:.72em; }
  header h2 { margin:0; flex:1; font-size:1.2em; }
  dialog { width:min(38em,94vw); max-height:92dvh; padding:1.1em; color:var(--ink); background:var(--surface); border:1px solid var(--line); border-radius:1.35em; box-shadow:var(--shadow-lg); }
  dialog::backdrop { background:#04041399; backdrop-filter:blur(5px); }
  dialog:has(.preview) { width:min(28em,94vw); }
  dialog input { width:100%; padding:.75em .85em; color:var(--ink); border-radius:.8em;
    background:var(--bg); border:1px solid var(--line-strong); font:inherit; }
  .restore { margin-top:.7em; }
  dialog input:focus { outline:1px solid var(--accent-ink); }
  .preview { display:grid; place-items:center; padding:1em; background:var(--bg); border-radius:1.1em; min-height: min(20em,45dvh); }
  .preview>div { width:min(100%,17em); height:9em; }
  .preview>div.large { height:18em; }
  .automatic { display:flex; gap:.75em; align-items:flex-start; cursor:pointer; margin:1em .25em 1.25em; font-weight:650; }
  .automatic input { order:1; flex:none; cursor:pointer; width:2.55em; height:1.5em; margin:0; padding:0; appearance:none;
    border-radius:1em; background:var(--line-strong); }
  .automatic input::before { content:""; display:block; width:1.1em; height:1.1em; border-radius:50%; background:white; margin:.14em; }
  .automatic input:checked { background:var(--accent); }
  .automatic input:checked::before { transform:translateX(1.05em); }
  .automatic small { display:block; font-weight:400; color:var(--ink-soft); line-height:1.4; margin-top:.28em; }
  article:has(.widget-share),article:has(:global(.snapshot)) { position:relative; isolation:isolate; }
  article .shortcut:has(:global(.snapshot)) {
    flex-direction:row; align-items:flex-end; justify-content:flex-start; gap:.65em; padding:.65em .8em .45em; color:white;
  }
  .shortcut:has(:global(.snapshot)) .app-art { width:2.1em; height:2.1em; align-items:center; }
  .shortcut:has(:global(.snapshot)) .app-art > :global(:first-child) { width:100% !important; height:100% !important; }
  .shortcut:has(:global(.snapshot)) .app-art :global(svg:first-child) { max-width:68%; max-height:68%; }
  article .shortcut:has(:global(.snapshot)) .copy { position:relative; width:auto; flex:1; gap:0; min-height:2.1em; align-content:center; align-self:flex-end; }
  article .shortcut:has(:global(.snapshot)) strong {
    display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2;
    font-size:1.05em; white-space:normal; overflow-wrap:anywhere; line-height:1.15;
  }
  .shortcut:has(:global(.snapshot)) .copy small { display:none; }
  .app-art { display:flex; position:relative; flex:none; }
  .connection { font-size:.82em; font-weight:600; line-height:1.25; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  article .shortcut:has(+ .widget-share) { padding-right:2.8rem; }
  article:has(:global(.card-face),:global(.checklist)) .widget-share { top:.3rem; bottom:auto; z-index:2; }
  .widget-share {
    position:absolute; right:.35rem; bottom:.35rem; display:grid; place-items:center;
    width:2.15rem; height:2.15rem; padding:0; border:0; border-radius:50%; background:none; cursor:pointer;
  }
  .widget-share span {
    display:grid; place-items:center; width:1.6rem; height:1.6rem; border-radius:50%;
    color:var(--accent-ink); background:var(--accent-soft); box-shadow:inset 0 0 0 1px var(--line);
  }
  article:has(:global(.snapshot)) .widget-share span { color:white; background:#ffffff20; box-shadow:inset 0 0 0 1px #ffffff35; }
  article .widget-share:is(:hover,:focus-visible) span { background:var(--accent); color:white; }
  .sharing-summary button { display:flex; align-items:center; gap:.5em; font:inherit; font-weight:600; border:0; background:none; color:inherit; cursor:pointer; }
  .sharing-summary { display:grid; padding:.6em .9em; height:100%; }
  .sharing-summary button { font-size:.88em; padding:.12em; }
  .sharing-summary button:first-child { font-size:.98em; font-weight:750; }
  .sharing-summary button > :global(:last-child) { margin-left:auto; }
  .sharing-summary button:hover { color:var(--accent-ink); }
  @container widget (max-height:8em) {
    .sharing-summary { padding:.2em .5em; font-size:.88em; }
  }
  .sizes { margin:1em auto; border-radius:1.5em; background:var(--bg); padding:.25em; gap:.2em; }
  .sizes button { flex:1; justify-content:center; border-radius:2rem; font:inherit; padding:.7em; border:none; background:none; color:var(--ink-soft); }
  .sizes i { width:1.2em; height:.67em; border-radius:3px; background:currentColor; }
  .sizes i.large { height:1.2em; }
  .sizes button[aria-pressed=true] { color:var(--accent-ink); background:var(--accent-soft); }
  footer { flex-wrap:wrap; }
  footer .primary { margin-left:auto; }
  .remove { color:var(--danger,var(--ink)); }
  .results { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
  article,.picker { color:var(--ink); text-shadow:none; border:1px solid var(--line-strong); border-radius:1.3em; background:var(--surface); min-width:0; }
  article { container: widget / size; display:flex; flex-direction:column; height:100%; overflow:hidden;
    background:radial-gradient(ellipse farthest-corner at bottom left,color-mix(in srgb,var(--tone,var(--ink-soft)) 16%,transparent),transparent 90%),var(--surface);
    border-color:color-mix(in srgb,var(--tone,var(--ink-soft)) 15%,var(--line)); }
  article:hover { border-color:var(--accent); }
  article:focus-within { outline:2px solid var(--accent-ink); }
  .title,.pick,.shortcut,.empty,.performance-link { font:inherit; text-align:left; padding:1em; background:none; border:0; color:var(--ink); width:100%; min-width:0; border-radius:inherit; }
  article[data-always-on] { --tone:var(--always-on-color); }
  article.agents { --tone:var(--m-storage); }
  article:is([data-always-on],.agents) {
    background:linear-gradient(115deg,color-mix(in srgb,var(--tone) 14%,transparent),transparent 88%),
      color-mix(in srgb,var(--tone) 4%,var(--surface));
    border-color:color-mix(in srgb,var(--tone) 32%,var(--line));
  }
  article:is([data-always-on],.agents):hover { border-color:var(--tone); }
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
  article.performance { --tone:#69c3fb; }
  .tile-head { display:flex; align-items:center; gap:.5em; font-weight:700; }
  .tile-head :global(svg:first-child) { color:var(--tone); }
  .tile-head :global(svg:last-child) { margin-left:auto; color:var(--ink-soft); }
  .performance-link { flex:1; display:grid; grid-template-rows:auto minmax(0,1fr); gap:.22em; padding:.52em; }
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
  @container widget (min-width: 21em) {
    .screen-line.wide { grid-template-columns:minmax(0,1fr) auto; grid-template-rows:auto auto; gap:.3em .8em; }
    .wide :global(.landscape) { grid-column:1; grid-row:1/-1; min-height:0; }
    .wide :global(.readout) { grid-column:2; grid-row:1; }
    .wide :global(.readout span) { display:none; }
  }
  .shortcut,.empty { flex:1; gap:1em; }
  .empty { text-align:center; display:grid; place-content:center; justify-items:center; gap:.5em; color:var(--ink-soft); overflow-wrap:anywhere; }
  .symbol,.kind { color:var(--tone,var(--accent-ink)); }
  .symbol { display:flex; }
  .art { filter:drop-shadow(0 5px 6px #03031799); }
  .art :global(svg) { stroke-width:1.3; fill:color-mix(in srgb,currentColor 25%,transparent); }
  .copy { min-width:0; display:grid; flex:1; gap:.23em; }
  small { font-size:.88em; color:var(--ink-soft); }
  .kind span { color:var(--ink-soft); margin-left:.4em; }
  .live,.kind .live { color:var(--ok); }
  .picker { padding:1em; }
  .pick { border-radius:.6em; }
  .results { max-height:24em; overflow:auto; gap:.1em; }
  .pick { padding:.85em; }
  .pick:hover { background:var(--surface-2); }

  @container tasks (max-width:37em) { .results { grid-template-columns:minmax(0,1fr); } }
  @media (max-width:36em) { dialog .results { grid-template-columns:minmax(0,1fr); } }
  .shortcut { min-height:0; }
  .copy small:last-child,.setup-copy small { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2; white-space:normal; overflow:hidden; overflow-wrap:anywhere; }
  .big .copy small:last-child { -webkit-line-clamp:4; line-clamp:4; }
  article:not(.big) :global(.get-help .permissions) { display:none; }
  .big .shortcut { flex-direction:column; align-items:flex-start; justify-content:center; }
  .big .copy { flex:none; width:100%; gap:.45em; }
  .big .shortcut strong { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; line-clamp:2; white-space:normal; overflow-wrap:anywhere; font-size:1.3em; }
  .big .shortcut > :global(svg:last-child) { display:none; }
  @container widget (max-width: 19em) {
    .shortcut,.device,.setup { padding:.75em; gap:.45em; }
    .shortcut > :global(svg:last-child),.tile-head :global(svg:last-child) { display:none; }
    .shortcut strong,.title strong { font-size:1em; }
    .setup { flex-direction:column; justify-content:center; }
    .setup-copy strong { font-size:1.05em; }
    .setup.big .setup-copy small { -webkit-line-clamp:5; line-clamp:5; }
    .setup:not(.big) .signal { display:none; }
    .title small { font-size:.75em; }
    .screen-line { gap:.3em; }
    .screen-line .btn { padding:.35em .6em; }
    .large :global(.landscape) { min-height:3em; }
    :global(.get-help.big) { padding:1em; }
  }
  @container widget (max-height: 10em) {
    .setup,.shortcut,.device { padding:.55em .7em; gap:.5em; }
    .setup-copy { gap:.18em; }
    .device { gap:.3em; }
    .device :global(.readout) { flex:1; }
    .device :global(.readout select) { flex:1; }
    .shortcut .symbol :global(svg) { width:2.1em; height:2.1em; }
    .performance-link { padding:.4em; min-height:0; }
    .performance-link .tile-head { font-size:.92em; }
    :global(.get-help:not(.big)) { padding:.65em .8em; gap:.2em; }
  }
  @container widget (max-width: 15em) and (max-height: 7.8em) {
    .device { padding:.36em .6em; gap:.18em; }
    .screen-line:not(.large) :global(select) { padding-block:.1em; }
    .device .screen-line:not(.large) .btn { padding-block:.25em; min-height:26px; }
  }
  @container widget (max-width: 15em) {
    .performance-link .tile-head { gap:.25em; padding:0; }
    .kind { font-size:.75em; }
    article:not(.big) .shortcut .symbol { display:none; }
    .title :global(svg) { display:none; }
    .title strong { flex:1; }
    .screen-line:not(.large) { flex-direction:column; align-items:stretch; justify-content:center; }
    .screen-line:not(.large) :global(.readout) { flex:none; }
    .screen-line.large { display:flex; flex-direction:column; align-items:stretch; }
    .large :global(.landscape) { height:auto; }
    :global(.get-help.big .permissions) { font-size:.78em; }
  }
</style>
