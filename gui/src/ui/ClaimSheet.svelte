<script lang="ts">
  import { displayName, humanBytes } from "../types";
  import { app } from "../store.svelte";
  import { canonicalNodeId } from "../device-presence";
  import { endpoint, fleetLabel, managedRequest, type Choice } from "../claim-destinations";
  import { fleetManagement } from "../tauri";
  import ClaimFleet from "./ClaimFleet.svelte";

  let choice = $state<Choice | null>(null);
  let multiple = $state(false);
  let sending = $state("");
  let error = $state("");
  const proxy = $derived(app.canRequestLocalClaim);
  let selectedApprover = $state("");
  const approver = $derived(selectedApprover
    ? app.claimApprovers.find(m => m.device === selectedApprover)
    : app.claimApprovers[0]);
  const name = $derived(choice ? fleetLabel(endpoint(choice).name) : app.fleetName ? fleetLabel(app.fleetName) : "my fleet");

  function visibleToSigner(id: string) {
    return !choice || choice.available.includes(canonicalNodeId(id));
  }
  async function claim(id: string) {
    if (busy) return;
    if (proxy) {
      if (!approver || app.outgoingClaim) return;
      sending = id;
      error = "";
      const sheet = app.claimSheet;
      try {
        await fleetManagement({kind:"request_claim", device:canonicalNodeId(id), approver:canonicalNodeId(approver.device)});
        app.toast("info", "Approval requested. Keep the nearby device online for up to five minutes.");
        if (sheet === app.claimSheet) close();
      } catch (e) { error = String(e); }
      finally { sending = ""; }
      return;
    }
    const selected = choice;
    if (!selected) return app.claim(id);
    if (!selected.ready || !visibleToSigner(id)) return;
    const sheet = app.claimSheet;
    sending = id;
    error = "";
    try {
      await fleetManagement(managedRequest(selected, { op: "claim", device: canonicalNodeId(id) }));
      app.toast("info", "Claim sent to " + name + ". Check its roster for confirmation.");
      if (app.claimSheet === sheet) close();
    } catch (e) {
      error = String(e);
    } finally { sending = ""; }
  }

  // If the selected device goes away, close instead of presenting a different target.
  const deviceId = $derived(app.claimSheet?.deviceId);
  const claimables = $derived(deviceId === undefined
    ? app.claimables
    : app.claimables.filter(node => node.id === deviceId));

  // A status widget can open a list with no selected device. Wait for the
  // same explicit review as the Add device and device graph entry points.
  const chooseDevice = $derived(!deviceId && !app.browserWorkspace && app.canManageFleet && !proxy);
  const busy = $derived(!!sending || claimables.some(n => app.isSendingClaim(n.id)));
  function close() {
    app.claimSheet = null;
  }

  const confirm = $derived(app.claimSheet?.confirmPublic ? claimables[0] : undefined);
  function cancel() {
    if (!app.claimSheet?.fromList) return close();
    choice = null;
    multiple = false;
    error = "";
    app.openClaim();
  }

  // Once the last device is adopted, there's nothing left to claim — close,
  // exactly as the join popup folds when the queue empties.
  $effect(() => {
    if (app.claimSheet && claimables.length === 0) close();
  });
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

<div class="scrim">
  <button class="backdrop" onclick={close} aria-label="Close"></button>
  <div class="popup" role="dialog" aria-modal="true" aria-label={confirm ? "Confirm public claim" : "Devices ready to claim"} tabindex="-1">
    {#if confirm}
      {@const target = confirm}
      {@const pending = app.isSendingClaim(target.id)}
      <header class="head">
        <span class="mark warning" aria-hidden="true">!</span>
        <div class="head-text">
          <div class="title">Claim over a public mesh?</div>
          <div class="sub">{displayName(target)}</div>
        </div>
        <button class="x" onclick={close} aria-label="Close">✕</button>
      </header>
      <p class="lead">This device is offering itself on a public mesh. Allow public claiming just for this attempt?</p>
      <p class="lead">Check that <strong>{displayName(target)}</strong> is yours. Joining your fleet gives it access to fleet resources. Your public claiming setting will stay off.</p>
      <footer class="confirm-actions">
        <button class="btn" onclick={cancel} disabled={pending}>Cancel</button>
        <button class="btn primary" disabled={pending} onclick={() => void app.claim(target.id, true)}>
          {pending ? "Asking…" : multiple ? "Allow once and claim into " + name : "Allow once and claim"}
        </button>
      </footer>
    {:else}
    <header class="head">
      {#if app.claimSheet?.fromList}
        <button class="btn small" disabled={busy} onclick={cancel}>Back</button>
      {:else}
        <span class="mark" aria-hidden="true">＋</span>
      {/if}
      <div class="head-text">
        <div class="title">
          {claimables.length === 1 ? "A device is ready to claim" : `${claimables.length} devices ready to claim`}
        </div>
        <div class="sub">Verify the device before giving it fleet access.</div>
      </div>
      <button class="x" onclick={close} aria-label="Close">✕</button>
    </header>

    <div class="lead">
      {#if proxy}
        {#if app.outgoingClaim}
          <p role="status">Waiting for approval for {app.outgoingClaim.label || "a nearby device"}. Requests expire in five minutes.</p>
        {:else if app.claimApprovers.length}
          <label class="approver">Request approval from
            <select value={approver?.device ?? ""} disabled={busy} onchange={e => selectedApprover = e.currentTarget.value}>
              {#if !approver}<option value="" disabled>Choose an online owner or manager</option>{/if}
              {#each app.claimApprovers as m (m.device)}
                <option value={m.device}>{app.deviceLabel(m.device, m.label) || m.device.slice(0,12)} · {m.role === "owner" ? "Owner" : "Manager"}</option>
              {/each}
            </select>
          </label>
          <p>The selected owner or manager has five minutes to approve this nearby device.</p>
        {:else}
          <p role="status">Open AMS on an owner or manager computer to request approval.</p>
        {/if}
      {:else if !chooseDevice}
        <ClaimFleet bind:choice bind:multiple disabled={busy} onselect={() => error = ""}/>
      {/if}
      <span>Devices in the same fleet trust each other for screen, files and control.</span>
      {#if choice?.ready && claimables.some(n => !visibleToSigner(n.id))}
        <p>The signing device can only claim offers it can see. For a remote device, ask an owner or manager to enter its Connect Number in Add device.</p>
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
    </div>

    <div class="list">
      {#each claimables as n (n.id)}
        {@const pending = app.isSendingClaim(n.id) || sending === n.id}
        <div class="card" class:pending>
          <span class="avatar" aria-hidden="true">🖥</span>
          <div class="who">
            <div class="who-name">{displayName(n)}</div>
            {#if proxy}<code class="device-id">{canonicalNodeId(n.id)}</code>{/if}
            <div class="who-sub">
              {#if n.summary}{n.summary.os} · {n.summary.cpu} · {humanBytes(n.summary.ram_bytes)}{:else}offering itself for adoption{/if}
            </div>
            {#if n.networks && n.networks.length}
              <div class="nets">{#each n.networks as net}<span class="net-chip">{net}</span>{/each}</div>
            {/if}
          </div>
          {#if chooseDevice}
            <button class="btn small primary claim-btn" disabled={busy} onclick={() => app.openClaim(n.id, true)}>Review</button>
          {:else}
            <button class="btn small primary claim-btn" disabled={busy || (proxy ? !approver || !!app.outgoingClaim : !!choice && (!choice.ready || !visibleToSigner(n.id)))}
              onclick={() => void claim(n.id)}>
              {pending ? "Asking…" : proxy ? "Request approval" : multiple ? "Claim into " + name : "Claim"}
            </button>
          {/if}
        </div>
      {/each}

      {#if claimables.length === 0}
        <p class="empty">Nothing's offering itself right now.</p>
      {/if}
    </div>

    <footer class="foot">
      Only claim a device you’re authorized to add. Use Sharing for someone else’s computer.
    </footer>
    {/if}
  </div>
</div>

<style>
  .approver { display: grid; gap: .35rem; font-weight: 650; }
  .approver select { min-width: 0; padding: .5rem; color: inherit; background: var(--surface); border: 1px solid var(--line-strong); border-radius: .55rem; }
  .device-id { display:block; font-size:.77rem; overflow-wrap:anywhere; }
  .mark.warning { background: var(--warn); }
  .confirm-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: .6rem; padding: 1.2rem; }
  .head-text, .lead { overflow-wrap: anywhere; }
  .backdrop {
    position: absolute;
    inset: 0;
    border: none;
    background: transparent;
    cursor: default;
  }
  .popup {
    position: relative;
    z-index: 1;
    width: 32rem;
    max-width: 94vw;
    max-height: 88vh;
    overflow-y: auto;
    background: var(--surface);
    border-radius: var(--r-lg);
    box-shadow: var(--shadow-lg);
    animation: rise 0.16s ease;
  }
  @keyframes rise {
    from {
      transform: translateY(12px) scale(0.98);
      opacity: 0;
    }
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    padding: 1.1rem 1.3rem 0.9rem;
    border-bottom: 1px solid var(--line);
  }
  /* The claim mark mirrors the join popup's "!" bang, but in the brand accent
     — claiming is an additive, welcoming act, not an alert. */
  .mark {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    background: var(--accent);
    color: var(--bg);
    font-weight: 800;
    font-size: 1.2rem;
    line-height: 1;
    flex-shrink: 0;
  }
  .head-text {
    flex: 1;
    min-width: 0;
  }
  .title {
    font-weight: 750;
    font-size: 1.05rem;
  }
  .sub {
    font-size: 0.78rem;
    color: var(--ink-faint);
    margin-top: 0.1rem;
  }
  .x {
    border: none;
    background: var(--surface-2);
    color: var(--ink-soft);
    width: 1.9rem;
    height: 1.9rem;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .x:hover {
    background: var(--line-strong);
  }
  .lead {
    margin: 0;
    padding: 0.9rem 1.3rem 0.2rem;
    font-size: 0.82rem;
    line-height: 1.5;
    color: var(--ink-soft);
  }
  .list {
    padding: 0.7rem 1.3rem 0.4rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .card {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--r-md);
    padding: 0.7rem 0.8rem;
    background: var(--surface);
    transition: border-color 0.12s ease, background 0.12s ease;
  }
  .card:hover {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .card.pending {
    opacity: 0.7;
  }
  .avatar {
    font-size: 1.5rem;
    line-height: 1;
    flex-shrink: 0;
  }
  .who {
    flex: 1;
    min-width: 0;
  }
  .who-name {
    font-weight: 650;
    font-size: 0.95rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .who-sub {
    font-size: 0.74rem;
    color: var(--ink-faint);
    margin-top: 0.1rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nets {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    margin-top: 0.3rem;
  }
  .net-chip {
    font-size: 0.62rem;
    font-weight: 650;
    background: var(--violet-soft);
    border: 1px solid oklch(0.62 0.2 292 / 0.35);
    color: var(--violet);
    border-radius: var(--r-pill);
    padding: 0.02rem 0.4rem;
  }
  .claim-btn {
    white-space: normal;
    overflow-wrap: anywhere;
    max-width: 48%;
    flex-shrink: 0;
  }
  .lead [role=alert] { color: var(--danger); }
  @media (max-width: 32rem) {
    .card { flex-wrap: wrap; }
    .claim-btn { min-width: 100%; }
  }
  .claim-btn:disabled {
    opacity: 0.8;
    cursor: default;
  }
  .empty {
    font-size: 0.84rem;
    color: var(--ink-faint);
    text-align: center;
    padding: 1rem;
  }
  .foot {
    padding: 0.4rem 1.3rem 1.2rem;
    font-size: 0.72rem;
    line-height: 1.45;
    color: var(--ink-faint);
  }
</style>
