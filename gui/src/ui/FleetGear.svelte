<script lang="ts">
  import { app } from "../store.svelte";
  import type { FleetControl } from "../fleet-controls";
  import { cicon } from "./DeviceMenus.svelte";

  let { group, name, external }: { group: string; name: string; external?: FleetControl } = $props();
  const label = $derived(external ? "Manage " + name + " · " + external.fleet.slice(0, 8) : "Fleet settings");
</script>

{#if group === "mine" || external}
  <button class="fleet-gear" data-tip={label} aria-label={label}
    onclick={() => external ? external.open() : app.openSettings("fleet")}>
    {@render cicon("gear")}
  </button>
{/if}

<style>
  .fleet-gear {
    position:relative; flex:none; display:grid; place-items:center; width:1.85em; height:1.85em;
    border:1px solid color-mix(in srgb,currentColor 25%,transparent); border-radius:7px;
    background:color-mix(in srgb,currentColor 7%,transparent); color:inherit; padding:0; cursor:pointer;
    font:inherit;
  }
  .fleet-gear :global(svg) { width:1.1em; height:1.1em; }
  .fleet-gear:hover, .fleet-gear:focus-visible { background:var(--accent-soft); color:var(--accent); border-color:currentColor; }
  :global(.list-view) .fleet-gear { width:30px; height:30px; }
  @media (pointer:coarse) { .fleet-gear { width:2.35em; height:2.35em; } }
</style>
