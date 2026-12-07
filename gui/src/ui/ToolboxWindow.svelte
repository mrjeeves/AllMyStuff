<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { openVideoWindow, setWindowTitle, toolboxCatalog, toolboxStart, toolboxStatus, type ToolboxRun, type ToolboxTool } from "../tauri";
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

  function scheduleStatus() {
    if (!disposed && statusTimer === undefined && runs.some((run) => !run.result)) {
      statusTimer = setTimeout(refreshStatus, 1800);
    }
  }

  async function refreshStatus() {
    try {
      const pending = runs.filter((run) => !run.result);
      const statuses = await Promise.allSettled(pending.map((run) => toolboxStatus(peer, run.run)));
      if (disposed) return;
      for (const item of statuses) {
        if (item.status === "fulfilled") {
          runs = runs.map((run) => run.run === item.value.run ? item.value : run);
        } else {
          error = String(item.reason);
        }
      }
    } finally {
      statusTimer = undefined;
      if (!error) scheduleStatus();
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
        runs = [run, ...runs].filter((entry, index) => index < 12 || !entry.result);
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
              {@const busy = starting.includes(tool.id) || runs.some((run) => run.tool === tool.id && !run.result)}
              <button class="tool" disabled={busy} onclick={() => void launch(tool)}>
                <span class="copy"><strong>{tool.title}</strong><small>{tool.description}</small></span>
                <span class="verb">{busy ? "Working…" : tool.open ? remote ? tool.remote_window ? "Open here" : "Open on device" : "Open" : tool.report ? "Report" : "Run"}</span>
              </button>
            {/each}
          </div>
        </section>
      {/if}
    {/each}
    {#if runs.length}
      <section class="group">
        <h2>Activity</h2>
        {#each runs as run, index (run.run)}
          <details open={index === 0 || !run.result}>
            <summary>
              <strong>{tools.find((tool) => tool.id === run.tool)?.title ?? run.tool}</strong>
              <span class:failed={run.result?.success === false}>
                {run.result ? run.result.success ? "Complete" : "Failed" : "Running…"}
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
  .tools { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); gap: 0.44rem; }
  .tool { background: var(--surface); color: var(--ink); border: 1px solid var(--line); border-radius: var(--r-md); padding: 0.62rem 0.68rem; display: flex; align-items: center; justify-content: space-between; gap: 0.45rem; text-align: start; }
  .tool:hover:not(:disabled) { border-color: var(--accent); background: var(--surface-2); }
  .tool:disabled { cursor: wait; opacity: 0.7; }
  .copy { display: grid; gap: 0.18rem; }
  .verb { color: var(--accent-ink); font-size: 0.76rem; font-weight: 650; text-align: end; }
  details { border: 1px solid var(--line); border-radius: var(--r-sm); padding: 0.45rem 0.65rem; background: var(--surface); }
  summary { cursor: pointer; font-size: 0.85rem; }
  summary > span { float: inline-end; color: var(--ink-soft); }
  pre { background: var(--bg); padding: 0.65rem; border-radius: var(--r-sm); overflow: auto; max-height: 16rem; white-space: pre-wrap; overflow-wrap: anywhere; }
  .error, .failed { color: var(--danger); }
  .error { margin-top: 0.7rem; }
</style>
