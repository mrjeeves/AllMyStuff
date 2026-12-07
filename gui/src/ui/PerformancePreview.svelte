<script lang="ts">
  import {
    performanceTemperature, performancePreviewMetrics, performancePercent, performancePreviewWindow,
    performanceTrendValue, performanceTrendCeiling, type PerformancePreviewReading, type PerformanceScope, type PerformanceTemperature,
  } from "../performance";
  import { humanBytes } from "../types";
  import { performancePreferences } from "../performance-settings.svelte";
  import PerformanceChart from "./PerformanceChart.svelte";
  import TemperatureReadout from "./PerformanceTemperature.svelte";

  let { history = [], temperatures = [], id, scope = "allmystuff" }: {
    history?: readonly PerformancePreviewReading[];
    temperatures?: readonly PerformanceTemperature[];
    id?: string;
    scope?: PerformanceScope;
  } = $props();
  const metrics = {
    cpu: { label: "CPU", title: "AllMyStuff and MyOwnMesh CPU", color: "#94a9ff", minimum: 0.2 },
    gpu: { label: "GPU", title: "AllMyStuff and MyOwnMesh GPU", color: "#69c3fb", minimum: 0.2 },
    memory: { label: "RAM", title: "AllMyStuff and MyOwnMesh resident memory", color: "#bf9dfb", minimum: 8 * 1024 ** 2 },
    network: { label: "Traffic", title: "MyOwnMesh frames and AllMyStuff live media sent and received", color: "#65d7c2", minimum: 64 },
  };

  const latest = $derived(history.at(-1));
  const system = $derived(scope === "system");
  const storageTemperature = $derived(performanceTemperature(temperatures, "storage"));
  const tiles = $derived(performancePreviewMetrics.map((key) => {
    const { label, title, color, minimum } = metrics[key];
    const value = performanceTrendValue(latest, key, scope);
    const points = history.map((reading) => ({ time: reading.time, value: performanceTrendValue(reading, key, scope) }));
    const text = value === null ? "—" : key === "cpu" || key === "gpu" ? performancePercent(value)
      : key === "network" ? `${humanBytes(value)}/s` : humanBytes(value);
    const sensor = key === "network" ? undefined : performanceTemperature(temperatures, key);
    return {
      key, label, title: system ? `System ${label}` : title, color, text, series: [{ points, color }],
      sensor,
      ceiling: performanceTrendCeiling(latest, key, scope, points, minimum),
    };
  }));
</script>

<span class="performance-preview" {id} style:--performance-opacity={`${performancePreferences.current.opacity}%`}
  aria-label={system ? "System performance history" : "AllMyStuff performance history"}>
  {#each tiles as tile (tile.key)}
    <span class="mini" title={`${tile.title} · ${tile.text}${tile.sensor ? ` · ${tile.sensor.label} ${Math.round(tile.sensor.celsius)} °C` : ""}`}
      style:--metric-ink={tile.color}>
      <span class="readout">
        <span>{tile.label}</span>
        {#if tile.sensor}<span class="thermal-caption"><TemperatureReadout sensor={tile.sensor} /></span>{/if}
        <strong>{tile.text}</strong>
      </span>
      <span class="mini-chart" class:with-storage={tile.key === "memory" && storageTemperature}>
        {#if tile.key === "memory" && storageTemperature}
          <span class="storage-temperature"><TemperatureReadout sensor={storageTemperature} prefix="Disk" /></span>
        {/if}
        <PerformanceChart series={tile.series} end={latest?.time ?? 0} ceiling={tile.ceiling}
          span={performancePreviewWindow} compact />
      </span>
    </span>
  {/each}
</span>

<style>
  .performance-preview {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-template-rows: repeat(2, minmax(0, 1fr));
    gap: 0.18rem;
    height: 100%;
    padding: 0.25rem;
    font-variant-numeric: tabular-nums;
  }
  .mini {
    container-type: inline-size;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: 4px;
    --tile-background: color-mix(in oklab, var(--surface) 90%, var(--metric-ink));
    background: color-mix(in oklab, var(--tile-background) var(--performance-opacity), transparent);
  }
  .readout {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    min-width: 0;
    gap: 0.18rem;
    padding: 0.14rem 0.25rem 0;
    color: var(--ink-soft);
    font-size: 0.61rem;
    white-space: nowrap;
  }
  .readout strong { color: var(--ink); font-size: 0.65rem; }
  .readout > * { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .thermal-caption {
    margin-inline-end: auto;
    font-size: 0.58rem;
  }
  .mini-chart { display: block; min-height: 0; padding-inline: 0.12rem; }
  .mini-chart.with-storage { display: grid; grid-template-columns: auto minmax(0, 1fr); }
  .storage-temperature { align-self: end; padding: 0 0.2rem 0.08rem; font-size: 0.55rem; line-height: 1; }
  @container (max-width: 4.3rem) {
    .thermal-caption, .storage-temperature { display: none; }
    .mini-chart.with-storage { grid-template-columns: minmax(0, 1fr); }
  }
</style>
