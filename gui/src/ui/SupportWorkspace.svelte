<script lang="ts">
  import { app } from "../store.svelte";
  import { cecStatus, clipboardWrite, isTauri, machineSpecs, type CecScope } from "../tauri";
  import { displayName, humanBytes, type MachineSpecs } from "../types";
  import HelpTab from "./HelpTab.svelte";
  import SupportDial from "./SupportDial.svelte";

  let specs = $state<MachineSpecs | null>(null);
  let readingSpecs = $state(false);
  let supportNumber = $state("");
  let available = $state(false);
  let connecting = $state(false);
  let error = $state("");
  let discoveryVersion = 0;
  const local = $derived(app.localNode);
  const disks = $derived([...(specs?.disks ?? [])].sort((a, b) => Number(a.removable) - Number(b.removable)));
  const os = $derived(specs?.os || local?.summary?.os);
  const number = $derived(supportNumber.replace(/(\d{3})(?=\d)/g, "$1 "));
  const scopeLabels: Record<CecScope, string> = {
    once: "This session only", three_hours: "Approved for 3 hours", forever: "Always approved",
  };

  $effect(() => {
    // Re-read after the desktop finishes attaching to its node on a cold start.
    const ready = app.backendConnected;
    if (!isTauri() || (!ready && !local)) return;
    let current = true;
    const version = discoveryVersion;
    readingSpecs = true;
    void machineSpecs().then((value) => {
      if (!current) return;
      specs = value;
      readingSpecs = false;
    });
    void cecStatus().then((status) => {
      if (!current || !status || discoveryVersion !== version || connecting) return;
      supportNumber = status.number;
      available = status.online === true;
    });
    return () => { current = false; };
  });

  async function goOnline() {
    if (!local || connecting) return false;
    connecting = true;
    discoveryVersion += 1;
    error = "";
    try {
      const status = await app.readSupport(local.id, false);
      if (!status?.enabled) throw new Error("Support did not come online. Try again.");
      supportNumber = status.supportId;
      available = true;
      return true;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason);
      return false;
    } finally {
      connecting = false;
    }
  }

  async function copyNumber() {
    if (!available && !await goOnline()) return;
    if (!supportNumber) return;
    try {
      await clipboardWrite(supportNumber);
      app.toast("ok", "Support number copied");
    } catch {
      app.toast("warn", "Couldn't copy the support number");
    }
  }
</script>

<div class="support-workspace" aria-label="Support workspace">
  <section class="column" aria-label="Offer support">
    <div class="support-card">
      <h2>Offer support</h2>
      <label for="support-display-name">Support name</label>
      <input id="support-display-name" type="text" autocomplete="name" placeholder="Your name"
        value={app.cecAgentName} oninput={(event) => app.setCecAgentName(event.currentTarget.value)} />
      <p>The other person sees this name on your request.</p>
      <SupportDial />
      <p>Enter the number shown on the other device or its KVM.</p>
      {#if app.cecDialingNumber}
        <div class="status-row" aria-live="polite">
          <span>Finding that support number…</span>
          <button class="btn small" onclick={() => void app.cancelCecDial()}>Cancel</button>
        </div>
      {/if}
    </div>
    <div class="support-card">
      <div class="card-heading">
        <h2>Saved devices</h2>
        {#if app.cecStaleCount > 0}
          <button class="btn small" onclick={() => void app.removeStaleCec()}>Remove {app.cecStaleCount} stale</button>
        {/if}
      </div>
      <HelpTab directoryOnly />
    </div>
  </section>

  <section class="column" aria-label="Receive support">
    <div class="support-card">
      <div class="card-heading">
        <h2>Your support number</h2>
        {#if available}<span class="online">Online for support</span>{/if}
      </div>
      <p>Share this number with the person helping you.</p>
      {#if number}
        <button class="support-number" disabled={connecting || !local} onclick={() => void copyNumber()}
          aria-label={`Copy your support number ${number}`}>
          <strong>{number}</strong>
          <span>{available ? "Copy number" : "Go online and copy"}</span>
        </button>
      {:else if connecting}
        <p role="status">Getting your support number…</p>
      {/if}
      {#if !available}
        <button class="btn small" disabled={connecting || !local || !isTauri()} onclick={() => void goOnline()}>
          {connecting ? "Going online…" : "Go online for support"}
        </button>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <p>Review their name and approve the request when it arrives.</p>
    </div>
    <div class="support-card">
      <h2>Support access</h2>
      {#each app.cecRequests as request (request.session_id)}
        <div class="access-row">
          <strong>{request.agent_name || "Someone"}</strong>
          <p>{request.want_control ? "Wants to view and control" : "Wants to view"} · Code {request.verification_code}</p>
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
        <p>Incoming requests and saved approvals appear here.</p>
      {/if}
    </div>
  </section>

  <section class="column" aria-label="Device information">
    <div class="support-card">
      <h2 class="device-name">{local ? displayName(local) : specs?.hostname || "This device"}</h2>
      <dl class="specs">
        {#if specs?.cpu.brand || local?.summary?.cpu}
          <dt>CPU</dt><dd>{specs?.cpu.brand || local?.summary?.cpu}{specs?.cpu.cores ? ` · ${specs.cpu.cores} cores` : ""}</dd>
        {/if}
        {#if specs?.memory.total_bytes}
          <dt>RAM</dt><dd>{humanBytes(Math.max(0, specs.memory.total_bytes - specs.memory.available_bytes))} used / {humanBytes(specs.memory.total_bytes)}</dd>
        {:else if local?.summary?.ram_bytes}
          <dt>RAM</dt><dd>{humanBytes(local.summary.ram_bytes)}</dd>
        {/if}
        {#each specs?.gpus ?? [] as gpu, index}
          <dt>{specs && specs.gpus.length > 1 ? `GPU ${index + 1}` : "GPU"}</dt>
          <dd>{gpu.name}{gpu.vram_bytes ? ` · ${humanBytes(gpu.vram_bytes)}` : ""}</dd>
        {/each}
        {#if specs?.board}<dt>Board</dt><dd>{specs.board}</dd>{/if}
        {#if specs?.product || local?.summary?.product}<dt>Model</dt><dd>{specs?.product || local?.summary?.product}</dd>{/if}
      </dl>
      {#if disks.length}
        <div class="storage">
          <h3>Storage</h3>
          {#each disks as disk}
            {@const name = disk.mount || disk.name || "Drive"}
            {@const used = Math.max(0, disk.total_bytes - disk.available_bytes)}
            <div class="disk">
              <span class="disk-name" title={disk.name || name}>{name}{disk.removable ? " (removable)" : ""}</span>
              {#if disk.total_bytes > 0}
                <span class="disk-size">{humanBytes(used)} / {humanBytes(disk.total_bytes)}</span>
                <meter class="disk-usage" min={0} max={disk.total_bytes} value={Math.min(used, disk.total_bytes)}
                  aria-label={`Storage used on ${name}`}></meter>
              {:else}
                <span class="disk-size">Unavailable</span>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
      {#if os || local?.version}
        <div class="device-footer">
          {#if os}<span>{os}</span>{/if}
          {#if local?.version}<span>AllMyStuff {local.version}</span>{/if}
        </div>
      {/if}
      {#if readingSpecs}<p role="status">Reading device information…</p>{/if}
    </div>
  </section>
</div>

<style>
  .support-workspace {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr));
    align-items: start; gap: 0.8rem;
  }
  .column, .support-card { display: grid; gap: 0.65rem; min-width: 0; }
  .support-card {
    padding: 0.9rem; background: var(--surface); border: 1px solid var(--line);
    border-radius: var(--r-md); border-top-color: var(--accent);
  }
  h2, h3, p, dl, dd { margin: 0; }
  h2 { font-size: 0.94rem; color: var(--ink); }
  p, label, dd, .status-row { font-size: 0.8rem; line-height: 1.4; overflow-wrap: anywhere; }
  p { color: var(--ink-soft); }
  label { font-weight: 650; }
  input {
    width: 100%; min-width: 0; padding: 0.48rem 0.55rem; border: 1px solid var(--line-strong);
    border-radius: var(--r-sm); background: var(--bg); color: var(--ink); font: inherit; font-size: 0.85rem;
  }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .card-heading, .status-row, .grant, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0.45rem; }
  .card-heading, .status-row, .grant { justify-content: space-between; }
  .support-card > .btn { justify-self: start; }
  .online { font-size: 0.72rem; color: var(--ok); }
  .support-number {
    display: grid; justify-items: center; gap: 0.25rem; padding: 0.7rem 0.4rem;
    background: var(--accent-soft); border: 1px solid var(--accent); border-radius: var(--r-md); color: var(--ink);
  }
  .support-number strong { white-space: nowrap; font-size: clamp(1.35rem, 3vw, 2rem); font-variant-numeric: tabular-nums; }
  .support-number span { font-size: 0.72rem; color: var(--ink-soft); }
  .access-row { padding: 0.6rem; border-radius: var(--r-sm); background: var(--surface-2); font-size: 0.85rem; }
  .access-row p, .access-row .actions { margin-top: 0.25rem; }
  .device-name { font-size: 1rem; overflow-wrap: anywhere; }
  .specs { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: baseline; gap: 0.32rem 0.8rem; }
  dt, .storage h3 { font-size: 0.7rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-faint); }
  dd { min-width: 0; }
  .storage { display: grid; gap: 0.45rem; padding-top: 0.6rem; border-top: 1px solid var(--line); }
  .disk { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 0.2rem 0.5rem; }
  .disk-name { font-size: 0.8rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .disk-size { font-size: 0.75rem; color: var(--ink-soft); font-variant-numeric: tabular-nums; }
  .disk-usage {
    appearance: none; grid-column: 1 / -1; width: 100%; height: 0.35rem;
    background: var(--bg); border: 1px solid var(--line); border-radius: var(--r-pill); overflow: hidden;
  }
  .disk-usage::-webkit-meter-bar { background: transparent; border: 0; }
  .disk-usage::-webkit-meter-optimum-value { background: var(--accent); border-radius: var(--r-pill); }
  .disk-usage::-moz-meter-bar { background: var(--accent); border-radius: var(--r-pill); }
  .device-footer { display: flex; flex-wrap: wrap; gap: 0.2rem 0.65rem; font-size: 0.72rem; color: var(--ink-faint); }
  .error { color: var(--danger); }
</style>
