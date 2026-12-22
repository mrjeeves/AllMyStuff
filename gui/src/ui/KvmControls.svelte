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
  import Icon from "./tasks/Icon.svelte";

  let { node, inDrawer = false, compact = false, expanded = $bindable(null), children, prepare }: {
    prepare?: (action:(live:MeshNode)=>void)=>Promise<void>;
    node: MeshNode;
    compact?: boolean;
    inDrawer?: boolean;
    expanded?: KvmExpansion;
    children: Snippet;
  } = $props();
  const owned = $derived(app.kvmAllowed(node));
  const mediaAllowed = $derived(owned || app.managedAccess(node.id));
  function request(panel:"power"|"media") {
    if (prepare && section!==panel) void prepare(live=>toggle(live.id,panel));
    else toggle(node.id,panel);
  }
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

{#snippet label(text: string, icon: string)}
  {#if compact}<Icon name={icon} size={17}/>{:else}{text}{/if}
{/snippet}

<div class="actions" class:compact>
  {@render children()}
  <KvmPowerTooltip nodeId={node.id} suppressed={section === "power"} label={compact ? "Power" : undefined}>
    {#snippet children(description)}
      <button class="btn small" class:power-on={app.kvmPowerIndicatorOn(node.id)}
        aria-expanded={section === "power"} aria-describedby={description}
        aria-label="Power" class:power-icon={compact}
        disabled={!node.online} onclick={() => request("power")}>{@render label("Power","power")}</button>
    {/snippet}
  </KvmPowerTooltip>
  {#if mediaAllowed || prepare}
    <button class="btn small" aria-label="Install media" data-tip={compact ? "Install media" : undefined}
      aria-expanded={section === "media"} disabled={!node.online} onclick={() => request("media")}>{@render label("Install media","Drives")}</button>
  {/if}
  {#if owned}
    <button class="btn small" aria-label="Wi-Fi" data-tip={compact ? "Wi-Fi" : undefined}
      disabled={!node.online} onclick={() => app.openKvmWifi(node.id)}>{@render label("Wi-Fi","wifi")}</button>
    {@const update = app.isKvmUpdating(node.id) ? "Updating…" : "Update"}
    <button class="btn small" disabled={!node.online || app.isKvmUpdating(node.id)} aria-label={update}
      data-tip={compact ? "Update the KVM or reboot it if already current" : undefined}
      title={compact ? undefined : "Update the KVM or reboot it if already current"}
      onclick={() => app.updateKvm(node.id)}>{@render label(update,"download")}</button>
    <button class="btn small" aria-expanded={section === "attachment"} disabled={!node.online}
      aria-label="Attach" data-tip={compact ? "Attach" : undefined}
      onclick={() => toggle(node.id, "attachment", attached?.id)}>{@render label("Attach","attach")}</button>
  {/if}
  <button class="btn small" aria-label="Refresh" data-tip={compact ? "Refresh" : undefined}
    disabled={app.isRefreshing(node.id)} onclick={() => app.refreshNode(node.id)}>{@render label("Refresh","refresh")}</button>
  {#if !inDrawer}
    <button class="btn small" aria-label="Device details" data-tip={compact ? "Device details" : undefined}
      onclick={() => app.focusNode(node.id)}>{@render label("Device details","devices")}</button>
  {/if}
</div>

{#if node.online && app.kvmDoors(node) && section === "power"}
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
  .actions.compact { gap:.35em; }
  .details { min-width: 0; padding: 0.45rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  .actions + .details { margin-top: 0.5rem; }
  label { min-width: 0; display: flex; align-items: center; gap: 0.45rem; color: var(--ink-soft); font-size: calc(0.78 * var(--ui-font-unit, 1rem)); }
  select { min-width: 0; max-width: 100%; background: var(--surface); color: var(--ink); border: 1px solid var(--line-strong); border-radius: var(--r-sm); padding: 0.32rem; }
</style>
