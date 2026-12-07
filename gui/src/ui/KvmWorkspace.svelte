<script lang="ts">
  import { compareFleetDevices, fleetGroupForDevice, groupFleetRows } from "../fleet-groups";
  import { kvmPowerActions } from "../kvm-power-actions";
  import { app } from "../store.svelte";
  import { displayName, type MeshNode } from "../types";
  import KvmMediaPanel from "./KvmMediaPanel.svelte";
  import KvmPowerTooltip from "./KvmPowerTooltip.svelte";
  import FleetRows from "./FleetRows.svelte";

  type Panel = "power" | "media" | "attachment";
  let expanded = $state<{ node: string; panel: Panel } | null>(null);
  let target = $state("");
  let confirmDetach = $state(false);
  const fleets = $derived(groupFleetRows([...app.hardwareKvms].sort(compareFleetDevices), (node) => fleetGroupForDevice(node)));

  function toggle(node: string, panel: Panel, attached?: string) {
    const closing = expanded?.node === node && expanded.panel === panel;
    expanded = closing ? null : { node, panel };
    confirmDetach = false;
    if (!closing && panel === "attachment") target = attached ?? app.kvmDefaultTarget(node) ?? "";
  }

  function showDeviceSettings(node: string) {
    app.setUiMode("advanced");
    app.focusNode(node);
  }
</script>

{#snippet kvmRow(node: MeshNode)}
  {@const access = app.consoleAccess(node)}
  {@const owned = app.kvmAllowed(node)}
  {@const attached = app.kvmTargetNode(node)}
  {@const section = expanded?.node === node.id ? expanded.panel : null}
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
    <div class="actions">
      {#if access.remote}
        <button class="btn small primary" disabled={!node.online} onclick={() => app.openConsoleKind(node.id, "remote")}>Remote control</button>
      {/if}
      {#if access.sites}
        <button class="btn small" disabled={!node.online} onclick={() => app.openKVM(node.id)}>Open KVM</button>
      {/if}
      <KvmPowerTooltip nodeId={node.id} suppressed={section === "power"}>
        {#snippet children(description)}
          <button class="btn small" class:power-on={app.kvmPowerIndicatorOn(node.id)}
            aria-expanded={section === "power"} aria-describedby={description}
            disabled={!node.online} onclick={() => toggle(node.id, "power")}>Power</button>
        {/snippet}
      </KvmPowerTooltip>
      {#if owned}
        <button class="btn small" aria-expanded={section === "media"} disabled={!node.online} onclick={() => toggle(node.id, "media")}>Install media</button>
        <button class="btn small" disabled={!node.online} onclick={() => app.openKvmWifi(node.id)}>Wi-Fi</button>
        <button class="btn small" disabled={!node.online || app.isKvmUpdating(node.id)} title="Update the KVM or reboot it if already current"
          onclick={() => app.updateKvm(node.id)}>{app.isKvmUpdating(node.id) ? "Updating…" : "Update"}</button>
        <button class="btn small" aria-expanded={section === "attachment"} disabled={!node.online}
          onclick={() => toggle(node.id, "attachment", attached?.id)}>Attach</button>
      {/if}
      <button class="btn small" disabled={app.isRefreshing(node.id)} onclick={() => app.refreshNode(node.id)}>Refresh</button>
      <button class="btn small" onclick={() => showDeviceSettings(node.id)}>Device details</button>
    </div>

    {#if node.online && section === "power"}
      <div class="details controls" aria-label="Power controls for {name}">
        {#each kvmPowerActions(node.kvm?.powerControl) as item (item.action)}
          <button class="btn small" title={item.detail} onclick={() => {
            expanded = null;
            void app.kvmFeature(node.id, item.action);
          }}>{item.label}</button>
        {/each}
      </div>
    {:else if node.online && owned && section === "media"}
      <div class="details"><KvmMediaPanel kvm={node.id} /></div>
    {:else if node.online && owned && section === "attachment"}
      {@const targets = app.kvmAttachTargets(node.id)}
      <div class="details controls">
        {#if targets.length}
          <label>
            Computer
            <select bind:value={target}>
              {#each targets as device (device.id)}
                <option value={device.id}>{displayName(device)}</option>
              {/each}
            </select>
          </label>
          <button class="btn small" disabled={!target || target === attached?.id} onclick={() => {
            void app.attachKVM(node.id, target);
            expanded = null;
          }}>Set attachment</button>
        {:else}
          <p>No devices of yours are available to attach.</p>
        {/if}
        {#if node.kvm?.attachedTo}
          {#if confirmDetach}
            <button class="btn small danger" onclick={() => {
              void app.detachKVM(node.id);
              expanded = null;
              confirmDetach = false;
            }}>Confirm detach</button>
            <button class="btn small" onclick={() => (confirmDetach = false)}>Cancel</button>
          {:else}
            <button class="btn small" onclick={() => (confirmDetach = true)}>Detach</button>
          {/if}
        {/if}
      </div>
    {/if}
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
  .overview, .actions, .controls { display: flex; align-items: center; gap: 0.4rem 0.55rem; }
  .actions, .controls { flex-wrap: wrap; }
  .actions { margin-top: 0.55rem; }
  .icon { flex: none; display: grid; place-items: center; width: 2rem; height: 2rem; color: var(--accent-ink); background: var(--accent-soft); border-radius: var(--r-sm); }
  .copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  h2, h4 { margin: 0; font-size: calc(0.9 * var(--ui-font-unit, 1rem)); }
  p { margin: 0.16rem 0 0; color: var(--ink-soft); font-size: calc(0.77 * var(--ui-font-unit, 1rem)); }
  .state { display: grid; gap: 0.1rem; color: var(--ink-soft); font-size: calc(0.74 * var(--ui-font-unit, 1rem)); text-align: right; }
  .state .on { color: var(--ok); }
  .actions .power-on { color: var(--ok); }
  .details { margin-top: 0.65rem; padding: 0.45rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  label { min-width: 0; display: flex; align-items: center; gap: 0.45rem; color: var(--ink-soft); font-size: calc(0.78 * var(--ui-font-unit, 1rem)); }
  select { min-width: 0; max-width: 100%; background: var(--surface); color: var(--ink); border: 1px solid var(--line-strong); border-radius: var(--r-sm); padding: 0.32rem; }
  .empty { padding: 0.75rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-md); }
</style>
