<script lang="ts">
  import VerificationCode from "./VerificationCode.svelte";
  import { formatConnectNumber } from "../connect-number";
  import InviteCode from "./tasks/InviteCode.svelte";
  import { onMount } from "svelte";
  import DeviceArt from "./DeviceArt.svelte";
  import Icon from "./tasks/Icon.svelte";
  import { deviceArt } from "../device-appearance.svelte";
  import { clipboardWrite } from "../tauri";
  import { shortId } from "../device-presence";
  import { app } from "../store.svelte";
  import { displayName, type DeviceSupportStatus } from "../types";
  let { node }: { node: string } = $props();
  let status = $state<DeviceSupportStatus | null>(null);
  let loading = $state(true);
  let busy = $state(false);
  let error = $state("");
  let observedAt = $state(0);
  let now = $state(performance.now());
  let inFlight = false;
  let revision = 0;
  const target = $derived(app.machineByAnyId(node));
  const name = $derived((target && displayName(target)) || app.deviceLabel(node) || shortId(node));
  const seconds = $derived(Math.max(0, Math.ceil((status?.approvalRemainingSeconds ?? 0) - (now - observedAt) / 1000)));
  const countdown = $derived(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
  const number = $derived(formatConnectNumber(status?.supportId ?? ""));
  async function copyNumber() {
    if (!status?.supportId) return;
    try {
      await clipboardWrite(status.supportId);
      app.toast("ok", "Connect Number copied");
    } catch {
      app.toast("warn", "Couldn’t copy the Connect Number");
    }
  }
  function update(value: DeviceSupportStatus | null, reason = "") {
    status = value;
    error = reason;
    observedAt = now = performance.now();
    loading = false;
  }
  async function refresh(background = true) {
    if (inFlight || busy) return;
    inFlight = true;
    const version = revision;
    try { const value = await app.readSupport(node, background); if (version === revision) update(value); }
    catch (reason) { if (version === revision) update(null, reason instanceof Error ? reason.message : String(reason)); }
    finally { inFlight = false; }
  }
  async function decide(action: "arm" | "approve" | "deny", technician?: string, sessionId?: string) {
    if (busy) return;
    busy = true;
    revision++;
    try { update(await app.changeSupport(node, action, technician, sessionId)); }
    catch (reason) { update(null, reason instanceof Error ? reason.message : String(reason)); }
    finally { busy = false; }
  }
  onMount(() => {
    void refresh(false);
    const poll = setInterval(() => void refresh(), 5000);
    const tick = setInterval(() => now = performance.now(), 1000);
    return () => { clearInterval(poll); clearInterval(tick); revision++; };
  });
</script>

<svelte:window onkeydown={(event) => { if (event.key === "Escape") app.supportFor = null; }} />
<div class="scrim">
  <div class="card modal support" role="dialog" aria-modal="true" aria-labelledby="support-title">
    <header>
      {#if target}<span class="device"><DeviceArt art={deviceArt(target)} /></span>{/if}
      <h2 id="support-title"><span>Support for</span>{name}</h2>
      <button class="btn ghost close" aria-label="Close" onclick={() => app.supportFor = null}><Icon name="close" /></button>
    </header>
    {#if loading}
      <p>Checking support…</p>
    {:else if !status?.enabled}
      <p class="err">{error || "Support unavailable. Check that the device is online."}</p>
      <button class="btn" disabled={busy} onclick={() => void refresh(false)}>Try again</button>
    {:else}
      <button class="number" disabled={!number} onclick={copyNumber} aria-label={`Copy Connect Number for ${name}, ${number || "Starting…"}`}>
        <span>Connect Number</span>
        <strong>{number || "Starting…"}</strong>
        <Icon name="copy" size={17} />
      </button>
      {#if status.supportId}<InviteCode value={"ams://connect/"+status.supportId}/>{/if}
      {#if status.authorised}<p class="active">Support access active</p>{/if}
      {#each status.pending ?? [] as request (request.technician + request.sessionId)}
        <div class="request">
          <p><strong>{request.agentName || "Technician"}</strong></p>
          <VerificationCode code={request.verificationCode} />
          <div class="actions">
            <button class="btn primary" disabled={busy} onclick={() => void decide("approve", request.technician, request.sessionId)}>Approve for 3 hours</button>
            <button class="btn" disabled={busy} onclick={() => void decide("deny", request.technician, request.sessionId)}>Decline</button>
          </div>
        </div>
      {:else}
        {#if status.approvalRemainingSeconds !== undefined}
          <div class="approval">
            <button class="btn primary" disabled={busy || !number} aria-describedby="approval-info" onclick={() => void decide("arm")}>
              {seconds > 0 ? "Renew pre-approval" : "Pre-approve"}
            </button>
            <p id="approval-info">{seconds > 0 ? `Waiting for one request · ${countdown} left` : "One request within 5 minutes"} · 3 hours of access</p>
          </div>
        {:else}
          <p>Update {name} to pre-approve requests.</p>
        {/if}
      {/each}
    {/if}
  </div>
</div>

<style>
  .support {
    width: min(25rem, 100% - 1.5rem); padding: 1.15rem; background: var(--surface);
    border: 1px solid var(--line-strong); border-radius: var(--r-lg); box-shadow: var(--shadow-lg);
    display: flex; flex-direction: column; gap: 1rem; max-height: 90dvh; overflow-y: auto; overflow-wrap: anywhere;
  }
  header, .actions { display: flex; align-items: center; gap: .7rem; }
  .device { width: 3rem; flex: none; display: grid; }
  .support .btn { justify-content: center; }
  .close { width: 2.2rem; height: 2.2rem; flex: none; padding: 0; }
  h2 { flex: 1; margin: 0; font-size: 1.18rem; line-height: 1.25; }
  h2 span, .number span { display: block; font-size: .85rem; font-weight: 550; color: var(--ink-soft); }
  h2 span { margin-bottom: .18rem; }
  p { margin: 0; color: var(--ink-soft); line-height: 1.4; text-align: center; }
  .number {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; text-align: left;
    gap: .22rem .65rem; padding: .85rem 1rem; font: inherit; color: var(--accent-ink);
    background: linear-gradient(120deg, var(--accent-soft), transparent), var(--bg);
    border: 1px solid var(--line-strong); border-radius: var(--r-md); cursor: pointer;
  }
  .number:hover { border-color: var(--accent); }
  .number span { grid-column: 1 / -1; }
  .number strong { font-size: clamp(1.25rem, 7vw, 1.85rem); color: var(--ink); font-variant-numeric: tabular-nums; }
  .approval, .request { display: grid; gap: .55rem; }
  .approval p { font-size: .83rem; font-variant-numeric: tabular-nums; }
  .actions { flex-wrap: wrap; justify-content: center; }
  .active { color: var(--ok); }
  .err { color: var(--danger); }
</style>
