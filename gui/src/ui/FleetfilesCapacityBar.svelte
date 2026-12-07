<script lang="ts">
  import { fleetfilesBarPercentages, performanceStorageUsed, type FleetfilesCapacity, type PerformanceScope } from "../performance";
  import { humanBytes } from "../types";

  let { storage = null, details = false, labels = false, scope = "allmystuff" }: {
    storage?: FleetfilesCapacity | null;
    details?: boolean;
    labels?: boolean;
    scope?: PerformanceScope;
  } = $props();

  const system = $derived(scope === "system");
  const positions = $derived(fleetfilesBarPercentages(storage, scope));
  const format = (value?: number | null) => value == null ? "—" : humanBytes(value);
  const used = $derived(format(performanceStorageUsed(storage, scope)));
  const allocated = $derived(format(storage?.allocated_bytes));
  const total = $derived(format(storage?.total_bytes));
  const recorded = $derived(!system && storage?.recorded_only && storage.used_bytes !== null);
  const description = $derived(system ? `${used} used, ${total} total local storage`
    : `${used} used, ${allocated} allocated to Fleetfiles, ${total} total local storage${recorded ? ". Usage last recorded before Fleetfiles became unavailable." : ""}`);
</script>

<span class="capacity" class:details class:labels role="img" aria-label={description} title={description}>
  {#if details}
    <span class="values" class:system>
      <span class="used"><small>{recorded ? "Last recorded usage" : "Used"}</small><strong>{used}</strong></span>
      {#if !system}<span><small>Fleetfiles allocation</small><strong>{allocated}</strong></span>{/if}
      <span><small>Total local storage</small><strong>{total}</strong></span>
    </span>
  {/if}
  <span class="track">
    {#if positions.allocated !== null}
      <span class="allocation" style:--percent={`${positions.allocated}%`}></span>
      <span class="marker" style:--percent={`${positions.allocated}%`}></span>
    {/if}
    {#if positions.used !== null && positions.used > 0}
      <span class="fill" style:--percent={`${positions.used}%`}></span>
    {/if}
  </span>
  {#if details}
    <span class="scale"><span>0</span><span>{total}</span></span>
  {:else if labels}
    <span class="scale"><span>{system ? "0" : `${allocated} alloc.`}</span><span>{total} total</span></span>
  {/if}
</span>

<style>
  .capacity { display: grid; width: 100%; min-width: 0; gap: 0.3rem; --storage-ink: #e9be81; }
  .track { position: relative; display: block; height: 0.38rem; border-radius: 3px; background: var(--bg); box-shadow: inset 0 0 0 1px var(--line); }
  .allocation, .fill, .marker { position: absolute; inset-block: 0; inset-inline-start: 0; }
  .allocation { width: var(--percent); border-radius: inherit; background: color-mix(in oklab, var(--storage-ink) 25%, var(--bg)); }
  .fill { min-width: 1px; width: var(--percent); border-radius: inherit; background: var(--storage-ink); }
  .marker { z-index: 1; inset-block: -1px; inset-inline-start: clamp(0px, var(--percent), calc(100% - 1px)); width: 1px; background: var(--storage-ink); opacity: 0.8; }
  .scale { display: flex; justify-content: space-between; gap: 0.25rem; color: var(--ink-soft); white-space: nowrap; }
  .labels { gap: 0.14rem; }
  .labels .scale { font-size: calc(0.55 * var(--performance-font-unit, 1rem)); line-height: 1.1; }
  .details { align-self: center; gap: 0.52rem; padding-block: 0.5rem; }
  .details .track { height: 1rem; }
  .details .marker { inset-block: -3px; width: 2px; }
  .details .scale { font-size: calc(0.75 * var(--performance-font-unit, 1rem)); }
  .values { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.4rem; }
  .values.system { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .values > span { display: grid; align-content: space-between; gap: 0.16rem; }
  .values > span:last-child { text-align: right; }
  .values small { color: var(--ink-soft); font-size: calc(0.79 * var(--performance-font-unit, 1rem)); }
  .values strong { font-size: calc(1.12 * var(--performance-font-unit, 1rem)); white-space: nowrap; }
  .values .used strong { color: var(--storage-ink); }
</style>
