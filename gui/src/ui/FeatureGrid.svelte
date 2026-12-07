<script lang="ts">
  import { featurePreviewEmptyLabels, featurePreviewLimit, featurePreviewRows, type FeaturePreviewData } from "../workspace-feature-previews";
  import { featurePreview, isFeaturePreviewCloseup, workspaceFeatures, type WorkspaceFeatureId } from "../workspace-features";
  import FeaturePreviewContent from "./FeaturePreviewContent.svelte";
  import PerformancePreview from "./PerformancePreview.svelte";

  let { onSelect, previewData }: {
    onSelect: (feature: WorkspaceFeatureId) => void;
    previewData: FeaturePreviewData;
  } = $props();
</script>

<div class="feature-grid">
  {#each workspaceFeatures as feature (feature.id)}
    {@const rows = featurePreviewRows(feature.id, previewData).slice(0, featurePreviewLimit)}
    {@const emptyLabel = rows.length === 0 ? featurePreviewEmptyLabels[feature.id] : undefined}
    {@const performance = feature.id === "performance"}
    {@const live = rows.length > 0 || (performance && !!previewData.performance?.length)}
    {@const labelId = "feature-tile-" + feature.id}
    {@const descriptionId = labelId + "-description"}
    {@const previewId = labelId + "-preview"}
    <button class="tile" class:live onclick={() => onSelect(feature.id)}
      aria-labelledby={labelId} aria-describedby={rows.length || emptyLabel || performance ? `${descriptionId} ${previewId}` : descriptionId}>
      <span class="tile-thumbnail">
        {#if performance}
          <PerformancePreview history={previewData.performance} temperatures={previewData.performanceTemperatures} id={previewId} />
        {:else if rows.length || emptyLabel}
          <FeaturePreviewContent {rows} {emptyLabel} id={previewId} drives={feature.id === "files"} />
        {:else}
          <img src={featurePreview(feature.id)} alt="" loading="lazy" decoding="async"
            class:closeup={isFeaturePreviewCloseup(feature.id)} />
        {/if}
      </span>
      <span class="tile-body">
        <span class="tile-title">
          <span id={labelId}>{feature.title}</span>
          <span class="tile-meta" aria-hidden="true">
            {#if live}<span class="live-mark" title="Live data"></span>{/if}
            <span class="tile-arrow">→</span>
          </span>
        </span>
        <span class="tile-description" id={descriptionId}>{feature.description}</span>
      </span>
    </button>
  {/each}
</div>

<style>
  .feature-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.65rem; }
  .tile {
    display: flex; flex-direction: column; text-align: left; min-width: 0; color: var(--ink);
    overflow: hidden; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md);
    background: var(--surface); transition: border-color 120ms ease, background 120ms ease;
  }
  .tile:hover, .tile:focus-visible { border-color: var(--accent); background: var(--surface-2); }
  .tile-thumbnail {
    display: block; flex: none; width: 100%; height: clamp(65px, 8.2vw, 116px);
    container: tile-preview / size;
    background: var(--bg); border-bottom: 1px solid var(--line); overflow: hidden;
  }
  .tile img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: center 18%; }
  img.closeup { object-position: top center; }
  .tile.live .tile-thumbnail {
    background: linear-gradient(140deg, color-mix(in oklab, var(--ok) 10%, var(--surface)), var(--bg) 72%);
    box-shadow: inset 0 1px color-mix(in oklab, var(--ok) 40%, transparent);
  }
  .tile-body { display: grid; gap: 0.32rem; width: 100%; padding: 0.66rem 0.75rem 0.76rem; }
  .tile-title { display: flex; justify-content: space-between; gap: 0.4rem; font-size: calc(1.03 * var(--ui-font-unit, 1rem)); font-weight: 740; line-height: 1.18; }
  .tile-meta { display: inline-flex; align-items: center; gap: 0.45rem; align-self: start; }
  .live-mark { flex: none; width: 5px; height: 5px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 2px var(--ok-soft); }
  .tile-arrow { color: var(--accent); font-size: calc(0.9 * var(--ui-font-unit, 1rem)); }
  .tile-description { color: var(--ink-soft); font-size: calc(0.77 * var(--ui-font-unit, 1rem)); line-height: 1.43; }
  @media (max-width: 950px) { .feature-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  @media (max-width: 640px) { .feature-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (prefers-reduced-motion: reduce) { .tile { transition: none; } }
</style>
