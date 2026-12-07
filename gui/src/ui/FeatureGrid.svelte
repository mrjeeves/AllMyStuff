<script lang="ts">
  import type { FeaturePreviewData } from "../workspace-feature-previews";
  import { workspaceFeatures, type WorkspaceFeatureId } from "../workspace-features";
  import FeatureTile from "./FeatureTile.svelte";

  let { onSelect, previewData }: {
    onSelect: (feature: WorkspaceFeatureId) => void;
    previewData: FeaturePreviewData;
  } = $props();
</script>

<div class="feature-grid">
  {#each workspaceFeatures as feature (feature.id)}
    <FeatureTile {feature} {onSelect} {previewData} />
  {/each}
</div>

<style>
  .feature-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.65rem; }
  @media (max-width: 950px) { .feature-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  @media (max-width: 640px) { .feature-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
