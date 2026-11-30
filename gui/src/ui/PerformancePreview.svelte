<script lang="ts">
  import {
    performanceChartCeiling, performancePreviewInterval, performancePreviewWindow, type PerformancePreviewReading,
  } from "../performance";
  import { humanBytes } from "../types";
  import PerformanceChart from "./PerformanceChart.svelte";

  let { history = [], id }: { history?: readonly PerformancePreviewReading[]; id?: string } = $props();
  const metrics = [
    { key: "cpu", label: "CPU", title: "Overall device CPU", color: "#94a9ff" },
    { key: "memory", label: "RAM", title: "Overall device memory in use", color: "#bf9dfb" },
    { key: "fleetfiles", label: "Fleetfiles", title: "Fleetfiles file bodies and cache on this device", color: "#e9be81" },
    { key: "network", label: "Traffic", title: "MyOwnMesh frames and AllMyStuff live media sent and received", color: "#65d7c2" },
  ] as const;

  const latest = $derived(history.at(-1));
  const tiles = $derived(metrics.map(({ key, label, title, color }) => {
    const value = latest?.[key] ?? null;
    const points = history.map((reading) => ({ time: reading.time, value: reading[key] }));
    const text = value === null ? "—" : key === "cpu" ? `${Math.round(value)}%`
      : key === "network" ? `${humanBytes(value)}/s` : humanBytes(value);
    const ceiling = key === "cpu" ? 100 : key === "memory" ? latest?.memoryTotal || 1
      : performanceChartCeiling(points, key === "fleetfiles" ? 8 * 1024 ** 2 : 64);
    const recordedOnly = key === "fleetfiles" && value !== null && latest?.fleetfilesRecordedOnly;
    return { key, label, title, color, text, recordedOnly, series: [{ points, color }], ceiling };
  }));
</script>

<span class="performance-preview" {id} aria-label="Local Performance preview, updated every 30 seconds">
  {#each tiles as tile (tile.key)}
    <span class="mini" title={tile.title + " · " + tile.text + (tile.recordedOnly ? " · Last recorded while Fleetfiles is unavailable" : "")}
      style:--metric-ink={tile.color}>
      <span class="readout"><span>{tile.label}</span><strong>{tile.text}{tile.recordedOnly ? "*" : ""}</strong></span>
      <span class="mini-chart">
        <PerformanceChart series={tile.series} end={latest?.time ?? 0} ceiling={tile.ceiling}
          span={performancePreviewWindow} interval={performancePreviewInterval} compact />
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
</style>
