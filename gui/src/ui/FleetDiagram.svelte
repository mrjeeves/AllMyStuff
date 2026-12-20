<script lang="ts">
  import type { ConnectionMode } from "../fleet-hubs";
  let { mode }: { mode: ConnectionMode } = $props();
  const points = [[50,8],[86,27],[86,65],[50,84],[14,65],[14,27]];
  const core = [[50,28],[68,57],[32,57]];
</script>

<svg viewBox="0 0 100 92" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true">
  {#each points as [x,y], i}
    {#if mode === "hubs"}
      {@const pair = Math.floor(i/2)}
      {#each [core[pair],core[(pair+1)%3]] as [a,b]}
        <line x1={x} y1={y} x2={a} y2={b} opacity=".52"/>
      {/each}
    {:else if mode === "ring"}
      {@const other = points[(i+1)%points.length]}
      <line x1={x} y1={y} x2={other[0]} y2={other[1]} />
    {:else}
      {#each points.slice(i+1) as [a,b]}
        <line x1={x} y1={y} x2={a} y2={b} opacity=".65" />
      {/each}
    {/if}
  {/each}
  {#if mode === "hubs"}
    <polygon points="50,28 68,57 32,57" fill="currentColor" fill-opacity=".14" stroke-width="3"/>
    {#each core as [x,y]}<circle cx={x} cy={y} r="6" fill="currentColor" />{/each}
  {:else if mode === "ring"}
    <path d="M14 27L86 65" stroke-dasharray="4 4" opacity=".75"/>
  {/if}
  {#each points as [x,y]}
    <circle cx={x} cy={y} r="5.5" stroke-width="2.6" fill="var(--surface)" />
  {/each}
</svg>

<style>
  svg { display:block; width:100%; height:100%; color:var(--tone); }
</style>
