<script lang="ts">
  import { compareFleetDevices, fleetGroupForDevice, groupFleetRows } from "../fleet-groups";
  import { app } from "../store.svelte";
  import { displayName, type MeshNode } from "../types";
  import KvmControls, { type KvmExpansion } from "./KvmControls.svelte";
  import FleetRows from "./FleetRows.svelte";

  let expanded = $state<KvmExpansion>(null);
  const fleets = $derived(groupFleetRows([...app.hardwareKvms].sort(compareFleetDevices), (node) => fleetGroupForDevice(node)));
</script>

{#snippet kvmRow(node: MeshNode)}
  {@const access = app.consoleAccess(node)}
  {@const attached = app.kvmTargetNode(node)}
  {@const name = displayName(node)}
  {@const hostPower = node.online ? app.kvmPowerState(node.id) : null}
  <article class="kvm">
    <div class="overview">
      <span class="icon" aria-hidden="true">▣</span>
      <div class="copy">
        <h4>{name}</h4>
        <p>{attached ? "Attached to " + displayName(attached) : node.kvm?.attachedTo ? "Attached device unavailable" : "No computer attached"}</p>
      </div>
      <div class="state">
        <span class:on={node.online}>{node.online ? "Online" : "Offline"}</span>
        {#if hostPower !== null}<small>Host {hostPower ? "on" : "off"}</small>{/if}
      </div>
    </div>
    <KvmControls {node} bind:expanded>
      {#if access.remote}
        <button class="btn small primary" disabled={!node.online} onclick={() => app.openConsoleKind(node.id, "remote")}>Remote control</button>
      {/if}
      {#if access.sites}
        <button class="btn small" disabled={!node.online} onclick={() => app.openKVM(node.id)}>Open KVM</button>
      {/if}
    </KvmControls>
  </article>
{/snippet}

<section class="kvm-list" aria-labelledby="hardware-kvm">
  <h2 id="hardware-kvm">Hardware KVM</h2>
  {#if fleets.length}
    <FleetRows groups={fleets} heading="h3" children={kvmRow} />
  {:else}
    <p class="empty">Claim a compatible KVM to see its controls here.</p>
  {/if}
</section>

<style>
  .kvm-list { display: grid; gap: 0.65rem; margin-top: 0.9rem; }
  .kvm { min-width: 0; border: 1px solid var(--line); border-top-color: var(--accent); border-radius: var(--r-md); background: var(--surface); padding: 0.75rem; }
  .overview { display: flex; align-items: center; gap: 0.4rem 0.55rem; margin-bottom: 0.55rem; }
  .icon { flex: none; display: grid; place-items: center; width: 2rem; height: 2rem; color: var(--accent-ink); background: var(--accent-soft); border-radius: var(--r-sm); }
  .copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  h2, h4 { margin: 0; font-size: calc(0.9 * var(--ui-font-unit, 1rem)); }
  p { margin: 0.16rem 0 0; color: var(--ink-soft); font-size: calc(0.77 * var(--ui-font-unit, 1rem)); }
  .state { display: grid; gap: 0.1rem; color: var(--ink-soft); font-size: calc(0.74 * var(--ui-font-unit, 1rem)); text-align: right; }
  .state .on { color: var(--ok); }
  .empty { padding: 0.75rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-md); }
</style>
