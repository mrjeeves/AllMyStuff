<script lang="ts">
  import { performancePreferences } from "../../performance-settings.svelte";
  import { isMobile } from "../../tauri";
  import FontSizeSlider from "./FontSizeSlider.svelte";
</script>

<h2>Font Size</h2>
<fieldset disabled={!performancePreferences.ready}>
  <legend>AllMyStuff</legend>
  <FontSizeSlider label="Overall" setting="overallFontScale" />
</fieldset>
<fieldset disabled={!performancePreferences.ready}>
  <legend>Individual areas</legend>
  <p>Each area scales relative to the overall font size.</p>
  <FontSizeSlider label="Features" setting="featureFontScale" />
  <FontSizeSlider label="Node graph" setting="graphFontScale" />
  {#if !isMobile()}
    <FontSizeSlider label="Performance popout" setting="popoutFontScale" />
  {/if}
  <FontSizeSlider label="Remote control consoles" setting="consoleFontScale" />
</fieldset>
{#if performancePreferences.error}<p class="error" role="status">{performancePreferences.error}</p>{/if}

<style>
  h2 { margin: 0 0 0.75rem; }
  fieldset { display: grid; gap: 0.65rem; min-width: 0; margin: 0 0 0.85rem; padding: 0.55rem 0.75rem 0.65rem; border: 1px solid var(--line); border-radius: var(--r-sm); }
  legend { padding: 0 0.3rem; font-weight: 650; }
  p { color: var(--ink-soft); font-size: 0.8rem; margin: 0 0 0.2rem; }
  .error { color: var(--danger); }
</style>
