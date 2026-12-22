<script lang="ts">
  import { frame } from "../window-frame.svelte";
  import WindowControls from "./WindowControls.svelte";
  import WindowIcon from "./WindowIcon.svelte";
  import { usePerformanceMonitor } from "../performance-monitor.svelte";
  import type { PerformanceMetric } from "../performance";
  import { performancePreferences } from "../performance-settings.svelte";
  import { openPerformanceDestination, resizePerformanceWindow, type PerformanceDestination } from "../tauri";
  import PerformancePreview from "./PerformancePreview.svelte";
  import PerformanceScopeToggle from "./PerformanceScopeToggle.svelte";
  import PerformanceWorkspace from "./PerformanceWorkspace.svelte";

  let activeMetric = $state<PerformanceMetric>("cpu");
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);
  const compact = $derived(width <= 530 || height <= 390);
  const monitor = usePerformanceMonitor(false, () => true, { popout: true });
  const controlFontUnit = $derived.by(() => {
    const { overallFontScale, popoutFontScale } = performancePreferences.current;
    // rem already includes Overall. Blend the popout size with the original
    // base size so the controls follow half the combined font size change.
    return `${(100 / overallFontScale + popoutFontScale / 100) / 2}rem`;
  });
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

<main class="performance-popout" class:compact
  style:--performance-font-unit={performancePreferences.fontUnit("popoutFontScale")}
  style:--performance-control-font-unit={controlFontUnit}>
  {#if compact}
    <header class:framed={frame.visible} data-tauri-drag-region={frame.drag}>
      {#if frame.visible}<WindowIcon id="performance" size={18} />{/if}
      <PerformanceScopeToggle scope={monitor.scope} onChange={monitor.setScope} compact />
      <button class="btn small" title="Expand" aria-label="Expand" onclick={() => run(resizePerformanceWindow(false))}>
        <span>Expand</span>
        {#if frame.visible}
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 2h5v5m0-5-5 5M7 14H2V9m0 5 5-5" /></svg>
        {/if}
      </button>
      <WindowControls compact />
    </header>
    <div class="widget">
      <PerformancePreview history={monitor.history} temperatures={monitor.temperatures} scope={monitor.scope} />
    </div>
  {:else}
    <PerformanceWorkspace
      {monitor}
      bind:activeMetric
      onCompact={() => run(resizePerformanceWindow(true))}
      onNetworking={() => go("private-networking")}
      onSettings={() => go("performance-settings")}
    />
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</main>

<style>
  .performance-popout { --ui-font-unit: var(--performance-font-unit); height: 100dvh; overflow: auto; padding: 0.72rem; }
  .performance-popout.compact { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; padding: 0.35rem; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.25rem; align-items: center; padding: 0.1rem 0.24rem; }
  header > .btn.small {
    margin-inline-start: auto;
    padding: min(0.32rem, 6px) min(0.6rem, 10px);
    font-size: calc(0.78 * var(--performance-control-font-unit));
  }
  header.framed { flex-wrap: nowrap; padding: 0; gap: 0; user-select: none; }
  .framed :global(.window-icon) { margin-inline: 3px 7px; }
  :global(html.mac-titlebar) header.framed {
    min-height: 32px;
    padding-left: calc(var(--traffic-lights) - .35rem);
  }
  .framed .btn { margin-right: 4px; }
  .framed svg { display: none; }
  @media (width < 460px) {
    header.framed > .btn.small { padding: 5px; }
    .framed .btn span { display: none; }
    .framed svg { display: block; width: 14px; height: 14px; stroke: currentColor; stroke-width: 1.5; fill: none; }
  }
  .widget { min-height: 0; }
  .error { font-size: calc(0.75 * var(--performance-font-unit, 1rem)); color: var(--bad); margin: 0.25rem; }
</style>
