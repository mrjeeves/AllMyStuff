<script lang="ts">
  import { app } from "../store.svelte";
  import { featurePreview, isFeaturePreviewCloseup, workspaceFeatures, type WorkspaceFeatureId } from "../workspace-features";

  let { onSelect }: { onSelect: (feature: WorkspaceFeatureId | null) => void } = $props();
  const activeFeature = $derived(app.filesWorkspaceOpen ? "files" : app.workspaceFeature);
  const gridActive = $derived(app.uiMode === "features" && !activeFeature);
</script>

<nav class="feature-subnav" aria-label="All features">
  <button class="features-home" aria-current={gridActive ? "page" : undefined} onclick={() => onSelect(null)}>Features</button>
  {#each workspaceFeatures as feature (feature.id)}
    <button class="feature-jump" aria-current={feature.id === activeFeature ? "page" : undefined}
      onclick={() => onSelect(feature.id)}>
      {feature.title}
      <img class="feature-preview" src={featurePreview(feature.id)} alt="" loading="lazy" decoding="async"
        class:photo={feature.id === "hardware-kvm"} class:closeup={isFeaturePreviewCloseup(feature.id)} />
    </button>
  {/each}
</nav>

<style>
  .feature-subnav {
    position: relative; z-index: 27; flex: none; display: flex; flex-wrap: wrap; align-items: center;
    gap: 0.2rem; padding: 0.4rem; border-bottom: 1px solid var(--line); background: var(--surface);
  }
  .features-home {
    flex: none; padding: 0.35rem 0.4rem; margin-inline-end: 0.25rem; border: 0; border-radius: var(--r-sm);
    background: transparent; color: var(--ink); font: inherit; font-size: 1.05rem; font-weight: 700;
  }
  .features-home:hover, .features-home:focus-visible { background: var(--surface-2); }
  .feature-jump {
    position: relative; padding: 0.38rem 0.56rem; white-space: nowrap; color: var(--ink-soft);
    font: inherit; font-size: 0.8rem; border: 1px solid transparent; border-radius: var(--r-sm); background: transparent;
  }
  .feature-jump[aria-current="page"] { border-color: var(--accent); color: var(--ink); background: var(--accent-soft); }
  .feature-jump:hover, .feature-jump:focus-visible { z-index: 1; color: var(--ink); background: var(--surface-2); }
  .feature-preview {
    position: absolute; top: calc(100% + 4px); left: 50%; transform: translateX(-50%);
    width: clamp(94px, 14vw, 156px); aspect-ratio: 16 / 9; object-fit: cover; object-position: center 18%;
    border: 1px solid var(--line-strong); border-radius: var(--r-sm); box-shadow: var(--shadow-lg);
    background: var(--bg); pointer-events: none; opacity: 0; visibility: hidden;
    transition: opacity 120ms ease-out, visibility 120ms;
  }
  .feature-preview.closeup { object-position: top center; }
  .feature-preview.photo { object-fit: contain; padding: 0.4rem; }
  .feature-jump:focus-visible .feature-preview { opacity: 1; visibility: visible; }
  @media (hover: hover) {
    .feature-jump:hover .feature-preview { opacity: 1; visibility: visible; }
  }
  @media (prefers-reduced-motion: reduce) { .feature-preview { transition: none; } }
</style>
