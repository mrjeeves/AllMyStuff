<script lang="ts">
  import { app } from "../store.svelte";
</script>

  {#if app.restartFlow}
    <div class="restart-panel" class:graph={app.taskLocation.page === "devices"} role="status" aria-live="polite" aria-atomic="true">
      {#each app.restartFlow as s, i (s.label)}
        {#if i > 0}
          <span class="restart-sep" class:done={app.restartFlow[i - 1].status === "ok"}></span>
        {/if}
        <span class="restart-step">
          <span class="restart-dot {s.status}"></span>
          <span class="restart-label">{s.label}</span>
          <span class="sr-only">{s.status === "go" ? "in progress" : s.status === "ok" ? "complete" : s.status === "error" ? "failed" : "waiting"}</span>
        </span>
      {/each}
    </div>
  {/if}

<style>
  .restart-panel {
    position: absolute;
    bottom: max(1.25rem, env(safe-area-inset-bottom));
    max-width: calc(100% - 1rem);
    pointer-events: none;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 0.55rem;
    z-index: 28;
    background: oklch(0.16 0.02 285 / 0.97);
    border: 1px solid var(--line-strong);
    border-radius: var(--r-pill);
    padding: 0.5rem 0.95rem;
    box-shadow: var(--shadow-lg);
    animation: restart-rise 0.18s ease;
  }
  @keyframes restart-rise {
    from {
      transform: translate(-50%, 8px);
      opacity: 0;
    }
  }
  .restart-step {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .restart-label {
    font-size: calc(0.78 * var(--ui-font-unit, 1rem));
    font-weight: 650;
    color: var(--ink-soft);
  }
  .restart-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--line-strong);
    transition: background 0.3s ease, box-shadow 0.3s ease;
  }
  .restart-dot.go {
    background: var(--warn);
    box-shadow: 0 0 0 3px var(--warn-soft);
    animation: restart-pulse 1s ease-in-out infinite;
  }
  .restart-dot.ok {
    background: var(--ok);
    box-shadow: 0 0 0 3px var(--ok-soft);
  }
  @keyframes restart-pulse {
    0%,
    100% {
      box-shadow: 0 0 0 2px var(--warn-soft);
    }
    50% {
      box-shadow: 0 0 0 5px oklch(0.79 0.14 75 / 0.06);
    }
  }
  .restart-sep {
    width: 1.5rem;
    height: 2px;
    border-radius: 2px;
    background: var(--line-strong);
    transition: background 0.3s ease;
  }
  .restart-sep.done {
    background: var(--ok);
  }
  .restart-panel.graph { bottom: 4.4rem; }
  .restart-dot.error { background: var(--danger); }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  @media (width < 560px) {
    .restart-panel { gap: .35rem; padding-inline: .7rem; }
    .restart-label { font-size: .7rem; }
    .restart-sep { width: .7rem; }
  }
  @media (prefers-reduced-motion: reduce) {
    .restart-panel, .restart-dot.go { animation: none; }
  }
</style>
