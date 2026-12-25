<script lang="ts">
  import { app } from "../store.svelte";
  import { useSupportNumber } from "../support-number.svelte";
  import { createContactFile, sharingConnection, clipboardWrite } from "../tauri";
  import DeviceArt from "./DeviceArt.svelte";
  import Icon from "./tasks/Icon.svelte";

  let { disabled }: {disabled: boolean} = $props();
  const number = useSupportNumber();
  let busy = $state(false);
  let error = $state("");
  let copied = $state(false);
  let now = $state(Date.now());
  const expires = $derived((app.direct.contactExpires || 0)*1000);
  const active = $derived(expires > now);
  const command = "allmystuff connect request AMS-contact.json";
  $effect(() => {
    if (!active) return;
    const timer = setTimeout(() => now = Date.now(), Math.max(0,expires - Date.now())+30);
    return () => clearTimeout(timer);
  });
  async function copy() {
    try { await clipboardWrite(command); copied = true; }
    catch { error = "Select the command to copy it."; }
  }
  async function change(cancel = false) {
    if (busy) return;
    busy = true;
    error = "";
    copied = false;
    try {
      if (cancel) {
        await sharingConnection({action:"cancel_contact"});
        return;
      }
      if (app.browserWorkspace && !app.browserReceivingSupport.online) {
        app.browserSupportReceiver?.ensureListening();
        if (!app.browserReceivingSupport.starting && !app.browserReceivingSupport.online)
          throw new Error(number.hint || "Resume requests in Support.");
      }
      const file = await createContactFile();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify(file)], {type:"application/json"}));
      link.download = "AMS-contact.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      now = Date.now();
    } catch(e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  }
</script>

<div class="contact">
  <div class="path" aria-hidden="true">
    <DeviceArt art={{icon:"laptop"}}/><Icon name="next"/><span><Icon name="download" size={24}/></span><Icon name="next"/><DeviceArt art={{icon:"server"}}/>
  </div>
  {#if active}
    <strong role="status">Waiting until {new Date(expires).toLocaleTimeString([], {hour:"numeric", minute:"2-digit"})}</strong>
    <p>Copy the file to the device. Run this there.</p>
    <button type="button" class="command" onclick={copy} aria-label="Copy command"><code>{command}</code><Icon name="copy"/></button>
    {#if copied}<small role="status">Copied</small>{/if}
    <div class="actions">
      <button type="button" class="btn small" disabled={busy} onclick={() => change(true)}>Invalidate file</button>
      <button type="button" class="btn small" disabled={busy || disabled} onclick={() => change()}>Replace contact file</button>
    </div>
  {:else}
    <strong>One introduction · 10 minutes</strong>
    <p>The file grants no access. Joining needs separate approval.</p>
    <button type="button" class="btn primary" disabled={busy || disabled} onclick={() => change()}>
      <Icon name="download"/> Download contact file
    </button>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</div>
<style>
  .contact {display:grid;gap:.7rem;justify-items:center;min-width:0;text-align:center}
  p {margin:0;color:var(--ink-soft);font-size:.9em}
  .path,.command,.actions {display:flex;align-items:center;justify-content:center;gap:.6em}
  .path {color:var(--ink-soft);padding:.6em 0}
  .path span {padding:.72rem;border-radius:1rem;background:var(--accent-soft);color:var(--accent-ink);display:grid}
  .path :global(svg[viewBox="0 0 80 68"]) {width:3.5em}
  code {overflow-wrap:anywhere;text-align:left}
  .command {border:1px solid var(--line);background:var(--bg);border-radius:.7rem;color:var(--ink);font-size:.85em;padding:.8rem;cursor:pointer;min-width:0}
  .actions {flex-wrap:wrap}
  [role=alert] {color:var(--warn)}
</style>
