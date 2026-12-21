<script lang="ts">
  import { app, type SettingsTab } from "../store.svelte";
  import { isMobile } from "../tauri";
  import type { AppLibrary } from "../app-library.svelte";
  import AppsSection from "./settings/AppsSection.svelte";
  import AgentsWorkspace from "./AgentsWorkspace.svelte";
  import UpdatesSection from "./settings/UpdatesSection.svelte";
  import FleetSection from "./settings/FleetSection.svelte";
  import Icon from "./tasks/Icon.svelte";
  import FilesSection from "./settings/FilesSection.svelte";
  import NotificationsSection from "./settings/NotificationsSection.svelte";
  import ChatSection from "./settings/ChatSection.svelte";
  import DevicesSection from "./settings/DevicesSection.svelte";
  import AlwaysOnSection from "./settings/AlwaysOnSection.svelte";
  import PerformanceSection from "./settings/PerformanceSection.svelte";
  import FontSizeSection from "./settings/FontSizeSection.svelte";
  import DangerSection from "./settings/DangerSection.svelte";
  import DevToolsSection from "./settings/DevToolsSection.svelte";

  const browser = !!app.browserWorkspace;
  let { addDevice, library, back }: { back: () => void; addDevice: () => void; library: AppLibrary } = $props();
  type Tab = { id: SettingsTab; label: string; icon: string };
  const webTabs: Tab[] = [
    { id: "fleet", label: "Fleet", icon: "mesh" },
    { id: "apps", label: "Apps", icon: "apps" },
    { id: "devices", label: "Devices", icon: "monitorPhone" },
    { id: "files", label: "Files", icon: "files" },
    { id: "chat", label: "Chat", icon: "rooms" },
    { id: "notifications", label: "Notifications", icon: "bell" },
    { id: "agents", label: "Agents", icon: "agents" },
    { id: "font_size", label: "Font Size", icon: "type" },
    { id: "updates", label: "Updates", icon: "refresh" },
  ];
  const tabs = $derived<Tab[]>(browser ? webTabs : [
    { id: "fleet", label: "Fleet", icon: "mesh" },
    { id: "apps", label: "Apps", icon: "apps" },
    { id: "font_size", label: "Font Size", icon: "type" },
    ...(!isMobile() ? [{ id: "files" as SettingsTab, label: "Files", icon: "files" }] : []),
    { id: "devices", label: "Devices", icon: "monitorPhone" },
    { id: "chat", label: "Chat", icon: "rooms" },
    { id: "notifications", label: "Notifications", icon: "bell" },
    { id: "agents", label: "Agents", icon: "agents" },
    // "Always On" is desktop-only: it manages an OS background service
    // (systemd / launchd / the Windows SCM) and window/tray behaviour, none of
    // which exist on the phone/tablet - where the backend doesn't even register
    // those commands. Until there's a mobile background service to offer, drop
    // the whole tab there rather than show controls that can never answer.
    ...(isMobile()
      ? []
      : [
        { id: "always_on" as SettingsTab, label: "Always On", icon: "always" },
        { id: "performance" as SettingsTab, label: "Performance", icon: "performance" },
      ]),
    // On the phone/tablet the App Store owns updates, so the pane is a plain
    // "About" (see UpdatesSection) - the nav entry matches.
    { id: "updates", label: isMobile() ? "About" : "Updates", icon: isMobile() ? "alert" : "refresh" },
    ...(!isMobile() ? [{ id: "danger" as SettingsTab, label: "Danger Zone", icon: "alert" }] : []),
    ...(app.devMode && !isMobile() ? [{ id: "dev_tools" as SettingsTab, label: "Dev Tools", icon: "terminal" }] : []),
  ]);

  const compact = matchMedia("(max-width: 800px)");
  let expanded = $state(!compact.matches);
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || app.netMenuOpen ||
        document.querySelector("dialog[open],.scrim,.flyout")) return;
    if (expanded && compact.matches) expanded = false;
    else back();
  }
  let pull = $state<number | null>(null);

  function pullNavigation(rail: HTMLElement) {
    let start: { id: number; x: number; y: number; width: number } | undefined;
    let dragged = false;

    function down(e: PointerEvent) {
      if (!e.isPrimary || e.button !== 0) return;
      dragged = false;
      if (!compact.matches) return;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY, width: rail.getBoundingClientRect().width };
      if (e.pointerType === "mouse") (e.target as Element).setPointerCapture(e.pointerId);
    }
    function move(e: PointerEvent) {
      if (start?.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      if (!dragged) {
        const dy = Math.abs(e.clientY - start.y);
        if (Math.max(Math.abs(dx), dy) < 9) return;
        if (Math.abs(dx) < dy * 1.3) { start = undefined; return; }
        dragged = true;
      }
      pull = start.width + dx;
    }
    function finish(e: PointerEvent) {
      if (start?.id !== e.pointerId) return;
      if (dragged && e.type === "pointerup") {
        const dx = e.clientX - start.x;
        if (Math.abs(dx) >= 28) expanded = dx > 0;
      }
      start = undefined;
      pull = null;
    }
    function click(e: MouseEvent) {
      if (dragged && e.detail) {
        e.preventDefault();
        e.stopPropagation();
      } else if (compact.matches && e.target instanceof Element && e.target.closest(".tab")) {
        expanded = false;
      }
      dragged = false;
    }
    function reset() {
      start = undefined;
      pull = null;
      expanded = !compact.matches;
    }
    const listeners = new AbortController();
    const { signal } = listeners;
    compact.addEventListener("change", reset, { signal });
    // Consume only a confirmed sideways pull. A native fling can swallow
    // the tap that follows it. Leave vertical scroll and pinch zoom alone.
    rail.addEventListener("touchmove", e => {
      if (start && dragged && e.touches.length === 1 && e.cancelable) e.preventDefault();
    }, { passive: false, signal });
    rail.addEventListener("pointerdown", down, { signal });
    rail.addEventListener("pointermove", move, { signal });
    rail.addEventListener("pointerup", finish, { signal });
    rail.addEventListener("pointercancel", finish, { signal });
    rail.addEventListener("lostpointercapture", finish, { signal });
    rail.addEventListener("click", click, { capture: true, signal });
    return { destroy: () => listeners.abort() };
  }
  function select(tab: SettingsTab) {
    app.appSettingsTarget = "";
    app.settingsTab = tab;
    if (tab === "updates") void app.loadUpdateStatus();
  }
</script>

<svelte:window onkeydown={escape} />

<section class="panel" aria-label="Settings">
  <header>
    <button class="btn small" onclick={back}><Icon name="back" size={16}/> Back</button>
    <h1>Settings</h1>
    <Icon name="next" size={14}/>
    <strong>{tabs.find(tab => tab.id === app.settingsTab)?.label}</strong>
  </header>
  <div class="workspace">
    {#if expanded}<button class="dismiss" aria-label="Close settings navigation" onclick={() => expanded = false}></button>{/if}
    <div class="rail-host" class:expanded>
    <nav class="rail" aria-label="Settings sections" use:pullNavigation class:dragging={pull !== null} style:--pull={pull+"px"}>
      <button class="toggle" aria-label={expanded ? "Hide labels" : "Show labels"} title={expanded ? "Hide labels" : "Show labels"}
        aria-expanded={expanded} onclick={() => expanded = !expanded}>
        <Icon name="menu" size={18} /><span>Settings</span>
      </button>
      {#each tabs as t (t.id)}
        <button class="tab" class:active={app.settingsTab === t.id} aria-current={app.settingsTab === t.id ? "page" : undefined}
          class:available={browser && t.id === "updates" && !!app.browserUpdate} title={t.label} aria-label={t.label} onclick={() => select(t.id)}>
          <Icon name={t.icon} size={18} />
          <span>{t.label}</span>
        </button>
      {/each}
    </nav>
    </div>
    {#key app.settingsTab === "apps" ? "apps:" + app.appSettingsTarget : app.settingsTab}
    <section class="content">
      {#if app.settingsTab === "font_size"}
        <FontSizeSection />
      {:else if app.settingsTab === "apps"}
        <AppsSection {library}/>
      {:else if app.settingsTab === "agents"}
        <AgentsWorkspace />
      {:else if app.settingsTab === "fleet"}
        <FleetSection {addDevice} />
      {:else if app.settingsTab === "files" && (!isMobile() || app.browserWorkspace)}
        <FilesSection />
      {:else if app.settingsTab === "devices"}
        <DevicesSection />
      {:else if app.settingsTab === "chat"}
        <ChatSection />
      {:else if app.settingsTab === "notifications"}
        <NotificationsSection />
      {:else if app.settingsTab === "always_on" && !isMobile()}
        <AlwaysOnSection />
      {:else if app.settingsTab === "performance" && !isMobile()}
        <PerformanceSection />
      {:else if app.settingsTab === "updates"}
        <UpdatesSection />
      {:else if app.settingsTab === "danger" && !isMobile()}
        <DangerSection />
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
  header { display:flex; gap:.7rem; align-items:center; padding:.5rem .8rem; background:var(--surface); border-bottom:1px solid var(--line); }
  header button { min-height:2.55rem; }
  header h1,header strong { margin:0; font-size:1rem; }
  header strong { color:var(--ink-soft); font-weight:500; }
  .workspace { display:flex; flex:1; min-height:0; position:relative; }
  .rail-host { --narrow:3.5rem; --wide: min(14rem, 78vw); flex:none; width:var(--narrow); }
  .rail-host.expanded { width:var(--wide); }
  .rail {
    display:flex; flex-direction:column; gap:.2rem; background:var(--surface); height:100%;
    padding:.4rem .3rem max(.4rem,env(safe-area-inset-bottom)); overflow:auto; overflow-x:hidden; border-right:1px solid var(--line);
    touch-action:pan-y pinch-zoom;
  }
  .rail button {
    display:flex; align-items:center; flex:none; gap:.75rem; padding:0 .78rem; min-height:44px;
    white-space:nowrap; overflow:hidden; background:none; border:1px solid transparent;
    border-radius:var(--r-sm); font-size:.9rem; font-weight:550; color:var(--ink-soft); position:relative;
  }
  .rail button :global(*) { flex:none; pointer-events:none; }
  .rail-host:not(.expanded) .rail:not(.dragging) button span { display:none; }
  .rail button:hover { background:var(--surface-2); }
  .rail .active { background:var(--selected); color:var(--accent-ink); border-color:color-mix(in srgb,var(--accent) 45%,transparent); }
  .dismiss { display:none; }
  .content { overflow:auto; flex:1; min-width:0; padding:clamp(.8rem,3vw,2rem); overscroll-behavior:contain; }
  .content > :global(*) { max-width:58rem; margin-inline:auto; }
  @media (max-width:800px) {
    .rail-host.expanded { width:var(--narrow); }
    .rail { position:absolute; inset:0 auto 0 0; width:var(--narrow); z-index:2; }
    .expanded .rail { width:var(--wide); }
    .rail.dragging { width:clamp(var(--narrow),var(--pull),var(--wide)); }
    .dismiss { display:block; position:absolute; inset:0; border:0; background:#08071680; z-index:1; }
    @media (prefers-reduced-motion:no-preference) { .rail:not(.dragging) { transition:width .17s ease-out; } }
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
