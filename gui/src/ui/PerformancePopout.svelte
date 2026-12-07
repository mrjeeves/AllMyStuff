<script lang="ts">
  import { usePerformanceMonitor } from "../performance-monitor.svelte";
  import { performancePreferences } from "../performance-settings.svelte";
  import type { PerformanceMetric } from "../performance";
  import { openPerformanceDestination, resizePerformanceWindow, type PerformanceDestination } from "../tauri";
  import PerformancePreview from "./PerformancePreview.svelte";
  import PerformanceScopeToggle from "./PerformanceScopeToggle.svelte";
  import PerformanceWorkspace from "./PerformanceWorkspace.svelte";

  let activeMetric = $state<PerformanceMetric>("cpu");
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);
  const compact = $derived(width <= 530 || height <= 390);
  const monitor = usePerformanceMonitor(false, () => true, { popout: true, previewVisible: () => compact });
  let error = $state("");

  function run(task: Promise<void>) {
    error = "";
    void task.catch((reason) => { error = String(reason); });
  }

  function go(destination: PerformanceDestination) {
    run(openPerformanceDestination(destination));
  }
</script>

<svelte:window bind:innerWidth={width} bind:innerHeight={height} />

<main class="performance-popout" class:compact style:--performance-opacity={`${performancePreferences.current.opacity}%`}>
  {#if compact}
    <header>
      <span>{monitor.interval / 1000} s refresh</span>
      <PerformanceScopeToggle scope={monitor.scope} onChange={monitor.setScope} />
      <button class="btn small" onclick={() => run(resizePerformanceWindow(false))}>Expand</button>
    </header>
    <div class="widget">
      <PerformancePreview history={monitor.history} temperatures={monitor.temperatures} scope={monitor.scope} />
    </div>
  {:else}
    <PerformanceWorkspace
      {monitor}
      bind:activeMetric
      onCompact={() => run(resizePerformanceWindow(true))}
      onStorage={() => go("storage")}
      onSelect={(feature) => {
        if (feature === "remote-control" || feature === "always-on" || feature === "private-networking") go(feature);
      }}
    />
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</main>

<style>
  :global(body:has(.performance-popout)) { background: transparent; }
  .performance-popout { height: 100dvh; overflow: auto; padding: 0.72rem;
    background: color-mix(in oklab, var(--bg) var(--performance-opacity), transparent); }
  .performance-popout.compact { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; padding: 0.35rem; }
  header { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); gap: 0.25rem; align-items: center; padding: 0.1rem 0.24rem; }
  header > span { font-size: 0.69rem; color: var(--ink-soft); white-space: nowrap; }
  header > button { justify-self: end; }
  .widget { min-height: 0; }
  .error { font-size: 0.75rem; color: var(--bad); margin: 0.25rem; }
</style>
