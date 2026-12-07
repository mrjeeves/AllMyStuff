<script lang="ts" generics="T extends { id: string }">
  import type { Snippet } from "svelte";
  import type { FleetGroup } from "../fleet-groups";

  let { groups, heading = "h3", children }: {
    groups: readonly FleetGroup<T>[];
    heading?: "h2" | "h3";
    children: Snippet<[T]>;
  } = $props();
</script>

<div class="fleet-rows">
  {#each groups as group (group.key)}
    <div class="fleet-group" class:mine={group.key === "mine"} class:unknown={group.key === "unknown"} data-fleet={group.key}>
      <svelte:element this={heading} class="fleet-heading">
        <span aria-hidden="true">{group.key === "mine" ? "🔗" : group.key === "unknown" ? "❓" : "🧑"}</span>
        {group.label}
      </svelte:element>
      <ul>
        {#each group.rows as row (row.id)}
          <li>{@render children(row)}</li>
        {/each}
      </ul>
    </div>
  {/each}
</div>

<style>
  .fleet-rows { display: grid; gap: 0.65rem; min-width: 0; }
  .fleet-group { min-width: 0; }
  .fleet-heading {
    display: flex; align-items: center; gap: 0.35rem; margin: 0 0 0.35rem;
    color: var(--c-share-ink); font-size: calc(0.74 * var(--ui-font-unit, 1rem)); line-height: 1.35; overflow-wrap: anywhere;
  }
  .mine .fleet-heading { color: var(--c-fleet-ink); }
  .unknown .fleet-heading { color: var(--ink-soft); }
  ul {
    display: grid; gap: 0.42rem; margin: 0; padding-left: 0.5rem;
    list-style: none; border-left: 1px solid var(--c-share-soft);
  }
  .mine ul { border-color: var(--c-fleet-soft); }
  .unknown ul { border-color: var(--line-strong); }
  li { position: relative; min-width: 0; }
  li::before { content: ""; position: absolute; width: 0.5rem; height: 1px; right: 100%; top: 1rem; background: var(--line); }
</style>
