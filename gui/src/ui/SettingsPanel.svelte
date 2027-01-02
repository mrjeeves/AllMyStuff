<script lang="ts">
  import { app, type SettingsTab } from "../store.svelte";
  import { isMobile } from "../tauri";
  import RefreshButton from "./RefreshButton.svelte";
  import type { Item } from "./tasks/catalog";
  import type { AppLibrary } from "../app-library.svelte";
  import { builtInKey } from "../app-options.svelte";
  import { appKey, appIcon } from "../fleet-apps";
  import AppIcon from "./tasks/AppIcon.svelte";
  import DeviceArt from "./DeviceArt.svelte";
  import { deviceArt } from "../device-appearance.svelte";
  import { appIds, pages } from "../task-navigation";
  import AppsSection from "./settings/AppsSection.svelte";
  import { tick, type Snippet } from "svelte";
  import UpdatesSection from "./settings/UpdatesSection.svelte";
  import NetworkingTask from "./tasks/NetworkingTask.svelte";
  import FleetSection from "./settings/FleetSection.svelte";
  import Icon from "./tasks/Icon.svelte";
  import StorageSection from "./settings/StorageSection.svelte";
  import { storagePages, type StoragePage } from "../settings-storage";
  let storagePage = $state<StoragePage>("overview");
  const storageDetail = $derived(app.settingsTab === "files" && storagePage !== "overview");
  $effect(() => {
    if (app.settingsTab !== "files") storagePage = "overview";
  });
  import NotificationsSection from "./settings/NotificationsSection.svelte";
  import DevicesSection from "./settings/DevicesSection.svelte";
  import AlwaysOnSection from "./settings/AlwaysOnSection.svelte";
  import FontSizeSection from "./settings/FontSizeSection.svelte";
  import DangerSection from "./settings/DangerSection.svelte";
  import DevToolsSection from "./settings/DevToolsSection.svelte";

  const browser = !!app.browserWorkspace;
  let { addDevice, library, resources, back, device }: { resources: Item[]; device: Snippet; back: () => void; addDevice: () => void; library: AppLibrary } = $props();
  type Tab = { id: SettingsTab; label: string; icon: string; color:string; keywords?:string; hidden?:boolean };
  const nativePhone = !browser && isMobile();
  const desktop = !browser && !isMobile();
  const groups = $derived<Tab[][]>([
    [{ id:"device", label:"This Device", icon:"device", color:"#687d99", keywords:"name appearance" }],
    [
      { id:"fleet", label:"Fleet", icon:"mesh", color:"#7750dc", keywords:"manager claim owner add device" },
      { id:"networking", label:"Networking", icon:"sites", color:"#167be9", keywords:"mesh venue connection pairing" },
      { id:"devices", label:"Devices", icon:"monitorPhone", color:"#04a7b0", keywords:"directory saved remember forget discovered offline claim" }
    ],
    [
      { id:"notifications", label:"Notifications", icon:"bell", color:"#ed384c", keywords:"alerts sounds" },
      { id:"font_size", label:"Font Size", icon:"type", color:"#53758e", keywords:"display text size" },
      { id:"apps", label:"Apps", icon:"apps", color:"#4164ee" },
      // Keep Settings links and Chat shortcuts to the old files route working.
      { id:"files", label:"Storage", icon:"storage", color:"#1785ee", keywords:"fleetfiles space bins attachments quota copies reserve distribution offline packages", hidden:nativePhone }
    ],
    [
      { id:"always_on", label:"Always On", icon:"always", color:"#179960", keywords:"background service startup", hidden:!desktop },
      { id:"updates", label:nativePhone ? "About" : "Updates", icon:nativePhone ? "info" : "refresh", color:"#73798b", keywords:"version release" },
      { id:"dev_tools", label:"Dev Tools", icon:"terminal", color:"#42465d", hidden:!desktop || !app.devMode }
    ],
    [{ id:"danger", label:"Danger Zone", icon:"alert", color:"#da3548" }]
  ]);
  const tabs = $derived(groups.flat().filter(t => !t.hidden));

  const target = $derived(app.settingsTab === "apps" ? app.appSettingsTarget : "");
  const builtin = $derived(target ? appIds.find(id => builtInKey(id) === target) : undefined);
  const record = $derived(target && !builtin ? library.installed.find(r => appKey(r.app.id) === target) : undefined);
  const detail = $derived(builtin === "settings" ? "Settings App" : builtin ? pages[builtin] : record?.app.name);
  let query = $state("");
  const term = $derived(query.trim().toLocaleLowerCase());
  const deviceName = $derived(app.identity?.label || app.localNode?.label || "");
  const sections = $derived(groups.map(group => group.filter(tab => {
    const search = [tab.label, tab.keywords, tab.id === "device" ? deviceName : ""].join(" ");
    return !tab.hidden && search.toLocaleLowerCase().includes(term);
  })).filter(items => items.length));
  const results = $derived(!term ? [] : [
    ...appIds.map(id => ({ key:builtInKey(id), label:pages[id], icon:id, hint:id === "security" ? "fleet pin recovery authenticator" : id === "files" ? "folder canvas icon preview hidden files" : "" })),
    ...library.installed.map(({app:a}) => ({key:appKey(a.id), label:a.name, icon:appIcon(a), hint:a.publisher || ""}))
  ].filter(item => (item.label + " " + item.hint).toLocaleLowerCase().includes(term)));
  let sidebar = $state(false);
  let fromIndex = $state(false);
  let searchTarget = $state("");
  const index = $derived(!sidebar && app.settingsIndex);
  // Leave space for both a full column of labels and a usable settings form.
  // Observe the heading too so changing AMS font size can switch layouts.
  function fitSidebar(panel: HTMLElement) {
    if (isMobile()) return;
    const fit = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      sidebar = panel.clientWidth >= (18 + 35) * rem;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(panel);
    observer.observe(panel.querySelector("h1")!);
    fit();
    return { destroy: () => observer.disconnect() };
  }
  let nav = $state<HTMLElement>();
  let backButton: HTMLButtonElement;
  let scroll = 0;
  async function showIndex() {
    app.settingsReturnTab = undefined;
    app.settingsIndex = true;
    await tick();
    if (nav) {
      nav.scrollTop = scroll;
      nav.querySelector<HTMLButtonElement>("[aria-current]")?.focus({preventScroll:true});
    }
  }
  export function backWithinSettings() {
    if (index) return false;
    if (storageDetail) { storagePage = "overview"; return true; }
    if (!sidebar && target && target === searchTarget) void showIndex();
    else if (detail) select("apps");
    else if (app.settingsReturnTab) select(app.settingsReturnTab);
    else if (!sidebar && fromIndex) void showIndex();
    else return false;
    return true;
  }
  function goBack() {
    if (!backWithinSettings()) back();
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || app.netMenuOpen ||
        document.querySelector("dialog[open],.scrim,.flyout")) return;
    if (query && (index || sidebar)) query = "";
    else goBack();
  }
  function select(tab: SettingsTab, id = "") {
    storagePage = "overview";
    app.settingsReturnTab = undefined;
    searchTarget = index ? id : "";
    if (index) {
      fromIndex = true;
      scroll = nav?.scrollTop ?? 0;
      backButton.focus({preventScroll:true});
    }
    app.settingsIndex = false;
    app.appSettingsTarget = id;
    app.deviceSettingsTarget = "";
    app.fleetSettingsTarget = undefined;
    app.settingsTab = tab;
    if (tab === "updates") void app.loadUpdateStatus();
  }
</script>

<svelte:window onkeydown={escape} />

<section class="panel" use:fitSidebar aria-label="Settings">
  <header class:index data-pull-refresh>
    <button class="btn small back" aria-label="Back" bind:this={backButton} onclick={goBack}><Icon name="back" size={16}/> <span>Back</span></button>
    {#if index}
      <h1>Settings</h1>
    {:else}
    <div class="trail">
      <div class="path">
        <h1>{#if sidebar}Settings{:else}<button class="crumb" onclick={showIndex}>Settings</button>{/if}</h1>
        <Icon name="next" size={14}/>
        {#if storageDetail}
          <button class="crumb parent" onclick={() => storagePage = "overview"}>Storage</button>
        {:else if detail}
          <button class="crumb parent" onclick={() => select("apps")}>Apps</button>
        {:else}
          <strong>{tabs.find(tab => tab.id === app.settingsTab)?.label}</strong>
        {/if}
      </div>
      {#if storageDetail}
        <div class="path"><Icon name="next" size={14}/><strong aria-current="page">{storagePages[storagePage]}</strong></div>
      {:else if detail}
        <div class="path"><Icon name="next" size={14}/><strong aria-current="page" title={detail}>{detail}</strong></div>
      {/if}
    </div>
    {/if}
    <RefreshButton mobileOnly />
  </header>
  <div class="workspace">
    {#if sidebar || index}
    <nav class:sidebar bind:this={nav} aria-label="Settings sections">
      <label class="search">
        <Icon name="search" size={18}/>
        <input type="search" aria-label="Search Settings" placeholder="Search" bind:value={query}/>
      </label>
      {#each sections as group}
        <div class="group">
          {#each group as t (t.id)}
            {@const current = app.settingsTab === t.id && (sidebar || fromIndex)}
            <button class="tab" class:active={current && sidebar} aria-current={current ? "page" : undefined}
              aria-label={t.label} onclick={() => select(t.id)}>
              {#if t.id === "device"}
                <span class="portrait"><DeviceArt art={app.localNode ? deviceArt(app.localNode) : {icon:isMobile() ? "phone" : "desktop"}}/></span>
                <span class="name"><strong>{deviceName || t.label}</strong><small>{deviceName ? t.label : browser ? "Browser" : "AllMyStuff"}</small></span>
              {:else}
                <span class="symbol" style:--swatch={t.color}><Icon name={t.icon} size={19}/></span>
                <span class="name">{t.label}</span>
              {/if}
              {#if browser && t.id === "updates" && app.browserUpdate}<span class="badge">1</span>{/if}
              <Icon name="next" size={15}/>
            </button>
          {/each}
        </div>
      {/each}
      {#if results.length}
        <h2>App settings</h2>
        <div class="group">
          {#each results as result (result.key)}
            <button class="tab" class:active={sidebar && target === result.key}
              aria-current={target === result.key ? "page" : undefined} onclick={() => select("apps", result.key)}>
              <AppIcon id={result.icon} size={30}/><span class="name">{result.label}</span>
              <Icon name="next" size={15}/>
            </button>
          {/each}
        </div>
      {:else if !sections.length}
        <p role="status">No settings found</p>
      {/if}
    </nav>
    {/if}
    {#if !index}
    {#key app.settingsTab === "apps" ? "apps:" + target : app.settingsTab}
    <section class="content" class:device={app.settingsTab === "device"} class:networking={app.settingsTab === "networking"}>
      {#if app.settingsTab === "device"}
        {@render device()}
      {:else if app.settingsTab === "font_size"}
        <FontSizeSection />
      {:else if app.settingsTab === "apps"}
        <AppsSection {library} {resources} {builtin} {record}/>
      {:else if app.settingsTab === "fleet"}
        <FleetSection {addDevice} />
      {:else if app.settingsTab === "networking"}
        <NetworkingTask />
      {:else if app.settingsTab === "files" && (!isMobile() || app.browserWorkspace)}
        <StorageSection {library} bind:page={storagePage}/>
      {:else if app.settingsTab === "devices"}
        <DevicesSection {addDevice} />
      {:else if app.settingsTab === "notifications"}
        <NotificationsSection />
      {:else if app.settingsTab === "always_on" && !isMobile()}
        <AlwaysOnSection />
      {:else if app.settingsTab === "updates"}
        <UpdatesSection />
      {:else if app.settingsTab === "danger"}
        {#key app.fleetNetworkId}
          <DangerSection {library} appsOnly={browser || isMobile()} />
        {/key}
      {:else if app.settingsTab === "dev_tools" && app.devMode && !isMobile()}
        <DevToolsSection />
      {/if}
    </section>
    {/key}
    {/if}
  </div>
</section>
<style>
  .panel {
    flex:1; min-width:0; display:flex; flex-direction:column; background:var(--workspace-bg,var(--bg));
    --selected: color-mix(in srgb, var(--accent) 12%, transparent);
  }
  header {
    display:flex; gap:.6rem; align-items:center; padding:.45rem .8rem; position:relative; z-index:3;
    background:var(--surface); border-bottom:1px solid var(--line);
  }
  header button { min-height:44px; flex:none; }
  .trail,.path { display:flex; align-items:center; gap:inherit; min-width:0; }
  .trail { flex-wrap:wrap; row-gap:0; margin-right:auto; }
  header h1,header strong,.crumb.parent { margin:0; font-size:1rem; white-space:nowrap; }
  header strong { color:var(--ink-soft); font-weight:500; overflow:hidden; text-overflow:ellipsis; }
  header :global(svg) { flex:none; }
  .crumb { color:inherit; font:inherit; background:none; border:0; padding:0 .15rem; }
  .crumb.parent { color:var(--accent-ink); font-weight:500; }
  .crumb.parent:hover { text-decoration:underline; text-underline-offset:.2em; }
  .crumb:hover { color:var(--accent-ink); }
  .index h1 {margin-right:auto;font-size:1.65rem;letter-spacing:-.04em}
  .workspace { display:flex; flex:1; min-height:0; position:relative; }
  nav {
    flex:1; min-width:0; padding:1rem 1rem calc(1.5rem + env(safe-area-inset-bottom));
    overflow:auto; overscroll-behavior:contain; background:var(--bg);
  }
  nav.sidebar { flex:0 0 clamp(18rem,26%,21rem); border-right:1px solid var(--line); padding:.85rem; }
  nav > * {max-width:36rem;margin-inline:auto}
  .search {
    display:flex; align-items:center; gap:.55rem; padding:0 .8rem; color:var(--ink-soft);
    border-radius:.8rem; background:var(--surface-2);
  }
  .search:focus-within {outline:2px solid var(--accent-ink)}
  .search input {
    background:none; border:0; padding:.58rem 0; min-width:0; width:100%; color:var(--ink);
    font:inherit; font-size:max(16px,1rem); outline:none; min-height:44px;
  }
  .search input::placeholder {color:var(--ink-soft)}
  .group { margin-top:1.25rem; border-radius:1.12rem; overflow:hidden; background:var(--surface); }
  .sidebar .group { margin-top:.85rem; border-radius:.95rem; }
  nav h2 { font-size:.9rem; margin:1.25rem 0 .5rem .75rem; color:var(--ink-soft); }
  nav h2 + .group {margin-top:0}
  nav p {text-align:center; color:var(--ink-soft)}
  .tab {
    display:flex; width:100%; align-items:center; gap:.78rem; padding:.57rem .85rem; min-height:48px;
    color:var(--ink); background:none; border:0; cursor:pointer; position:relative; font:inherit; text-align:left;
  }
  .sidebar .tab {font-size:.94rem; padding:.47rem .68rem}
  .tab + .tab::before {content:""; height:1px; background:var(--line); position:absolute; inset:0 0 auto 3.55rem;}
  .tab:hover {background:var(--surface-2)}
  .tab:focus-visible { outline:2px solid var(--accent-ink);outline-offset:-3px;border-radius:.9rem }
  .tab.active {background:var(--selected); color:var(--accent-ink)}
  .tab > :global(svg) { flex:none; color:var(--ink-soft); opacity:.72; }
  .symbol { flex:none;display:grid;place-items:center;color:white;width:1.85rem;height:1.85rem;
    border-radius:.48rem;background:linear-gradient(#ffffff22,transparent 80%),var(--swatch);box-shadow:inset 0 1px #ffffff30; }
  .name {flex:1; min-width:0; overflow-wrap:anywhere}
  .portrait {display:grid; place-items:center; width:3.35rem; height:3.35rem; background:var(--surface-2); border-radius:50%; padding:.38rem; flex:none}
  .portrait + .name {padding:.3rem 0}
  .name strong {font-size:1.12em; letter-spacing:-.02em}
  .name small {display:block; margin-top:.16rem; color:var(--ink-soft); font-size:.85em}
  .badge {display:grid; place-items:center; width:1.35em; height:1.35em; border-radius:50%; font-size:.86em; color:white; background:#d83248}
  .content { overflow:auto; flex:1; min-width:0; padding:clamp(.8rem,3vw,2rem); overscroll-behavior:contain; }
  .content > :global(*) { max-width:58rem; margin-inline:auto; }
  .content.device, .content.networking { container:tasks / inline-size; }
  .content.networking > :global(*) { max-width:86em; }
  .content.device > :global(.device) { max-width:86em; }
  @media (max-width:480px) {
    header { padding-inline:.4rem; gap:.3rem; }
    .trail { column-gap:.2rem; }
    .crumb { padding-inline:0; }
    header h1,header strong,.crumb.parent { font-size:.91rem; }
    header .small { padding-inline:.55rem; }
  }
  @media (max-width:375px) {
    :global(html.is-mobile) header .back { width:44px; padding:0; justify-content:center; }
    :global(html.is-mobile) header .back span { display:none; }
  }
  @media (pointer:coarse) { header { padding-top:calc(.5rem + var(--safe-top)); } }
</style>
