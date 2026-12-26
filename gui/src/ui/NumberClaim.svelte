<script lang="ts">
  import { app } from "../store.svelte";
  import { useSupportNumber } from "../support-number.svelte";
  import { connectNumberHint, formatConnectNumber } from "../connect-number";
  import { sharingConnection } from "../tauri";
  import ConnectEntry from "./ConnectEntry.svelte";
  import NearbyDevices from "./NearbyDevices.svelte";
  import DeviceArt from "./DeviceArt.svelte";
  import Icon from "./tasks/Icon.svelte";

  let { phone = false, fleet, disabled = false, useId, digits = $bindable("") }: {
    useId?: () => void; phone?: boolean; fleet?: string; disabled?: boolean; digits?: string;
  } = $props();
  const number = useSupportNumber();
  let error = $state("");
  let busy = $state(false);
  let help = $state(false);
  const hint = $derived(connectNumberHint(digits, number.raw));
  const waiting = $derived(app.direct.deviceRequests?.find(r => !r.inbound && r.preview.intent === "claim"));
  const blocked = $derived(disabled || busy || !app.canClaimDevice);

  async function send(cancel?: string) {
    if (busy || (!cancel && (blocked || digits.length !== 9 || hint))) return;
    error = "";
    busy = true;
    try {
      await sharingConnection(cancel ? {action:"decline",ticket:cancel} : {action:"request_claim",number:digits});
      digits = "";
      help = false;
    } catch(e) { error = e instanceof Error ? e.message : String(e); }
    finally { busy = false; }
  }
</script>

<section aria-label="Add by Connect Number">
  {#if waiting}
    <div class="wait">
      <span class="art"><DeviceArt art={{icon:phone ? "phone" : "laptop"}}/></span>
      <small role="status">Waiting for approval on {formatConnectNumber(waiting.number)}</small>
      {#if number.raw}<div>Match this number <strong>{number.formatted}</strong></div>{/if}
      <button type="button" class="btn small" disabled={busy} onclick={() => send(waiting.ticket)}>Cancel request</button>
    </div>
  {:else}
    {#if digits.length < 9}
      <NearbyDevices disabled={blocked} pick={number => { digits = number; error = ""; help = false; }}/>
    {/if}
    <ConnectEntry bind:digits yours={number.raw} send={() => send()} disabled={disabled || !app.canClaimDevice}
      {busy} changed={() => { error = ""; help = false; }} />
    <div class="line">
      <button class="help" type="button" aria-expanded={help} onclick={() => help = !help}>
        <Icon name="support" size={16}/> Where is it?
      </button>
      {#if useId}<button type="button" class="help" disabled={busy} onclick={useId}>Use an ID instead</button>{/if}
    </div>
    {#if help}
      <div class="tip">
        <span class="art"><DeviceArt art={{icon:phone ? "phone" : "laptop"}}/></span>
        <div>{phone ? "On the phone, tap Show my number or open" : "On the other device"}
          <div class="path"><span class="ring"><Icon name="support" size={20}/></span> Support <Icon name="next" size={15}/><b aria-label="Nine digits">••• ••• •••</b></div>
        </div>
      </div>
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
  .line,.help,.path,.tip,small {display:flex;align-items:center;gap:.5em}
  .line {justify-content:space-between;flex-wrap:wrap;gap:0 .5em}
  .help {color:var(--accent-ink);border:0;background:none;font:inherit;font-size:.86em;cursor:pointer;padding:.5em 0}
  .tip {background:var(--surface-2);border-radius:.9em;padding:.8em;font-size:.9em;color:var(--ink-soft)}
  .art {width:3.6em;flex:none;display:block}
  .path {margin-top:.4em;flex-wrap:wrap;font-weight:600;color:var(--ink)}
  .ring {color:#ff8858;display:inline-flex}
  b {white-space:nowrap;font-variant-numeric:tabular-nums;color:var(--accent-ink)}
  .wait {display:grid;justify-items:center;gap:.7rem;text-align:center;padding:.6rem 0}
  .wait strong {display:block;font-size:1.6em;color:var(--accent-ink);font-variant-numeric:tabular-nums}
  small,p {margin:0;color:var(--ink-soft);font-size:.86em;line-height:1.4;overflow-wrap:anywhere}
  small :global(svg) {flex:none}
  .wait small {flex-wrap:wrap;justify-content:center}
  [role=alert] {color:var(--warn)}
</style>
