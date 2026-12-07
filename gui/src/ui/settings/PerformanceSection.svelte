<script lang="ts">
  import { temperatureMetrics, type TemperatureMetric, type TemperatureRange } from "../../performance";
  import { performancePreferences } from "../../performance-settings.svelte";

  const labels = { cpu: "CPU", gpu: "GPU", memory: "Memory", storage: "Storage" };
  const settings = $derived(performancePreferences.current);
  let rangeError = $state("");
  const error = $derived(rangeError || performancePreferences.error);

  function setIntervalValue(input: HTMLInputElement, key: "foregroundMs" | "backgroundMs") {
    if (!input.validity.valid) return;
    performancePreferences.update({ [key]: Math.round(input.valueAsNumber * 1000) });
  }

  function setTemperature(input: HTMLInputElement, metric: TemperatureMetric, point: keyof TemperatureRange) {
    rangeError = "";
    if (!input.validity.valid) return;
    const range = { ...settings[metric], [point]: input.valueAsNumber };
    if (range.cool >= range.hot) {
      rangeError = `Set the ${labels[metric]} green point below the red point.`;
      return;
    }
    performancePreferences.update({ [metric]: range });
  }

  function restoreNumber(input: HTMLInputElement, value: number) {
    input.value = String(value);
    rangeError = "";
  }
</script>

<h2>Performance</h2>
<div class="preferences">
  <fieldset disabled={!performancePreferences.ready}>
    <legend>Sampling interval</legend>
    <div class="setting"><label for="performance-foreground">Performance view open</label>
      <span><input id="performance-foreground" type="number" min="0.5" max="30" step="0.5" required
        value={settings.foregroundMs / 1000} oninput={(e) => setIntervalValue(e.currentTarget, "foregroundMs")}
        onblur={(e) => restoreNumber(e.currentTarget, settings.foregroundMs / 1000)} /> seconds</span>
    </div>
    <div class="setting"><label for="performance-background">Passive background collection</label>
      <span><input id="performance-background" type="number" min="0.5" max="30" step="0.5" required
        value={settings.backgroundMs / 1000} oninput={(e) => setIntervalValue(e.currentTarget, "backgroundMs")}
        onblur={(e) => restoreNumber(e.currentTarget, settings.backgroundMs / 1000)} /> seconds</span>
    </div>
  </fieldset>
  <fieldset disabled={!performancePreferences.ready}>
    <legend>Appearance</legend>
    <div class="setting"><label for="performance-opacity">Popout opacity</label>
      <span class="opacity"><input id="performance-opacity" type="range" min="0" max="100" value={settings.opacity}
        oninput={(e) => performancePreferences.update({ opacity: e.currentTarget.valueAsNumber })} />
        <output for="performance-opacity">{settings.opacity}%</output></span>
    </div>
    {#if settings.opacity === 0}<small>0% makes the popout invisible. Use this setting to show it again.</small>{/if}
  </fieldset>
  <fieldset disabled={!performancePreferences.ready}>
    <legend>Temperature colors</legend>
    <div class="range-head"><span></span><span>Green at °C</span><span>Red at °C</span></div>
    {#each temperatureMetrics as metric (metric)}
      <div class="range-row">
        <span>{labels[metric]}</span>
        <input aria-label={`${labels[metric]} green point in Celsius`} type="number" min="-40" max="149" required
          value={settings[metric].cool} oninput={(e) => setTemperature(e.currentTarget, metric, "cool")}
          onblur={(e) => restoreNumber(e.currentTarget, settings[metric].cool)} />
        <input aria-label={`${labels[metric]} red point in Celsius`} type="number" min="-39" max="150" required
          value={settings[metric].hot} oninput={(e) => setTemperature(e.currentTarget, metric, "hot")}
          onblur={(e) => restoreNumber(e.currentTarget, settings[metric].hot)} />
      </div>
    {/each}
  </fieldset>
  {#if error}<p class="error" role="status">{error}</p>{/if}
</div>

<style>
  h2 { margin: 0 0 0.75rem; }
  .preferences { display: grid; gap: 0.85rem; }
  fieldset { display: grid; gap: 0.45rem; min-width: 0; margin: 0; padding: 0.55rem 0.75rem 0.65rem; border: 1px solid var(--line); border-radius: var(--r-sm); }
  legend { padding: 0 0.3rem; font-weight: 650; }
  .setting { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem; }
  .setting span, .range-head { color: var(--ink-soft); font-size: 0.8rem; }
  input[type="number"] { width: 5rem; max-width: 100%; padding: 0.25rem 0.4rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); color: var(--ink); }
  .opacity { display: flex; align-items: center; gap: 0.5rem; }
  .opacity output { min-width: 3em; text-align: end; font-variant-numeric: tabular-nums; }
  .range-head, .range-row { display: grid; grid-template-columns: 1fr minmax(0, 5rem) minmax(0, 5rem); gap: 0.5rem; align-items: center; }
  .range-head span:nth-child(2) { color: oklch(0.8 0.14 145); }
  .range-head span:nth-child(3) { color: oklch(0.72 0.18 25); }
  .error { color: var(--danger); margin: 0; }
</style>
