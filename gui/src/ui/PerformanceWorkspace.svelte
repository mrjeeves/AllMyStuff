<script lang="ts">
  import { onMount } from "svelte";
  import {
    mediaRate, meshTrafficRate, performanceSampleInterval, processRoles, processUsage,
    sumReadings, sumUsage, type PerformanceSample, type TransferRate,
  } from "../performance";
  import { app } from "../store.svelte";
  import { isMobile, isTauri, meshNetworks, performanceSample } from "../tauri";
  import { humanBytes, type NetworkSummary } from "../types";
  import type { WorkspaceFeatureId } from "../workspace-features";

  let { onSelect }: { onSelect: (feature: WorkspaceFeatureId) => void } = $props();

  const desktop = isTauri() && !isMobile();
  let visible = $state(false);
  let paused = $state(false);
  let sample = $state.raw<PerformanceSample>();
  let previous = $state.raw<PerformanceSample>();
  let networkRates = $state.raw<{ network: NetworkSummary; app: TransferRate; background: TransferRate }[]>([]);
  let sampleTime = $state<Date>();
  let processUnavailable = $state(false);
  let meshUnavailable = $state(false);

  const processes = $derived(sample ? processUsage(sample, previous) : []);
  const allMyStuff = $derived(processes.filter((process) => process.role.startsWith("ams_")));
  const myOwnMesh = $derived(processes.filter((process) => process.role.startsWith("mesh_")));
  const liveMedia = $derived(sample ? mediaRate(sample, previous) : { received: null, sent: null });
  const ioLabel = $derived(sample?.process_io_includes_network ? "I/O" : "Disk I/O");
  const serviceLabel = $derived(!app.serviceInfo ? "Checking Always On"
    : app.serviceInfo.running ? "Always On running"
    : app.serviceInfo.installed === false ? "Always On off"
    : app.serviceInfo.running === false ? "Always On stopped" : "Always On status unavailable");
  const meshLabel = $derived(meshUnavailable ? "Daemon unavailable"
    : sampleTime ? `${networkRates.length} joined mesh${networkRates.length === 1 ? "" : "es"}` : "Checking daemon");

  onMount(() => {
    if (!desktop) return;
    const visibility = () => { visible = !document.hidden; };
    visibility();
    document.addEventListener("visibilitychange", visibility);
    void app.loadServiceStatus();
    return () => document.removeEventListener("visibilitychange", visibility);
  });

  function readSample() {
    return Promise.allSettled([
      performanceSample(),
      meshNetworks().then((networks) => ({ networks, time: performance.now() })),
    ]);
  }

  let pending: ReturnType<typeof readSample> | undefined;
  $effect(() => {
    if (!desktop || !visible || paused || app.settingsOpen) return;
    let active = true;
    let timer: number | undefined;
    let lastProcess: PerformanceSample | undefined;
    let lastMeshes: { networks: NetworkSummary[]; time: number } | undefined;

    async function refresh() {
      pending ??= readSample().finally(() => { pending = undefined; });
      const [native, mesh] = await pending;
      if (!active) return;

      processUnavailable = native.status === "rejected";
      meshUnavailable = mesh.status === "rejected";
      if (native.status === "fulfilled") {
        previous = lastProcess;
        sample = lastProcess = native.value;
      } else {
        sample = previous = lastProcess = undefined;
      }
      if (mesh.status === "fulfilled") {
        const seconds = lastMeshes ? (mesh.value.time - lastMeshes.time) / 1000 : 0;
        const prior = new Map(lastMeshes?.networks.map((network) => [network.config_id, network.traffic]));
        networkRates = mesh.value.networks.map((network) => ({
          network, ...meshTrafficRate(network.traffic, prior.get(network.config_id), seconds),
        }));
        lastMeshes = mesh.value;
      } else {
        lastMeshes = undefined;
        networkRates = [];
      }
      if (!processUnavailable || !meshUnavailable) sampleTime = new Date();
      timer = window.setTimeout(refresh, performanceSampleInterval);
    }

    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  });

  function percent(value: number | null): string {
    if (value === null) return "—";
    if (value > 0 && value < 0.01) return "<0.01%";
    return `${Number(value.toFixed(2))}%`;
  }

  function size(value: number | null): string {
    return value === null ? "—" : humanBytes(value);
  }

  function rate(value: number | null): string {
    if (value === null) return "—";
    return value > 0 && value < 1 ? "<1 B/s" : `${humanBytes(value)}/s`;
  }
</script>

{#snippet processCard(title: string, status: string, rows: typeof processes, mesh: boolean)}
  {@const total = sumUsage(rows)}
  <section class="panel product">
    <header><h2>{title}</h2><span>{status}</span></header>
    <dl class="totals">
      <div><dt>CPU</dt><dd>{percent(total.cpu)}</dd></div>
      <div><dt>Memory</dt><dd>{size(total.memory)}</dd></div>
      <div><dt>{ioLabel} read</dt><dd>{rate(total.read)}</dd></div>
      <div><dt>{ioLabel} write</dt><dd>{rate(total.write)}</dd></div>
    </dl>
    {#if rows.length > 0}
      <div class="table-wrap">
        <table aria-label={title + " process usage"}>
          <thead><tr><th scope="col">Process group</th><th scope="col">CPU</th><th scope="col">RAM</th><th scope="col">Read</th><th scope="col">Write</th></tr></thead>
          <tbody>
            {#each rows as row (row.role)}
              <tr>
                <th scope="row">{processRoles[row.role]} <small>· {row.count}</small></th>
                <td>{percent(row.cpu)}</td><td>{size(row.memory)}</td><td>{rate(row.read)}</td><td>{rate(row.write)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if sample}
      <p>No matching local processes reported.</p>
    {/if}
    {#if !mesh}
      {#if sample?.fleetfiles_budget_bytes != null}
        <p>Fleetfiles budget on this device <strong>{size(sample.fleetfiles_budget_bytes)}</strong></p>
      {/if}
      <div class="actions">
        <button class="btn small" onclick={() => onSelect("remote-control")} title="Change resolution or frame rate in the Remote Control quality menu">Remote control</button>
        <button class="btn small" onclick={() => onSelect("always-on")}>Always On</button>
        <button class="btn small" onclick={() => app.openSettings("files")} title="Set storage contributions and pause Fleetfiles maintenance on metered networks">Fleetfiles storage</button>
      </div>
    {/if}
  </section>
{/snippet}

{#snippet trafficRow(label: string, traffic: TransferRate)}
  <tr><th scope="row">{label}</th><td>{rate(traffic.received)}</td><td>{rate(traffic.sent)}</td></tr>
{/snippet}

{#if desktop}
  <div class="dashboard">
    <div class="sample-bar">
      <div>
        <strong>This device</strong>
        <span>{paused ? "Paused" : "Samples every 30 seconds while visible"}</span>
        {#if sampleTime}<time datetime={sampleTime.toISOString()}>Last sample {sampleTime.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}</time>{/if}
      </div>
      <button class="btn small" onclick={() => (paused = !paused)}>{paused ? "Resume" : "Pause"}</button>
    </div>

    {#if processUnavailable}
      <p class="notice" role="status">Process readings are unavailable. Check that this device’s AllMyStuff node is running and up to date.</p>
    {:else if !sample}
      <p class="notice" role="status">Reading local processes…</p>
    {:else if !previous && !paused}
      <p class="notice" role="status">CPU, I/O, and traffic rates appear after two samples.</p>
    {/if}

    <div class="products">
      {@render processCard("AllMyStuff", serviceLabel, allMyStuff, false)}
      {@render processCard("MyOwnMesh", meshLabel, myOwnMesh, true)}
    </div>
    {#if sample && !processUnavailable}
      <p class="metric-note">
        CPU is a share of this device’s capacity. RAM sums resident memory, including shared pages.
        {#if sample.total_memory_bytes > 0}{size(sample.available_memory_bytes)} of {size(sample.total_memory_bytes)} system RAM available.{/if}
        {#if sample.process_io_includes_network}Windows I/O includes disk, network, and device operations.{/if}
      </p>
    {/if}

    <section class="panel network">
      <header><h2>Network traffic</h2><button class="btn small" onclick={() => onSelect("private-networking")}>Manage meshes</button></header>
      {#if meshUnavailable}<p role="status">MyOwnMesh traffic readings are unavailable.</p>{/if}
      <table aria-label="Average network traffic">
        <thead><tr><th scope="col">Source</th><th scope="col">Received</th><th scope="col">Sent</th></tr></thead>
        <tbody>
          {@render trafficRow("AllMyStuff live screen and audio tracks", liveMedia)}
          {@render trafficRow("MyOwnMesh application channels", {
            received: sumReadings(networkRates.map((row) => row.app.received)),
            sent: sumReadings(networkRates.map((row) => row.app.sent)),
          })}
          {@render trafficRow("MyOwnMesh background mesh frames", {
            received: sumReadings(networkRates.map((row) => row.background.received)),
            sent: sumReadings(networkRates.map((row) => row.background.sent)),
          })}
        </tbody>
      </table>
      {#if networkRates.length > 0 && !meshUnavailable}
        <details>
          <summary>Break down by mesh</summary>
          <div class="table-wrap">
            <table aria-label="Average traffic by mesh">
              <thead><tr><th scope="col">Mesh</th><th scope="col">App received</th><th scope="col">App sent</th><th scope="col">Background received</th><th scope="col">Background sent</th></tr></thead>
              <tbody>
                {#each networkRates as { network, app: traffic, background } (network.config_id)}
                  <tr>
                    <th scope="row">{app.isManagedCecMesh(network) ? "Support" : app.meshLabel(network)}</th>
                    <td>{rate(traffic.received)}</td><td>{rate(traffic.sent)}</td>
                    <td>{rate(background.received)}</td><td>{rate(background.sent)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </details>
      {/if}
      <p class="metric-note">Live tracks count encoded screen and audio payloads. Application channels carry files, Sites, consoles, and other mesh apps. MyOwnMesh readings come from the daemon AllMyStuff connects to. Rates measure payload and mesh frames before transport overhead.</p>
    </section>
  </div>
{:else}
  <p class="notice">Resource readings are available in the Windows, macOS, and Linux desktop app.</p>
{/if}

<style>
  .dashboard { display: grid; gap: 0.7rem; font-variant-numeric: tabular-nums; }
  .sample-bar, header, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0.45rem 0.75rem; }
  .sample-bar, header { justify-content: space-between; }
  .sample-bar > div { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0.2rem 0.75rem; }
  .sample-bar span, time, header span { color: var(--ink-soft); font-size: 0.77rem; }
  .products { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(24rem, 100%), 1fr)); gap: 0.7rem; align-items: stretch; }
  .panel, .notice { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); padding: 0.8rem; }
  .panel { min-width: 0; display: flex; flex-direction: column; gap: 0.65rem; }
  h2, dd, p { margin: 0; }
  h2 { font-size: 0.95rem; }
  p, th, td, summary { font-size: 0.77rem; }
  .notice, p, small { color: var(--ink-soft); }
  .totals { margin: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  .totals > div { min-width: 0; padding: 0.55rem; }
  .totals > div + div { border-left: 1px solid var(--line); }
  dt { font-size: 0.72rem; color: var(--ink-soft); margin-bottom: 0.15rem; }
  dd { font-size: clamp(0.76rem, 1.3vw, 0.95rem); font-weight: 750; overflow-wrap: anywhere; }
  .table-wrap { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; }
  th, td { padding: 0.38rem 0.42rem; border-bottom: 1px solid var(--line); text-align: right; }
  th:first-child { text-align: left; }
  td { white-space: nowrap; }
  thead th { color: var(--ink-soft); font-weight: 600; }
  tbody th { font-weight: 650; }
  .actions { margin-top: auto; }
  .metric-note { color: var(--ink-soft); line-height: 1.45; }
  summary { width: fit-content; cursor: pointer; color: var(--accent); }
  details .table-wrap { margin-top: 0.35rem; }
  @media (max-width: 480px) {
    .totals { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .totals > div:nth-child(3) { border-left: 0; }
    .totals > div:nth-child(n + 3) { border-top: 1px solid var(--line); }
  }
</style>
