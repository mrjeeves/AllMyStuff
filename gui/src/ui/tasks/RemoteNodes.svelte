<script lang="ts">
  import type { Snippet } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { importAppearance } from "../../device-appearance.svelte";
  import { fleetGroupForDevice, graphFleetDevices, groupFleetRows } from "../../fleet-groups";
  import { deviceBands } from "../../fleet-grid";
  import FleetSection from "../FleetSection.svelte";
  import FleetBand from "../FleetBand.svelte";
  import Icon from "./Icon.svelte";
  import type { Item } from "./catalog";

  let { items, query, card }: { items:Item[]; query:string; card:Snippet<[Item, boolean]> } = $props();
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
  const fleets = $derived.by(() => {
    const rows = items.map(item => ({id:item.key, item, owner:item.node && app.standingOf(item.node).role === "owner"}));
    return groupFleetRows(rows, row => row.item.group ?? {key:"unknown",label:"Unknown fleet"}).map(group => {
      const bands = deviceBands(group.rows, {
        online: row => !!row.item.live,
        attachedTo: row => row.item.parent,
        hasKvm: row => !!row.item.node && kvmHosts.has(canonicalNodeId(row.item.node.id)),
        expanded: expandedOffline.has(group.key), searching: !!search,
      });
      // Preserve the graph's owner-first ordering and host/KVM pairs, but
      // let the next card use the free space alongside a console owner.
      for (const band of bands) band.hosts.sort(([a], [b]) => Number(!!b.owner) - Number(!!a.owner));
      const columns = Math.max(1, ...bands.map(band => band.collapsed ? 0 : band.count));
      return {key:group.key, label:group.label, count:group.rows.length,
        online:group.rows.filter(row => row.item.live).length, bands, columns};
    });
  });
</script>

<div class="fleets">
  {#each fleets as fleet, i (fleet.key)}
    {@const expanded = !closed.has(fleet.key)}
    <div class="fleet" class:small={fleet.columns <= 4} style:--columns={expanded ? fleet.columns : 1}>
      <FleetSection {fleet} index={palette.get(fleet.key) ?? i} {expanded}
        toggle={() => expanded ? closed.add(fleet.key) : closed.delete(fleet.key)}>
        {#snippet gear()}
          {#if fleet.key === "mine"}
            <button class="fleet-gear" data-tip="Fleet settings" aria-label="Fleet settings"
              onclick={() => app.openSettings("fleet")}><Icon name="settings" size={15}/></button>
          {/if}
        {/snippet}
        {#if expanded}
          {#each fleet.bands as band (band.label)}
            <div class="band">
              <FleetBand {band} toggle={() => band.collapsed ? expandedOffline.add(fleet.key) : expandedOffline.delete(fleet.key)} />
              {#if !band.collapsed}
                <div class="cards">
                  {#each band.hosts.flat() as row (row.id)}
                    {@render card(row.item, true)}
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      </FleetSection>
    </div>
  {/each}
</div>

<style>
  .fleets {
    --card:15.5em; --gap:.65em; --inset:.72em;
    display:flex; flex-wrap:wrap; gap:.85em; align-items:flex-start; container-type:inline-size;
    background:radial-gradient(#89719b36 1px,transparent 1px) center / 17px 17px;
  }
  /* Let two small fleets use the same line without forcing a one-device
     fleet to occupy half a wide screen. The cards wrap inside large fleets. */
  .fleet {
    flex:var(--columns) 1 calc(var(--columns) * (var(--card) + var(--gap)) + 1em);
    min-width:0; max-width:min(100%,calc(var(--columns) * 24em + 1em));
  }
  /* At three cards across, a 2×2 fleet leaves room for a neighbor. */
  @container (max-width:66em) {
    .fleet.small { flex-basis:calc(min(2,var(--columns)) * (var(--card) + var(--gap)) + 1em); }
  }
  .band { padding:0 var(--inset) var(--inset); }
  .cards { display:grid; align-items:start; gap:var(--gap); margin-top:.45em;
    grid-template-columns:repeat(auto-fill,minmax(min(100%,var(--card)),1fr)); }
  .fleet-gear {
    position:relative; flex:none; display:grid; place-items:center; width:1.85em; height:1.85em;
    border:1px solid color-mix(in srgb,currentColor 25%,transparent); border-radius:7px;
    background:color-mix(in srgb,currentColor 7%,transparent); color:inherit; padding:0; cursor:pointer;
    font:inherit;
  }
  .fleet-gear:hover, .fleet-gear:focus-visible { background:var(--accent-soft); color:var(--accent); border-color:currentColor; }
  @media (pointer:coarse) { .fleet-gear { width:2.35em; height:2.35em; } }
</style>
