<script lang="ts">
  import { temperatureColor, temperatureMetric, type PerformanceTemperature } from "../performance";
  import { performancePreferences } from "../performance-settings.svelte";

  let { sensor, prefix = "" }: { sensor: PerformanceTemperature; prefix?: string } = $props();
  const metric = $derived(temperatureMetric(sensor));
  const color = $derived(metric ? temperatureColor(sensor.celsius, performancePreferences.current[metric]) : "var(--ink-soft)");
  const value = $derived(`${Math.round(sensor.celsius)}°C`);
</script>

<span class="temperature" style:color title={`${sensor.label} · ${value}${sensor.source ? ` · ${sensor.source}` : ""}`}>
  {prefix ? `${prefix} ` : ""}{value}
</span>

<style>
  .temperature { white-space: nowrap; font-variant-numeric: tabular-nums; }
</style>
