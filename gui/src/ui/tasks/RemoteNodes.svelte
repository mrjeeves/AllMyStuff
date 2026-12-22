<script lang="ts">
  import type { Snippet } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { importAppearance } from "../../device-appearance.svelte";
  import { groupFleetRows } from "../../fleet-groups";
  import FleetCards from "../FleetCards.svelte";
  import type { Item } from "./catalog";

  let { items, query, palette, card: renderCard, gear }: {
    palette: ReadonlyMap<string, number>;
    items:Item[]; query:string; card:Snippet<[Item, boolean]>; gear:Snippet<[string, string]>;
  } = $props();
  const folded = new SvelteSet<string>();
  const expandedOffline = new SvelteSet<string>();
  // Search opens matches even in a folded fleet. Clearing it restores the map.
  const search = $derived(query.trim().toLowerCase());
  const resultsFolded = $derived(search && new SvelteSet<string>());
  const closed = $derived(resultsFolded || folded);

  const kvmHosts = $derived(new Set(items.flatMap(({node}) =>
    node?.kvm?.attachedTo ? [canonicalNodeId(node.kvm.attachedTo)] : [])));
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
  isOwner={row => row.owner} {gear}>
  {#snippet card(row)}{@render renderCard(row.item, true)}{/snippet}
</FleetCards>
