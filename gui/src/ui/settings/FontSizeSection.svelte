<script lang="ts">
  import { performancePreferences } from "../../performance-settings.svelte";
  import { isMobile } from "../../tauri";
  import FontSizeSlider from "./FontSizeSlider.svelte";

  const overallSizes = [80, 90, 100, 110, 125, 150];
  const overall = $derived(performancePreferences.current.overallFontScale);
</script>

<h2>Font Size</h2>
<fieldset disabled={!performancePreferences.ready}>
  <legend>Overall</legend>
  <div class="presets">
    {#each overallSizes as size (size)}
      <button type="button" class="btn small" aria-pressed={overall === size}
        onclick={() => performancePreferences.update({ overallFontScale: size })}>{size}%</button>
    {/each}
  </div>
  {#if !overallSizes.includes(overall)}
    <p>Current size {overall}%</p>
  {/if}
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
  .presets { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .presets button { min-inline-size: 3.3rem; justify-content: center; font-variant-numeric: tabular-nums; }
  .presets button[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-soft); color: var(--accent-ink); }
  p { color: var(--ink-soft); font-size: 0.8rem; margin: 0 0 0.2rem; }
  .error { color: var(--danger); }
</style>
