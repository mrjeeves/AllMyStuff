<script lang="ts">
  import { app } from "../store.svelte";
  import { onToolboxHealthChanged, toolboxHealth } from "../tauri";

  const titleId = $props.id();
  const statusId = titleId + "-status";
  let count = $state(0);
  let issue = $state(false);
  const description = $derived(count === 1 ? "1 Wizard check needs review" : `${count} Wizard checks need review`);

  $effect(() => {
    if (!app.backendConnected) {
      count = 0;
      issue = false;
      return;
    }
    let active = true;
    let reading = false;
    let queued = false;
    let unsubscribe: (() => void) | undefined;

    async function refresh() {
      if (!active || document.hidden) return;
      if (reading) {
        queued = true;
        return;
      }
      reading = true;
      try {
        const { checks } = await toolboxHealth("local");
        if (!active) return;
        count = checks.filter((check) => check.state !== "passed").length;
        issue = checks.some((check) => check.state === "issue");
      } catch {
        // A missed reading is not a Wizard result. Keep the last known status.
      } finally {
        reading = false;
        if (queued) {
          queued = false;
          void refresh();
        }
      }
    }

    // Subscribe before reading so a completed scan cannot leave a stale badge.
    void onToolboxHealthChanged(refresh).then((stop) => {
      if (active) unsubscribe = stop;
      else stop();
    }).catch(() => {}).finally(refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      unsubscribe?.();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  });
</script>

<section class="toolbox-card" aria-labelledby={titleId}>
  <div class="card-heading">
    <span class="toolbox-icon" aria-hidden="true">⚒</span>
    <div class="card-copy">
      <h2 id={titleId}>Toolbox</h2>
      <p>Run system checks and open diagnostic tools for this computer.</p>
    </div>
    {#if count}<span class="attention-dot" class:issue title={description} aria-hidden="true"></span>{/if}
  </div>
  <button class="btn toolbox-launch" onclick={() => app.openToolbox()} aria-describedby={count ? statusId : undefined}>
    Open Toolbox
    <span class="toolbox-arrow" aria-hidden="true">→</span>
  </button>
  {#if count}<span id={statusId} hidden>{description}</span>{/if}
</section>

<style>
  .toolbox-card {
    display: grid; gap: 0.8rem; min-width: 0; padding: 0.84rem 0.9rem;
    background: color-mix(in oklab, var(--surface-2) 58%, var(--surface));
    border: 1px solid var(--line-strong); border-radius: var(--r-lg);
  }
  .card-heading { display: flex; align-items: flex-start; gap: 0.64rem; }
  .toolbox-icon {
    display: grid; place-items: center; flex: none; width: 2.05rem; height: 2.05rem;
    color: var(--accent-ink); background: var(--accent-soft); font-size: 1.05rem;
    border: 1px solid color-mix(in oklab, var(--accent) 42%, var(--line)); border-radius: var(--r-md);
  }
  .card-copy { flex: 1; min-width: 0; }
  h2, p { margin: 0; }
  h2 { font-size: calc(0.94 * var(--ui-font-unit, 1rem)); }
  p { margin-top: 0.24rem; color: var(--ink-soft); font-size: calc(0.8 * var(--ui-font-unit, 1rem)); line-height: 1.4; }
  .toolbox-launch {
    min-height: 2.75rem; justify-content: space-between; text-align: start;
    border-radius: var(--r-md); background: var(--surface-2);
    font-size: calc(0.91 * var(--ui-font-unit, 1rem)); font-weight: 720;
  }
  .toolbox-launch:hover { border-color: var(--accent); color: var(--accent-ink); }
  .toolbox-launch:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 3px; }
  .toolbox-arrow { margin-inline-start: 0.25rem; }
  .attention-dot {
    --status-color: var(--warn);
    position: relative; flex: none; margin: 0.36rem 0.2rem 0;
    width: 0.44rem; aspect-ratio: 1; border-radius: 50%; background: var(--status-color);
  }
  .attention-dot.issue { --status-color: var(--danger); }
  .attention-dot::after {
    content: ""; position: absolute; inset: -2px; border: 1px solid var(--status-color);
    border-radius: inherit; opacity: 0.42;
    animation: attention-breath 4.4s ease-in-out infinite;
  }
  @keyframes attention-breath {
    0%, 100% { opacity: 0.46; transform: scale(1); }
    50% { opacity: 0.23; transform: scale(1.45); }
  }
  @media (prefers-reduced-motion: reduce) {
    .attention-dot::after { animation: none; }
  }
</style>
