<script lang="ts">
  import VerificationCode from "./VerificationCode.svelte";
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { clipboardWrite, isMobile, isTauri, type CecScope } from "../tauri";
  import { useSupportNumber } from "../support-number.svelte";
  import DeviceDetails from "./DeviceDetails.svelte";
  import LocalToolboxCard from "./LocalToolboxCard.svelte";
  import HelpTab from "./HelpTab.svelte";
  import InviteCode from "./tasks/InviteCode.svelte";
  import SupportNumberTile from "./SupportNumberTile.svelte";

  let { directoryOpen = false }: { directoryOpen?: boolean } = $props();

  const support = useSupportNumber();
  const supportNumber = $derived(support.raw);
  const error = $derived(support.error);
  const desktop = isTauri();
  import CecChatWindow from "./CecChatWindow.svelte";
  const receiving = $derived(app.browserReceivingSupport);
  const canShareScreen = !!globalThis.navigator?.mediaDevices?.getDisplayMedia;
  const number = $derived(support.formatted);
  const scopeLabels: Record<CecScope, string> = {
    once: "This session only", three_hours: "Approved for 3 hours", forever: "Always approved",
  };

  onMount(() => {
    // HelpTab refreshes the directory in Tasks. The standalone Support
    // window also needs current approvals.
    if (!directoryOpen) void app.loadCec();
  });

  async function copyNumber() {
    if (!supportNumber) return;
    try {
      await clipboardWrite(supportNumber);
      app.toast("ok", "Connect Number copied");
    } catch {
      app.toast("warn", "Couldn't copy the Connect Number");
    }
  }
</script>

<div class="support-workspace" class:directory={directoryOpen && !app.browserWorkspace} aria-label="Support workspace">
  {#if app.browserWorkspace}
    <section class="column" aria-label="Receive support">
      <div class="support-card">
        <div class="card-heading">
          <h2>Your Connect Number</h2>
          {#if receiving.online}<span class="online">Ready for requests</span>{/if}
        </div>
        <p>Share this number with the person helping you.</p>
        {#if number}
          <SupportNumberTile big copy {number} ready={receiving.online} onclick={() => void copyNumber()} />
          {#if supportNumber}<InviteCode value={"ams://connect/"+supportNumber}/>{/if}
          {#if receiving.starting}<p role="status">Connecting to Support…</p>{/if}
        {/if}
        {#if !app.identity}
          <button class="btn small primary" onclick={() => app.openSettings("devices")}>Name this browser to get a number</button>
        {:else if !number}<p role="status">Waiting for this browser's identity…</p>
        {/if}
        <p>Review their name and approve the request when it arrives.</p>
        {#if !receiving.technician && receiving.online}
          <button class="btn small" onclick={() => app.browserSupportReceiver?.stop()}>Stop receiving requests</button>
        {:else if receiving.number && !receiving.starting && !receiving.online}
          <button class="btn small" onclick={() => app.browserSupportReceiver?.start()}>
            {receiving.error ? "Try again" : "Resume receiving requests"}
          </button>
        {/if}
      </div>
      <div class="support-card">
        <h2>Support access</h2>
        {#if receiving.technician}
          {#if receiving.screen === "sharing"}
            <p role="status" class="online">Your screen is being shared</p>
          {/if}
          <div class="actions">
            {#if receiving.screen === "sharing"}
              <button class="btn small" onclick={() => app.browserSupportReceiver?.stopSharing()}>Stop sharing</button>
            {:else if canShareScreen}
              <button class="btn primary small" disabled={receiving.screen === "choosing"}
                onclick={() => void app.browserSupportReceiver?.share()}>
                {receiving.screen === "choosing" ? "Choosing what to share…" : "Share screen"}
              </button>
            {:else}
              <p>Screen sharing is unavailable in this browser.</p>
            {/if}
            <button class="btn small" onclick={() => app.browserSupportReceiver?.end()}>End session</button>
          </div>
        {:else if receiving.pending}
          <div class="access-row">
            <strong>{receiving.pending.agent_name || "A technician"}</strong>
            <p>Compare this code with the person helping you before approving.</p>
            <VerificationCode code={receiving.pending.verification_code} />
            <div class="actions">
              <button class="btn primary small" onclick={() => app.browserSupportReceiver?.approve()}>Approve once</button>
              <button class="btn small" onclick={() => app.browserSupportReceiver?.decline()}>Decline</button>
            </div>
          </div>
        {:else}
          <p>Incoming requests appear here.</p>
        {/if}
        {#if receiving.error}<p class="error" role="alert">{receiving.error}</p>{/if}
      </div>
      {#if receiving.technician}
        {#key receiving.technician.session_id}
          <CecChatWindow peer={receiving.technician.tech} receiving embedded />
        {/key}
      {/if}
    </section>
    {#if !directoryOpen}<div class="support-card"><HelpTab yourNumber={supportNumber} /></div>{/if}
  {:else}
  <section class="column" aria-label="Receive support">
    {#if number}
      <SupportNumberTile big copy {number} ready onclick={() => void copyNumber()} />
      {#if supportNumber}<InviteCode value={"ams://connect/"+supportNumber}/>{/if}
    {:else}
      <div class="support-card">
        <h2>Your Connect Number</h2>
        {#if error}
          <p class="error" role="alert">{error}</p>
          <button class="btn small" onclick={support.retry}>Try again</button>
        {:else if desktop}
          <p role="status">{app.backendConnected ? "Getting your Connect Number…" : "Waiting for AllMyStuff to connect…"}</p>
        {:else}
          <p>Open Support in the AllMyStuff app to get your Connect Number.</p>
        {/if}
      </div>
    {/if}
    <div class="support-card" class:empty-access={!app.cecRequests.length && !app.cecGrantList.length}>
      <h2>Support access</h2>
      {#each app.cecRequests as request (request.session_id)}
        <div class="access-row">
          <strong>{request.agent_name || "Someone"}</strong>
          <p>{request.want_control ? "Wants to view and control" : "Wants to view"}</p>
          <VerificationCode code={request.verification_code} />
          <div class="actions">
            <button class="btn primary small" onclick={() => void app.approveCecRequest(request, "three_hours")}>Approve for 3 hours</button>
            <button class="btn small" onclick={() => void app.approveCecRequest(request, "once")}>Approve once</button>
            <button class="btn small" onclick={() => void app.approveCecRequest(request, "forever")}>Always approve</button>
            <button class="btn small" onclick={() => void app.denyCecRequest(request)}>Decline</button>
          </div>
        </div>
      {/each}
      {#each app.cecGrantList as grant (grant.technician)}
        <div class="access-row grant">
          <div>
            <strong>{grant.agent_name || "Support user"}</strong>
            <p>{scopeLabels[grant.scope]} · {grant.control ? "View and control" : "View only"}</p>
          </div>
          <button class="btn small" onclick={() => void app.revokeCecTech(grant.technician, grant.agent_name)}>Forget</button>
        </div>
      {/each}
      {#if !app.cecRequests.length && !app.cecGrantList.length}
        <p>Share your number with someone you trust. Review their name before approving a request.</p>
      {/if}
    </div>
  </section>

  <section class="column" aria-label="Device information">
    {#if desktop && !isMobile()}<LocalToolboxCard />{/if}
    <DeviceDetails />
  </section>
  {#if directoryOpen}
    <section class="support-card offer" aria-label="Offer support"><HelpTab yourNumber={supportNumber} /></section>
  {/if}
  {/if}
</div>

<style>
  .card-heading { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: .45rem; }
  .online { font-size: calc(.72 * var(--ui-font-unit, 1rem)); color: var(--ok); }
  .support-workspace {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    align-items: start; gap: 0.8rem;
  }
  .directory { grid-template-columns:repeat(3, minmax(0, 1fr)); }
  @container tasks (max-width: 54em) {
    .directory { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .directory > .offer { grid-column: 1/-1; }
  }
  @container tasks (max-width: 38em) {
    .directory { grid-template-columns: minmax(0, 1fr); }
    .support-card.empty-access { display:none; }
  }
  .column, .support-card { display: grid; gap: 0.65rem; min-width: 0; }
  .support-card {
    padding: 0.9rem; background: var(--surface); border: 1px solid var(--line);
    border-radius: var(--r-md); border-top-color: var(--accent);
  }
  h2, p { margin: 0; }
  h2 { font-size: calc(0.94 * var(--ui-font-unit, 1rem)); color: var(--ink); }
  p { font-size: calc(0.8 * var(--ui-font-unit, 1rem)); line-height: 1.4; overflow-wrap: anywhere; }
  p { color: var(--ink-soft); }
  .grant, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0.45rem; }
  .grant { justify-content: space-between; }
  .support-card > .btn { justify-self: start; }
  .access-row { padding: 0.6rem; border-radius: var(--r-sm); background: var(--surface-2); font-size: calc(0.85 * var(--ui-font-unit, 1rem)); }
  .access-row p, .access-row .actions { margin-top: 0.25rem; }
  .error { color: var(--danger); }
</style>
