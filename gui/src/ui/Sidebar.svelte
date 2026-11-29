<script lang="ts">
  // Files uses its own Navigator. Sites and Support use the resizable dock.
  import { app } from "../store.svelte";
  import { isMobile } from "../tauri";
  import { swipeToClose } from "../swipe";
  import SitesTab from "./SitesTab.svelte";
  import HelpTab from "./HelpTab.svelte";

  let { storageNotice = null }: { storageNotice?: string | null } = $props();

  const WIDTH_KEY = "allmystuff.sidebar.width.v1";
  const MIN_W = 180;
  const MAX_W = 520;
  const DEFAULT_W = 288;

  function loadWidth(): number {
    try {
      const v = Number(localStorage.getItem(WIDTH_KEY));
      return v >= MIN_W && v <= MAX_W ? v : DEFAULT_W;
    } catch {
      return DEFAULT_W;
    }
  }
  let width = $state(loadWidth());
  let resizing = $state(false);
  let el = $state<HTMLElement | null>(null);
  const rail = $derived(app.filesWorkspaceOpen || app.sidebarTab !== app.workspaceFeature);
  const siteCount = $derived(app.sitesByMachine.reduce((n, g) => n + g.sites.length, 0));
  function collapsePanel() {
    app.sidebarTab = "files";
  }

  function select(tab: typeof app.sidebarTab) {
    if (tab === "files") {
      app.sidebarTab = "files";
      app.filesWorkspaceOpen = !app.filesWorkspaceOpen;
      return;
    }
    app.openFeature(tab);
  }

  // The grab handle does double duty: drag to resize, click (no drag) to
  // collapse/expand. `armed` = pressed; `moved` tells the two apart.
  let armed = false;
  let moved = false;
  let startX = 0;
  function startResize(e: PointerEvent) {
    armed = true;
    moved = false;
    startX = e.clientX;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    e.preventDefault();
  }
  function onResizeMove(e: PointerEvent) {
    if (!armed || !el) return;
    if (!moved && Math.abs(e.clientX - startX) < 4) return;
    moved = true;
    resizing = true;
    // The panel is flush against the stage's left edge; its width is the
    // distance from that edge to the pointer.
    const left = el.getBoundingClientRect().left;
    width = Math.min(MAX_W, Math.max(MIN_W, e.clientX - left));
  }
  function endResize(e: PointerEvent) {
    if (!armed) return;
    armed = false;
    (e.currentTarget as Element).releasePointerCapture?.(e.pointerId);
    if (moved) {
      resizing = false;
      try {
        localStorage.setItem(WIDTH_KEY, String(Math.round(width)));
      } catch {
        /* private mode — the width just doesn't persist */
      }
    } else {
      // A click, not a drag → collapse.
      collapsePanel();
    }
  }
</script>

<aside
  class="sidebar"
  class:collapsed={rail}
  class:resizing
  bind:this={el}
  style={rail ? "" : `width: ${width}px`}
  use:swipeToClose={{
    toward: "left",
    onClose: collapsePanel,
    enabled: () => isMobile() && !rail,
  }}
>
  {#if rail}
    <div class="rail">
      <button
        class="rail-open"
        title="Expand workspace sidebar"
        aria-label="Expand workspace sidebar"
        onclick={() => select(app.workspaceFeature === "sites" || app.workspaceFeature === "support" ? app.workspaceFeature : "files")}
      ></button>
      <button class="rail-btn files" class:active={app.filesWorkspaceOpen} title={storageNotice || "Fleetfiles"}
        aria-label="Files" aria-pressed={app.filesWorkspaceOpen} onclick={() => select("files")}>
        <span aria-hidden="true">📁</span>
        {#if storageNotice}<span class="rail-attn" aria-label={storageNotice}></span>{/if}
      </button>
      <button class="rail-btn" class:active={app.workspaceFeature === "sites"} title="Sites" aria-label="Sites" onclick={() => select("sites")}>
        🌐
        {#if siteCount > 0}<span class="rail-count">{siteCount}</span>{/if}
      </button>
      <button class="rail-btn" class:active={app.workspaceFeature === "support"} title="Support" aria-label="Support" onclick={() => select("support")}>
        🛟
      </button>
      <button class="rail-btn" class:active={app.uiMode !== "features" && !app.filesWorkspaceOpen}
        title="Devices" aria-label="Devices" onclick={() => app.openDevices()}>🖥</button>
    </div>
  {:else}
    <div class="head">
      <div class="tabs" role="tablist" aria-label="Workspace tools">
        <button class="tab" role="tab" aria-selected="false" aria-label="Files" title={storageNotice || "Fleetfiles"}
          onclick={() => select("files")}>
          <span aria-hidden="true">📁</span><span class="tab-label">Files</span>
          {#if storageNotice}<span class="attn" title={storageNotice}></span>{/if}
        </button>
        <button
          class="tab"
          class:active={app.sidebarTab === "sites"}
          role="tab"
          aria-selected={app.sidebarTab === "sites"}
          aria-label="Sites"
          title="Sites"
          onclick={() => select("sites")}
        >
          <span aria-hidden="true">🌐</span><span class="tab-label">Sites</span>
          {#if siteCount > 0}<span class="count">{siteCount}</span>{/if}
        </button>
        <button
          class="tab"
          class:active={app.sidebarTab === "support"}
          role="tab"
          aria-selected={app.sidebarTab === "support"}
          aria-label="Support"
          title="Support"
          onclick={() => select("support")}
        >
          <span aria-hidden="true">🛟</span><span class="tab-label">Support</span>
        </button>
        <button class="tab" role="tab" aria-selected="false" aria-label="Devices" title="Devices"
          onclick={() => app.openDevices()}>
          <span aria-hidden="true">🖥</span><span class="tab-label">Devices</span>
        </button>
      </div>
      <button class="collapse" title="Collapse" aria-label="Collapse sidebar" onclick={collapsePanel}>‹</button>
    </div>

    <div class="body" role="tabpanel">
      {#if app.sidebarTab === "support"}
        <HelpTab />
      {:else}
        <SitesTab />
      {/if}
    </div>

    <div
      class="resizer"
      role="separator"
      aria-label="Resize or collapse sidebar"
      aria-orientation="vertical"
      title="Drag to resize · click to collapse"
      onpointerdown={startResize}
      onpointermove={onResizeMove}
      onpointerup={endResize}
      onpointercancel={endResize}
    >
      <span class="grip" aria-hidden="true">↔</span>
    </div>
  {/if}
</aside>

<style>
  .sidebar {
    position: relative;
    flex-shrink: 0;
    height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border-right: 1px solid var(--line);
    z-index: 12;
    container-type: inline-size;
  }
  .sidebar.collapsed {
    width: 2.75rem;
  }
  .rail-btn.active { color: var(--accent); background: var(--accent-soft); }
  /* Phone-width stages: the open panel floats over the graph (see the
     device drawer's twin rule). */
  @media (max-width: 700px) {
    .sidebar:not(.collapsed) {
      position: absolute;
      top: 0;
      left: 0;
      bottom: 0;
      height: auto;
      width: min(20rem, 88vw) !important;
      z-index: 26;
      box-shadow: var(--shadow-lg);
    }
  }
  .sidebar.resizing {
    user-select: none;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.55rem 0.6rem 0.5rem 0.8rem;
    border-bottom: 1px solid var(--line);
    flex-shrink: 0;
  }
  .tabs {
    display: flex;
    gap: 0.25rem;
    flex: 1;
    min-width: 0;
  }
  .tab {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.12rem;
    min-width: 0;
    border: none;
    background: transparent;
    color: var(--ink-soft);
    font: inherit;
    font-size: 0.82rem;
    font-weight: 600;
    padding: 0.25rem 0.5rem;
    border-radius: var(--r-sm);
    cursor: pointer;
    position: relative;
  }
  .tab-label { white-space: nowrap; }
  @container (max-width: 16rem) {
    .tab-label { display: none; }
    .tab { padding-inline: 0.25rem; }
  }
  .tab:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
  .tab.active {
    background: var(--accent-soft);
    color: var(--accent-ink);
  }
  .count {
    position: absolute;
    top: 0;
    right: 0;
    font-size: 0.64rem;
    font-weight: 700;
    background: var(--surface-2);
    color: var(--ink-faint);
    border-radius: var(--r-pill);
    padding: 0 0.3rem;
    line-height: 1.4;
  }
  .tab.active .count {
    background: var(--surface);
  }
  .attn {
    position: absolute;
    top: 0.15rem;
    right: 0.1rem;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--warn);
    box-shadow: 0 0 0 2px var(--surface);
  }
  .collapse {
    flex-shrink: 0;
    border: none;
    background: transparent;
    color: var(--ink-faint);
    font-size: 1.1rem;
    line-height: 1;
    padding: 0.2rem 0.4rem;
    border-radius: var(--r-sm);
    cursor: pointer;
  }
  .collapse:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0.7rem 0.8rem 0.9rem;
  }
  .resizer {
    position: absolute;
    right: 0;
    top: 0;
    bottom: 0;
    width: 10px;
    cursor: ew-resize;
    touch-action: none;
  }
  /* The hairline that lights up the whole edge on hover/resize. */
  .resizer::after {
    content: "";
    position: absolute;
    right: 3px;
    top: 0;
    bottom: 0;
    width: 2px;
    background: transparent;
    transition: background 0.12s ease;
  }
  .resizer:hover::after,
  .sidebar.resizing .resizer::after {
    background: var(--accent);
  }
  .grip {
    position: absolute;
    top: 1.1rem;
    /* straddle the panel's outer (right) edge, leaning into the gap */
    right: -7px;
    /* sit above the hover resize line, not under it */
    z-index: 1;
    padding: 0.12rem 0.25rem;
    font-size: 0.82rem;
    line-height: 1;
    color: var(--ink-soft);
    border-radius: var(--r-sm);
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow-sm);
  }
  .resizer:hover .grip,
  .sidebar.resizing .grip {
    border-color: var(--accent);
    color: var(--accent-ink);
  }
  /* Collapsed rail */
  .rail {
    position: relative;
    /* Full height so the tap-to-open overlay below covers the whole collapsed
       column, not just the icons — tapping anywhere on the rail opens it. */
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4rem;
    padding: 0.6rem 0;
  }
  /* The rail background opens the current sidebar or falls back to Files. */
  .rail-open {
    position: absolute;
    inset: 0;
    width: 100%;
    border: none;
    background: transparent;
    cursor: pointer;
    padding: 0;
    z-index: 0;
  }
  .rail-btn {
    position: relative;
    z-index: 1;
    border: none;
    background: transparent;
    font-size: 1.15rem;
    line-height: 1;
    padding: 0.4rem;
    border-radius: var(--r-sm);
    cursor: pointer;
  }
  .rail-btn:hover {
    background: var(--surface-2);
  }
  .rail-attn {
    position: absolute;
    top: 0.2rem;
    right: 0.2rem;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--warn);
    box-shadow: 0 0 0 2px var(--surface);
  }
  .rail-count {
    position: absolute;
    bottom: 0.05rem;
    right: 0.05rem;
    font-size: 0.55rem;
    font-weight: 700;
    background: var(--accent);
    color: #fff;
    border-radius: var(--r-pill);
    padding: 0 0.22rem;
  }
</style>
