<script lang="ts">
  import { app } from "../store.svelte";
  import { onToolboxHealthChanged, toolboxHealth } from "../tauri";

  const statusId = $props.id();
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

<button class="btn primary toolbox-launch" onclick={() => app.openToolbox()}
  aria-describedby={count ? statusId : undefined} title={count ? description : undefined}>
  <span aria-hidden="true">🧰</span>
  Open Local Toolbox
  <span class="toolbox-arrow" aria-hidden="true">↗</span>
  {#if count}<span class="attention-dot" class:issue aria-hidden="true"></span>{/if}
</button>
{#if count}<span id={statusId} hidden>{description}</span>{/if}

<style>
  .toolbox-launch.primary {
    position: relative;
    min-height: 2.75rem; min-width: min(100%, 14rem); justify-content: center;
    gap: 0.6rem; padding: 0.55rem 0.95rem;
    font-size: calc(0.96 * var(--ui-font-unit, 1rem)); font-weight: 720;
    border-color: var(--accent);
    background: linear-gradient(180deg, color-mix(in oklab, var(--accent) 72%, var(--bg)),
      color-mix(in oklab, var(--accent) 52%, var(--bg)));
  }
  .toolbox-launch.primary:hover { filter: brightness(1.17); }
  .toolbox-launch:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 3px; }
  .toolbox-arrow { margin-inline-start: 0.25rem; }
  .attention-dot {
    --status-color: var(--warn);
    position: absolute; inset-block-start: 0.4rem; inset-inline-end: 0.76rem;
    width: 0.4rem; aspect-ratio: 1; border-radius: 50%; background: var(--status-color);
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
