<script lang="ts">
  import type { ToolboxRun } from "../tauri";
  import { describeToolboxRun } from "../toolbox-progress";

  let { run, title, waiting, launcher = false }: {
    launcher?: boolean;
    run: ToolboxRun;
    title: string;
    waiting?: { message: string; unavailable: boolean };
  } = $props();
  const status = $derived(describeToolboxRun(run, launcher));
  const pending = $derived(!run.result && !waiting?.unavailable);
</script>

<div class="tool-status">
  <div class="status-line">
    <span class:failed={run.result?.success === false || waiting?.unavailable} role="status">
      {waiting ? waiting.unavailable ? "Status unavailable" : "Waiting for status" : status.phase}
      {#if pending && status.percent !== null}<strong> · {status.percent}%</strong>{/if}
    </span>
    {#if status.elapsed}<small>{status.elapsed} elapsed</small>{/if}
  </div>
  {#if pending}
    {#if status.percent === null}
      <progress aria-label={title}></progress>
    {:else}
      <progress aria-label={title} max={100} value={status.percent}></progress>
    {/if}
  {/if}
  {#if waiting || status.detail}
    <small class="status-detail" title={waiting?.message ?? status.detail}>{waiting?.message ?? status.detail}</small>
  {/if}
</div>

<style>
  .tool-status { display: grid; gap: 0.25rem; border-top: 1px solid var(--line); padding: 0.48rem 0.72rem 0.58rem; }
  .status-line { display: flex; justify-content: space-between; gap: 0.4rem; font-size: 0.78rem; font-weight: 600; }
  small { color: var(--ink-soft); }
  .status-line small { flex-shrink: 0; font-variant-numeric: tabular-nums; }
  progress { width: 100%; height: 0.35rem; accent-color: var(--accent); }
  .status-detail { font-size: 0.75rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .failed { color: var(--danger); }
</style>
