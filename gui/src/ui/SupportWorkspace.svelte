<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { app } from "../store.svelte";
  import { clipboardWrite, deviceSupport, isMobile, isTauri, machineSpecs, onBackendReady, type CecScope } from "../tauri";
  import { displayName, humanBytes, type MachineSpecs } from "../types";
  import DriveUsageMeter from "./DriveUsageMeter.svelte";
  import LocalToolboxCard from "./LocalToolboxCard.svelte";

  let { performance }: { performance?: Snippet } = $props();

  let specs = $state<MachineSpecs | null>(null);
  let readingSpecs = $state(false);
  let supportNumber = $state("");
  let error = $state("");
  let discoveryAttempt = $state(0);
  const desktop = isTauri();
  const local = $derived(app.localNode);
  const disks = $derived([...(specs?.disks ?? [])].sort((a, b) => Number(a.removable) - Number(b.removable)));
  const os = $derived(specs?.os || local?.summary?.os);
  const number = $derived(supportNumber.replace(/(\d{3})(?=\d)/g, "$1 "));
  const scopeLabels: Record<CecScope, string> = {
    once: "This session only", three_hours: "Approved for 3 hours", forever: "Always approved",
  };

  onMount(() => {
    // The sidebar refreshes the directory when open. With it collapsed,
    // refresh here so receiving support can still show current approvals.
    if (!app.sidebarOpen) void app.loadCec();
    if (!desktop) return;
    let mounted = true;
    let stopWatching = () => {};
    void onBackendReady(() => { discoveryAttempt += 1; }).then((stop) => {
      if (mounted) stopWatching = stop;
      else stop();
    }).catch((reason) => console.warn("Could not watch the Support backend:", reason));
    return () => {
      mounted = false;
      stopWatching();
    };
  });

  $effect(() => {
    // Re-read after the desktop finishes attaching to its node on a cold start.
    const ready = app.backendConnected;
    if (!desktop || (!ready && !local)) return;
    let current = true;
    readingSpecs = true;
    void machineSpecs().then((value) => {
      if (!current) return;
      specs = value;
      readingSpecs = false;
    });
    return () => { current = false; };
  });

  $effect(() => {
    void discoveryAttempt;
    supportNumber = "";
    error = "";
    if (!desktop || !app.backendConnected) return;
    let current = true;
    // The node makes the number reachable as part of reading device support.
    void deviceSupport("this").then((status) => {
      if (!current) return;
      if (status.enabled && status.supportId) supportNumber = status.supportId;
      else error = "Support couldn’t get a number for this device.";
    }).catch((reason) => {
      if (current) error = reason instanceof Error ? reason.message : String(reason);
    });
    return () => { current = false; };
  });

  async function copyNumber() {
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
  <section class="column" aria-label="Receive support">
    <div class="support-card">
      <div class="card-heading">
        <h2>Your support number</h2>
        {#if number}<span class="online">Ready for requests</span>{/if}
      </div>
      <p>Share this number with the person helping you.</p>
      {#if number}
        <button class="support-number" onclick={() => void copyNumber()}
          aria-label={`Copy your support number ${number}`}>
          <strong>{number}</strong>
          <span>Copy number</span>
        </button>
      {:else if error}
        <p class="error" role="alert">{error}</p>
        <button class="btn small" onclick={() => { discoveryAttempt += 1; }}>Try again</button>
      {:else if desktop}
        <p role="status">{app.backendConnected ? "Getting your support number…" : "Waiting for AllMyStuff to connect…"}</p>
      {:else}
        <p>Open Support in the AllMyStuff app to get your number.</p>
      {/if}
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
    {#if desktop && !isMobile()}<LocalToolboxCard />{/if}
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
          <dd>
            {gpu.name}{gpu.vram_bytes ? ` · ${humanBytes(gpu.vram_bytes)}` : ""}
            {#if gpu.kind === "discrete" || gpu.link_width != null || gpu.primary_monitor === true}
              {@const reduced = gpu.link_width != null && gpu.max_link_width != null && gpu.link_width < gpu.max_link_width}
              <div class="gpu-details">
                {#if gpu.kind === "discrete" || gpu.link_width != null}
                  <div class:reduced>
                    <span>PCIe link</span>
                    <span>{gpu.link_width == null ? "Unavailable" : `PCIe ×${gpu.link_width}`}{reduced ? ` of ×${gpu.max_link_width}` : ""}</span>
                  </div>
                {/if}
                <div>
                  <span>Monitor</span>
                  <span>{gpu.primary_monitor === true ? "Primary monitor connected"
                    : gpu.primary_monitor_adapter ? `Primary monitor on ${gpu.primary_monitor_adapter}`
                    : "Primary monitor unavailable"}</span>
                </div>
              </div>
            {/if}
          </dd>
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
                <span class="disk-usage">
                  <DriveUsageMeter {name} used={Math.min(used, disk.total_bytes)} total={disk.total_bytes} />
                </span>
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
    {@render performance?.()}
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
  h2 { font-size: calc(0.94 * var(--ui-font-unit, 1rem)); color: var(--ink); }
  p, dd { font-size: calc(0.8 * var(--ui-font-unit, 1rem)); line-height: 1.4; overflow-wrap: anywhere; }
  p { color: var(--ink-soft); }
  .card-heading, .grant, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0.45rem; }
  .card-heading, .grant { justify-content: space-between; }
  .support-card > .btn { justify-self: start; }
  .online { font-size: calc(0.72 * var(--ui-font-unit, 1rem)); color: var(--ok); }
  .support-number {
    display: grid; justify-items: center; gap: 0.25rem; padding: 0.7rem 0.4rem;
    background: var(--accent-soft); border: 1px solid var(--accent); border-radius: var(--r-md); color: var(--ink);
  }
  .support-number strong { white-space: nowrap; font-size: clamp(1.35rem, 3vw, 2rem); font-variant-numeric: tabular-nums; }
  .support-number span { font-size: calc(0.72 * var(--ui-font-unit, 1rem)); color: var(--ink-soft); }
  .access-row { padding: 0.6rem; border-radius: var(--r-sm); background: var(--surface-2); font-size: calc(0.85 * var(--ui-font-unit, 1rem)); }
  .access-row p, .access-row .actions { margin-top: 0.25rem; }
  .device-name { font-size: calc(1 * var(--ui-font-unit, 1rem)); overflow-wrap: anywhere; }
  .specs { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: baseline; gap: 0.32rem 0.8rem; }
  dt, .storage h3 { font-size: calc(0.7 * var(--ui-font-unit, 1rem)); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-faint); }
  dd { min-width: 0; }
  .gpu-details {
    display: grid; gap: 0.22rem; margin-top: 0.25rem; padding-inline-start: 0.62rem;
    border-inline-start: 1px solid var(--line); color: var(--ink-soft);
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
  }
  .gpu-details > div { display: grid; grid-template-columns: 5.1em minmax(0, 1fr); gap: 0.45rem; }
  .gpu-details > div > :first-child { color: var(--ink-faint); font-weight: 600; }
  .gpu-details .reduced > :last-child { color: var(--warn); }
  .storage { display: grid; gap: 0.45rem; padding-top: 0.6rem; border-top: 1px solid var(--line); }
  .disk { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 0.2rem 0.5rem; }
  .disk-name { font-size: calc(0.8 * var(--ui-font-unit, 1rem)); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .disk-size { font-size: calc(0.75 * var(--ui-font-unit, 1rem)); color: var(--ink-soft); font-variant-numeric: tabular-nums; }
  .disk-usage { grid-column: 1 / -1; }
  .device-footer { display: flex; flex-wrap: wrap; gap: 0.2rem 0.65rem; font-size: calc(0.72 * var(--ui-font-unit, 1rem)); color: var(--ink-faint); }
  .error { color: var(--danger); }
</style>
