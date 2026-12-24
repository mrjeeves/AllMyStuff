<script lang="ts">
  import { app, type SettingsTab } from "../store.svelte";
  import { isMobile } from "../tauri";
  import RefreshButton from "./RefreshButton.svelte";
  import type { Item } from "./tasks/catalog";
  import type { AppLibrary } from "../app-library.svelte";
  import { builtInKey } from "../app-options.svelte";
  import { appKey } from "../fleet-apps";
  import { appIds, pages } from "../task-navigation";
  import AppsSection from "./settings/AppsSection.svelte";
  import { tick, type Snippet } from "svelte";
  import UpdatesSection from "./settings/UpdatesSection.svelte";
  import NetworkingTask from "./tasks/NetworkingTask.svelte";
  import FleetSection from "./settings/FleetSection.svelte";
  import Icon from "./tasks/Icon.svelte";
  import FilesSection from "./settings/FilesSection.svelte";
  import NotificationsSection from "./settings/NotificationsSection.svelte";
  import DevicesSection from "./settings/DevicesSection.svelte";
  import AlwaysOnSection from "./settings/AlwaysOnSection.svelte";
  import FontSizeSection from "./settings/FontSizeSection.svelte";
  import DangerSection from "./settings/DangerSection.svelte";
  import DevToolsSection from "./settings/DevToolsSection.svelte";

  const browser = !!app.browserWorkspace;
  let { addDevice, library, resources, back, device }: { resources: Item[]; device: Snippet; back: () => void; addDevice: () => void; library: AppLibrary } = $props();
  type Tab = { id: SettingsTab; label: string; icon: string };
  const networking: Tab = { id: "networking", label: "Networking", icon: "sites" };
  const webTabs: Tab[] = [
    { id: "device", label: "This Device", icon: isMobile() ? "Phones" : "device" },
    { id: "fleet", label: "Fleet", icon: "mesh" },
    networking,
    { id: "apps", label: "Apps", icon: "apps" },
    { id: "devices", label: "Devices", icon: "monitorPhone" },
    { id: "files", label: "Files", icon: "files" },
    { id: "notifications", label: "Notifications", icon: "bell" },
    { id: "font_size", label: "Font Size", icon: "type" },
    { id: "updates", label: "Updates", icon: "refresh" },
    { id: "danger", label: "Danger Zone", icon: "alert" },
  ];
  const tabs = $derived<Tab[]>(browser ? webTabs : [
    { id: "device", label: "This Device", icon: isMobile() ? "Phones" : "device" },
    { id: "fleet", label: "Fleet", icon: "mesh" },
    networking,
    { id: "apps", label: "Apps", icon: "apps" },
    { id: "font_size", label: "Font Size", icon: "type" },
    ...(!isMobile() ? [{ id: "files" as SettingsTab, label: "Files", icon: "files" }] : []),
    { id: "devices", label: "Devices", icon: "monitorPhone" },
    { id: "notifications", label: "Notifications", icon: "bell" },
    // "Always On" is desktop-only: it manages an OS background service
    // (systemd / launchd / the Windows SCM) and window/tray behaviour, none of
    // which exist on the phone/tablet - where the backend doesn't even register
    // those commands. Until there's a mobile background service to offer, drop
    // the whole tab there rather than show controls that can never answer.
    ...(isMobile()
      ? []
      : [
        { id: "always_on" as SettingsTab, label: "Always On", icon: "always" },
      ]),
    // On the phone/tablet the App Store owns updates, so the pane is a plain
    // "About" (see UpdatesSection) - the nav entry matches.
    { id: "updates", label: isMobile() ? "About" : "Updates", icon: isMobile() ? "alert" : "refresh" },
    { id: "danger", label: "Danger Zone", icon: "alert" },
    ...(app.devMode && !isMobile() ? [{ id: "dev_tools" as SettingsTab, label: "Dev Tools", icon: "terminal" }] : []),
  ]);

  const target = $derived(app.settingsTab === "apps" ? app.appSettingsTarget : "");
  const builtin = $derived(target ? appIds.find(id => builtInKey(id) === target) : undefined);
  const record = $derived(target && !builtin ? library.installed.find(r => appKey(r.app.id) === target) : undefined);
  const detail = $derived(builtin === "settings" ? "Settings App" : builtin ? pages[builtin] : record?.app.name);
  const menuId = $props.id();
  let expanded = $state(false);
  let sidebar = $state(false);
  // Leave space for both a full column of labels and a usable settings form.
  // Observe the heading too so changing AMS font size can switch layouts.
  function fitSidebar(panel: HTMLElement) {
    if (isMobile()) return;
    const fit = () => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      sidebar = panel.clientWidth >= (13 + 37) * rem;
      if (sidebar) expanded = false;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(panel);
    observer.observe(panel.querySelector("h1")!);
    fit();
    return { destroy: () => observer.disconnect() };
  }
  let header: HTMLElement;
  let sections = $state<HTMLElement>();
  let trigger: HTMLButtonElement;
  async function toggle(event: MouseEvent) {
    trigger = event.currentTarget as HTMLButtonElement;
    expanded = !expanded;
    if (expanded) {
      await tick();
      sections?.querySelector<HTMLButtonElement>("[aria-current]")?.focus();
    }
  }
  function outside(event: Event) {
    if (expanded && !event.composedPath().includes(header) &&
        !sections?.contains(event.target as Node)) expanded = false;
  }
  function closeMenu() {
    expanded = false;
    trigger?.focus({ preventScroll: true });
  }
  export function backWithinSettings() {
    if (expanded) closeMenu();
    else if (detail) select("apps");
    else return false;
    return true;
  }
  function goBack() {
    if (!backWithinSettings()) back();
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || app.netMenuOpen ||
        document.querySelector("dialog[open],.scrim,.flyout")) return;
    goBack();
  }
  function select(tab: SettingsTab) {
    if (expanded) closeMenu();
    app.appSettingsTarget = "";
    app.deviceSettingsTarget = "";
    app.settingsTab = tab;
    if (tab === "updates") void app.loadUpdateStatus();
  }
</script>

<svelte:window onkeydown={escape} onpointerdown={outside} onfocusin={outside} />

<section class="panel" use:fitSidebar aria-label="Settings">
  <header bind:this={header}>
    <button class="btn small back" aria-label="Back" onclick={goBack}><Icon name="back" size={16}/> <span>Back</span></button>
    <div class="trail">
      <div class="path">
        <h1>{#if sidebar}Settings{:else}<button class="crumb" aria-expanded={expanded} aria-controls={expanded ? menuId : undefined}
          onclick={toggle}>Settings</button>{/if}</h1>
        <Icon name="next" size={14}/>
        {#if detail}
          <button class="crumb parent" onclick={() => select("apps")}>Apps</button>
        {:else}
          <strong>{tabs.find(tab => tab.id === app.settingsTab)?.label}</strong>
        {/if}
      </div>
      {#if detail}
        <div class="path"><Icon name="next" size={14}/><strong aria-current="page" title={detail}>{detail}</strong></div>
      {/if}
    </div>
    {#if !sidebar}
    <button class="btn toggle" aria-label="Settings menu" title="Settings menu"
      class:available={browser && !!app.browserUpdate} aria-expanded={expanded}
      aria-controls={expanded ? menuId : undefined} onclick={toggle}>
      <Icon name="menu" size={19} />
    </button>
    {/if}
    <RefreshButton mobileOnly />
  </header>
  <div class="workspace">
    {#if sidebar || expanded}
    <nav class:sidebar id={menuId} bind:this={sections} aria-label="Settings sections">
      {#each tabs as t (t.id)}
        <button class="tab" class:active={app.settingsTab === t.id} aria-current={app.settingsTab === t.id ? "page" : undefined}
          class:available={browser && t.id === "updates" && !!app.browserUpdate} title={t.label} aria-label={t.label} onclick={() => select(t.id)}>
          <Icon name={t.icon} size={18} />
          <span>{t.label}</span>
        </button>
      {/each}
    </nav>
    {/if}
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
        <FilesSection />
      {:else if app.settingsTab === "devices"}
        <DevicesSection />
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
  .crumb:hover,.crumb[aria-expanded=true] { color:var(--accent-ink); }
  .toggle { position:relative; margin-left:auto; width:44px; padding:0; justify-content:center; }
  .toggle[aria-expanded=true] { border-color:var(--accent); }
  .workspace { display:flex; flex:1; min-height:0; position:relative; }
  nav {
    padding:.4rem; overflow:auto; overscroll-behavior:contain;
    display:flex; flex-direction:column; gap:.15rem; background:var(--surface);
  }
  nav.sidebar {
    flex:none; min-width:13rem; width:max-content; border-right:1px solid var(--line);
  }
  nav:not(.sidebar) {
    position:absolute; z-index:2; top:.3rem; right:.55rem; width:min(16rem,calc(100% - 1.1rem));
    max-height:calc(100% - .7rem - env(safe-area-inset-bottom)); border:1px solid var(--line-strong);
    border-radius:1rem; box-shadow:0 .65rem 2rem #0005;
  }
  nav button {
    display:flex; align-items:center; flex:none; gap:.75rem; padding:0 .78rem; min-height:44px;
    white-space:nowrap; overflow:hidden; background:none; border:1px solid transparent;
    border-radius:var(--r-sm); font-size:.9rem; font-weight:550; color:var(--ink-soft); position:relative;
  }
  nav button:hover { background:var(--surface-2); }
  nav .active { background:var(--selected); color:var(--accent-ink); border-color:color-mix(in srgb,var(--accent) 45%,transparent); }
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
  .available::after {
    content: "";
    position: absolute;
    top: .45rem;
    right: .5rem;
    width: .45rem;
    height: .45rem;
    background: var(--accent);
    border-radius: 50%;
  }
</style>
