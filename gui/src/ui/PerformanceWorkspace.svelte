<script lang="ts">
  import { builtInKey } from "../app-options.svelte";
  import { ramUsage } from "../types";
  import BrowserHealth from "./BrowserHealth.svelte";
  import { frame } from "../window-frame.svelte";
  import WindowControls from "./WindowControls.svelte";
  import WindowIcon from "./WindowIcon.svelte";
  import { onMount } from "svelte";
  import {
    busiestGpuEngine, gpuPercent, hottestPerformanceTemperature, performanceChartGrid, performanceHistoryWindow, performanceMetrics, performancePercent, performanceStorageUsed, performanceTemperature,
    performanceTrendCeiling, performanceTrendValue, processRoles, temperatureColor, temperaturePlotBounds,
    type PerformanceMetric, type TransferRate,
  } from "../performance";
  import type { PerformanceMonitor } from "../performance-monitor.svelte";
  import { performancePreferences } from "../performance-settings.svelte";
  import { app } from "../store.svelte";
  import { isMobile, isTauri, openExternal, openPerformanceWindow, performancePawnIo, type PerformancePawnIo } from "../tauri";
  import { humanBytes } from "../types";
  import PerformanceChart from "./PerformanceChart.svelte";
  import PerformanceScopeToggle from "./PerformanceScopeToggle.svelte";
  import TemperatureReadout from "./PerformanceTemperature.svelte";
  import PerformanceThermometer from "./PerformanceThermometer.svelte";
  import FleetfilesCapacityBar from "./FleetfilesCapacityBar.svelte";
  import TrafficCapturePanel from "./TrafficCapturePanel.svelte";

  let { onNetworking = () => app.openTask("networking"),
    onSettings = () => app.openAppSettings(builtInKey("performance")),
    monitor, onCompact, activeMetric = $bindable<PerformanceMetric>("cpu") }: {
    onNetworking?: () => void;
    onSettings?: () => void;
    monitor: PerformanceMonitor;
    onCompact?: () => void;
    activeMetric?: PerformanceMetric;
  } = $props();

  const desktop = isTauri() && !isMobile();
  const axisTicks = Array.from({ length: performanceChartGrid.divisions + 1 }, (_, row) =>
    1 - row / performanceChartGrid.divisions,
  );

  const amsColor = "#ef8cce";
  const meshColor = "#65d7c2";
  const gpuColors = ["#69c3fb", "#d5a3fa", "#76d4b0", "#e9be81"];
  const metrics = {
    cpu: { name: "CPU", detail: "Share of device capacity", minimum: 0.2, ink: "#94a9ff" },
    memory: { name: "Memory", detail: "Resident memory", minimum: 8 * 1024 ** 2, ink: "#bf9dfb" },
    gpu: { name: "GPU", detail: "GPU activity for each process group", minimum: 0.2, ink: "#69c3fb" },
    fleetfiles: { name: "Fleetfiles", detail: "Local storage and Fleetfiles allocation", minimum: 1, ink: "#e9be81" },
    network: { name: "Network", detail: "Mesh frames and live media", minimum: 64, ink: "#65d7c2" },
  };

  const unavailable: TransferRate = { received: null, sent: null };
  const reading = $derived(monitor.dashboardLatest);
  const scope = $derived(monitor.scope);
  const system = $derived(scope === "system");
  const privateResident = $derived(reading?.point.privateResidentMemory ?? false);
  const paused = $derived(monitor.paused);
  const temperatures = $derived(monitor.dashboardTemperatures);
  const plotTemperatureMetric = $derived(activeMetric === "network" ? null
    : activeMetric === "fleetfiles" ? "storage" : activeMetric);
  const plotTemperature = $derived(plotTemperatureMetric ? performanceTemperature(temperatures, plotTemperatureMetric) : undefined);
  const cpuPackage = $derived(hottestPerformanceTemperature(temperatures, "cpu_package"));
  let pawnio = $state<PerformancePawnIo | null>(null);
  let pawnioBusy = $state(false);
  const thermalGroups = [
    { label: "CPU", kind: "cpu" },
    { label: "GPU", kind: "gpu" },
    { label: "Storage", kind: "storage" },
    { label: "Memory", kind: "memory" },
  ] as const;
  const thermalSummary = $derived(thermalGroups.map(({ label, kind }) => ({
    label,
    hottest: performanceTemperature(temperatures, kind),
  })));
  const sample = $derived(reading?.sample);
  const allMyStuff = $derived(reading?.allMyStuff ?? []);
  const myOwnMesh = $derived(reading?.myOwnMesh ?? []);
  const liveMedia = $derived(reading?.liveMedia ?? unavailable);
  const applications = $derived(reading?.applications ?? unavailable);
  const background = $derived(reading?.background ?? unavailable);
  const networkRates = $derived(reading?.networkRates ?? []);
  const processUnavailable = $derived(reading?.processUnavailable ?? false);
  const meshUnavailable = $derived(reading?.meshUnavailable ?? false);
  const sampleTime = $derived(reading?.sampledAt);
  const latest = $derived(reading?.point);
  const storageUsed = $derived(performanceStorageUsed(latest?.fleetfiles, scope));
  const metricName = $derived(system && activeMetric === "fleetfiles" ? "Storage" : metrics[activeMetric].name);
  const metricDetail = $derived(system ? {
    cpu: "Whole-device CPU usage",
    memory: "Physical memory in use",
    gpu: "Graphics adapter utilization",
    network: "System network interface traffic",
    fleetfiles: "Usage across local writable volumes",
  }[activeMetric] : activeMetric === "memory" && privateResident ? "Private resident RAM" : metrics[activeMetric].detail);
  const chartEnd = $derived(latest?.time ?? 0);
  const history = $derived(monitor.dashboardHistory.filter(({ time }) => time >= chartEnd - performanceHistoryWindow));
  const thermal = $derived.by(() => {
    const metric = plotTemperatureMetric;
    if (!metric) return undefined;
    const range = performancePreferences.current[metric];
    const points = monitor.dashboardThermalHistory
      .filter(({ time }) => time >= chartEnd - performanceHistoryWindow && time <= chartEnd)
      .map(({ time, readings }) => {
        const sensor = readings && performanceTemperature(readings, metric);
        return {
          time,
          value: sensor ? sensor.celsius : null,
          color: sensor ? temperatureColor(sensor.celsius, range) : undefined,
          sensor: sensor?.label ?? undefined,
        };
      });
    return { ...temperaturePlotBounds(range), points };
  });
  const scrubber = $derived({
    samples: history,
    format: (value: number | null) => metricValue(activeMetric, value),
  });
  const gpuAdapters = $derived((latest?.gpuAdapters ?? []).map((adapter, index) => ({
    ...adapter, color: gpuColors[index % gpuColors.length],
  })));
  const activeSeries = $derived.by(() => {
    const metric = activeMetric;
    if (metric === "fleetfiles") return [];
    if (system && metric === "gpu") return gpuAdapters.map((adapter) => ({
      color: adapter.color,
      label: adapter.name,
      points: history.map(({ time, gpuAdapters }) => ({
        time, value: gpuAdapters.find(({ id }) => id === adapter.id)?.percent ?? null,
      })),
    }));
    if (system) return [{ color: metrics[metric].ink, label: "System", points: history.map(({ time, system }) => ({ time, value: system[metric] })) }];
    return [
      { color: amsColor, label: "AllMyStuff", points: history.map(({ time, ams }) => ({ time, value: ams[metric] })) },
      { color: meshColor, label: "MyOwnMesh", points: history.map(({ time, mesh }) => ({ time, value: mesh[metric] })) },
    ];
  });
  const activeCeiling = $derived(activeMetric === "fleetfiles" ? 1 : performanceTrendCeiling(
    latest, activeMetric, scope, activeSeries.flatMap(({ points }) => points), metrics[activeMetric].minimum,
  ));
  const hasReading = $derived(activeSeries.some(({ points }) => points.at(-1)?.value != null));
  const sparklines = $derived(performanceMetrics.map((id) => {
    if (id === "fleetfiles") return { id };
    const points = history.map((reading) => ({ time: reading.time, value: performanceTrendValue(reading, id, scope) }));
    return { id, series: [{ points, color: metrics[id].ink }], ceiling: performanceTrendCeiling(latest, id, scope, points, metrics[id].minimum) };
  }));
  const serviceLabel = $derived(!app.serviceInfo ? "Checking Always On"
    : app.serviceInfo.running ? "Always On running"
    : app.serviceInfo.installed === false ? "Always On off"
    : app.serviceInfo.running === false ? "Always On stopped" : "Always On status unavailable");
  const meshLabel = $derived(meshUnavailable ? "Daemon unavailable"
    : sampleTime ? `${networkRates.length} joined mesh${networkRates.length === 1 ? "" : "es"}` : "Checking daemon");

  onMount(() => {
    if (!desktop) return;
    void app.loadServiceStatus();
    void checkPawnio();
    window.addEventListener("focus", checkPawnio);
    return () => window.removeEventListener("focus", checkPawnio);
  });

  async function checkPawnio() {
    if (!desktop || pawnioBusy || pawnio === "restart") return;
    const status = await performancePawnIo().catch(() => undefined);
    if (pawnioBusy || status === undefined || status === pawnio) return;
    const refreshCpu = status === "installed" && (pawnio === "missing" || pawnio === "download");
    pawnio = status;
    if (refreshCpu) await monitor.refreshCpuTemperature();
  }

  async function installPawnio() {
    if (pawnioBusy) return;
    pawnioBusy = true;
    try {
      pawnio = await performancePawnIo(true);
      if (pawnio === "download") {
        await openExternal("https://pawnio.eu/");
      } else if (pawnio === "installed") {
        await monitor.refreshCpuTemperature();
      }
    } catch (error) {
      app.toast("warn", String(error));
    } finally {
      pawnioBusy = false;
    }
  }

  function popOut() {
    void openPerformanceWindow().catch((error) => app.toast("warn", `Couldn't open Performance window: ${String(error)}`));
  }

  function size(value: number | null): string {
    return value === null ? "—" : humanBytes(value);
  }

  function rate(value: number | null): string {
    if (value === null) return "—";
    return value > 0 && value < 1 ? "<1 B/s" : `${humanBytes(value)}/s`;
  }

  function metricValue(id: PerformanceMetric, value: number | null): string {
    if (id === "cpu" || id === "gpu") return performancePercent(value);
    if (id === "memory" || id === "fleetfiles") return size(value);
    return rate(value);
  }

</script>

{#snippet trafficRow(label: string, traffic: TransferRate)}
  <tr><th scope="row">{label}</th><td>{rate(traffic.received)}</td><td>{rate(traffic.sent)}</td></tr>
{/snippet}

{#if desktop || app.browserWorkspace}
  <div class="dashboard" class:browser={!!app.browserWorkspace}>
    <header class="toolbar" class:framed={!!onCompact && frame.visible} data-tauri-drag-region={onCompact ? frame.drag : undefined}>
      <div class="device-heading" data-tauri-drag-region={onCompact ? frame.deepDrag : undefined}>
        {#if onCompact && frame.visible}<WindowIcon id="performance" />{/if}
        <h2>This device</h2>
        <span class="sample-state" class:live={monitor.foreground}>
          <span aria-hidden="true"></span>{paused ? "Paused" : `${monitor.interval / 1000} s refresh`}
        </span>
      </div>
      {#if desktop}<PerformanceScopeToggle {scope} onChange={monitor.setScope} />{/if}
      <div class="toolbar-actions" data-tauri-drag-region={onCompact ? frame.drag : undefined}>
        {#if sampleTime}
          <time datetime={sampleTime.toISOString()} title="Last sample">{sampleTime.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" })}</time>
        {/if}
        <button class="btn small" onclick={monitor.togglePause}>{paused ? "Resume" : "Pause"}</button>
        <button class="btn small" onclick={onSettings}>App settings</button>
        {#if desktop}
        {#if onCompact}
          <button class="btn small" onclick={onCompact}>Compact</button>
          <WindowControls compact />
        {:else}
          <button class="btn small" onclick={popOut}>Pop out</button>
        {/if}
        {/if}
      </div>
    </header>

    {#if desktop && processUnavailable}
      <p class="notice" role="status">Process readings are unavailable. Check the AllMyStuff node on this device.</p>
    {/if}

    <div class="overview">
      {#if desktop}
      <div class="metric-list" role="group" aria-label="Performance metrics">
        {#each sparklines as spark (spark.id)}
          {@const id = spark.id}
          {@const sensor = id === "network" ? undefined : performanceTemperature(temperatures, id === "fleetfiles" ? "storage" : id)}
          <button class="metric" class:active={activeMetric === id} aria-pressed={activeMetric === id}
            style:--metric-ink={metrics[id].ink} onclick={() => (activeMetric = id)}>
            <span class="metric-copy">
              <span class="metric-label">
                <span>{system && id === "fleetfiles" ? "Storage" : metrics[id].name}</span>
                {#if sensor}<TemperatureReadout {sensor} />{/if}
              </span>
              {#if id === "memory"}
                <strong class="ram">{ramUsage(performanceTrendValue(latest, id, scope), latest?.systemMemoryTotal)}</strong>
              {:else}
                <strong>{metricValue(id, id === "fleetfiles" ? storageUsed : performanceTrendValue(latest, id, scope))}</strong>
              {/if}
            </span>
            <span class="sparkline" class:storage-track={id === "fleetfiles"} aria-hidden="true">
              {#if spark.id === "fleetfiles"}
                <FleetfilesCapacityBar storage={latest?.fleetfiles} {scope} />
              {:else}
                <PerformanceChart series={spark.series} end={chartEnd} ceiling={spark.ceiling} compact />
              {/if}
            </span>
          </button>
        {/each}
      </div>

      {/if}
      <section class="panel trend" aria-label={metricName + (activeMetric === "fleetfiles" ? " capacity" : " history")}>
        <header class="trend-head">
          <div><h2>{metricName}</h2><p>{metricDetail}</p></div>
          {#if activeMetric !== "fleetfiles"}
          <dl class="legend">
            {#if system && activeMetric === "gpu"}
              {#each gpuAdapters as adapter (adapter.id)}
                <div style:--series={adapter.color} title={adapter.engine}><dt>{adapter.name}</dt><dd>{performancePercent(adapter.percent)}</dd></div>
              {/each}
            {:else if system}
            <div style:--series={metrics[activeMetric].ink}><dt>System</dt><dd>{metricValue(activeMetric, performanceTrendValue(latest, activeMetric, scope))}</dd></div>
            {:else}
            {#if desktop}<div style:--series={amsColor}><dt>AllMyStuff</dt><dd>{metricValue(activeMetric, latest?.ams[activeMetric] ?? null)}</dd></div>{/if}
            <div style:--series={meshColor}><dt>MyOwnMesh</dt><dd>{metricValue(activeMetric, latest?.mesh[activeMetric] ?? null)}</dd></div>
            {/if}
          </dl>
          {/if}
        </header>
        <div class="plot-layout" class:capacity-view={activeMetric === "fleetfiles"} class:with-temperature={plotTemperature}>
          {#if plotTemperature && plotTemperatureMetric}
            <div class="plot-temperature">
              <PerformanceThermometer sensor={plotTemperature} range={performancePreferences.current[plotTemperatureMetric]} />
            </div>
          {/if}
          {#if activeMetric === "fleetfiles"}
            <div class="plot-capacity">
              <FleetfilesCapacityBar storage={latest?.fleetfiles} {scope} details />
            </div>
          {:else}
            <div class="plot">
              <PerformanceChart series={activeSeries} end={chartEnd} ceiling={activeCeiling} {thermal} {scrubber} />
              {#if activeMetric === "gpu" && latest && !hasReading && !paused}
                <span class="plot-status" role="status">GPU readings unavailable</span>
              {:else if !latest || (!hasReading && !paused && !processUnavailable && (system || !meshUnavailable))}
                <span class="plot-status" role="status">{paused ? "Paused" : sampleTime ? "Waiting for a rate sample…" : "Reading local counters…"}</span>
              {/if}
            </div>
            <div class="y-axis" style:--plot-inset={`${performanceChartGrid.inset}px`} aria-hidden="true">
              {#each axisTicks as fraction (fraction)}
                <span>{metricValue(activeMetric, activeCeiling * fraction)}</span>
              {/each}
            </div>
            <div class="x-axis"><span>60 seconds ago</span><span>{paused ? "Last sample" : "Now"}</span></div>
          {/if}
        </div>
      </section>
    </div>

    {#if desktop}
    <details class="panel thermal-panel" ontoggle={(event) => {
      if (event.currentTarget.open) void checkPawnio();
    }}>
      <summary>
        <span class="thermal-heading">Temperatures</span>
        <span class="thermal-summary">
          {#each thermalSummary as { label, hottest } (label)}
            <span class="thermal-reading" class:unavailable={!hottest} title={hottest?.label ?? `${label} temperature unavailable`}>
              <span>{label}</span><strong>{#if hottest}<TemperatureReadout sensor={hottest} />{:else}—{/if}</strong>
            </span>
          {/each}
        </span>
      </summary>
      {#if temperatures.length || pawnio}
        <div class="table-wrap">
          <table aria-label="Hardware temperature readings">
            <thead><tr><th scope="col">Sensor</th><th scope="col">Source</th><th scope="col">Temperature</th></tr></thead>
            <tbody>
              {#if pawnio && !cpuPackage}
                <tr>
                  <th scope="row">CPU package</th>
                  <td>PawnIO</td>
                  <td>
                    {#if pawnio === "missing" || pawnio === "download"}
                      <button class="btn small" type="button" onclick={() => void installPawnio()} disabled={pawnioBusy}>
                        {pawnioBusy ? "Opening setup…" : pawnio === "download" ? "Get PawnIO" : "Install PawnIO"}
                      </button>
                    {:else if pawnio === "restart"}
                      Restart Windows to finish setup
                    {:else}
                      <span title="The CPU sensor could not be read. Try with Always On running.">Unavailable</span>
                    {/if}
                  </td>
                </tr>
              {/if}
              {#each temperatures as sensor}
                <tr><th scope="row">{sensor.label}</th><td>{sensor.source ?? "System"}</td><td><TemperatureReadout {sensor} /></td></tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <p class="thermal-empty">No temperature readings available.</p>
      {/if}
    </details>

    {/if}
    <div class="breakdown">
      {#if desktop}
      <section class="panel breakdown-panel">
        <header><h2>Processes</h2></header>
        <div class="table-wrap">
          <table aria-label="Process group usage">
            <thead><tr><th scope="col">Process group</th><th scope="col">CPU</th><th scope="col" title={privateResident ? "Private resident RAM" : "Resident memory including shared pages"}>{privateResident ? "Private RAM" : "Memory"}</th><th scope="col">GPU</th></tr></thead>
            {#each [{ name: "AllMyStuff", status: serviceLabel, rows: allMyStuff, color: amsColor },
              { name: "MyOwnMesh", status: meshLabel, rows: myOwnMesh, color: meshColor }] as product (product.name)}
              <tbody>
                <tr class="group-row" style:--series={product.color}>
                  <th scope="rowgroup" colspan="4"><span>{product.name}</span><small>{product.status}</small></th>
                </tr>
                {#each product.rows as row (row.role)}
                  <tr>
                    <th scope="row">{processRoles[row.role]} <small>· {row.count}</small></th>
                    <td>{performancePercent(row.cpu)}</td><td>{size(row.memory)}</td>
                    <td title={busiestGpuEngine(row.gpu)?.name ?? (row.gpu === null ? "GPU readings unavailable" : undefined)}>{performancePercent(gpuPercent(row.gpu))}</td>
                  </tr>
                {:else}
                  <tr><td colspan="4" class="empty">{sample ? "No matching local processes" : "Waiting for process readings"}</td></tr>
                {/each}
              </tbody>
            {/each}
          </table>
        </div>
        <details class="process-io" open>
          <summary>{sample?.process_io_includes_network ? "Combined process I/O" : "Combined drive I/O"}</summary>
          <dl>
            <div><dt>Read</dt><dd>{rate(sample?.process_io?.read_bytes_per_second ?? null)}</dd></div>
            <div><dt>Write</dt><dd>{rate(sample?.process_io?.write_bytes_per_second ?? null)}</dd></div>
          </dl>
        </details>
      </section>

      {/if}
      <section class="panel breakdown-panel">
        <header><h2>{system ? "App network traffic" : "Network traffic"}</h2><button class="btn small" onclick={onNetworking}>Manage meshes</button></header>
        {#if meshUnavailable}<p role="status">MyOwnMesh traffic readings are unavailable.</p>{/if}
        <div class="table-wrap">
          <table aria-label="Network traffic rates">
            <thead><tr><th scope="col">Source</th><th scope="col">Received</th><th scope="col">Sent</th></tr></thead>
            <tbody>
              {#if desktop}{@render trafficRow("AMS live screen and audio", liveMedia)}{/if}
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
        <details>
          <summary>Traffic over time</summary>
          <TrafficCapturePanel />
        </details>
        {#if app.browserWorkspace}<BrowserHealth />{/if}
        <details class="reading-notes">
          <summary>What these readings measure</summary>
          {#if app.browserWorkspace}
            <p>Browser readings count sent and received WebRTC data channel frames, including screen frames. Signaling events are counted separately.</p>
          {:else}
          <p>CPU is a share of device capacity. {privateResident
            ? "Private resident RAM counts physical memory private to these processes. A dash indicates an unavailable total."
            : "Process RAM sums resident memory, including shared pages."}</p>
          <p>AllMyStuff counts encoded screen and audio payloads. MyOwnMesh reports application and background traffic for the daemon AllMyStuff uses. Network rates measure frames and payloads before transport overhead.</p>
          {/if}
        </details>
      </section>
    </div>
  </div>
{:else}
  <p class="notice">Resource readings are available in the Windows, macOS, and Linux desktop app.</p>
{/if}

<style>
  .dashboard.browser .overview, .dashboard.browser .breakdown { grid-template-columns: minmax(0, 1fr); }

  .dashboard {
    display: grid;
    gap: 0.78rem;
    font-size: var(--performance-font-unit, 1rem);
    font-variant-numeric: tabular-nums;
    --ink-soft: color-mix(in oklab, var(--ink) 87%, var(--bg));
    --plot-bg: color-mix(in oklab, var(--bg) 88%, var(--surface-2));
  }
  .toolbar, .device-heading, .toolbar-actions, header { display: flex; align-items: center; flex-wrap: wrap; gap: 0.35rem 0.65rem; }
  .toolbar, header { justify-content: space-between; }
  .toolbar { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); padding: 0.1rem 0 0.12rem; }
  .toolbar-actions { justify-content: flex-end; }
  .toolbar.framed {
    display: flex;
    flex-wrap: nowrap;
    user-select: none;
    position: sticky;
    top: -.72rem;
    z-index: 5;
    background: var(--bg);
    margin: -.72rem -.72rem 0;
    padding: 0 0 0 .72rem;
    border-bottom: 1px solid var(--line);
  }
  :global(html.mac-titlebar) .toolbar.framed { padding-inline: var(--traffic-lights) .72rem; }
  .framed .device-heading { flex: 1; min-width: 25px; min-height: 48px; }
  .dashboard:has(.framed) { grid-template-columns: minmax(0, 1fr); }
  .framed .toolbar-actions { align-self: stretch; flex-wrap: nowrap; margin-left: auto; }
  @media (width < 720px) {
    .toolbar.framed { --performance-control-font-unit: min(1rem, 18px); }
    .framed, .framed .toolbar-actions { gap: 6px; }
    .framed .toolbar-actions button { padding-inline: 7px; }
  }
  @media (width < 840px) {
    .framed .toolbar-actions time, .framed .sample-state { display: none; }
  }
  @media (width < 680px) {
    .framed .device-heading h2 { display: none; }
  }
  .toolbar-actions time { white-space: nowrap; }
  .dashboard :global(.btn.small) { font-size: calc(0.78 * var(--performance-font-unit, 1rem)); }
  .toolbar-actions :global(.btn.small) { font-size: calc(0.78 * var(--performance-control-font-unit, var(--performance-font-unit, 1rem))); }
  h2, p, dd, dl { margin: 0; }
  h2 { font-size: var(--performance-font-unit, 1rem); }
  .device-heading h2 { font-size: calc(1.14 * var(--performance-font-unit, 1rem)); letter-spacing: -0.015em; }
  .sample-state, time, p, small { color: var(--ink-soft); font-size: calc(0.79 * var(--performance-font-unit, 1rem)); }
  .sample-state { display: inline-flex; align-items: center; gap: 0.3rem; }
  .sample-state > span { width: 5px; height: 5px; border-radius: 50%; background: var(--ink-faint); }
  .sample-state.live > span { background: var(--ok); }
  .overview { display: grid; grid-template-columns: minmax(10rem, calc(11.5 * var(--performance-font-unit, 1rem))) minmax(0, 1fr); gap: 0.54rem; min-width: 0; }
  .metric-list { min-width: 0; display: grid; grid-auto-rows: 1fr; gap: 0.36rem; }
  .metric { display: grid; grid-template-columns: minmax(0, 1fr) minmax(2.25rem, 36%); align-items: center; gap: 0.35rem; min-width: 0; padding: 0.42rem 0.56rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface); color: var(--ink); text-align: left; cursor: pointer; }
  .metric:hover { background: var(--surface-2); }
  .metric.active { border-color: color-mix(in oklab, var(--metric-ink) 42%, var(--line)); background: color-mix(in oklab, var(--metric-ink) 9%, var(--surface)); box-shadow: inset 2px 0 var(--metric-ink); }
  .metric-copy { min-width: 0; display: grid; gap: 0.15rem; }
  .metric-copy > span { color: var(--ink-soft); font-size: calc(0.76 * var(--performance-font-unit, 1rem)); }
  .metric-copy strong { font-size: calc(1.04 * var(--performance-font-unit, 1rem)); overflow-wrap: anywhere; }
  .metric-copy strong.ram { font-size:calc(.82 * var(--performance-font-unit, 1rem)); }
  .metric-label { display: flex; flex-wrap: wrap; align-items: baseline; min-width: 0; gap: 0.12rem 0.4rem; }
  .sparkline { display: block; min-width: 0; height: 1.65rem; }
  .storage-track { display: grid; align-items: center; }
  .panel, .notice { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); }
  .notice { padding: 0.55rem 0.7rem; }
  .panel { min-width: 0; }
  .trend { display: grid; grid-template-rows: auto 1fr; gap: 0.56rem; padding: 0.72rem 0.85rem 0.52rem; }
  .trend-head h2 { font-size: calc(1.28 * var(--performance-font-unit, 1rem)); letter-spacing: -0.02em; }
  .trend-head p { margin-top: 0.18rem; }
  .legend { display: flex; flex-wrap: wrap; align-items: end; gap: 0.32rem 1.05rem; }
  .legend > div { display: grid; gap: 0.14rem; }
  .legend dt { display: flex; align-items: center; gap: 0.3rem; color: var(--ink-soft); font-size: calc(0.75 * var(--performance-font-unit, 1rem)); }
  .legend dt::before, .group-row th > span::before { content: ""; width: 0.45rem; height: 0.45rem; border-radius: 2px; background: var(--series); flex: none; }
  .legend dd { font-size: calc(1.14 * var(--performance-font-unit, 1rem)); font-weight: 720; }
  .plot-layout {
    --temperature-gutter: calc(4.75 * var(--performance-font-unit, 1rem));
    display: grid;
    grid-template-areas: "plot axis" "time .";
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: minmax(clamp(7rem, 24dvh, 24rem), 1fr) auto;
    gap: 0.18rem 0.3rem;
  }
  .plot-layout.with-temperature {
    grid-template-areas: "temp plot axis" ". time .";
    grid-template-columns: var(--temperature-gutter) minmax(0, 1fr) auto;
  }
  .plot-layout.capacity-view {
    grid-template: "plot" minmax(7rem, 1fr) / minmax(0, 1fr);
  }
  .plot-layout.capacity-view.with-temperature {
    grid-template-areas: "temp plot";
    grid-template-columns: var(--temperature-gutter) minmax(0, 1fr);
  }
  .plot-capacity { grid-area: plot; display: grid; align-items: center; }
  .plot-temperature { grid-area: temp; min-height: 0; padding-block-start: 0.12rem; }
  .plot { grid-area: plot; position: relative; min-width: 0; background: var(--plot-bg); border: 1px solid var(--line); border-radius: var(--r-sm); }
  .plot-status { position: absolute; inset: 0; display: grid; place-items: center; color: var(--ink-soft); font-size: calc(0.81 * var(--performance-font-unit, 1rem)); pointer-events: none; }
  .x-axis, .y-axis { display: flex; justify-content: space-between; color: var(--ink-soft); font-size: calc(0.75 * var(--performance-font-unit, 1rem)); }
  .x-axis { grid-area: time; }
  .y-axis {
    grid-area: axis;
    align-items: start;
    flex-direction: column;
    /* Center the end labels on the canvas inset plus the plot's 1px border. */
    line-height: calc(2 * (var(--plot-inset) + 1px));
    white-space: nowrap;
  }
  .breakdown { display: grid; grid-template-columns: minmax(0, 1.24fr) minmax(0, 1fr); gap: 0.68rem; align-items: start; }
  .thermal-panel { padding: 0; overflow: hidden; }
  .thermal-panel > summary { display: flex; flex-wrap: wrap; align-items: center; width: auto; min-height: 2.35rem; padding: 0.34rem 0.72rem; gap: 0.35rem 0.75rem; list-style: none; }
  .thermal-panel > summary::-webkit-details-marker { display: none; }
  .thermal-heading { display: inline-flex; align-items: center; gap: 0.38rem; color: var(--ink); font-size: calc(0.9 * var(--performance-font-unit, 1rem)); font-weight: 650; }
  .thermal-heading::before { content: ""; width: 0.33rem; height: 0.33rem; border: solid var(--ink-soft); border-width: 0 1px 1px 0; transform: rotate(-45deg); }
  .thermal-panel[open] .thermal-heading::before { transform: rotate(45deg); }
  .thermal-summary { display: flex; flex-wrap: wrap; gap: 0.25rem 0.4rem; }
  .thermal-reading { display: inline-flex; align-items: center; gap: 0.35rem; padding: 0.18rem 0.42rem; border: 1px solid var(--line); border-radius: var(--r-sm); font-size: calc(0.75 * var(--performance-font-unit, 1rem)); }
  .thermal-reading strong { color: var(--ink); font-weight: 650; }
  .thermal-reading.unavailable strong { color: var(--ink-soft); }
  .thermal-panel .table-wrap { margin: 0; }
  .thermal-empty { padding: 0 0.65rem 0.55rem; }
  .breakdown-panel { overflow: hidden; }
  .breakdown-panel > header { min-height: 2.5rem; padding: 0.38rem 0.72rem; }
  .table-wrap { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; }
  th, td { padding: 0.32rem 0.55rem; border-bottom: 1px solid var(--line); text-align: right; font-size: calc(0.81 * var(--performance-font-unit, 1rem)); }
  th:first-child { text-align: left; padding-left: 0.72rem; }
  td { white-space: nowrap; }
  thead th { color: var(--ink-soft); font-size: calc(0.75 * var(--performance-font-unit, 1rem)); font-weight: 600; background: var(--plot-bg); }
  tbody th { font-weight: 580; }
  tbody tr:not(.group-row):hover { background: color-mix(in oklab, var(--surface-2) 60%, var(--surface)); }
  .group-row th { background: color-mix(in oklab, var(--series) 6%, var(--surface)); }
  .group-row th > span { display: inline-flex; align-items: center; gap: 0.4rem; font-size: calc(0.87 * var(--performance-font-unit, 1rem)); font-weight: 710; }
  .group-row small { float: right; margin-left: 0.35rem; font-weight: 500; }
  td.empty { text-align: left; padding-left: 0.65rem; color: var(--ink-soft); }
  details { padding: 0.45rem 0.72rem; }
  details + details { border-top: 1px solid var(--line); }
  summary { width: fit-content; cursor: pointer; font-size: calc(0.81 * var(--performance-font-unit, 1rem)); color: var(--ink-soft); }
  summary:hover { color: var(--ink); }
  details .table-wrap, details p { margin-top: 0.3rem; }
  details p { line-height: 1.4; }
  .process-io dl { display: flex; gap: 1.2rem; margin-top: 0.42rem; font-size: calc(0.81 * var(--performance-font-unit, 1rem)); }
  .process-io dl div { display: flex; align-items: baseline; gap: 0.38rem; }
  .process-io dt { color: var(--ink-soft); }
  .process-io dd { font-weight: 650; }
  @media (max-width: 950px) { .breakdown { grid-template-columns: minmax(0, 1fr); } }
  @media (max-width: 680px) {
    .toolbar { display: flex; }
    .overview { grid-template-columns: minmax(0, 1fr); }
    .metric-list { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    .metric { grid-template-columns: minmax(0, 1fr); }
    .sparkline { height: 1.1rem; }
  }
  @media (max-width: 420px) {
    .metric-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .metric { grid-template-columns: minmax(0, 1fr) minmax(0, 35%); }
  }
</style>
