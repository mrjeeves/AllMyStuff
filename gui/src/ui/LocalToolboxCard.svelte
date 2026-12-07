<script lang="ts">
  import { app } from "../store.svelte";
  import { onToolboxHealthChanged, toolboxHealth, type ToolboxCheck } from "../tauri";

  const titleId = $props.id();
  const statusId = titleId + "-status";
  const priority = { issue: 0, attention: 1, unknown: 2, passed: 3 };
  let alerts = $state<ToolboxCheck[]>([]);
  const issue = $derived(alerts.some((check) => check.state === "issue"));
  const description = $derived(alerts.map((check) =>
    check.state === "unknown" ? `${check.title} unavailable` : check.title).join(", "));

  $effect(() => {
    if (!app.backendConnected) {
      alerts = [];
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
        alerts = checks.filter((check) => check.state !== "passed")
          .sort((a, b) => priority[a.state] - priority[b.state]);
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
      {#if alerts.length}
        <p id={statusId} class="alert" class:issue title={description}><strong>Alert:</strong> {description}</p>
      {:else}
        <p>Run system checks and open diagnostic tools for this computer.</p>
      {/if}
    </div>
    {#if alerts.length}<span class="attention-dot" class:issue title={description} aria-hidden="true"></span>{/if}
  </div>
  <button class="btn toolbox-launch" onclick={() => app.openToolbox()} aria-describedby={alerts.length ? statusId : undefined}>
    <span class="toolbox-label" class:alerting={alerts.length > 0}>Open Toolbox</span>
    <span class="toolbox-arrow" aria-hidden="true">→</span>
  </button>
</section>

<style>
  .toolbox-card {
    --alert-breath: 4.4s ease-in-out infinite;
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
  .alert {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2;
    overflow: hidden; overflow-wrap: anywhere;
  }
  .alert strong { color: var(--warn); }
  .alert.issue strong { color: var(--danger); }
  .toolbox-launch {
    min-height: 2.75rem; justify-content: space-between; text-align: start;
    border-radius: var(--r-md); background: var(--surface-2);
    font-size: calc(0.91 * var(--ui-font-unit, 1rem)); font-weight: 720;
  }
  .toolbox-launch:hover { border-color: var(--accent); color: var(--accent-ink); }
  .toolbox-launch:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 3px; }
  .toolbox-label.alerting {
    color: var(--warn);
    animation: toolbox-label-breath var(--alert-breath);
  }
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
    animation: attention-breath var(--alert-breath);
  }
  @keyframes attention-breath {
    0%, 100% { opacity: 0.46; transform: scale(1); }
    50% { opacity: 0.23; transform: scale(1.45); }
  }
  @keyframes toolbox-label-breath {
    0%, 100% { text-shadow: 0 0 2px color-mix(in oklab, var(--warn) 12%, transparent); }
    50% { text-shadow: 0 0 6px color-mix(in oklab, var(--warn) 30%, transparent); }
  }
  @media (prefers-reduced-motion: reduce) {
    .attention-dot::after, .toolbox-label.alerting { animation: none; }
  }
</style>
