<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { sharingConnection, type DeviceRequest } from "../tauri";
  import { formatConnectNumber } from "../connect-number";
  import { useSupportNumber } from "../support-number.svelte";
  import YourConnectNumber from "./YourConnectNumber.svelte";
  import DeviceArt from "./DeviceArt.svelte";
  import Icon from "./tasks/Icon.svelte";

  let { request }: { request: DeviceRequest } = $props();
  const contact = $derived(request.preview.intent === "contact");
  const asking = $derived(request.preview.intent === "ask");
  const introduction = $derived(contact || asking);
  let reveal = $state(false);
  const number = useSupportNumber(() => reveal);
  let dialog: HTMLDialogElement;
  let busy = $state(false);
  let error = $state("");
  onMount(() => { dialog.showModal(); return () => dialog.close(); });

  async function decide(allow: boolean) {
    if (busy) return;
    busy = true;
    try {
      if (allow && introduction) {
        await sharingConnection({action:"request_claim", contact:request.ticket, number:request.number});
      } else {
        await sharingConnection({action:allow ? "join_device" : "decline",ticket:request.ticket});
      }
    } catch(e) {
      error = e instanceof Error ? e.message : String(e);
      if (!app.direct.deviceRequests?.some(r => r.ticket === request.ticket)) app.toast("warn",error);
    } finally { busy = false; }
  }
</script>
<dialog bind:this={dialog} aria-labelledby="device-question" oncancel={e => {e.preventDefault(); void decide(false);}}>
  <div class="heading"><Icon name={contact ? "server" : "devices"} size={20}/>{contact ? "Contact file" : asking ? "Join request" : "Fleet invitation"}</div>
  <h2 id="device-question">
    {#if asking}Invite <bdi>{request.preview.device || "this device"}</bdi> to your fleet?
    {:else if contact}<bdi>{request.preview.device || "A device"}</bdi> wants to connect
    {:else}Join <bdi>{request.preview.name || "this fleet"}</bdi>?{/if}
  </h2>
  <div class="number">
    <span class="art"><DeviceArt art={{icon:contact ? "server" : asking ? "phone" : "desktop"}}/></span>
    <div>
      {#if !introduction && request.preview.device && request.preview.device !== request.preview.name}<bdi>{request.preview.device}</bdi> · {/if}Their Connect Number
      <strong dir="ltr">{formatConnectNumber(request.number)}</strong>
    </div>
  </div>
  <p>Check their number. {introduction ? "They must approve separately." : "Fleet owners and managers can control this device and access its files."}</p>
  {#if introduction && app.browserWorkspace && !app.inFleet}<p>This browser will own the fleet. Clearing site data removes that identity.</p>{/if}
  <details bind:open={reveal}>
    <summary>{reveal ? "Hide" : "Show"} your Connect Number</summary>
    {#if reveal}<YourConnectNumber {number}/>{/if}
  </details>
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="buttons">
    <button class="btn" disabled={busy} onclick={() => decide(false)}>{contact ? "Dismiss" : "Decline"}</button>
    <button class="btn primary" disabled={busy || (introduction ? !app.canClaimDevice : app.inFleet)} onclick={() => decide(true)}>
      {busy ? "Please wait…" : introduction ? "Send fleet invitation" : "Join fleet"}
    </button>
  </div>
</dialog>
<style>
  dialog { width:min(92vw,25rem); margin:auto; padding:1.5em; border-radius:1.25em; color:var(--ink); background:var(--surface);
    border:1px solid var(--line-strong); box-shadow:0 20px 80px #0009; overflow-wrap:anywhere; }
  dialog::backdrop {background:#05040dcc}
  .heading,.buttons,.number {display:flex;align-items:center;gap:.6em;flex-wrap:wrap}
  .heading {color:var(--accent-ink);font-weight:650}
  h2 {font-size:1.32em; margin:.8em 0}
  .number {padding:.9em; border-radius:.85em; background:var(--bg);color:var(--ink-soft);font-size:.9em}
  .art {width:3em;flex:none}
  .number div {min-width:0;flex:1}
  .number strong {display:block;color:var(--accent-ink);font-size:1.32em;font-variant-numeric:tabular-nums;white-space:nowrap}
  p {font-size:.93em;line-height:1.45;color:var(--ink-soft)}
  summary {color:var(--accent-ink);cursor:pointer;font-size:.9em;padding:.55em 0}
  .buttons {justify-content:flex-end;margin-top:1.2em}
  @media (max-width:480px) {dialog{padding:1.05em}.buttons {gap:.4em}.buttons button {font-size:.9em;padding-inline:.85em}}
</style>
