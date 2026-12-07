<script lang="ts">
  import { defaultPerformanceSettings, temperatureMetrics, type PerformanceSettings } from "../../performance";
  import { performancePreferences } from "../../performance-settings.svelte";

  const labels = { cpu: "CPU", gpu: "GPU", memory: "Memory", storage: "Storage" };
  function copy(settings: PerformanceSettings): PerformanceSettings {
    return { ...settings, cpu: { ...settings.cpu }, gpu: { ...settings.gpu },
      memory: { ...settings.memory }, storage: { ...settings.storage } };
  }
  let draft = $state(copy(defaultPerformanceSettings));
  let foreground = $state(2);
  let background = $state(30);
  let saving = $state(false);
  let message = $state("");
  let failed = $state(false);

  $effect(() => {
    const saved = performancePreferences.current;
    draft = copy(saved);
    foreground = saved.foregroundMs / 1000;
    background = saved.backgroundMs / 1000;
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    saving = true;
    message = "";
    failed = false;
    try {
      await performancePreferences.save({ ...$state.snapshot(draft),
        foregroundMs: Math.round(foreground * 1000), backgroundMs: Math.round(background * 1000) });
      message = "Performance settings saved.";
    } catch (error) {
      failed = true;
      message = String(error);
    } finally {
      saving = false;
    }
  }
</script>

<h2>Performance</h2>
<form onsubmit={save}>
  <fieldset>
    <legend>Sampling interval</legend>
    <div class="setting"><label for="performance-foreground">Performance view open</label>
      <span><input id="performance-foreground" type="number" min="0.5" max="30" step="0.5" required bind:value={foreground} /> seconds</span>
    </div>
    <div class="setting"><label for="performance-background">Passive background collection</label>
      <span><input id="performance-background" type="number" min="0.5" max="30" step="0.5" required bind:value={background} /> seconds</span>
    </div>
  </fieldset>
  <fieldset>
    <legend>Appearance</legend>
    <div class="setting"><label for="performance-opacity">Popout opacity</label>
      <span class="opacity"><input id="performance-opacity" type="range" min="0" max="100" bind:value={draft.opacity} />
        <output for="performance-opacity">{draft.opacity}%</output></span>
    </div>
    {#if draft.opacity === 0}<small>0% makes the popout invisible. Use this setting to show it again.</small>{/if}
  </fieldset>
  <fieldset>
    <legend>Temperature colors</legend>
    <div class="range-head"><span></span><span>Green at °C</span><span>Red at °C</span></div>
    {#each temperatureMetrics as metric (metric)}
      <div class="range-row">
        <span>{labels[metric]}</span>
        <input aria-label={`${labels[metric]} green point in Celsius`} type="number" min="-40" max="149" required bind:value={draft[metric].cool} />
        <input aria-label={`${labels[metric]} red point in Celsius`} type="number" min="-39" max="150" required bind:value={draft[metric].hot} />
      </div>
    {/each}
  </fieldset>
  <footer><button type="submit" class="btn primary" disabled={saving}>Save</button>
    {#if message}<span class:failed role="status">{message}</span>{/if}
  </footer>
</form>

<style>
  h2 { margin: 0 0 0.75rem; }
  form { display: grid; gap: 0.85rem; }
  fieldset { display: grid; gap: 0.45rem; min-width: 0; margin: 0; padding: 0.55rem 0.75rem 0.65rem; border: 1px solid var(--line); border-radius: var(--r-sm); }
  legend { padding: 0 0.3rem; font-weight: 650; }
  .setting { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem; }
  .setting span, .range-head { color: var(--ink-soft); font-size: 0.8rem; }
  input[type="number"] { width: 5rem; max-width: 100%; padding: 0.25rem 0.4rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); color: var(--ink); }
  .opacity, footer { display: flex; align-items: center; gap: 0.5rem; }
  .opacity output { min-width: 3em; text-align: end; font-variant-numeric: tabular-nums; }
  .range-head, .range-row { display: grid; grid-template-columns: 1fr minmax(0, 5rem) minmax(0, 5rem); gap: 0.5rem; align-items: center; }
  .range-head span:nth-child(2) { color: oklch(0.8 0.14 145); }
  .range-head span:nth-child(3) { color: oklch(0.72 0.18 25); }
  .failed { color: var(--danger); }
</style>
