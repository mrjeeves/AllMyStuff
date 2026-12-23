<script lang="ts">
  import RefreshButton from "./RefreshButton.svelte";
  import { onMount, untrack } from "svelte";
  import Icon from "./tasks/Icon.svelte";
  import { app } from "../store.svelte";
  import {
    onToolboxOpened, setWindowTitle, toolboxCatalog, toolboxFixAll, toolboxFixAllStatus,
    toolboxCachedHealth, toolboxHealth, toolboxRecentEvents, toolboxStart, toolboxStatus,
    type ToolboxCheck, type ToolboxEventHistory, type ToolboxFixAll, type ToolboxRun, type ToolboxTool,
  } from "../tauri";
  import AlwaysOnSection from "./settings/AlwaysOnSection.svelte";
  import { alwaysOnStatus } from "../always-on";
  import { describeToolboxRun } from "../toolbox-progress";
  import CecChatWindow from "./CecChatWindow.svelte";
  import ToolboxRunStatus from "./ToolboxRunStatus.svelte";
  import { readToolboxStatus, toolboxOverview, toolboxStatusKey, unsupportedCheck } from "../toolbox-status";

  let { peer, support, onBack }: { peer: string; support: boolean; onBack?: () => void } = $props();
  // Keep both panes mounted across phone rotations and chat switches.
  const compactChat = $derived(!!onBack && support);
  let showChat = $state(false);
  let chatOpened = $state(false);
  function switchPane() {
    showChat = !showChat;
    if (showChat) {
      chatOpened = true;
      app.markChatRead(peer);
    }
  }
  const chatOnly = $derived(compactChat && showChat);
  const remote = $derived(peer !== "local");
  const device = $derived(remote ? app.machineByAnyId(peer) : app.localNode);
  const name = $derived(device?.label ?? (remote ? "This remote device" : "This device"));
  const toolboxAvailable = $derived(!remote || device?.features?.includes("toolbox-v1") === true);
  const groups = [
    { id: "checks", label: "Checks" },
    { id: "repairs", label: "Repairs" },
    { id: "desktop", label: "Desktop tools" },
    { id: "advanced", label: "System utilities" },
  ] as const;
  const indicators = {
    passed: { symbol: "✓", label: "Passed" },
    attention: { symbol: "!", label: "Needs attention" },
    issue: { symbol: "!", label: "Action needed" },
    unknown: { symbol: "?", label: "Unavailable" },
    unsupported: { symbol: "–", label: "Not measured" },
  } as const;
  const timestamps = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  let tools = $state<ToolboxTool[]>([]);
  let checks = $state<ToolboxCheck[]>([]);
  let checkedAt = $state<number>();
  let runs = $state<ToolboxRun[]>([]);
  let statusErrors = $state<Record<string, { message: string; unavailable: boolean }>>({});
  let starting = $state<string[]>([]);
  let loading = $state(true);
  let error = $state("");
  let healthError = $state("");
  let canElevate = $state(true);
  let healthLoading = $state(false);
  let fixAllAvailable = $state(false);
  let startingFixAll = $state(false);
  let checkingFixAll = $state(false);
  let fixAll = $state<ToolboxFixAll | null>(null);
  let fixStatusError = $state("");
  const fixing = $derived(startingFixAll || fixAll?.running === true);
  let wizard = $state<boolean | undefined>();
  let recentEventsAvailable = $state(false);
  let recentEventsLoading = $state(false);
  let recentEventsError = $state(false);
  let recentEvents = $state<ToolboxEventHistory>();
  const eventSources = [
    { key: "system", label: "Critical System events", tool: "event_viewer", action: "Open Event Viewer" },
    { key: "reliability", label: "Reliability Monitor failures", tool: "reliability_monitor", action: "Open Reliability Monitor" },
  ] as const;
  const localAdvancedKey = "ams.toolbox.advanced";
  let advanced = $state(untrack(() => {
    if (remote) return true;
    try { return localStorage.getItem(localAdvancedKey) === "1"; }
    catch { return false; }
  }));
  const targetOS = $derived(device?.summary?.os || (remote ? "" : navigator.platform));
  const overview = $derived(toolboxOverview(checks, targetOS));
  const needsAttention = $derived(overview.alerts.filter(check => check.state === "attention" || check.state === "issue").length);
  const automaticTools = $derived(tools.filter(tool => !tool.open && !tool.remote_window &&
    overview.alerts.some(check =>
      [check.fix, check.action].some(action => action?.automatic && action.tool === tool.id))));
  const needsElevation = $derived(!canElevate && automaticTools.some(tool => tool.elevated));
  const canRunWithoutSetup = $derived(automaticTools.some(tool => !tool.elevated || canElevate));
  const service = $derived(alwaysOnStatus(app.serviceInfo, null));
  let setupDialog: HTMLDialogElement;
  let setup = $state(false);
  let checkingService = $state(false);
  let disposed = false;
  let refreshAfterHealth = false;
  let statusTimer: ReturnType<typeof setTimeout> | undefined;

  function toggleAdvanced() {
    advanced = !advanced;
    if (remote) return;
    try { localStorage.setItem(localAdvancedKey, advanced ? "1" : "0"); }
    catch { /* Keep the choice for this window if storage is unavailable. */ }
  }

  async function loadCatalog() {
    loading = true;
    error = "";
    try {
      const catalog = await toolboxCatalog(peer);
      if (disposed) return;
      tools = catalog.tools;
      wizard = catalog.wizard === true;
      if (wizard && !fixing) void refreshHealth(false, "prefer");
      fixAllAvailable = catalog.fix_all === true;
      if (fixAllAvailable) void refreshFixAllStatus().finally(scheduleStatus);
      recentEventsAvailable = catalog.recent_events === true;
      if (recentEventsAvailable) void refreshRecentEvents();
    }
    catch (reason) { error = String(reason); }
    finally { loading = false; }
  }

  async function refreshHealth(afterRun = false, cache: "prefer" | "only" | "skip" = "skip") {
    if (!wizard || disposed) return false;
    if (healthLoading) {
      refreshAfterHealth ||= afterRun;
      return false;
    }
    healthLoading = true;
    healthError = "";
    try {
      // Load action definitions from the live node, never the persisted UI copy.
      // A fresh node without a snapshot can join the startup check.
      const saved = cache !== "skip" && !remote ? readToolboxStatus() : undefined;
      const cached = saved ? await toolboxCachedHealth().catch(() => null) : null;
      if (cache === "only" && !cached?.checks.length) return false;
      const snapshot = saved && cached?.checks.length
        ? { checks: cached.checks, elevated: saved.elevated, at: saved.checkedAt }
        : { ...await toolboxHealth(peer), at: Date.now() };
      if (disposed) return false;
      checks = snapshot.checks;
      canElevate = snapshot.elevated;
      checkedAt = snapshot.at;
      return true;
    } catch (reason) {
      if (!disposed) healthError = String(reason);
      return false;
    } finally {
      healthLoading = false;
      if (refreshAfterHealth) {
        refreshAfterHealth = false;
        void refreshHealth();
      }
    }
  }

  async function refreshRecentEvents() {
    if (recentEventsLoading || disposed) return;
    recentEventsLoading = true;
    recentEventsError = false;
    try {
      const snapshot = await toolboxRecentEvents(peer);
      if (!disposed) recentEvents = snapshot;
    } catch {
      if (!disposed) recentEventsError = true;
    } finally {
      recentEventsLoading = false;
    }
  }

  function refreshWizard() {
    void refreshHealth();
    if (fixAllAvailable) void refreshFixAllStatus().finally(scheduleStatus);
    if (recentEventsAvailable) void refreshRecentEvents();
  }

  onMount(() => {
    // The inline viewer shares the running app and its support session.
    if (!app.browserWorkspace) void app.init();
    let stopWatching = () => {};
    if (!remote) {
      const sync = (event: StorageEvent) => {
        if (event.key === toolboxStatusKey && !fixing) void refreshHealth(false, "only");
      };
      window.addEventListener("storage", sync);
      stopWatching = () => window.removeEventListener("storage", sync);
    } else {
      void onToolboxOpened(() => { advanced = true; }).then((stop) => {
        if (disposed) stop();
        else stopWatching = stop;
      }).catch(() => {});
    }
    return () => {
      disposed = true;
      clearTimeout(statusTimer);
      stopWatching();
    };
  });

  $effect(() => {
    if (app.backendConnected && toolboxAvailable) void loadCatalog();
  });

  $effect(() => { void setWindowTitle(`${support ? "Support" : "Toolbox"} · ${name}`); });

  const pendingRun = (run: ToolboxRun) => !run.result && !statusErrors[run.run]?.unavailable;
  const toolBusy = (id: string) => starting.includes(id) || runs.some((run) => run.tool === id && pendingRun(run));
  const canFix = $derived(fixAllAvailable && automaticTools.length > 0 && !checkingService && !fixing && !checkingFixAll && !healthLoading && !healthError
    && !starting.length && !runs.some(pendingRun));

  async function refreshFixAllStatus() {
    if (checkingFixAll || disposed) return;
    checkingFixAll = true;
    try {
      const current = await toolboxFixAllStatus(peer);
      if (disposed) return;
      const finished = fixAll?.running && current?.running === false;
      fixAll = current;
      fixStatusError = "";
      if (finished) void refreshHealth(true);
    } catch {
      if (!disposed) fixStatusError = "Couldn’t read Fix All status.";
    } finally {
      checkingFixAll = false;
    }
  }

  async function requestFixAll() {
    if (!canFix || disposed) return;
    // A remote session must never offer to install on the technician's PC.
    if (!remote) {
      checkingService = true;
      const known = await app.loadServiceStatus();
      checkingService = false;
      if (disposed || !canFix) return;
      if (known && service.running && needsElevation) await refreshHealth();
    }
    if (disposed || !canFix) return;
    if (needsElevation || (!remote && service.offline)) {
      setup = true;
      setupDialog.showModal();
      return;
    }
    await startFixAll();
  }

  async function continueFixAll() {
    if (!canFix || disposed) return;
    setupDialog.close();
    if (!remote && service.running && !(await refreshHealth())) return;
    if (needsElevation && !canRunWithoutSetup) {
      fixStatusError = "Still waiting for repair access. Refresh status when the service is ready.";
      return;
    }
    await startFixAll();
  }

  async function startFixAll() {
    if (!canFix || disposed) return;
    startingFixAll = true;
    fixStatusError = "";
    try {
      const started = await toolboxFixAll(peer);
      if (!disposed) fixAll = started;
    } catch (reason) {
      if (disposed) return;
      await refreshFixAllStatus();
      if (!disposed && !fixAll?.running) fixStatusError = String(reason);
    } finally {
      startingFixAll = false;
      scheduleStatus();
    }
  }

  function unreadBatchRuns(): string[] {
    return (fixAll?.runs ?? []).filter((id) =>
      !statusErrors[id]?.unavailable && !runs.some((run) => run.run === id));
  }

  function scheduleStatus() {
    if (!disposed && statusTimer === undefined && (fixAll?.running || runs.some(pendingRun) || unreadBatchRuns().length)) {
      statusTimer = setTimeout(refreshStatus, 1800);
    }
  }

  async function refreshStatus() {
    try {
      if (fixAll?.running) await refreshFixAllStatus();
      if (disposed) return;
      const pending = [...unreadBatchRuns(), ...runs.filter(pendingRun).map((run) => run.run)];
      const statuses = await Promise.allSettled(pending.map((id) => toolboxStatus(peer, id)));
      if (disposed) return;
      let completed = false;
      const discovered: ToolboxRun[] = [];
      for (const [index, item] of statuses.entries()) {
        const id = pending[index];
        if (item.status === "fulfilled") {
          completed ||= !!item.value.result && !fixAll?.runs.includes(id);
          const previous = runs.findIndex((run) => run.run === id);
          if (previous >= 0) runs[previous] = item.value;
          else discovered.push(item.value);
          delete statusErrors[id];
        } else {
          const message = String(item.reason);
          statusErrors[id] = { message, unavailable: message.includes("This Toolbox run is no longer available.") };
        }
      }
      if (discovered.length) {
        runs = [...discovered, ...runs].filter((run, index) => index < 12 || pendingRun(run));
        const visibleIds = new Set([...runs.map((run) => run.run), ...(fixAll?.runs ?? [])]);
        statusErrors = Object.fromEntries(Object.entries(statusErrors).filter(([id]) => visibleIds.has(id)));
      }
      if (completed && !fixing) void refreshHealth(true);
    } finally {
      statusTimer = undefined;
      scheduleStatus();
    }
  }

  async function launch(tool: ToolboxTool) {
    if (toolBusy(tool.id) || (tool.elevated && !canElevate)) return;
    error = "";
    starting = [...starting, tool.id];
    try {
      if (remote && tool.remote_window) {
        const cap = app.capsOf(device?.id ?? peer).find((item) => item.id.endsWith(":application:" + tool.id));
        if (!cap) throw new Error("The remote app window is still connecting.");
        await app.openApplicationWindow(cap);
      } else {
        const run = await toolboxStart(peer, tool.id);
        if (disposed) return;
        runs = [run, ...runs].filter((entry, index) => index < 12 || pendingRun(entry));
        statusErrors = Object.fromEntries(runs.flatMap(({ run }) => statusErrors[run] ? [[run, statusErrors[run]]] : []));
        scheduleStatus();
      }
    } catch (reason) {
      error = String(reason);
    } finally {
      starting = starting.filter((id) => id !== tool.id);
    }
  }

  function exportOutput(run: ToolboxRun) {
    if (!run.result) return;
    const blob = new Blob([run.result.output, "\n"], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `allmystuff-${run.tool}.txt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
</script>

<main class="toolbox" class:embedded={!!onBack} class:with-chat={support && !compactChat}>
  {#if support && !compactChat}
    <aside aria-label="Support chat"><CecChatWindow {peer} embedded /></aside>
  {/if}
  <section class="content" aria-label="Device Toolbox" class:chat-only={chatOnly}>
    <header>
      {#if onBack}
        <button class="btn small back" onclick={onBack} aria-label="Back to AllMyStuff">
          <Icon name="back" size={17}/> Back
        </button>
      {/if}
      <div class="heading"><h1>{chatOnly ? "Chat" : "Toolbox"}</h1><p title={name}>{name}</p></div>
      {#if compactChat}
        <button class="btn small switch" onclick={switchPane}>
          {chatOnly ? "Toolbox" : "Chat"}{#if !chatOnly && app.supportChatUnread(peer)} ({app.supportChatUnread(peer)}){/if}
        </button>
      {/if}
      <div class="actions">
        {#if !support && remote && device}
          <button class="btn small" onclick={() => app.openConsole(device.id)}>Remote Control</button>
        {/if}
        {#if tools.length}
          <button class="btn small advanced-toggle" class:active={advanced} aria-expanded={advanced}
            aria-controls="advanced-toolbox" onclick={toggleAdvanced}>
            Advanced <span aria-hidden="true">{advanced ? "▾" : "▸"}</span>
          </button>
        {/if}
      </div>
      {#if onBack}<RefreshButton mobileOnly />{/if}
    </header>
    {#if compactChat && chatOpened}
      <aside aria-label="Support chat" hidden={!showChat}><CecChatWindow {peer} embedded /></aside>
    {/if}
    {#if error}
      <div class="error" role="status">{error} <button class="btn small" onclick={() => { void loadCatalog().then(scheduleStatus); }}>Retry</button></div>
    {/if}
    {#if remote && device && !toolboxAvailable}
      <p>Update AllMyStuff on this device to use its Toolbox.</p>
    {:else if loading}
      <p role="status">Loading tools…</p>
    {:else if !error && !tools.length && !wizard}
      <p>This device has no supported Toolbox tools.</p>
    {/if}
    {#if wizard !== undefined}
      <div class="workspace" class:split={advanced}>
        <section class="pane wizard" aria-label="Health Wizard">
          <div class="pane-heading">
            <div>
              <h2>Wizard</h2>
              {#if checks.length}
                <div class="totals" aria-label="Health overview">
                  {#if overview.total}<span class="passed">{overview.passed} of {overview.total} passed</span>{/if}
                  {#if checkedAt}<span>Last checked {timestamps.format(checkedAt)}</span>{/if}
                  {#if needsAttention}<span class="attention">{needsAttention} need attention</span>{/if}
                </div>
              {/if}
            </div>
            {#if wizard}
              <div class="wizard-actions">
                <button class="btn small" disabled={healthLoading || recentEventsLoading || fixing} onclick={refreshWizard}>
                  {healthLoading || recentEventsLoading ? "Checking…" : "Refresh status"}
                </button>
                {#if fixAllAvailable}
                  <button class="btn primary fix-all" disabled={!canFix}
                    title={automaticTools.length ? "Run the available automatic checks and repairs" : "No automatic checks or repairs are available"}
                    onclick={() => void requestFixAll()}>
                    {fixing ? "Fixing…" : "Fix All"}
                  </button>
                {/if}
              </div>
            {/if}
          </div>
          {#if fixStatusError || fixAll}
            <p class="fix-summary" role="status">{fixStatusError || fixAll?.message}</p>
          {/if}
          {#if !wizard}
            <p class="notice">Update AllMyStuff on this device to use Wizard.</p>
          {:else if healthError}
            <p class="notice error" role="status">{healthError}{checks.length ? " Showing the last reading." : ""}</p>
          {:else if healthLoading && !checks.length}
            <p class="notice" role="status">Reading system health…</p>
          {/if}
          <ul class="checklist" aria-busy={healthLoading}>
            {#each checks as check (check.id)}
              {@const indicator = indicators[unsupportedCheck(check, targetOS) ? "unsupported" : check.state]}
              {@const actions = [check.action, check.fix]}
              {@const run = runs.find((entry) => actions.some((action) => action?.tool === entry.tool))}
              <li class="check">
                <div class="check-body">
                  <span class="indicator {check.state}" aria-hidden="true">{indicator.symbol}</span>
                  <div class="check-copy">
                    <div class="check-title">
                      <h3>{check.title}</h3>
                      <span class="check-state {check.state}">{indicator.label}</span>
                    </div>
                    {#if !check.graphics?.length}<p>{check.summary}</p>{/if}
                    {#if check.meter}
                      {@const value = `${Math.round(check.meter.percent)}% ${check.meter.label}`}
                      <div class="check-meter {check.state}">
                        <div class="meter-track" role="meter" aria-label={check.title}
                          aria-valuemin={0} aria-valuemax={100} aria-valuenow={check.meter.percent} aria-valuetext={value}>
                          <span style:width={`${check.meter.percent}%`}></span>
                        </div>
                        <span class="meter-value" aria-hidden="true">{value}</span>
                      </div>
                    {/if}
                    {#if check.checked_at !== null}
                      <small>Checked {timestamps.format(check.checked_at * 1000)}</small>
                    {/if}
                    {#if check.last_update_at !== undefined}
                      <small>Windows updated {timestamps.format(check.last_update_at * 1000)}</small>
                    {/if}
                  </div>
                  <div class="check-actions">
                    {#each actions as action}
                      {#if action}
                        {@const tool = tools.find((tool) => tool.id === action.tool)}
                        {#if tool}
                          <button class="btn small" class:fix={action === check.fix} title={tool.description}
                            aria-label={`${action.label} · ${check.title}`}
                            disabled={(fixing && !tool.open) || toolBusy(tool.id) || (tool.elevated && !canElevate)}
                            onclick={() => void launch(tool)}>
                            {starting.includes(tool.id) ? "Starting…" : toolBusy(tool.id) ? "Running…" : action.label}
                          </button>
                        {/if}
                      {/if}
                    {/each}
                  </div>
                </div>
                {#if check.details?.length}
                  <dl class="health-details">
                    {#each check.details as detail (detail.label)}
                      <dt>{detail.label}</dt>
                      <dd class={detail.state}>{detail.value}</dd>
                    {/each}
                  </dl>
                {/if}
                {#if check.graphics?.length}
                  {@const primary = check.graphics.find((gpu) => gpu.owns_primary_monitor)}
                  <ul class="graphics-adapters" aria-label="Graphics adapters">
                    {#each check.graphics as gpu}
                      {@const width = gpu.current_link_width}
                      {@const maximum = gpu.maximum_link_width}
                      {@const reduced = gpu.integrated !== true && width !== null && maximum !== null && width < maximum}
                      <li>
                        <div class="graphics-name">
                          <strong>{gpu.name}</strong>
                          {#if gpu.integrated !== null}<small>{gpu.integrated ? "Integrated" : "Discrete"}</small>{/if}
                        </div>
                        <dl>
                          {#if gpu.integrated !== true || width !== null}
                            <dt>PCIe link</dt>
                            <dd class:attention={reduced}>
                              {width === null ? "Unavailable" : `PCIe x${width}`}{reduced ? ` of x${maximum} maximum` : ""}
                            </dd>
                          {/if}
                          <dt>Monitor</dt>
                          <dd>{gpu.owns_primary_monitor ? "Primary monitor connected"
                            : primary ? `Primary monitor on ${primary.name}` : "Primary monitor unavailable"}</dd>
                        </dl>
                      </li>
                    {/each}
                  </ul>
                {/if}
                {#if run}
                  <ToolboxRunStatus {run} title={check.title} launcher={tools.find(tool => tool.id === run.tool)?.open} waiting={statusErrors[run.run]} />
                {/if}
              </li>
            {/each}
          </ul>
          {#if recentEventsAvailable}
            <section class="group recent-events" aria-label="Recent Windows events" aria-busy={recentEventsLoading}>
              <h3>Recent Windows events</h3>
              {#if recentEventsError}
                <p class="notice error" role="status">Couldn’t refresh event history.{recentEvents ? " Showing the last reading." : ""}</p>
              {/if}
              {#each eventSources as source (source.key)}
                {@const entries = recentEvents?.[source.key]}
                {@const tool = tools.find((tool) => tool.id === source.tool)}
                <details>
                  <summary>
                    <strong>{source.label}</strong>
                    <span>{entries ? entries.length : recentEventsLoading ? "Reading…" : "Unavailable"}</span>
                  </summary>
                  {#if entries?.length}
                    <ol class="event-list">
                      {#each entries as entry (`${entry.log}:${entry.record}`)}
                        <li>
                          <p>{entry.message}</p>
                          <small>{timestamps.format(entry.at * 1000)} · {entry.source} · ID {entry.id}</small>
                        </li>
                      {/each}
                    </ol>
                  {:else}
                    <p class="event-empty">{entries ? "No matching events found." : recentEventsLoading ? "Reading event history…" : "Event history is unavailable."}</p>
                  {/if}
                  {#if tool}
                    <button class="btn small" disabled={toolBusy(tool.id)} onclick={() => void launch(tool)}>{source.action}</button>
                  {/if}
                </details>
              {/each}
            </section>
          {/if}
          {#if runs.length}
            <section class="group activity">
              <h3>Activity</h3>
              {#each runs as run, index (run.run)}
                {@const waiting = statusErrors[run.run]}
                <details open={index === 0 || pendingRun(run)}>
                  <summary>
                    <strong>{tools.find((tool) => tool.id === run.tool)?.title ?? run.tool}</strong>
                    <span class:failed={run.result?.success === false}>
                      {waiting ? waiting.unavailable ? "Status unavailable" : "Waiting for status" : describeToolboxRun(run, tools.find(tool => tool.id === run.tool)?.open).phase}
                    </span>
                  </summary>
                  {#if run.result?.output || run.output}
                    <pre>{run.result?.output ?? run.output}</pre>
                  {/if}
                  {#if run.result}
                    <button class="btn small" onclick={() => exportOutput(run)}>Export output</button>
                  {/if}
                </details>
              {/each}
            </section>
          {/if}
        </section>
        {#if advanced}
          <section class="pane advanced" id="advanced-toolbox" aria-label="Advanced Toolbox">
            <div class="pane-heading"><h2>Advanced</h2></div>
            {#each groups as group (group.id)}
              {@const available = tools.filter((tool) => tool.group === group.id)}
              {#if available.length}
                <section class="group">
                  <h3>{group.label}</h3>
                  <div class="tools">
                    {#each available as tool (tool.id)}
                      {@const run = runs.find((entry) => entry.tool === tool.id)}
                      <div class="tool">
                        <button class="tool-action" disabled={(fixing && !tool.open) || toolBusy(tool.id) || (tool.elevated && !canElevate)}
                          onclick={() => void launch(tool)}>
                          <span class="copy"><strong>{tool.title}</strong><small>{tool.description}</small></span>
                          <span class="verb">
                            {starting.includes(tool.id) ? "Starting…" : toolBusy(tool.id) ? "Running…" :
                              tool.open ? remote ? tool.remote_window ? "Open here" : "Open on device" : "Open" :
                              tool.report ? "Report" : "Run"}
                          </span>
                        </button>
                        {#if run && !starting.includes(tool.id)}
                          <ToolboxRunStatus {run} title={tool.title} launcher={tool.open} waiting={statusErrors[run.run]} />
                        {/if}
                      </div>
                    {/each}
                  </div>
                </section>
              {/if}
            {/each}
          </section>
        {/if}
      </div>
    {/if}
  </section>
</main>

<dialog bind:this={setupDialog} onclose={() => setup = false} aria-labelledby="repair-access">
  {#if setup}
    <h2 id="repair-access">Give Fix All access to system repairs</h2>
    <p>Some scans and repairs need administrator access. Always On lets AllMyStuff run them and keep working after you close Toolbox.</p>
    {#if remote}
      <p>On <strong>{name}</strong>, open Settings → Always On and start the service. Then refresh Toolbox status.</p>
    {:else}
      <AlwaysOnSection serviceOnly />
    {/if}
    <div class="actions">
      <button class="btn" onclick={() => setupDialog.close()}>Cancel</button>
      {#if canRunWithoutSetup || (!remote && service.running)}
        <button class="btn primary" disabled={!canFix || (!remote && app.serviceBusy)} onclick={continueFixAll}>
          {remote || (!service.running && needsElevation) ? "Run available checks only" : "Continue with Fix All"}
        </button>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  dialog { width:min(32rem,92vw); max-height:90dvh; margin:auto; background:var(--bg); color:var(--ink); border:1px solid var(--line); border-radius:1rem; padding:1.2rem; }
  dialog::backdrop { background:#0009; }
  dialog > p { margin:.75rem 0; line-height:1.5; color:var(--ink-soft); }
  dialog > .actions { margin-top:1rem; }
  .toolbox { height: calc(100dvh - var(--title-inset, 0px)); display: grid; grid-template-columns: minmax(0, 1fr); background: var(--bg); }
  .embedded { padding: var(--safe-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
  .with-chat { grid-template-columns: clamp(15rem, 30%, 22rem) minmax(0, 1fr); }
  aside { min-height: 0; border-inline-end: 1px solid var(--line); }
  .embedded aside :global(.chat-window) { height: 100%; }
  .content > aside { flex: 1; border: 0; }
  .content.chat-only > :not(header, aside), .chat-only header .actions { display: none; }
  .content { min-width: 0; min-height: 0; display: flex; flex-direction: column; container-type: inline-size; }
  header, .actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.6rem; }
  header { padding: 0.82rem 1.1rem; border-bottom: 1px solid var(--line); }
  .embedded .heading { flex: 1 1 6rem; min-width: 0; }
  :global(html.is-mobile) .embedded header .actions { order:1; flex-basis:100%; justify-content:flex-end; }
  :global(html.is-mobile) .embedded header .actions:empty { display:none; }
  .embedded .heading p { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .back, .switch { min-height: 44px; }
  .back { color: var(--accent-ink); border-color: color-mix(in srgb, var(--accent) 40%, var(--line)); }
  @media (max-width: 48rem) {
    .embedded header { padding: 0.5rem 0.7rem; gap: 0.45rem; }
    .embedded h1 { font-size: 1.15rem; }
    .embedded .heading p { font-size: 0.82rem; }
    .embedded header > .actions { margin-inline-start: auto; }
  }
  h1, h2, h3, p { margin: 0; }
  h1 { font-size: 1.55rem; }
  p, small { color: var(--ink-soft); }
  .advanced-toggle { display: inline-flex; align-items: center; gap: 0.45rem; }
  .advanced-toggle.active { background: var(--accent-soft); color: var(--accent-ink); border-color: var(--accent); }
  .workspace { display: grid; flex: 1; min-height: 0; }
  .workspace.split { grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr); }
  .pane { min-width: 0; overflow: auto; padding: 1rem 1.1rem; }
  .wizard > * { max-width: 52rem; margin-inline: auto; }
  .advanced { background: var(--surface); border-inline-start: 1px solid var(--line); }
  .pane-heading { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: 0.45rem; margin-bottom: 0.8rem; }
  .wizard-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
  .fix-all { min-height: 2.75rem; min-width: 6.5rem; justify-content: center; padding-inline: 1.2rem; font-weight: 750; }
  .fix-all:disabled { background:var(--line); color:var(--ink-soft); box-shadow:none; cursor:not-allowed; }
  .fix-summary { font-size: 0.83rem; margin-bottom: 0.65rem; }
  h2 { font-size: 1.11rem; }
  .totals { display: flex; flex-wrap: wrap; gap: 0.3rem 0.7rem; font-size: 0.78rem; margin-top: 0.22rem; }
  .checklist { display: grid; gap: 0.48rem; list-style: none; padding: 0; margin-block: 0; }
  .check { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r-md); min-width: 0; }
  .check-body { padding: 0.68rem 0.72rem; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: start; gap: 0.48rem 0.62rem; }
  .indicator { display: grid; place-items: center; width: 1.6rem; height: 1.6rem; border-radius: 50%; background: var(--surface-2); font-weight: 750; }
  .passed { color: var(--ok); }
  .attention { color: var(--warn); }
  .issue { color: var(--danger); }
  .unknown { color: var(--ink-soft); }
  .indicator.passed { background: var(--ok-soft); }
  .indicator.attention { background: var(--warn-soft); }
  .indicator.issue { background: var(--danger-soft); }
  .check-copy { display: grid; gap: 0.25rem; }
  .check-title { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0.18rem 0.55rem; }
  .check-title h3 { font-size: 0.97rem; font-weight: 680; }
  .check-state { font-size: 0.72rem; font-weight: 650; }
  .check-copy p { font-size: 0.83rem; line-height: 1.4; }
  .check-copy small { font-size: 0.72rem; }
  .check-meter {
    --meter-color: var(--accent);
    display: flex; align-items: center; gap: 0.55rem; width: min(100%, 24rem);
  }
  .check-meter.attention { --meter-color: var(--warn); }
  .meter-track {
    flex: 1; height: 0.42rem; overflow: hidden;
    background: var(--bg); border: 1px solid var(--line); border-radius: 999px;
  }
  .meter-track span { display: block; height: 100%; border-radius: inherit; background: var(--meter-color); }
  .meter-value { font-size: 0.73rem; font-weight: 650; white-space: nowrap; color: var(--ink-soft); }
  .health-details {
    display: grid; grid-template-columns: minmax(0, max-content) minmax(0, 1fr); gap: 0.28rem 0.72rem;
    margin: 0; padding: 0.5rem 0.95rem 0.66rem; border-top: 1px solid var(--line);
    font-size: 0.79rem;
  }
  .health-details dt { color: var(--ink-soft); }
  .health-details dd { margin: 0; overflow-wrap: anywhere; }
  .graphics-adapters { margin: 0; padding: 0.15rem 0.72rem 0.58rem; list-style: none; border-top: 1px solid var(--line); }
  .graphics-adapters li { padding: 0.48rem 0.25rem; font-size: 0.8rem; }
  .graphics-adapters li + li { border-top: 1px solid var(--line); }
  .graphics-name { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.18rem 0.5rem; }
  .graphics-name small { font-size: 0.7rem; }
  .graphics-adapters dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 0.18rem 0.65rem; margin: 0.3rem 0 0; }
  .graphics-adapters dt { color: var(--ink-soft); }
  .graphics-adapters dd { margin: 0; overflow-wrap: anywhere; }
  .check-actions { display: grid; justify-items: end; gap: 0.28rem; max-width: 10rem; }
  .check-actions .fix { color: var(--accent-ink); }
  .notice { font-size: 0.8rem; margin-bottom: 0.65rem; color: var(--ink-soft); }
  .content > p, .content > .error { padding: 0.7rem 1.1rem; }
  .group { display: grid; gap: 0.48rem; margin-top: 0.9rem; }
  .group h3 { font-size: 0.86rem; }
  .tools { display: grid; gap: 0.38rem; }
  .tool { min-width: 0; background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: var(--r-md); }
  .advanced .tool { background: var(--bg); }
  .tool-action { width: 100%; color: inherit; background: transparent; border: 0; border-radius: inherit; padding: 0.62rem 0.68rem; display: flex; align-items: center; justify-content: space-between; gap: 0.45rem; text-align: start; }
  .tool:has(.tool-action:hover:not(:disabled)) { border-color: var(--accent); background: var(--surface-2); }
  .tool-action:disabled { opacity: 0.7; }
  .copy { display: grid; gap: 0.18rem; }
  .verb { color: var(--accent-ink); font-size: 0.76rem; font-weight: 650; text-align: end; }
  details { border: 1px solid var(--line); border-radius: var(--r-sm); padding: 0.45rem 0.65rem; background: var(--surface); }
  summary { cursor: pointer; font-size: 0.85rem; }
  summary > span { float: inline-end; color: var(--ink-soft); }
  .event-list { margin: 0.45rem 0 0.55rem; padding: 0; list-style: none; }
  .event-list li { padding-block: 0.45rem; border-top: 1px solid var(--line); overflow-wrap: anywhere; }
  .event-list p { color: var(--ink); font-size: 0.82rem; }
  .event-list small { line-height: 1.4; font-size: 0.73rem; }
  .event-empty { font-size: 0.8rem; margin-block: 0.5rem; }
  pre { background: var(--bg); padding: 0.65rem; border-radius: var(--r-sm); overflow: auto; max-height: 16rem; white-space: pre-wrap; overflow-wrap: anywhere; }
  .error, .failed { color: var(--danger); }
  @container (max-width: 42rem) {
    .workspace { overflow: auto; align-content: start; }
    .workspace.split { grid-template-columns: minmax(0, 1fr); }
    .pane { overflow: visible; }
    .advanced { border-inline-start: 0; border-top: 1px solid var(--line); }
  }
  @container (max-width: 27rem) {
    .check-body { grid-template-columns: auto minmax(0, 1fr); }
    .check-actions { grid-column: 2; display: flex; flex-wrap: wrap; max-width: none; }
  }
</style>
