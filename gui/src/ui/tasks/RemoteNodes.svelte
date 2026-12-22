<script lang="ts">
  import type { Snippet } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { importAppearance } from "../../device-appearance.svelte";
  import { fleetGroupForDevice, graphFleetDevices, groupFleetRows } from "../../fleet-groups";
  import FleetCards from "../FleetCards.svelte";
  import Icon from "./Icon.svelte";
  import type { Item } from "./catalog";

  let { items, query, card: renderCard }: { items:Item[]; query:string; card:Snippet<[Item, boolean]> } = $props();
  const folded = new SvelteSet<string>();
  const expandedOffline = new SvelteSet<string>();
  // Search opens matches even in a folded fleet. Clearing it restores the map.
  const search = $derived(query.trim().toLowerCase());
  const resultsFolded = $derived(search && new SvelteSet<string>());
  const closed = $derived(resultsFolded || folded);

  // The graph's palette is indexed by its entire roster. Filtering out a
  // fleet that has no remote desktops must not shift another fleet's color.
  const devices = $derived(graphFleetDevices());
  const palette = $derived(new Map(groupFleetRows(devices, n => fleetGroupForDevice(n, devices))
    .map((group, i) => [group.key, i])));
  const kvmHosts = $derived(new Set(app.hardwareKvms.flatMap(n =>
    n.kvm?.attachedTo ? [canonicalNodeId(n.kvm.attachedTo)] : [])));
  $effect(() => {
    if (app.deviceStyles) for (const item of items) if (item.node) importAppearance(item.node);
  });
  const groups = $derived(groupFleetRows(items.map(item => ({ id: item.key, item,
    owner: !!item.node && app.standingOf(item.node).role === "owner" })),
    row => row.item.group ?? { key: "unknown", label: "Unknown fleet" }));
</script>

<FleetCards {groups} {palette} {closed} {expandedOffline} searching={!!search}
  online={row => !!row.item.live} attachedTo={row => row.item.parent}
  hasKvm={row => !!row.item.node && kvmHosts.has(canonicalNodeId(row.item.node.id))}
  isOwner={row => row.owner}>
  {#snippet gear(key)}
    {#if key === "mine"}
      <button class="fleet-gear" data-tip="Fleet settings" aria-label="Fleet settings"
        onclick={() => app.openSettings("fleet")}><Icon name="settings" size={15}/></button>
    {/if}
  {/snippet}
  {#snippet card(row)}{@render renderCard(row.item, true)}{/snippet}
</FleetCards>

<style>
  .fleet-gear {
    position:relative; flex:none; display:grid; place-items:center; width:1.85em; height:1.85em;
    border:1px solid color-mix(in srgb,currentColor 25%,transparent); border-radius:7px;
    background:color-mix(in srgb,currentColor 7%,transparent); color:inherit; padding:0; cursor:pointer;
    font:inherit;
  }
  .fleet-gear:hover, .fleet-gear:focus-visible { background:var(--accent-soft); color:var(--accent); border-color:currentColor; }
  @media (pointer:coarse) { .fleet-gear { width:2.35em; height:2.35em; } }
</style>
