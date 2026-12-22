<script lang="ts" generics="T extends { id: string }">
  import type { Snippet } from "svelte";
  import type { FleetGroup } from "../fleet-order";
  import { deviceBands } from "../fleet-grid";
  import FleetSection from "./FleetSection.svelte";
  import FleetBand from "./FleetBand.svelte";

  let { groups, palette, closed, expandedOffline, searching, online, attachedTo, hasKvm,
    isOwner, card, gear: renderGear }: {
    groups: FleetGroup<T>[];
    palette: ReadonlyMap<string, number>;
    closed: Set<string>;
    expandedOffline: Set<string>;
    searching: boolean;
    online: (n: T) => boolean;
    attachedTo: (n: T) => string | undefined;
    hasKvm: (n: T) => boolean;
    isOwner: (n: T) => boolean;
    card: Snippet<[T]>;
    gear: Snippet<[string, string]>;
  } = $props();

  const fleets = $derived(groups.map(({ key, label, rows }) => {
    const bands = deviceBands(rows, {
      online, attachedTo, hasKvm, expanded: expandedOffline.has(key),
      searching: searching || key === "claimable",
    });
    // Keep owners first and host/KVM pairs adjacent without reserving an entire row.
    for (const band of bands) band.hosts.sort(([a], [b]) => Number(isOwner(b)) - Number(isOwner(a)));
    const columns = Math.max(1, ...bands.map(band => band.collapsed ? 0 : band.count));
    return { key, label, count: rows.length, online: rows.filter(online).length, bands, columns };
  }));
</script>

<div class="fleets">
  {#each fleets as fleet, i (fleet.key)}
    {@const expanded = !closed.has(fleet.key)}
    <div class="fleet" class:small={fleet.columns <= 4} style:--columns={expanded ? fleet.columns : 1}>
      <FleetSection {fleet} index={palette.get(fleet.key) ?? i} {expanded}
        toggle={() => expanded ? closed.add(fleet.key) : closed.delete(fleet.key)}>
        {#snippet gear()}{@render renderGear(fleet.key, fleet.label)}{/snippet}
        {#if expanded}
          {#each fleet.bands as band (band.label)}
            <div class="band">
              {#if fleet.key !== "claimable"}
                <FleetBand {band} toggle={() => band.collapsed ? expandedOffline.add(fleet.key) : expandedOffline.delete(fleet.key)} />
              {/if}
              {#if !band.collapsed}
                <div class="cards">
                  {#each band.hosts.flat() as row (row.id)}
                    {@render card(row)}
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
</style>
