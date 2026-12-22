<script lang="ts">
  import type { Snippet } from "svelte";
  import { fleetColor } from "../fleet-grid";

  let { fleet, index, expanded, toggle, gear, children, placement, sharing, dragover, headerHeight }: {
    fleet: {key:string; label:string; online:number; count:number};
    index: number; expanded: boolean; toggle: () => void;
    gear?: Snippet; children: Snippet;
    placement?: {x:number; y:number; w:number; h:number};
    sharing?: boolean; dragover?: boolean; headerHeight?: number;
  } = $props();
</script>

<div class="section" class:mine={fleet.key === "mine"} class:unknown={fleet.key === "unknown"}
  class:placed={!!placement} class:sharing class:dragover
  data-section-key={fleet.key} data-section-label={fleet.label}
  style:--group={fleetColor(fleet.key, index)}
  style={placement ? `left:${placement.x}px;top:${placement.y}px;width:${placement.w}px;height:${placement.h}px` : null}>
  <div class="section-header" style:height={headerHeight === undefined ? "2.4rem" : headerHeight + "px"}>
    <button class="section-head" aria-expanded={expanded} onclick={toggle}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="m2 4 4 4 4-4" stroke="currentColor" stroke-width="1.5" fill="none"/>
      </svg>
      <span class="section-name" title={fleet.label}>{fleet.label}</span>
    </button>
    {@render gear?.()}
    <span class="section-count">{fleet.online} / {fleet.count} online</span>
  </div>
  {@render children()}
</div>

<style>
  .section {
    border:1px solid color-mix(in srgb,var(--group) 36%,var(--line));
    background:linear-gradient(150deg,color-mix(in srgb,var(--group) 6%,transparent),transparent 78%),#11101d99;
    border-radius:16px;
  }
  .placed { position:absolute; }
  .section.unknown { border-style:dashed; }
  .section.sharing { pointer-events:auto; }
  .section.dragover {
    border-color:var(--accent); box-shadow:0 0 0 2px var(--accent-soft); background-color:var(--accent-soft);
  }
  .section-header {
    position:relative; display:flex; align-items:center; gap:5px; padding:0 11px; color:var(--group);
    font-size:calc(.88 * var(--ui-font-unit)); pointer-events:auto;
  }
  .section-head {
    display:flex; min-width:0; align-items:center; gap:7px; padding:0;
    border:none; background:transparent; color:inherit; font:inherit; cursor:pointer; text-align:left;
  }
  .section-head::after { content:""; position:absolute; inset:0; border-radius:14px; }
  .section-head svg { flex:none; }
  .section-head[aria-expanded=false] svg { transform:rotate(-90deg); }
  .section-head:hover .section-name { text-decoration:underline; }
  .section-name { font-weight:700; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .section-count { margin-left:auto; color:var(--ink-soft); font-size:.86em; white-space:nowrap; }
</style>
