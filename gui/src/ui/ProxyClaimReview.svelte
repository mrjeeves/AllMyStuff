<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { fleetManagement, fleetMfaStatus } from "../tauri";
  import Icon from "./tasks/Icon.svelte";

  let { id }: { id: string } = $props();
  const request = $derived(app.incomingClaims.find(t => t.id === id));
  let dialog: HTMLDialogElement;
  let enrolled = $state<boolean>();
  let code = $state("");
  let busy = $state(false);
  let error = $state("");

  onMount(() => {
    dialog.showModal();
    void fleetMfaStatus().then(status => enrolled = status.enrolled)
      .catch(() => error = "Unable to check fleet security. Close and reopen this request.");
  });

  function close() {
    if (app.claimReview === id) app.claimReview = null;
  }

  async function answer(approve: boolean) {
    if (busy || !request || (approve && (enrolled === undefined || (enrolled && !code.trim())))) return;
    busy = true;
    error = "";
    try {
      await fleetManagement({ kind:"review_claim", id, approve, code: approve && enrolled ? code.trim() : undefined });
      app.toast(approve ? "ok" : "info", approve ? "Membership signed. The nearby computer will finish linking." : "Request declined.");
      close();
    } catch (e) {
      error = String(e);
      if (app.claimReview !== id) app.toast("warn", error);
    } finally {
      busy = false;
      code = "";
    }
  }
</script>

<dialog bind:this={dialog} oncancel={close} aria-labelledby="review-heading">
  <header><Icon name="claim" size={22}/><h2 id="review-heading">Review device request</h2>
    <button class="btn small" aria-label="Close" onclick={close}>×</button>
  </header>
  {#if busy}
    <p role="status">Waiting for the devices to confirm…</p>
  {:else if request}
    <p><strong>{app.deviceLabel(request.requester) || request.requester.slice(0,12)}</strong>
      wants to add a nearby device to <strong>{app.fleetName || "your fleet"}</strong>.</p>
    <div class="device">
      <strong>{request.label || "Unnamed device"}</strong>
      <code>{request.device}</code>
    </div>
    <p>Verify this ID with the requester. Approval gives this device Member access to fleet resources, including files and remote control.</p>
    {#if enrolled}
      <label>Authenticator code
        <input inputmode="numeric" autocomplete="one-time-code" bind:value={code} />
      </label>
    {/if}
    <footer>
      <button class="btn" onclick={() => answer(false)}>Decline</button>
      <button class="btn primary" disabled={enrolled === undefined || (enrolled && !code.trim())} onclick={() => answer(true)}>Approve member</button>
    </footer>
  {:else if !error}
    <p>This request expired or was already answered.</p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</dialog>

<style>
  dialog { box-sizing:border-box; width:min(27rem,94vw); max-height:94dvh; overflow:auto; margin:auto; padding:1.25rem;
    border:1px solid var(--line-strong); border-radius:1rem; background:var(--surface); color:var(--ink); overflow-wrap:anywhere; }
  dialog::backdrop { background:#0009; }
  header, footer { display:flex; align-items:center; gap:.7rem; }
  header { color:var(--accent-ink); }
  h2 { flex:1; font-size:1.15rem; margin:0; color:var(--ink); }
  p { line-height:1.5; margin:1rem 0; }
  .device, label { display:grid; gap:.45rem; }
  .device { background:#0003; padding:.85rem; border-radius:.7rem; border:1px solid var(--line-strong); }
  code { user-select:text; font-size:.83rem; }
  footer { justify-content:flex-end; flex-wrap:wrap; margin-top:1rem; }
  [role=alert] { color:var(--warn); }
</style>
