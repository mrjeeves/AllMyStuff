<script lang="ts">
  import { onDestroy } from "svelte";
  import { app } from "../store.svelte";
  import { featurePreviewEmptyLabels, featurePreviewLimit, featurePreviewRows, type FeaturePreviewData } from "../workspace-feature-previews";
  import { workspaceFeatures, type WorkspaceFeatureId } from "../workspace-features";
  import FeaturePreviewContent from "./FeaturePreviewContent.svelte";
  import PerformancePreview from "./PerformancePreview.svelte";

  let { previewData, onPreviewChange, onSelect }: {
    previewData: FeaturePreviewData;
    onPreviewChange: (feature: WorkspaceFeatureId | null) => void;
    onSelect: (feature: WorkspaceFeatureId | null) => void;
  } = $props();
  const activeFeature = $derived(app.filesWorkspaceOpen ? "files" : app.workspaceFeature);
  const gridActive = $derived(app.uiMode === "features" && !activeFeature);
  const previewId = "feature-nav-preview";
  type PreviewAnchor = { feature: WorkspaceFeatureId; button: HTMLElement };
  let bar = $state<HTMLElement>();
  let hovered = $state.raw<PreviewAnchor | null>(null);
  let focused = $state.raw<PreviewAnchor | null>(null);
  let position = $state({ left: 8, width: 280 });
  let closeTimer: ReturnType<typeof setTimeout>;
  const anchor = $derived(hovered ?? focused);
  const rows = $derived(anchor ? featurePreviewRows(anchor.feature, previewData).slice(0, featurePreviewLimit) : []);

  $effect(() => {
    onPreviewChange(anchor?.feature ?? null);
  });

  $effect(() => {
    const nav = bar;
    const button = anchor?.button;
    if (!nav || !button) return;
    const place = () => {
      const navRect = nav.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      const width = Math.min(280, Math.max(0, navRect.width - 16));
      const centered = (rect.left + rect.right) / 2 - navRect.left - width / 2;
      position = { width, left: Math.max(8, Math.min(centered, navRect.width - width - 8)) };
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  });

  function showHover(event: PointerEvent & { currentTarget: HTMLElement }, feature: WorkspaceFeatureId) {
    if (event.pointerType === "touch") return;
    clearTimeout(closeTimer);
    hovered = { feature, button: event.currentTarget };
  }

  function scheduleClose() {
    clearTimeout(closeTimer);
    // Keep the preview available when the pointer crosses the gap below the bar.
    closeTimer = setTimeout(() => (hovered = null), 140);
  }

  function closePreview() {
    clearTimeout(closeTimer);
    hovered = null;
    focused = null;
  }

  function select(feature: WorkspaceFeatureId | null) {
    closePreview();
    onSelect(feature);
  }

  onDestroy(() => {
    clearTimeout(closeTimer);
    onPreviewChange(null);
  });
</script>

<svelte:window onkeydown={(event) => { if (event.key === "Escape" && anchor) closePreview(); }} />

<nav class="feature-subnav" aria-label="All features" bind:this={bar}>
  <button class="feature-jump features-home" aria-current={gridActive ? "page" : undefined} onclick={() => select(null)}>Features</button>
  {#each workspaceFeatures as feature (feature.id)}
    <button class="feature-jump" aria-current={feature.id === activeFeature ? "page" : undefined}
      aria-describedby={anchor?.feature === feature.id ? previewId : undefined}
      onpointerenter={(event) => showHover(event, feature.id)}
      onpointerleave={scheduleClose}
      onfocus={(event) => {
        if (event.currentTarget.matches(":focus-visible")) focused = { feature: feature.id, button: event.currentTarget };
      }}
      onblur={() => (focused = null)}
      onclick={() => select(feature.id)}>
      {feature.title}
    </button>
  {/each}
  {#if anchor}
    <div class="feature-preview" class:live={rows.length > 0 || (anchor.feature === "performance" && !!previewData.performance?.length)} id={previewId} role="tooltip"
      style:left={position.left + "px"} style:width={position.width + "px"}
      onpointerenter={() => clearTimeout(closeTimer)} onpointerleave={scheduleClose}>
      {#if anchor.feature === "performance"}
        <div class="performance-preview-height">
          <PerformancePreview history={previewData.performance} temperatures={previewData.performanceTemperatures} />
        </div>
      {:else}
        <FeaturePreviewContent {rows} drives={anchor.feature === "files"}
          emptyLabel={featurePreviewEmptyLabels[anchor.feature] ?? "No live data available"} />
      {/if}
    </div>
  {/if}
</nav>

<style>
  .performance-preview-height { height: 5rem; }
  .feature-subnav {
    --ui-font-unit: var(--features-font-unit, 1rem);
    font-size: var(--ui-font-unit);
    position: relative; z-index: 27; flex: none; display: flex; flex-wrap: wrap; align-items: center;
    gap: 0.2rem; padding: 0.4rem; border-bottom: 1px solid var(--line); background: var(--surface);
  }
  .feature-jump {
    position: relative; padding: 0.38rem 0.56rem; white-space: nowrap; color: var(--ink-soft);
    font: inherit; font-size: calc(0.8 * var(--ui-font-unit, 1rem)); border: 1px solid transparent; border-radius: var(--r-sm); background: transparent;
  }
  .features-home {
    flex: none; padding: 0.35rem 0.4rem; margin-inline-end: 0.25rem;
    color: var(--ink); font-size: calc(1.05 * var(--ui-font-unit, 1rem)); font-weight: 700;
  }
  .feature-jump:hover, .feature-jump:focus-visible { color: var(--ink); background: var(--surface-2); }
  .feature-jump[aria-current="page"] { border-color: var(--accent); color: var(--ink); background: var(--accent-soft); }
  .feature-preview {
    position: absolute; top: calc(100% + 4px); padding: 0.15rem;
    container: tile-preview / inline-size;
    border: 1px solid var(--line-strong); border-radius: var(--r-md); box-shadow: var(--shadow-lg);
    background: var(--surface); color: var(--ink); animation: reveal-preview 120ms ease-out;
  }
  .feature-preview.live {
    background: linear-gradient(140deg, color-mix(in oklab, var(--ok) 9%, var(--surface)), var(--surface) 72%);
  }
  @keyframes reveal-preview { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) {
    .feature-preview { animation: none; }
  }
</style>
