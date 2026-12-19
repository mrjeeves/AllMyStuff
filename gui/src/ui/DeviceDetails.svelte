<script lang="ts">
  import type { Snippet } from "svelte";
  import { app } from "../store.svelte";
  import { isTauri, machineSpecs } from "../tauri";
  import { displayName, humanBytes, type MachineSpecs } from "../types";
  import DriveUsageMeter from "./DriveUsageMeter.svelte";

  let { children, version }: { children?: Snippet; version?: string } = $props();
  let specs = $state<MachineSpecs | null>(null);
  let readingSpecs = $state(false);
  const desktop = isTauri();
  const local = $derived(app.localNode);
  const deviceId = $derived(local?.id);
  const disks = $derived([...(specs?.disks ?? [])].sort((a, b) => Number(a.removable) - Number(b.removable)));
  const os = $derived(specs?.os || local?.summary?.os);
  const installed = $derived(version || local?.version);

  $effect(() => {
    // Re-read after the desktop finishes attaching to its node on a cold start.
    const ready = app.backendConnected;
    if (!desktop || (!ready && !deviceId) || (deviceId && app.isRefreshing(deviceId))) return;
    let current = true;
    readingSpecs = true;
    void machineSpecs().then((value) => {
      if (!current) return;
      specs = value;
      readingSpecs = false;
    });
    return () => { current = false; };
  });
</script>

<div class="support-card">
  <h2 class="device-name">{local ? displayName(local) : specs?.hostname || "This device"}</h2>
  <dl class="specs">
    {#if specs?.cpu.brand || local?.summary?.cpu}
      <dt>CPU</dt><dd>{specs?.cpu.brand || local?.summary?.cpu}{specs?.cpu.cores ? ` · ${specs.cpu.cores} cores` : ""}</dd>
    {/if}
    {#if specs?.memory.total_bytes}
      <dt>RAM</dt><dd>{humanBytes(Math.max(0, specs.memory.total_bytes - specs.memory.available_bytes))} used / {humanBytes(specs.memory.total_bytes)}</dd>
    {:else if local?.summary?.ram_bytes}
      <dt>RAM</dt><dd>{humanBytes(local.summary.ram_bytes)}</dd>
    {/if}
    {#each specs?.gpus ?? [] as gpu, index}
      <dt>{specs && specs.gpus.length > 1 ? `GPU ${index + 1}` : "GPU"}</dt>
      <dd>{gpu.name}{gpu.vram_bytes ? ` · ${humanBytes(gpu.vram_bytes)}` : ""}</dd>
    {/each}
    {#if specs?.board}<dt>Board</dt><dd>{specs.board}</dd>{/if}
    {#if specs?.product || local?.summary?.product}<dt>Model</dt><dd>{specs?.product || local?.summary?.product}</dd>{/if}
  </dl>
  {#if disks.length}
    <div class="storage">
      <h3>Storage</h3>
      {#each disks as disk}
        {@const name = disk.mount || disk.name || "Drive"}
        {@const used = Math.max(0, disk.total_bytes - disk.available_bytes)}
        <div class="disk">
          <span class="disk-name" title={disk.name || name}>{name}{disk.removable ? " (removable)" : ""}</span>
          {#if disk.total_bytes > 0}
            <span class="disk-size">{humanBytes(used)} / {humanBytes(disk.total_bytes)}</span>
            <span class="disk-usage">
              <DriveUsageMeter {name} used={Math.min(used, disk.total_bytes)} total={disk.total_bytes} />
            </span>
          {:else}
            <span class="disk-size">Unavailable</span>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
  {#if os || installed}
    <div class="device-footer">
      {#if os}<span>{os}</span>{/if}
      {#if installed}<span>AllMyStuff {installed}</span>{/if}
    </div>
  {/if}
  {#if readingSpecs}<p role="status">Reading device information…</p>{/if}
  {@render children?.()}
</div>

<style>
  .support-card {
    display:grid; gap:.65rem; align-content:start; min-width:0;
    padding: 0.9rem; background: var(--surface); border: 1px solid var(--line);
    border-radius: var(--r-md); border-top-color: var(--accent);
  }
  h2, h3, p, dl, dd { margin: 0; }
  h2 { font-size: calc(0.94 * var(--ui-font-unit, 1rem)); color: var(--ink); }
  p, dd { font-size: calc(0.8 * var(--ui-font-unit, 1rem)); line-height: 1.4; overflow-wrap: anywhere; }
  p { color: var(--ink-soft); }
  .device-name { font-size: calc(1 * var(--ui-font-unit, 1rem)); overflow-wrap: anywhere; }
  .specs { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: baseline; gap: 0.32rem 0.8rem; }
  dt, .storage h3 { font-size: calc(0.7 * var(--ui-font-unit, 1rem)); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-faint); }
  dd { min-width: 0; }
  .storage { display: grid; gap: 0.45rem; padding-top: 0.6rem; border-top: 1px solid var(--line); }
  .disk { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 0.2rem 0.5rem; }
  .disk-name { font-size: calc(0.8 * var(--ui-font-unit, 1rem)); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .disk-size { font-size: calc(0.75 * var(--ui-font-unit, 1rem)); color: var(--ink-soft); font-variant-numeric: tabular-nums; }
  .disk-usage { grid-column: 1 / -1; }
  .device-footer { display: flex; flex-wrap: wrap; gap: 0.2rem 0.65rem; font-size: calc(0.72 * var(--ui-font-unit, 1rem)); color: var(--ink-faint); }
</style>
