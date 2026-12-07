<script lang="ts">
  import { fontSizeLimits, type FontScaleKey } from "../../performance";
  import { performancePreferences } from "../../performance-settings.svelte";

  let { label, setting }: { label: string; setting: FontScaleKey } = $props();
  const id = $props.id();
  let draft = $state<number>();
  const value = $derived(draft ?? performancePreferences.current[setting]);

  function preview(value: number) {
    if (setting === "overallFontScale") draft = value;
    else performancePreferences.update({ [setting]: value });
  }

  function commit(value: number) {
    if (setting !== "overallFontScale") return;
    performancePreferences.update({ [setting]: value });
    draft = undefined;
  }
</script>

<div class="setting">
  <label for={id}>{label}</label>
  <span class="percentage">
    <input {id} type="range" min={fontSizeLimits.min} max={fontSizeLimits.max} step={fontSizeLimits.step}
      {value} aria-valuetext={`${value} percent`}
      oninput={(event) => preview(event.currentTarget.valueAsNumber)}
      onchange={(event) => commit(event.currentTarget.valueAsNumber)}
      onpointercancel={() => { draft = undefined; }} />
    <output for={id}>{value}%</output>
  </span>
</div>

<style>
  .setting { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem; }
  .percentage { display: inline-flex; align-items: center; gap: 0.5rem; color: var(--ink-soft); font-size: 0.8rem; }
  input { width: 9rem; max-width: 100%; margin: 0; accent-color: var(--accent); }
  output { min-width: 3em; text-align: end; font-variant-numeric: tabular-nums; }
</style>
