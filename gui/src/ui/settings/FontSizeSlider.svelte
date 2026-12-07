<script lang="ts">
  import { fontSizeLimits, type FontScaleKey } from "../../performance";
  import { performancePreferences } from "../../performance-settings.svelte";

  let { label, setting }: { label: string; setting: Exclude<FontScaleKey, "overallFontScale"> } = $props();
  const id = $props.id();
  const value = $derived(performancePreferences.current[setting]);
</script>

<div class="setting">
  <label for={id}>{label}</label>
  <span class="percentage">
    <input {id} type="range" min={fontSizeLimits.min} max={fontSizeLimits.max} step={fontSizeLimits.step}
      {value} aria-valuetext={`${value} percent`}
      oninput={(event) => performancePreferences.update({ [setting]: event.currentTarget.valueAsNumber })} />
    <output for={id}>{value}%</output>
  </span>
</div>

<style>
  .setting { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem; }
  .percentage { display: inline-flex; align-items: center; gap: 0.5rem; color: var(--ink-soft); font-size: 0.8rem; }
  input { width: 9rem; max-width: 100%; margin: 0; accent-color: var(--accent); }
  output { min-width: 3em; text-align: end; font-variant-numeric: tabular-nums; }
</style>
