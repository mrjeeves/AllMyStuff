<script lang="ts">
  import { app } from "../store.svelte";
  import { connectNumberHint, formatConnectNumber } from "../connect-number";
  import { sharingConnection } from "../tauri";
  import ConnectEntry from "./ConnectEntry.svelte";
  import DeviceArt from "./DeviceArt.svelte";
  import Icon from "./tasks/Icon.svelte";

  let { yours, phone = false, fleet, disabled = false, useId, digits = $bindable("") }: {
    yours: string; useId?: () => void; phone?: boolean; fleet?: string; disabled?: boolean; digits?: string;
  } = $props();
  let error = $state("");
  let busy = $state(false);
  const hint = $derived(connectNumberHint(digits, yours));
  const waiting = $derived(app.direct.deviceRequests?.find(r => !r.inbound && r.preview.intent === "claim"));
  const blocked = $derived(disabled || busy || !app.canClaimDevice);

  async function send(cancel?: string) {
    if (busy || (!cancel && (blocked || digits.length !== 9 || hint))) return;
    error = "";
    busy = true;
    try {
      await sharingConnection(cancel ? {action:"decline",ticket:cancel} : {action:"request_claim",number:digits});
      digits = "";
    } catch(e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  }
</script>

<section aria-label="Add by Connect Number">
  {#if waiting}
    <div class="wait">
      <span class="art"><DeviceArt art={{icon:phone ? "phone" : "laptop"}}/></span>
      <small role="status">Waiting for approval on {formatConnectNumber(waiting.number)}</small>
      {#if yours}<span>Ask them to check your Connect Number.</span>{/if}
      <button type="button" class="btn small" disabled={busy} onclick={() => send(waiting.ticket)}>Cancel request</button>
    </div>
  {:else}
    <ConnectEntry bind:digits {yours} send={() => send()} disabled={disabled || !app.canClaimDevice}
      {busy} changed={() => error = ""} />
    {#if useId}
      <button type="button" class="use-id" disabled={busy} onclick={useId}>Use an ID instead</button>
    {/if}
    {#if !useId && app.direct.deviceNotice && !digits}<p role="status">{app.direct.deviceNotice}</p>
    {:else if !hint && digits.length === 9}
      <small><Icon name="shield" size={16}/> Approve on the other device{fleet && app.inFleet ? " to join " + fleet : ""}.</small>
      {#if app.browserWorkspace && !app.inFleet}
        <small>This browser will own the fleet. Clearing site data removes that identity.</small>
      {/if}
    {/if}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</section>
<style>
  section {display:grid;gap:.6em;min-width:0;text-align:left;container-type:inline-size}
  small {display:flex;align-items:center;gap:.5em}
  .use-id {justify-self:end;color:var(--accent-ink);border:0;background:none;font:inherit;font-size:.86em;cursor:pointer;padding:.5em 0}
  .art {width:3.6em;flex:none;display:block}
  .wait {display:grid;justify-items:center;gap:.7rem;text-align:center;padding:.6rem 0}
  .wait span:not(.art) {font-size:.92em}
  small,p {margin:0;color:var(--ink-soft);font-size:.86em;line-height:1.4;overflow-wrap:anywhere}
  small :global(svg) {flex:none}
  .wait small {flex-wrap:wrap;justify-content:center}
  [role=alert] {color:var(--warn)}
</style>
