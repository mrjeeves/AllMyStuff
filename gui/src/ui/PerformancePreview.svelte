<script lang="ts">
  import {
    performanceTemperature, performancePreviewMetrics, performancePercent, performancePreviewWindow,
    performanceTrendValue, performanceTrendCeiling, type PerformancePreviewReading, type PerformanceScope, type PerformanceTemperature,
  } from "../performance";
  import { humanBytes, ramUsage } from "../types";
  import PerformanceChart from "./PerformanceChart.svelte";
  import TemperatureReadout from "./PerformanceTemperature.svelte";

  let { history = [], temperatures = [], id, scope = "allmystuff" }: {
    history?: readonly PerformancePreviewReading[];
    temperatures?: readonly PerformanceTemperature[];
    id?: string;
    scope?: PerformanceScope;
  } = $props();
  const metrics = {
    cpu: { label: "CPU", title: "CPU", color: "#94a9ff", minimum: 0.2 },
    gpu: { label: "GPU", title: "GPU", color: "#69c3fb", minimum: 0.2 },
    memory: { label: "RAM", title: "Resident memory", color: "#bf9dfb", minimum: 8 * 1024 ** 2 },
    network: { label: "Traffic", title: "MyOwnMesh frames and AllMyStuff live media sent and received", color: "#65d7c2", minimum: 64 },
  };

  const latest = $derived(history.at(-1));
  const system = $derived(scope === "system");
  const tiles = $derived(performancePreviewMetrics.map((key) => {
    const { label, title, color, minimum } = metrics[key];
    const value = performanceTrendValue(latest, key, scope);
    const points = history.map((reading) => ({ time: reading.time, value: performanceTrendValue(reading, key, scope) }));
    const text = value === null ? "—" : key === "cpu" || key === "gpu" ? performancePercent(value)
      : key === "network" ? `${humanBytes(value)}/s` : ramUsage(value, latest?.systemMemoryTotal);
    const sensor = key === "network" ? undefined : performanceTemperature(temperatures, key);
    const metric = key === "memory" && latest?.privateResidentMemory ? "Private resident RAM" : title;
    const source = key === "network" ? title : `${metric} · AllMyStuff, MyOwnMesh and support apps combined`;
    return {
      key, label, title: system ? `System ${label}` : source, color, value, text, series: [{ points, color }],
      sensor,
      ceiling: performanceTrendCeiling(latest, key, scope, points, minimum),
    };
  }));
</script>

<span class="performance-preview" {id}
  aria-label={system ? "System performance history" : "AllMyStuff performance history"}>
  {#if !latest || tiles.every(tile => tile.value === null)}
    <span class="empty" role="status">
      <svg viewBox="0 0 48 18" width="48" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">
        <path d="M1 10h12l5-7 6 13 5-9 4 3h14"/>
      </svg>
      {latest ? "Readings unavailable" : "Waiting for the first reading"}
    </span>
  {:else}
  {#each tiles as tile (tile.key)}
    <span class="mini" title={`${tile.title} · ${tile.text}${tile.sensor ? ` · ${tile.sensor.label} ${Math.round(tile.sensor.celsius)} °C` : ""}`}
      style:--metric-ink={tile.color}>
      <span class="readout" class:memory={tile.key === "memory"}>
        <span>{tile.label}</span>
        {#if tile.sensor}<span class="thermal-caption"><TemperatureReadout sensor={tile.sensor} /></span>{/if}
        <strong>{tile.text}</strong>
      </span>
      <span class="mini-chart">
        <PerformanceChart series={tile.series} end={latest?.time ?? 0} ceiling={tile.ceiling}
          span={performancePreviewWindow} compact />
      </span>
    </span>
  {/each}
  {/if}
</span>

<style>
  .empty { grid-area:1/1/-1/-1; display:grid; place-content:center; justify-items:center;
    gap:.45em; color:var(--ink-soft); font-size:.92em; text-align:center; line-height:1.25; }
  .empty svg { color:#82caff; }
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
    background: color-mix(in oklab, var(--surface) 90%, var(--metric-ink));
  }
  .readout {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    min-width: 0;
    gap: 0.18rem;
    padding: 0.14rem 0.25rem 0;
    color: var(--ink-soft);
    font-size: calc(0.61 * var(--performance-font-unit, 1rem));
    white-space: nowrap;
  }
  .readout strong { color: var(--ink); font-size: calc(0.65 * var(--performance-font-unit, 1rem)); }
  .readout > * { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .thermal-caption {
    margin-inline-end: auto;
    font-size: calc(0.58 * var(--performance-font-unit, 1rem));
  }
  .mini-chart { display: block; min-height: 0; padding-inline: 0.12rem; }
  .memory { flex-wrap:wrap; row-gap:0; }
  .memory strong { font-size:min(calc(.65 * var(--performance-font-unit,1rem)), 8.1cqi); }
  @container (max-width: 4.3rem) {
    .thermal-caption { display:none; }
  }
</style>
