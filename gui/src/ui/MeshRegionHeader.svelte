<script lang="ts">
  import type { MeshFilter, MeshRegion } from "../device-mesh-filter";

  let { filter, part, count, focus, highlight }: {
    filter: MeshFilter; part: MeshRegion; count: number;
    focus: (region: MeshRegion) => void; highlight: (key: string) => void;
  } = $props();

  const names = $derived(part.meshes.map(m => m.label).join(" + "));
  const only = $derived(part.meshes.length === 1 && filter.selected.length > 1);
  const label = $derived(names + (only ? " only" : ""));
  const single = $derived(filter.regions.size === 1 && !filter.region);
</script>

<div class="section-header">
  <button class="heading" aria-label={label + " · " + count} aria-pressed={filter.region?.key === part.key}
    disabled={single} data-tip={single ? label : filter.region ? "Show all matches" : "Show just " + label}
    onpointerenter={e => { if (e.pointerType !== "touch") highlight(part.key); }}
    onpointerleave={() => highlight("")} onfocus={() => highlight(part.key)} onblur={() => highlight("")}
    onclick={() => focus(part)}>
    <span class="markers">
      {#each part.meshes as m (m.key)}<i style:background={m.color}></i>{/each}
    </span>
    <span class="label" style:color={part.meshes.length === 1 ? part.meshes[0].color : undefined}>{label}</span>
    <b>{count}</b>
  </button>
</div>

<style>
  .section-header { display:flex; align-items:center; justify-content:center; height:100%; min-width:0; pointer-events:auto; }
  .heading {
    min-width:0; display:flex; align-items:center; gap:.46em; color:var(--ink); border:0;
    font:inherit; font-size:.85em; font-weight:700; padding:.45em .55em; border-radius:.8em; background:transparent;
  }
  .heading:enabled { cursor:pointer; }
  .heading:enabled:hover,.heading:focus-visible { background:#ffffff10; }
  .heading:disabled { opacity:1; }
  .markers { display:flex; flex-shrink:0; padding-left:.15em; max-width:28%; overflow:hidden; }
  i { width:.85em; height:.85em; border-radius:100%; margin-left:-.15em; border:1px solid var(--surface); flex:none; }
  .label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  b { font-size:.89em; color:var(--ink-soft); background:#08071360; border-radius:2em; padding:.1em .52em; font-variant-numeric:tabular-nums; }
</style>
