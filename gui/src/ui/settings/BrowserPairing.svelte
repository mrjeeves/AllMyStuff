<script lang="ts">
  import { app } from "../../store.svelte";
  import Icon from "../tasks/Icon.svelte";
  import AddPhone from "../tasks/AddPhone.svelte";

  let { dismiss }: { dismiss?: () => void } = $props();
  let addingPhone = $state(false);

  function pair() {
    if (!app.canClaimDevice || !app.browserWorkspace) return;
    if (app.inFleet) {
      addingPhone = true;
      return;
    }
    const workspace = app.browserWorkspace;
    if (!workspace.installed && workspace.addToHomeScreen && !workspace.tabAccepted) workspace.restartSetup();
    else workspace.setSetup({ step: app.identity?.label ? "link" : "name" });
    app.settingsOpen = false;
    app.openTask("home");
    dismiss?.();
  }
</script>

<div class="pairing" class:prompt={!!dismiss}>
  <div class="intro">
    <Icon name="claim" size={21}/>
    <div>
      <strong>{app.inFleet ? "Pair another device" : "Link this device to your fleet"}</strong>
      <p>{app.addDeviceBlockReason ?? (app.inFleet
        ? "Show a QR code for a phone or tablet, or enter its Connect Number."
        : "Scan your PC’s QR code or use a Connect Number. Keep both devices online.")}</p>
    </div>
  </div>
  <div class="actions">
    {#if app.canClaimDevice}
      <button class="btn small primary" onclick={pair}>{app.inFleet ? "Add phone or tablet" : "Link to PC"}</button>
    {/if}
    {#if dismiss}<button class="link" onclick={dismiss}>Not now</button>{/if}
  </div>
</div>
{#if addingPhone}<AddPhone close={() => addingPhone = false}/>{/if}

<style>
  .pairing,.intro,.actions {display:flex;align-items:center;gap:.7em}
  .pairing,.actions {flex-wrap:wrap}
  .prompt {flex:none;background:var(--surface);border:1px solid var(--line);border-radius:1em;padding:.65em .9em;margin-bottom:.75em}
  .intro {flex:1 1 18em}
  .intro :global(svg) {color:var(--accent-ink)}
  p {color:var(--ink-soft);font-size:.87em;line-height:1.35;margin:.2em 0 0}
  .link {font:inherit;font-size:.85em;font-weight:600;color:var(--ink-soft);padding:.6em .2em;
    background:none;border:none;cursor:pointer}
  .link:hover {color:var(--ink);text-decoration:underline}
  @media (max-width:560px) {
    .actions {flex:1 1 auto;justify-content:space-between;gap:.4em}
    .prompt {gap:.35em}
  }
  @media (max-height:480px) { .prompt {padding:.35em .8em; font-size:.85rem} }
</style>
