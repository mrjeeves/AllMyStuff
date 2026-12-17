<script module lang="ts">
  type Panel = "power" | "media" | "attachment";
  export type KvmExpansion = { node: string; panel: Panel } | null;
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { kvmPowerActions } from "../kvm-power-actions";
  import { app } from "../store.svelte";
  import { displayName, type MeshNode } from "../types";
  import KvmMediaPanel from "./KvmMediaPanel.svelte";
  import KvmPowerTooltip from "./KvmPowerTooltip.svelte";

  let { node, inDrawer = false, expanded = $bindable(null), children }: {
    node: MeshNode;
    inDrawer?: boolean;
    expanded?: KvmExpansion;
    children: Snippet;
  } = $props();
  const owned = $derived(app.kvmAllowed(node));
  const mediaAllowed = $derived(owned || app.managedAccess(node.id));
  const attached = $derived(app.kvmTargetNode(node));
  const section = $derived(expanded?.node === node.id ? expanded.panel : null);
  const name = $derived(displayName(node));
  let target = $state("");
  let confirmDetach = $state(false);

  function toggle(node: string, panel: Panel, attached?: string) {
    const closing = expanded?.node === node && expanded.panel === panel;
    expanded = closing ? null : { node, panel };
    confirmDetach = false;
    if (!closing && panel === "attachment") target = attached ?? app.kvmDefaultTarget(node) ?? "";
  }
</script>

<div class="actions">
  {@render children()}
  <KvmPowerTooltip nodeId={node.id} suppressed={section === "power"}>
    {#snippet children(description)}
      <button class="btn small" class:power-on={app.kvmPowerIndicatorOn(node.id)}
        aria-expanded={section === "power"} aria-describedby={description}
        disabled={!node.online} onclick={() => toggle(node.id, "power")}>Power</button>
    {/snippet}
  </KvmPowerTooltip>
  {#if mediaAllowed}
    <button class="btn small" aria-expanded={section === "media"} disabled={!node.online} onclick={() => toggle(node.id, "media")}>Install media</button>
  {/if}
  {#if owned}
    <button class="btn small" disabled={!node.online} onclick={() => app.openKvmWifi(node.id)}>Wi-Fi</button>
    <button class="btn small" disabled={!node.online || app.isKvmUpdating(node.id)} title="Update the KVM or reboot it if already current"
      onclick={() => app.updateKvm(node.id)}>{app.isKvmUpdating(node.id) ? "Updating…" : "Update"}</button>
    <button class="btn small" aria-expanded={section === "attachment"} disabled={!node.online}
      onclick={() => toggle(node.id, "attachment", attached?.id)}>Attach</button>
  {/if}
  <button class="btn small" disabled={app.isRefreshing(node.id)} onclick={() => app.refreshNode(node.id)}>Refresh</button>
  {#if !inDrawer}
    <button class="btn small" onclick={() => app.focusNode(node.id)}>Device details</button>
  {/if}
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
{:else if node.online && mediaAllowed && section === "media"}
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

<style>
  .actions, .controls { display: flex; align-items: center; gap: 0.4rem 0.55rem; flex-wrap: wrap; }
  p { margin: 0.16rem 0 0; color: var(--ink-soft); font-size: calc(0.77 * var(--ui-font-unit, 1rem)); }
  .actions .power-on { color: var(--ok); }
  .details { min-width: 0; padding: 0.45rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  .actions + .details { margin-top: 0.5rem; }
  label { min-width: 0; display: flex; align-items: center; gap: 0.45rem; color: var(--ink-soft); font-size: calc(0.78 * var(--ui-font-unit, 1rem)); }
  select { min-width: 0; max-width: 100%; background: var(--surface); color: var(--ink); border: 1px solid var(--line-strong); border-radius: var(--r-sm); padding: 0.32rem; }
</style>
