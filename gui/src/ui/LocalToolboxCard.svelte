<script lang="ts">
  import { app } from "../store.svelte";
  import { useToolboxAlerts } from "../toolbox-alerts.svelte";

  const titleId = $props.id();
  const statusId = titleId + "-status";
  const health = useToolboxAlerts();
  const alerts = $derived(health.alerts);
  const description = $derived(health.description);
  const issue = $derived(health.issue);
  const timestamps = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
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
      {#if health.checkedAt}
        <time datetime={new Date(health.checkedAt).toISOString()} title={"Last checked " + timestamps.format(health.checkedAt)}><span>Last checked </span>{timestamps.format(health.checkedAt)}</time>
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
    /* Signal a new alert once. The dot and label keep their warning colors. */
    --alert-breath: 4.4s ease-in-out;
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
  time { display:block; margin-top:.38rem; font-size:calc(.73 * var(--ui-font-unit,1rem)); color:var(--ink-soft); }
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
  /* Keep the Support layout on narrow cards. On This Device, use the
     available width beside the status for the launch action. */
  @container device-side (min-width: 28rem) {
    .toolbox-card { grid-template-columns:minmax(0,1fr) auto; align-items:center; padding:.78rem 1rem; }
    .card-heading { align-items:center; }
    .card-copy { display:flex; align-items:baseline; flex-wrap:wrap; column-gap:.65rem; }
    .card-copy p { order:1; flex-basis:100%; }
    .card-copy time { margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .card-copy time span { display:none; }
    .attention-dot { margin:0; }
    .toolbox-launch { white-space:nowrap; }
  }
  @media (prefers-reduced-motion: reduce) {
    .attention-dot::after, .toolbox-label.alerting { animation: none; }
  }
</style>
