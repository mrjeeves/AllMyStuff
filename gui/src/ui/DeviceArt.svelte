<script lang="ts">
  import type { Appearance } from "../device-map";
  let { art }: { art: Appearance } = $props();
  const id = $props.id();
  const kind = $derived(art.icon);
  const color = $derived(art.color ?? (
    ["laptop","book","pro","tent","fold","tablet"].includes(kind) ? "#aa78f0" :
    ["kvm","kvmlcd","go","cube","switcher"].includes(kind) ? "#ffa935" :
    ["pi","nas","server","cluster","rack"].includes(kind) ? "#40dfb1" : "#32bce8"));
  const trim = $derived(art.trim ?? "#a6adc8");
</script>

<svg viewBox="0 0 80 68" aria-hidden="true" stroke={trim} stroke-width="2.3" fill="#24253c" stroke-linejoin="round" stroke-linecap="round">
  <defs>
    <linearGradient id={id} x2="0%" y2="100%">
      <stop stop-color={color} stop-opacity="0.64"/><stop offset="1" stop-color={color}/>
    </linearGradient>
  </defs>
  {#snippet screen(x:number,y:number,w:number,h:number)}
    <rect {x} {y} width={w} height={h} rx="5"/>
    <svg x={x+4} y={y+4} width={w-8} height={h-8} viewBox="0 0 60 36" preserveAspectRatio="none" stroke="none">
      <rect width="60" height="36" rx="2" fill="url(#{id})"/>
      <ellipse cx="40" cy="14" rx={h>w ? 12 : 7} ry={h>w ? 4 : 7} fill="#fff1dc"/>
      <path d="M0 25 15 9 32 24 48 11 60 21V36H0Z" fill="#151330" opacity=".55"/>
      <path d="M0 20 20 30 37 24 48 28 60 21V36H0Z" fill="#161431"/>
      <path d="M27 31h12m-5 3h9" stroke={color} stroke-width="1.3"/>
    </svg>
  {/snippet}
  {#snippet unit(x:number,y:number,w:number,h:number)}
    <rect {x} {y} width={w} height={h} rx="3"/>
    <path d="M{x+5} {y+h/2}h{w-21}" opacity=".7"/>
    <circle cx={x+w-8} cy={y+h/2} r="2.7" fill={color} stroke="none"/>
  {/snippet}
  {#snippet stand(x:number,y:number)}
    <path d="M{x-4} {y}v9h8v-9M{x-13} {y+10}h26" stroke-width="3"/>
  {/snippet}
  {#if kind === "desktop" || kind === "wide" || kind === "imac"}
    {@render stand(40,51)}
    {#if kind === "imac"}<rect x="8" y="10" width="64" height="44" rx="5" fill={trim}/>{/if}
    {#if kind === "wide"}{@render screen(2,14,76,35)}
    {:else}{@render screen(8,6,64,kind === "imac" ? 40 : 45)}{/if}
  {:else if kind === "dual"}
    {@render stand(25,42)}{@render stand(55,52)}
    {@render screen(2,9,46,33)}{@render screen(32,21,46,32)}
  {:else if kind === "tower"}
    <rect x="20" y="4" width="40" height="60" rx="4"/>
    <path d="M26 12h28"/><circle cx="40" cy="28" r="9" stroke={color}/><circle cx="40" cy="49" r="9" stroke={color}/>
  {:else if ["laptop","pro","gaming","book","tent"].includes(kind)}
    {#if kind === "tent"}<path d="M23 11 3 56H68L56 11Z" fill={color}/>{@render screen(21,9,54,48)}
    {:else}
      {@const inset = kind === "book" ? 15 : kind === "pro" ? 5 : 9}
      {@render screen(inset,8,80-2*inset,43)}
      <path d="M{inset} 51H{80-inset}L78 58 73 61H7L2 58Z" fill={kind === "gaming" ? color : trim}/>
      <path d="M30 55h20" stroke="#34334a" stroke-width="3"/>
      {#if kind === "gaming"}<path d="M12 58h10m36 0h10" stroke="#111125"/>{/if}
      {#if kind === "pro"}<path d="M33 11h14" stroke-width="4" stroke="#24253c"/>{/if}
    {/if}
  {:else if kind === "server" || kind === "rack"}
    {#each [0,1,2] as i}
      {#if kind === "server"}{@render unit(17,4+i*20,46,18)}
      {:else}{@render unit(4,11+i*16,72,14)}{/if}
    {/each}
  {:else if kind === "cluster"}
    {#each [4,29,54] as x}
      <rect {x} y={x===29?5:14} width="22" height="46" rx="4"/>
      <path d="M{x+6} 23h10m-10 6h10"/><circle cx={x+11} cy="49" r="4" fill={color} stroke="none"/>
    {/each}
  {:else if kind === "cloud"}
    <path d="M18 46a14 14 0 0 1-1-28 22 22 0 0 1 42 4 12 12 0 0 1 2 24Z" fill={color}/>
    {@render unit(15,40,50,18)}
  {:else if kind === "nas"}
    <rect x="7" y="11" width="66" height="46" rx="5"/>
    {#each [13,27,41,55] as x}
      <rect {x} y="17" width="11" height="34" rx="2" fill="#111020"/>
      <path d="M{x+3} 44h5" stroke={color} stroke-width="4"/>
    {/each}
  {:else if ["phone","android","fold","flip","tablet"].includes(kind)}
    {@const w = kind === "fold" ? 60 : kind === "tablet" ? 46 : 34}
    {#if kind === "android"}
      {@render screen(20,5,40,58)}
      <path d="M18 19v10m44-10v6" stroke-width="3"/>
    {:else}{@render screen(40-w/2,3,w,62)}{/if}
    {#if kind === "flip"}<path d="M23 34h34" stroke-width="4"/>
    {:else if kind === "fold"}<path d="M40 5v58"/>
    {:else if kind === "android"}<circle cx="40" cy="11" r="2" stroke="none" fill="#151528"/>
    {:else if kind === "phone"}<path d="M35 9h10" stroke-width="4" stroke="#161629"/>{/if}
    <path d="M33 59h14"/>
  {:else if kind === "browser"}
    {@render screen(5,8,70,52)}
    <path d="M8 16h64" stroke="#24253c" stroke-width="10"/>
    <path d="M13 15h.1m6 0h.1m6 0h.1" stroke={color} stroke-width="4"/>
  {:else if kind === "camera"}
    <path d="M5 21h17l6-9h24l6 9h17v36H5Z"/>
    <circle cx="40" cy="37" r="15" stroke={color} stroke-width="4"/><circle cx="40" cy="37" r="8" fill={color}/>
    <path d="M62 28h6"/>
  {:else if kind === "tv"}
    <path d="M19 51 12 61m49-10 7 10"/>{@render screen(3,8,74,46)}
  {:else if kind === "pi"}
    <rect x="11" y="6" width="56" height="56" rx="6" fill={color}/>
    <path d="M17 15h31" stroke="#17162c" stroke-dasharray="2 5" stroke-width="6"/>
    <rect x="22" y="24" width="22" height="22" rx="3"/><path d="M53 16h18v13H53zM53 36h18v16H53zM19 55h17v9H19z"/>
  {:else if kind === "router" || kind === "switcher"}
    {#if kind === "router"}<path d="M12 36 6 10m62 26 6-26M40 36V7"/>{/if}
    <rect x="5" y={kind==="router"?33:21} width="70" height="24" rx="4"/>
    {#each [13,28,43,58] as x}
      <rect {x} y={kind==="router"?40:28} width="9" height="9" stroke={color}/>
    {/each}
  {:else}
    {#if kind === "go"}
      <path d="M6 26h16v16H6zM58 34h9q9 0 9-9V14"/>
      <rect x="20" y="16" width="39" height="36" rx="7"/><path d="M30 26h19v16H30z" stroke={color}/>
    {:else if kind === "cube"}
      <path d="M9 19 40 4l31 15v31L40 64 9 50Z"/><path d="M9 19 40 34l31-15M40 34v30"/><path d="m17 33 14 7" stroke={color} stroke-width="6"/>
    {:else if kind === "kvmlcd"}
      {@render screen(10,4,60,38)}{@render unit(4,42,72,18)}
    {:else}
      <path d="M5 15h14v11H5zM61 40h14v12H61zM19 20h8q13 0 13 13t14 13h7" fill="none" stroke={color} stroke-width="4"/>
      <rect x="24" y="12" width="32" height="44" rx="6"/>
      <path d="M32 24h16v13H32zM36 43h8m-4-6v6" stroke={color}/>
    {/if}
  {/if}
</svg>
<style>
  svg { display: block; }
  svg[aria-hidden] { width: 100%; height: 100%; }
</style>
