<script lang="ts">
  import { app, type SettingsTab } from "../store.svelte";
  import { isMobile } from "../tauri";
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
  type Tab = { id: SettingsTab; label: string; icon: string };
  const webTabs: Tab[] = [
    { id: "fleet", label: "Fleet", icon: "mesh" },
    { id: "devices", label: "Devices", icon: "devices" },
    { id: "files", label: "Files", icon: "files" },
    { id: "chat", label: "Chat", icon: "rooms" },
    { id: "notifications", label: "Notifications", icon: "bell" },
    { id: "agents", label: "Agents", icon: "agents" },
    { id: "font_size", label: "Font Size", icon: "type" },
    { id: "updates", label: "Updates", icon: "refresh" },
  ];
  const tabs = $derived<Tab[]>(browser ? webTabs : [
    { id: "fleet", label: "Fleet", icon: "🔗" },
    { id: "font_size", label: "Font Size", icon: "Aa" },
    ...(!isMobile() ? [{ id: "files" as SettingsTab, label: "Files", icon: "📁" }] : []),
    { id: "devices", label: "Devices", icon: "🖥" },
    { id: "chat", label: "Chat", icon: "💬" },
    { id: "notifications", label: "Notifications", icon: "🔔" },
    { id: "agents", label: "Agents", icon: "✦" },
    // "Always On" is desktop-only: it manages an OS background service
    // (systemd / launchd / the Windows SCM) and window/tray behaviour, none of
    // which exist on the phone/tablet - where the backend doesn't even register
    // those commands. Until there's a mobile background service to offer, drop
    // the whole tab there rather than show controls that can never answer.
    ...(isMobile()
      ? []
      : [
        { id: "always_on" as SettingsTab, label: "Always On", icon: "♾️" },
        { id: "performance" as SettingsTab, label: "Performance", icon: "◷" },
      ]),
    // On the phone/tablet the App Store owns updates, so the pane is a plain
    // "About" (see UpdatesSection) - the nav entry matches.
    { id: "updates", label: isMobile() ? "About" : "Updates", icon: isMobile() ? "ℹ️" : "⬆️" },
    ...(!isMobile() ? [{ id: "danger" as SettingsTab, label: "Danger Zone", icon: "⚠️" }] : []),
    ...(app.devMode && !isMobile() ? [{ id: "dev_tools" as SettingsTab, label: "Dev Tools", icon: "🛠️" }] : []),
  ]);

  function close() {
    app.settingsOpen = false;
  }
  function select(tab: SettingsTab) {
    app.settingsTab = tab;
    if (tab === "updates") void app.loadUpdateStatus();
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

<div class="scrim">
  <button class="backdrop" onclick={close} aria-label="Close"></button>
  <div class="panel" class:browser role="dialog" aria-modal="true" aria-label="Settings" tabindex="-1">
    <button class="x" onclick={close} aria-label="Close">✕</button>

    <nav class="rail" aria-label="Settings sections">
      <div class="rail-title">{#if browser}<Icon name="settings" size={18} />{/if}Settings</div>
      {#each tabs as t (t.id)}
        <button class="tab" class:active={app.settingsTab === t.id} aria-current={app.settingsTab === t.id ? "page" : undefined}
          class:available={browser && t.id === "updates" && !!app.browserUpdate} aria-label={t.label} onclick={() => select(t.id)}>
          {#if browser}
            <Icon name={t.icon} size={19} />
          {:else}
            <span class="tab-icon" aria-hidden="true">{t.icon}</span>
          {/if}
          <span class:notifications={browser && t.id === "notifications"}>{t.label}</span>
          {#if browser && t.id === "notifications"}<span class="short">Alerts</span>{/if}
        </button>
      {/each}
    </nav>

    {#key app.settingsTab}
    <section class="content">
      {#if app.settingsTab === "font_size"}
        <FontSizeSection />
      {:else if app.settingsTab === "agents"}
        <AgentsWorkspace />
      {:else if app.settingsTab === "fleet"}
        <FleetSection />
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
</div>

<style>
  .backdrop {
    position: absolute;
    inset: 0;
    border: none;
    background: transparent;
    cursor: default;
  }
  .panel {
    position: relative;
    z-index: 1;
    display: flex;
    width: 52rem;
    max-width: 95vw;
    height: 40rem;
    max-height: min(90vh, 96%);
    background: var(--surface);
    border-radius: var(--r-lg);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
    animation: rise 0.16s ease;
  }
  @keyframes rise {
    from {
      transform: translateY(12px) scale(0.98);
      opacity: 0;
    }
  }
  .x {
    position: absolute;
    top: 0.8rem;
    right: 0.8rem;
    z-index: 2;
    border: none;
    background: var(--surface-2);
    color: var(--ink-soft);
    width: 1.9rem;
    height: 1.9rem;
    border-radius: 50%;
  }
  .x:hover {
    background: var(--line-strong);
  }
  .rail {
    width: 12rem;
    flex-shrink: 0;
    overflow-y: auto;
    background: var(--surface-2);
    border-right: 1px solid var(--line);
    padding: 1rem 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .rail-title {
    font-size: 0.7rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-faint);
    font-weight: 700;
    padding: 0 0.6rem 0.5rem;
  }
  .tab {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.55rem;
    text-align: left;
    border: none;
    background: none;
    color: var(--ink-soft);
    font-size: 0.9rem;
    font-weight: 550;
    padding: 0.5rem 0.65rem;
    border-radius: var(--r-sm);
    border-left: 2px solid transparent;
  }
  .tab:hover {
    background: var(--surface);
  }
  .tab.active {
    background: var(--surface);
    color: var(--accent-ink);
    border-left-color: var(--accent);
    box-shadow: var(--shadow-sm);
  }
  .tab-icon {
    font-size: 0.95rem;
  }
  .content {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: 1.5rem 1.6rem;
  }

  /* Phone-width windows: the side rail would squeeze the section content
     into a sliver, so the panel stacks - the rail becomes a horizontal,
     scrollable tab strip across the top and the content takes the full
     width below it. Same DOM, pure CSS. */
  @media (max-width: 700px) {
    .panel {
      flex-direction: column;
    }
    .rail {
      width: calc(100% - 3.1rem);
      flex-direction: row;
      align-items: center;
      gap: 0.3rem;
      padding: 0.55rem 0.6rem;
      /* Reserve the close button's column even midway through a scroll. */
      border-right: none;
      border-bottom: 1px solid var(--line);
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
    }
    .rail-title {
      display: none;
    }
    .tab {
      flex-shrink: 0;
      /* The active marker moves from the left edge to the bottom edge. */
      border-left: none;
      border-bottom: 2px solid transparent;
    }
    .tab.active {
      border-bottom-color: var(--accent);
    }
    .content {
      padding: 1rem 1rem 1.25rem;
    }
  }

  .browser {
    border: 1px solid var(--line-strong);
    --selected: color-mix(in srgb, var(--accent) 12%, transparent);
  }
  .browser .rail-title {
    display: flex;
    align-items: center;
    gap: .5rem;
    font-size: 1rem;
    color: var(--ink);
    text-transform: none;
    letter-spacing: normal;
  }
  .browser .tab {
    position: relative;
    border: 1px solid transparent;
    min-height: 2.75rem;
    gap: .75rem;
  }
  .browser .tab.active {
    background: var(--selected);
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    color: var(--accent-ink);
  }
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
  .short { display: none; }
  .browser .content { overscroll-behavior: contain; }
  @media (max-width: 700px) {
    .browser { height: min(54rem, 94dvh); max-height: 96%; }
    .browser .x { top: .35rem; right: .55rem; height: 2.25rem; width: 2.25rem; }
    .browser .rail {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      padding: .5rem .55rem .65rem;
      gap: .25rem;
      overflow: visible;
    }
    .browser .rail-title { grid-column: 1 / -1; min-height: 2rem; padding: 0 .4rem; margin-bottom: .25rem; }
    .browser .tab {
      flex-direction: column;
      justify-content: center;
      padding: .45rem 0;
      gap: .25rem;
      min-height: 3.45rem;
      font-size: .76rem;
      background: var(--surface);
    }
    .browser .tab.active { background: var(--selected); }
    .browser .content { padding: 1rem .9rem; }
  }
  @media (max-width: 425px), (max-width: 700px) and (max-height: 500px) {
    .browser .notifications { display: none; }
    .short { display: inline; }
  }
  @media (max-width: 700px) and (max-height: 500px) {
    .browser .rail { padding-right: 3rem; }
    .browser .rail-title { display: none; }
    .browser .tab { flex-direction: row; min-height: 2.25rem; }
  }
</style>
