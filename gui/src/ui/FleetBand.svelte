<script lang="ts">
  import type { StatusBand } from "../fleet-grid";

  let { band, toggle, top, height }: {
    band: StatusBand; toggle: () => void; top?: number; height?: number;
  } = $props();
</script>

<div class="status-band" class:placed={top !== undefined}
  style:top={top === undefined ? undefined : top + "px"}
  style:height={height === undefined ? undefined : height + "px"}>
  {#if band.collapsible}
    <button class="band-toggle" aria-expanded={!band.collapsed} onclick={toggle}>
      <span aria-hidden="true">{band.collapsed ? "▸" : "▾"}</span> {band.label} · {band.count}
    </button>
  {:else}
    <span>{band.label} · {band.count}</span>
  {/if}
</div>

<style>
  .status-band { display:flex; align-items:center; gap:.6em; color:var(--ink-soft); font-size:.8em; font-weight:600; }
  .status-band.placed { position:absolute; inset-inline:12px; }
  .status-band::after { content:""; height:1px; flex:1; background:var(--line); }
  .band-toggle { pointer-events:auto; padding:0 .5em 0 0; min-height:28px; background:none; border:none; color:inherit; font:inherit; }
  .band-toggle:hover { color:var(--accent-ink); }
</style>
