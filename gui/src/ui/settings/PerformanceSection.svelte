<script lang="ts">
  import { performanceIntervalPresets, temperatureMetrics, type TemperatureMetric, type TemperatureRange } from "../../performance";
  import { performancePreferences } from "../../performance-settings.svelte";

  const labels = { cpu: "CPU", gpu: "GPU", memory: "Memory", storage: "Storage" };
  type IntervalKey = "foregroundMs" | "backgroundMs";
  const settings = $derived(performancePreferences.current);
  let rangeError = $state("");
  const error = $derived(rangeError || performancePreferences.error);

  function intervalNotch(interval: number) {
    return performanceIntervalPresets.reduce<number>((nearest, value, index) =>
      Math.abs(interval - value) < Math.abs(interval - performanceIntervalPresets[nearest]) ? index : nearest, 0);
  }

  function setIntervalNotch(input: HTMLInputElement, key: IntervalKey) {
    const interval = performanceIntervalPresets[input.valueAsNumber];
    if (interval !== undefined) performancePreferences.update({ [key]: interval });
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

{#snippet fontSlider(id: string, label: string, key: "fontScale" | "popoutFontScale")}
  <div class="setting"><label for={id}>{label}</label>
    <span class="percentage"><input {id} type="range" min="80" max="150" step="5"
      value={settings[key]} aria-valuetext={`${settings[key]} percent`}
      oninput={(e) => performancePreferences.update({ [key]: e.currentTarget.valueAsNumber })} />
      <output for={id}>{settings[key]}%</output></span>
  </div>
{/snippet}

{#snippet intervalSlider(id: string, label: string, key: IntervalKey)}
  {@const interval = settings[key]}
  {@const seconds = interval / 1000}
  {@const notch = intervalNotch(interval)}
  <div class="interval-setting">
    <div class="setting">
      <label for={id}>{label}</label>
      {#if performanceIntervalPresets[notch] !== interval}
        <output for={id}>{seconds} seconds</output>
      {/if}
    </div>
    <input id={id} type="range" min="0" max={performanceIntervalPresets.length - 1} step="1"
      value={notch} aria-valuetext={`${seconds} ${seconds === 1 ? "second" : "seconds"}`}
      oninput={(e) => setIntervalNotch(e.currentTarget, key)} />
    <div class="interval-notches" aria-hidden="true">
      {#each performanceIntervalPresets as value (value)}
        <span class:selected={interval === value}>{value < 1000 ? ".5" : value / 1000}</span>
      {/each}
    </div>
  </div>
{/snippet}

<h2>Performance</h2>
<div class="preferences">
  <fieldset disabled={!performancePreferences.ready}>
    <legend>Sampling interval (seconds)</legend>
    {@render intervalSlider("performance-foreground", "Performance view open", "foregroundMs")}
    {@render intervalSlider("performance-background", "Passive background collection", "backgroundMs")}
  </fieldset>
  <fieldset disabled={!performancePreferences.ready}>
    <legend>Appearance</legend>
    <label class="setting">
      Always on top
      <input type="checkbox" role="switch" checked={settings.alwaysOnTop}
        onchange={(e) => performancePreferences.update({ alwaysOnTop: e.currentTarget.checked })} />
    </label>
    <div class="setting"><label for="performance-opacity">Popout opacity</label>
      <span class="percentage"><input id="performance-opacity" type="range" min="0" max="100" value={settings.opacity}
        oninput={(e) => performancePreferences.update({ opacity: e.currentTarget.valueAsNumber })} />
        <output for="performance-opacity">{settings.opacity}%</output></span>
    </div>
    {#if settings.opacity === 0}<small>0% makes the popout invisible. Use this setting to show it again.</small>{/if}
    {@render fontSlider("performance-font-size", "Main window font size", "fontScale")}
    {@render fontSlider("performance-popout-font-size", "Popout font size", "popoutFontScale")}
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
  .setting input[type="checkbox"] { width: 1rem; height: 1rem; margin: 0; accent-color: var(--accent); }
  .interval-setting { display: grid; gap: 0.17rem; }
  .interval-setting + .interval-setting { margin-top: 0.3rem; }
  .interval-setting input { display: block; width: 100%; margin: 0; accent-color: var(--accent); }
  .interval-setting output, .interval-notches { color: var(--ink-soft); font-size: 0.75rem; font-variant-numeric: tabular-nums; }
  .interval-notches { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)) 0; margin-inline: 0.5rem; }
  .interval-notches span { width: max-content; transform: translateX(-50%); text-align: center; }
  .interval-notches span::before { content: ""; display: block; width: 1px; height: 0.2rem; margin: 0 auto 0.08rem; background: var(--line-strong); }
  .interval-notches .selected { color: var(--ink); font-weight: 750; }
  .interval-notches .selected::before { background: var(--accent); }
  input[type="number"] { width: 5rem; max-width: 100%; padding: 0.25rem 0.4rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); color: var(--ink); }
  .percentage { display: flex; align-items: center; gap: 0.5rem; }
  .percentage output { min-width: 3em; text-align: end; font-variant-numeric: tabular-nums; }
  .range-head, .range-row { display: grid; grid-template-columns: 1fr minmax(0, 5rem) minmax(0, 5rem); gap: 0.5rem; align-items: center; }
  .range-head span:nth-child(2) { color: oklch(0.8 0.14 145); }
  .range-head span:nth-child(3) { color: oklch(0.72 0.18 25); }
  .error { color: var(--danger); margin: 0; }
</style>
