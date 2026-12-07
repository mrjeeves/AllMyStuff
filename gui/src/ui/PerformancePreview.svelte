<script lang="ts">
  import {
    performancePreviewMetrics, performancePercent, performancePreviewWindow, performanceStorageUsed,
    performanceTrendValue, performanceTrendCeiling, type PerformancePreviewReading, type PerformanceScope,
  } from "../performance";
  import { humanBytes } from "../types";
  import PerformanceChart from "./PerformanceChart.svelte";
  import FleetfilesCapacityBar from "./FleetfilesCapacityBar.svelte";

  let { history = [], id, scope = "allmystuff" }: {
    history?: readonly PerformancePreviewReading[];
    id?: string;
    scope?: PerformanceScope;
  } = $props();
  const metrics = {
    cpu: { label: "CPU", title: "AllMyStuff and MyOwnMesh CPU", color: "#94a9ff", minimum: 0.2 },
    memory: { label: "RAM", title: "AllMyStuff and MyOwnMesh resident memory", color: "#bf9dfb", minimum: 8 * 1024 ** 2 },
    network: { label: "Traffic", title: "MyOwnMesh frames and AllMyStuff live media sent and received", color: "#65d7c2", minimum: 64 },
  };

  const latest = $derived(history.at(-1));
  const system = $derived(scope === "system");
  const storageUsed = $derived(performanceStorageUsed(latest?.fleetfiles, scope));
  const tiles = $derived(performancePreviewMetrics.map((key) => {
    if (key === "fleetfiles") return { key };
    const { label, title, color, minimum } = metrics[key];
    const value = performanceTrendValue(latest, key, scope);
    const points = history.map((reading) => ({ time: reading.time, value: performanceTrendValue(reading, key, scope) }));
    const text = value === null ? "—" : key === "cpu" ? performancePercent(value)
      : key === "network" ? `${humanBytes(value)}/s` : humanBytes(value);
    return {
      key, label, title: system ? `System ${label}` : title, color, text, series: [{ points, color }],
      ceiling: performanceTrendCeiling(latest, key, scope, points, minimum),
    };
  }));
</script>

<span class="performance-preview" {id} aria-label={system ? "System performance history" : "AllMyStuff performance history"}>
  {#each tiles as tile (tile.key)}
    {#if tile.key === "fleetfiles"}
      <span class="mini" style:--metric-ink="#e9be81">
        <span class="readout">
          <span>{system ? "Storage" : "Fleetfiles"}</span>
          <strong>{storageUsed === null ? "—" : humanBytes(storageUsed)}{!system && storageUsed !== null && latest?.fleetfiles?.recorded_only ? "*" : ""}</strong>
        </span>
        <span class="mini-capacity"><FleetfilesCapacityBar storage={latest?.fleetfiles} {scope} labels /></span>
      </span>
    {:else}
    <span class="mini" title={tile.title + " · " + tile.text}
      style:--metric-ink={tile.color}>
      <span class="readout"><span>{tile.label}</span><strong>{tile.text}</strong></span>
      <span class="mini-chart">
        <PerformanceChart series={tile.series} end={latest?.time ?? 0} ceiling={tile.ceiling}
          span={performancePreviewWindow} compact />
      </span>
    </span>
    {/if}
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
    font-size: 0.61rem;
    white-space: nowrap;
  }
  .readout strong { color: var(--ink); font-size: 0.65rem; }
  .readout > * { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .mini-chart { display: block; min-height: 0; padding-inline: 0.12rem; }
  .mini-capacity { display: grid; align-items: center; min-height: 0; padding-inline: 0.25rem; }
</style>
