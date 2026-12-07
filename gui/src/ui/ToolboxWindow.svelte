<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { openVideoWindow, setWindowTitle, toolboxCatalog, toolboxStart, toolboxStatus, type ToolboxRun, type ToolboxTool } from "../tauri";
  import { describeToolboxRun } from "../toolbox-progress";
  import CecChatWindow from "./CecChatWindow.svelte";

  let { peer, support }: { peer: string; support: boolean } = $props();
  const remote = $derived(peer !== "local");
  const device = $derived(remote ? app.machineByAnyId(peer) : app.localNode);
  const name = $derived(device?.label ?? (remote ? "This remote device" : "This device"));
  const toolboxAvailable = $derived(!remote || device?.features?.includes("toolbox-v1") === true);
  const groups = [
    { id: "checks", label: "Checks" },
    { id: "repairs", label: "Repairs" },
    { id: "desktop", label: "Desktop tools" },
    { id: "advanced", label: "Advanced" },
  ] as const;
  let tools = $state<ToolboxTool[]>([]);
  let runs = $state<ToolboxRun[]>([]);
  let statusErrors = $state<Record<string, { message: string; unavailable: boolean }>>({});
  let starting = $state<string[]>([]);
  let loading = $state(true);
  let error = $state("");
  let advanced = $state(false);
  let disposed = false;
  let statusTimer: ReturnType<typeof setTimeout> | undefined;

  async function loadCatalog() {
    loading = true;
    error = "";
    try { tools = (await toolboxCatalog(peer)).tools; }
    catch (reason) { error = String(reason); }
    finally { loading = false; }
  }

  onMount(() => {
    void app.init();
    return () => { disposed = true; clearTimeout(statusTimer); };
  });

  $effect(() => {
    if (app.backendConnected && toolboxAvailable) void loadCatalog();
  });

  $effect(() => { void setWindowTitle(`${support ? "Support" : "Toolbox"} · ${name}`); });

  const pendingRun = (run: ToolboxRun) => !run.result && !statusErrors[run.run]?.unavailable;

  function scheduleStatus() {
    if (!disposed && statusTimer === undefined && runs.some(pendingRun)) {
      statusTimer = setTimeout(refreshStatus, 1800);
    }
  }

  async function refreshStatus() {
    try {
      const pending = runs.filter(pendingRun);
      const statuses = await Promise.allSettled(pending.map((run) => toolboxStatus(peer, run.run)));
      if (disposed) return;
      for (const [index, item] of statuses.entries()) {
        const id = pending[index].run;
        if (item.status === "fulfilled") {
          runs = runs.map((run) => run.run === item.value.run ? item.value : run);
          delete statusErrors[id];
        } else {
          const message = String(item.reason);
          statusErrors[id] = { message, unavailable: message.includes("This Toolbox run is no longer available.") };
        }
      }
    } finally {
      statusTimer = undefined;
      scheduleStatus();
    }
  }

  async function launch(tool: ToolboxTool) {
    error = "";
    starting = [...starting, tool.id];
    try {
      if (remote && tool.remote_window) {
        const cap = app.capsOf(device?.id ?? peer).find((item) => item.id.endsWith(":application:" + tool.id));
        if (!cap) throw new Error("The remote app window is still connecting.");
        if (!await openVideoWindow(`cap:${cap.id}`, `${tool.title} · ${name}`)) {
          throw new Error("The application console could not open.");
        }
      } else {
        const run = await toolboxStart(peer, tool.id);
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

<main class="toolbox" class:with-chat={support}>
  {#if support}
    <aside aria-label="Support chat"><CecChatWindow {peer} embedded /></aside>
  {/if}
  <section class="content" aria-label="Device Toolbox">
    <header>
      <div><h1>Toolbox</h1><p>{name}</p></div>
      <div class="actions">
        {#if !support && remote && device}
          <button class="btn small" onclick={() => app.openConsole(device.id)}>Remote Control</button>
        {/if}
        {#if tools.some((tool) => tool.group === "advanced")}
          <label><input type="checkbox" bind:checked={advanced} /> Advanced</label>
        {/if}
      </div>
    </header>
    {#if error}
      <div class="error" role="status">{error} <button class="btn small" onclick={() => { void loadCatalog().then(scheduleStatus); }}>Retry</button></div>
    {/if}
    {#if remote && device && !toolboxAvailable}
      <p>Update AllMyStuff on this device to use its Toolbox.</p>
    {:else if loading}
      <p role="status">Loading tools…</p>
    {:else if !error && !tools.length}
      <p>This device has no supported Toolbox tools.</p>
    {/if}
    {#each groups as group (group.id)}
      {@const available = tools.filter((tool) => tool.group === group.id)}
      {#if available.length && (group.id !== "advanced" || advanced)}
        <section class="group">
          <h2>{group.label}</h2>
          <div class="tools">
            {#each available as tool (tool.id)}
              {@const run = runs.find((entry) => entry.tool === tool.id)}
              {@const status = run && describeToolboxRun(run)}
              {@const waiting = run && statusErrors[run.run]}
              {@const isStarting = starting.includes(tool.id)}
              {@const busy = isStarting || (run && pendingRun(run))}
              <div class="tool">
                <button class="tool-action" disabled={busy} onclick={() => void launch(tool)}>
                  <span class="copy"><strong>{tool.title}</strong><small>{tool.description}</small></span>
                  <span class="verb">
                    {#if isStarting}
                      Starting…
                    {:else if busy}
                      {#if status?.percent != null}{status.percent}%{/if}
                    {:else}
                      {tool.open ? remote ? tool.remote_window ? "Open here" : "Open on device" : "Open" : tool.report ? "Report" : "Run"}
                    {/if}
                  </span>
                </button>
                {#if run && status && !isStarting}
                  <div class="tool-status">
                    <div class="status-line">
                      <span class:failed={run.result?.success === false || waiting?.unavailable} role="status">
                        {waiting ? waiting.unavailable ? "Status unavailable" : "Waiting for status" : status.phase}
                      </span>
                      {#if status.elapsed}<small>{status.elapsed} elapsed</small>{/if}
                    </div>
                    {#if pendingRun(run)}
                      {#if status.percent === null}
                        <progress aria-label={tool.title}></progress>
                      {:else}
                        <progress aria-label={tool.title} max={100} value={status.percent}></progress>
                      {/if}
                    {/if}
                    {#if waiting || status.detail}
                      <small class="status-detail" title={waiting?.message ?? status.detail}>{waiting?.message ?? status.detail}</small>
                    {/if}
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        </section>
      {/if}
    {/each}
    {#if runs.length}
      <section class="group">
        <h2>Activity</h2>
        {#each runs as run, index (run.run)}
          {@const waiting = statusErrors[run.run]}
          <details open={index === 0 || pendingRun(run)}>
            <summary>
              <strong>{tools.find((tool) => tool.id === run.tool)?.title ?? run.tool}</strong>
              <span class:failed={run.result?.success === false}>
                {waiting ? waiting.unavailable ? "Status unavailable" : "Waiting for status" : run.result ? run.result.success ? "Complete" : "Failed" : "Running…"}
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
</main>

<style>
  .toolbox { height: 100dvh; display: grid; grid-template-columns: minmax(0, 1fr); background: var(--bg); }
  .with-chat { grid-template-columns: clamp(15rem, 30%, 22rem) minmax(0, 1fr); }
  aside { min-height: 0; border-inline-end: 1px solid var(--line); }
  .content { min-width: 0; min-height: 0; padding: 1.2rem; overflow: auto; }
  header, .actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0.6rem; }
  h1, h2, p { margin: 0; }
  h1 { font-size: 1.55rem; }
  p, small { color: var(--ink-soft); }
  .actions label { color: var(--ink-soft); font-size: 0.83rem; display: flex; gap: 0.3rem; align-items: center; }
  .group { display: grid; gap: 0.48rem; margin-top: 1rem; }
  h2 { font-size: 0.94rem; }
  .tools { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: 0.44rem; align-items: start; }
  .tool { min-width: 0; background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: var(--r-md); }
  .tool-action { width: 100%; color: inherit; background: transparent; border: 0; border-radius: inherit; padding: 0.62rem 0.68rem; display: flex; align-items: center; justify-content: space-between; gap: 0.45rem; text-align: start; }
  .tool:has(.tool-action:hover:not(:disabled)) { border-color: var(--accent); background: var(--surface-2); }
  .tool-action:disabled { cursor: wait; }
  .tool-status { display: grid; gap: 0.25rem; border-top: 1px solid var(--line); padding: 0.42rem 0.68rem 0.55rem; }
  .status-line { display: flex; justify-content: space-between; gap: 0.4rem; font-size: 0.78rem; font-weight: 600; }
  .status-line small { flex-shrink: 0; font-variant-numeric: tabular-nums; }
  .tool-status progress { width: 100%; height: 0.35rem; accent-color: var(--accent); }
  .status-detail { font-size: 0.74rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .copy { display: grid; gap: 0.18rem; }
  .verb { color: var(--accent-ink); font-size: 0.76rem; font-weight: 650; text-align: end; }
  details { border: 1px solid var(--line); border-radius: var(--r-sm); padding: 0.45rem 0.65rem; background: var(--surface); }
  summary { cursor: pointer; font-size: 0.85rem; }
  summary > span { float: inline-end; color: var(--ink-soft); }
  pre { background: var(--bg); padding: 0.65rem; border-radius: var(--r-sm); overflow: auto; max-height: 16rem; white-space: pre-wrap; overflow-wrap: anywhere; }
  .error, .failed { color: var(--danger); }
  .error { margin-top: 0.7rem; }
</style>
