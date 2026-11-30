<script lang="ts">
  import { onMount } from "svelte";
  import {
    keepPerformanceReading, mediaRate, meshTrafficRate, performanceChartCeiling, performanceMetrics,
    performanceSampleInterval, processRoles, processUsage, sumReadings, transferTotal,
    sumUsage, type PerformanceMetric, type PerformanceReading, type PerformanceSample, type TransferRate,
  } from "../performance";
  import { app } from "../store.svelte";
  import { isMobile, isTauri, meshNetworks, performanceSample } from "../tauri";
  import { humanBytes, type NetworkSummary } from "../types";
  import type { WorkspaceFeatureId } from "../workspace-features";
  import PerformanceChart from "./PerformanceChart.svelte";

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
  let activeMetric = $state<PerformanceMetric>("cpu");
  let history = $state.raw<PerformanceReading[]>([]);

  const amsColor = "#ef8cce";
  const meshColor = "#65d7c2";
  const metrics = {
    cpu: { name: "CPU", detail: "Share of device capacity", minimum: 0.2, ink: "#94a9ff" },
    memory: { name: "Memory", detail: "Resident memory", minimum: 8 * 1024 ** 2, ink: "#bf9dfb" },
    io: { name: "I/O", detail: "Process reads and writes", minimum: 1024, ink: "#e9be81" },
    network: { name: "Network", detail: "Mesh frames and live media", minimum: 64, ink: "#65d7c2" },
  };

  const processes = $derived(sample ? processUsage(sample, previous) : []);
  const allMyStuff = $derived(processes.filter((process) => process.role.startsWith("ams_")));
  const myOwnMesh = $derived(processes.filter((process) => process.role.startsWith("mesh_")));
  const liveMedia = $derived(sample ? mediaRate(sample, previous) : { received: null, sent: null });
  const applications = $derived(sumTraffic(networkRates.map((row) => row.app)));
  const background = $derived(sumTraffic(networkRates.map((row) => row.background)));
  const latest = $derived(history.at(-1));
  const chartEnd = $derived(latest?.time ?? 0);
  const metricsTitle = $derived(activeMetric === "io" && sample && !sample.process_io_includes_network
    ? "Disk I/O" : metrics[activeMetric].name);
  const activeSeries = $derived([
    { color: amsColor, points: history.map((reading) => ({ time: reading.time, value: reading.ams[activeMetric] })) },
    { color: meshColor, points: history.map((reading) => ({ time: reading.time, value: reading.mesh[activeMetric] })) },
  ]);
  const activeCeiling = $derived(performanceChartCeiling(activeSeries.flatMap(({ points }) => points), metrics[activeMetric].minimum));
  const sparklines = $derived(performanceMetrics.map((id) => {
    const points = history.map((reading) => ({ time: reading.time, value: sumReadings([reading.ams[id], reading.mesh[id]]) }));
    return { id, series: [{ points, color: metrics[id].ink }], ceiling: performanceChartCeiling(points, metrics[id].minimum) };
  }));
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
      const started = performance.now();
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
      const time = performance.now();
      if (!processUnavailable || !meshUnavailable) sampleTime = new Date();
      const ams = sumUsage(allMyStuff);
      const meshProcess = sumUsage(myOwnMesh);
      history = keepPerformanceReading(history, {
        time,
        ams: { cpu: ams.cpu, memory: ams.memory, io: sumReadings([ams.read, ams.write]), network: transferTotal(liveMedia) },
        mesh: { cpu: meshProcess.cpu, memory: meshProcess.memory, io: sumReadings([meshProcess.read, meshProcess.write]),
          network: sumReadings([transferTotal(applications), transferTotal(background)]) },
      });
      timer = window.setTimeout(refresh, Math.max(0, performanceSampleInterval - (time - started)));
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

  function metricValue(id: PerformanceMetric, value: number | null): string {
    if (id === "cpu") return percent(value);
    if (id === "memory") return size(value);
    return rate(value);
  }

  function sumTraffic(rows: readonly TransferRate[]): TransferRate {
    return { received: sumReadings(rows.map((row) => row.received)), sent: sumReadings(rows.map((row) => row.sent)) };
  }
</script>

{#snippet trafficRow(label: string, traffic: TransferRate)}
  <tr><th scope="row">{label}</th><td>{rate(traffic.received)}</td><td>{rate(traffic.sent)}</td></tr>
{/snippet}

{#if desktop}
  <div class="dashboard">
    <header class="toolbar">
      <div class="device-heading">
        <h2>This device</h2>
        <span class="sample-state" class:live={visible && !paused && !app.settingsOpen} aria-label={paused ? "Sampling paused" : "Samples every two seconds"}>
          <span aria-hidden="true"></span>{paused ? "Paused" : "2 s refresh"}
        </span>
      </div>
      <div class="toolbar-actions">
        {#if sampleTime}
          <time datetime={sampleTime.toISOString()} title="Last sample">Updated {sampleTime.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}</time>
        {/if}
        <button class="btn small" onclick={() => (paused = !paused)}>{paused ? "Resume" : "Pause"}</button>
      </div>
    </header>

    {#if processUnavailable}
      <p class="notice" role="status">Process readings are unavailable. Check the AllMyStuff node on this device.</p>
    {/if}

    <div class="overview">
      <div class="metric-list" role="group" aria-label="Performance metrics">
        {#each sparklines as { id, series, ceiling } (id)}
          <button class="metric" class:active={activeMetric === id} aria-pressed={activeMetric === id}
            style:--metric-ink={metrics[id].ink} onclick={() => (activeMetric = id)}>
            <span class="metric-copy">
              <span>{metrics[id].name}</span>
              <strong>{metricValue(id, latest ? sumReadings([latest.ams[id], latest.mesh[id]]) : null)}</strong>
            </span>
            <span class="sparkline" aria-hidden="true"><PerformanceChart {series} end={chartEnd} {ceiling} compact /></span>
          </button>
        {/each}
      </div>

      <section class="panel trend" aria-label={metricsTitle + " history"}>
        <header class="trend-head">
          <div><h2>{metricsTitle}</h2><p>{metrics[activeMetric].detail}</p></div>
          <dl class="legend">
            <div style:--series={amsColor}><dt>AllMyStuff</dt><dd>{metricValue(activeMetric, latest?.ams[activeMetric] ?? null)}</dd></div>
            <div style:--series={meshColor}><dt>MyOwnMesh</dt><dd>{metricValue(activeMetric, latest?.mesh[activeMetric] ?? null)}</dd></div>
          </dl>
        </header>
        <div class="plot-layout">
          <div class="plot">
            <PerformanceChart series={activeSeries} end={chartEnd} ceiling={activeCeiling} />
            {#if !latest || (latest.ams[activeMetric] === null && latest.mesh[activeMetric] === null && !paused && !processUnavailable && !meshUnavailable)}
              <span class="plot-status" role="status">{paused ? "Paused" : sampleTime ? "Waiting for a rate sample…" : "Reading local counters…"}</span>
            {/if}
          </div>
          <div class="y-axis" aria-hidden="true"><span>{metricValue(activeMetric, activeCeiling)}</span><span>{metricValue(activeMetric, 0)}</span></div>
          <div class="x-axis"><span>60 seconds ago</span><span>{paused ? "Last sample" : "Now"}</span></div>
        </div>
      </section>
    </div>

    <div class="breakdown">
      <section class="panel breakdown-panel">
        <header><h2>Processes</h2>
          {#if sample?.total_memory_bytes}
            <p>{size(sample.available_memory_bytes)} of {size(sample.total_memory_bytes)} RAM available</p>
          {/if}
        </header>
        <div class="table-wrap">
          <table aria-label="Process group usage">
            <thead><tr><th scope="col">Process group</th><th scope="col">CPU</th><th scope="col">Memory</th><th scope="col">Read</th><th scope="col">Write</th></tr></thead>
            {#each [{ name: "AllMyStuff", status: serviceLabel, rows: allMyStuff, color: amsColor },
              { name: "MyOwnMesh", status: meshLabel, rows: myOwnMesh, color: meshColor }] as product (product.name)}
              <tbody>
                <tr class="group-row" style:--series={product.color}>
                  <th scope="rowgroup" colspan="5"><span>{product.name}</span><small>{product.status}</small></th>
                </tr>
                {#each product.rows as row (row.role)}
                  <tr>
                    <th scope="row">{processRoles[row.role]} <small>· {row.count}</small></th>
                    <td>{percent(row.cpu)}</td><td>{size(row.memory)}</td><td>{rate(row.read)}</td><td>{rate(row.write)}</td>
                  </tr>
                {:else}
                  <tr><td colspan="5" class="empty">{sample ? "No matching local processes" : "Waiting for process readings"}</td></tr>
                {/each}
              </tbody>
            {/each}
          </table>
        </div>
        <footer class="panel-footer">
          {#if sample?.fleetfiles_budget_bytes != null}
            <p>Fleetfiles budget <strong>{size(sample.fleetfiles_budget_bytes)}</strong></p>
          {/if}
          <div class="actions">
            <button class="btn small" onclick={() => onSelect("remote-control")} title="Change resolution or frame rate in the Remote Control quality menu">Remote control</button>
            <button class="btn small" onclick={() => onSelect("always-on")}>Always On</button>
            <button class="btn small" onclick={() => app.openSettings("files")} title="Adjust storage contributions and maintenance on metered networks">Fleetfiles storage</button>
          </div>
        </footer>
      </section>

      <section class="panel breakdown-panel">
        <header><h2>Network traffic</h2><button class="btn small" onclick={() => onSelect("private-networking")}>Manage meshes</button></header>
        {#if meshUnavailable}<p role="status">MyOwnMesh traffic readings are unavailable.</p>{/if}
        <div class="table-wrap">
          <table aria-label="Network traffic rates">
            <thead><tr><th scope="col">Source</th><th scope="col">Received</th><th scope="col">Sent</th></tr></thead>
            <tbody>
              {@render trafficRow("AMS live screen and audio", liveMedia)}
              {@render trafficRow("Mesh application channels", applications)}
              {@render trafficRow("Background mesh frames", background)}
            </tbody>
          </table>
        </div>
        {#if networkRates.length > 0 && !meshUnavailable}
          <details>
            <summary>Traffic by mesh</summary>
            <div class="table-wrap">
              <table aria-label="Traffic rates by mesh">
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
        <details class="reading-notes">
          <summary>What these readings measure</summary>
          <p>CPU is a share of device capacity. RAM sums resident memory, including shared pages.
            {#if sample?.process_io_includes_network}Windows process I/O includes disk, network, and device operations.{/if}</p>
          <p>AllMyStuff counts encoded screen and audio payloads. MyOwnMesh reports application and background traffic for the daemon AllMyStuff uses. Network rates measure frames and payloads before transport overhead.</p>
        </details>
      </section>
    </div>
  </div>
{:else}
  <p class="notice">Resource readings are available in the Windows, macOS, and Linux desktop app.</p>
{/if}

<style>
  .dashboard { display: grid; gap: 0.65rem; font-variant-numeric: tabular-nums; --plot-bg: color-mix(in oklab, var(--bg) 88%, var(--surface-2)); }
  .toolbar, .device-heading, .toolbar-actions, header, .actions { display: flex; align-items: center; flex-wrap: wrap; gap: 0.35rem 0.65rem; }
  .toolbar, header { justify-content: space-between; }
  .toolbar { padding: 0.1rem 0 0.12rem; }
  h2, p, dd, dl { margin: 0; }
  h2 { font-size: 0.9rem; }
  .device-heading h2 { font-size: 1.03rem; letter-spacing: -0.015em; }
  .sample-state, time, p, small { color: var(--ink-soft); font-size: 0.73rem; }
  .sample-state { display: inline-flex; align-items: center; gap: 0.3rem; }
  .sample-state > span { width: 5px; height: 5px; border-radius: 50%; background: var(--ink-faint); }
  .sample-state.live > span { background: var(--ok); }
  .overview { display: grid; grid-template-columns: minmax(10rem, 11.5rem) minmax(0, 1fr); gap: 0.55rem; min-width: 0; }
  .metric-list { min-width: 0; display: grid; grid-template-rows: repeat(4, 1fr); gap: 0.3rem; }
  .metric { display: grid; grid-template-columns: minmax(0, 1fr) minmax(2.25rem, 38%); align-items: center; gap: 0.35rem; min-width: 0; padding: 0.38rem 0.52rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); text-align: left; cursor: pointer; }
  .metric:hover { background: var(--surface-2); }
  .metric.active { border-color: color-mix(in oklab, var(--metric-ink) 42%, var(--line)); background: color-mix(in oklab, var(--metric-ink) 9%, var(--surface)); box-shadow: inset 2px 0 var(--metric-ink); }
  .metric-copy { min-width: 0; display: grid; gap: 0.15rem; }
  .metric-copy > span { color: var(--ink-soft); font-size: 0.7rem; }
  .metric-copy strong { font-size: 0.95rem; white-space: nowrap; }
  .sparkline { display: block; min-width: 0; height: 1.65rem; }
  .panel, .notice { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); }
  .notice { padding: 0.55rem 0.7rem; }
  .panel { min-width: 0; }
  .trend { display: grid; gap: 0.45rem; padding: 0.6rem 0.72rem 0.4rem; }
  .trend-head h2 { font-size: 1.14rem; letter-spacing: -0.02em; }
  .trend-head p { margin-top: 0.12rem; }
  .legend { display: flex; flex-wrap: wrap; align-items: end; gap: 0.32rem 1.05rem; }
  .legend > div { display: grid; gap: 0.14rem; }
  .legend dt { display: flex; align-items: center; gap: 0.3rem; color: var(--ink-soft); font-size: 0.68rem; }
  .legend dt::before, .group-row th > span::before { content: ""; width: 0.45rem; height: 0.45rem; border-radius: 2px; background: var(--series); flex: none; }
  .legend dd { font-size: 1.02rem; font-weight: 720; }
  .plot-layout { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.18rem 0.35rem; }
  .plot { position: relative; min-width: 0; height: clamp(7rem, 15vh, 10.75rem); background: var(--plot-bg); border: 1px solid var(--line); border-radius: var(--r-sm); }
  .plot-status { position: absolute; inset: 0; display: grid; place-items: center; color: var(--ink-soft); font-size: 0.76rem; pointer-events: none; }
  .x-axis, .y-axis { display: flex; justify-content: space-between; color: var(--ink-faint); font-size: 0.66rem; }
  .y-axis { align-items: start; flex-direction: column; padding: 0.1rem 0; white-space: nowrap; }
  .breakdown { display: grid; grid-template-columns: minmax(0, 1.24fr) minmax(0, 1fr); gap: 0.55rem; align-items: start; }
  .breakdown-panel { overflow: hidden; }
  .breakdown-panel > header { min-height: 2.25rem; padding: 0.32rem 0.64rem; }
  .table-wrap { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; }
  th, td { padding: 0.27rem 0.55rem; border-bottom: 1px solid var(--line); text-align: right; font-size: 0.73rem; }
  th:first-child { text-align: left; padding-left: 0.65rem; }
  td { white-space: nowrap; }
  thead th { color: var(--ink-soft); font-size: 0.68rem; font-weight: 600; background: var(--plot-bg); }
  tbody th { font-weight: 580; }
  tbody tr:not(.group-row):hover { background: color-mix(in oklab, var(--surface-2) 60%, var(--surface)); }
  .group-row th { background: color-mix(in oklab, var(--series) 6%, var(--surface)); }
  .group-row th > span { display: inline-flex; align-items: center; gap: 0.4rem; font-weight: 710; }
  .group-row small { float: right; margin-left: 0.35rem; font-weight: 500; }
  td.empty { text-align: left; padding-left: 0.65rem; color: var(--ink-soft); }
  .panel-footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.38rem; padding: 0.45rem 0.64rem; }
  .panel-footer p { align-self: center; }
  .panel-footer strong { color: var(--ink); margin-left: 0.15rem; }
  details { padding: 0.4rem 0.65rem; }
  details + details { border-top: 1px solid var(--line); }
  summary { width: fit-content; cursor: pointer; font-size: 0.74rem; color: var(--ink-soft); }
  summary:hover { color: var(--ink); }
  details .table-wrap, details p { margin-top: 0.3rem; }
  details p { line-height: 1.4; }
  @media (max-width: 950px) { .breakdown { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 680px) {
    .overview { grid-template-columns: minmax(0, 1fr); }
    .metric-list { grid-template-columns: repeat(4, minmax(0, 1fr)); grid-template-rows: auto; }
    .metric { grid-template-columns: minmax(0, 1fr); }
    .sparkline { height: 1.1rem; }
  }
  @media (max-width: 420px) {
    .metric-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .metric { grid-template-columns: minmax(0, 1fr) minmax(0, 35%); }
  }
</style>
