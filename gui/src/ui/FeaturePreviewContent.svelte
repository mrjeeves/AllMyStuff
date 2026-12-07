<script lang="ts">
  import type { PreviewRow } from "../workspace-feature-previews";
  import DriveUsageMeter from "./DriveUsageMeter.svelte";

  let { rows, emptyLabel, id, drives = false }: {
    rows: readonly PreviewRow[];
    emptyLabel?: string;
    id?: string;
    drives?: boolean;
  } = $props();
</script>

<span class="preview-content" class:preview-empty={!rows.length} {id}>
  {#each rows as row (row.id)}
    <span class="preview-row" class:drive-row={drives} data-tone={row.tone}
      title={[row.name, row.status, row.detail].filter(Boolean).join(" · ")}>
      <span class="row-name">{row.name}</span>
      {#if row.usage}
        <DriveUsageMeter name={row.name} used={row.usage.used} total={row.usage.total} />
        <span class="row-status numeric drive-capacity">{row.status}</span>
        <span class="row-status numeric drive-percentage">{Math.round(row.usage.used / row.usage.total * 100)}%</span>
      {:else}
        <span class="row-status" class:numeric={/^[\d:]/.test(row.status)}>{row.status}</span>
      {/if}
    </span>
  {:else}
    {emptyLabel}
  {/each}
</span>

<style>
  .preview-content { display: flex; flex-direction: column; justify-content: center; gap: 2px; height: 100%; padding: 6px 0.55rem; }
  .preview-empty { align-items: center; color: var(--ink-soft); font-size: calc(0.8 * var(--ui-font-unit, 1rem)); font-weight: 600; text-align: center; }
  .preview-row {
    display: flex; align-items: center; flex: 0 0 18px; justify-content: space-between; gap: 0.4rem;
    min-width: 0; padding: 0 0.38rem; border-radius: 4px; background: color-mix(in oklab, var(--surface-2) 70%, transparent);
  }
  .row-name, .row-status { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .row-name { min-width: 0; font-size: calc(0.75 * var(--ui-font-unit, 1rem)); font-weight: 620; }
  .row-status { flex: none; max-width: 52%; color: var(--ink-soft); font-size: calc(0.67 * var(--ui-font-unit, 1rem)); }
  .row-status.numeric { font-family: var(--mono); font-variant-numeric: tabular-nums; }
  .drive-row { display: grid; grid-template-columns: minmax(1.55rem, 0.75fr) minmax(0, 1fr) auto; }
  .drive-row .row-status { grid-column: 3; grid-row: 1; max-width: none; }
  .drive-percentage { display: none; }
  @container tile-preview (width < 180px) {
    .drive-capacity { display: none; }
    .drive-percentage { display: block; }
  }
  .preview-row:only-child { flex-basis: 28px; padding-inline: 0.48rem; }
  .preview-row:only-child .row-name { font-size: calc(0.84 * var(--ui-font-unit, 1rem)); }
  .preview-row:only-child .row-status { font-size: calc(0.72 * var(--ui-font-unit, 1rem)); }
  .preview-row[data-tone="ready"] .row-status { color: var(--ok); }
  .preview-row[data-tone="attention"] .row-status { color: var(--warn); }
  @container tile-preview (height < 110px) { .preview-row:nth-child(n+5) { display: none; } }
  @container tile-preview (height < 90px) { .preview-row:nth-child(n+4) { display: none; } }
  @container tile-preview (height < 70px) { .preview-row:nth-child(n+3) { display: none; } }
</style>
