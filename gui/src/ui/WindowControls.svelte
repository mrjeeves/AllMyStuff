<script lang="ts">
  import { frame } from "../window-frame.svelte";
  let { compact = false }: { compact?: boolean } = $props();
  const maximize = $derived(frame.maximized ? "Restore" : "Maximize");
</script>

{#if frame.controls}
  <div class="window-controls" class:compact role="group" aria-label="Window controls">
    <button type="button" aria-label="Minimize" title="Minimize" onclick={frame.minimize}>
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6.5h10" /></svg>
    </button>
    <button type="button" aria-label={maximize} title={maximize} disabled={!frame.resizable}
      onclick={frame.toggle} use:frame.snapTarget>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        {#if frame.maximized}
          <path d="M3.5 1v2.5H1M8.5 1v2.5H11M1 8.5h2.5V11M11 8.5H8.5V11" stroke-linecap="round" stroke-linejoin="round" />
        {:else}
          <path d="M3.5.5H10A1.5 1.5 0 0 1 11.5 2v6.5" stroke-linecap="round" />
          <rect x=".5" y="3.5" width="8" height="8" rx="1" />
        {/if}
      </svg>
    </button>
    <button type="button" class="close" aria-label="Close window" title="Close" onclick={frame.close}>
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m1.5 1.5 9 9m0-9-9 9" /></svg>
    </button>
  </div>
{/if}

<style>
  .window-controls {
    display: flex;
    flex: none;
    align-self: stretch;
    color: var(--ink);
    user-select: none;
    --control-width: 44px;
  }
  .compact { --control-width: 30px; }
  button {
    width: var(--control-width);
    min-height: 28px;
    display: grid;
    place-items: center;
    border: 0;
    padding: 0;
    border-radius: 0;
    color: inherit;
    background: transparent;
    cursor: default;
    transition: background-color 100ms;
  }
  button:hover:enabled { background: color-mix(in srgb, currentColor 12%, transparent); }
  button:active:enabled { background: color-mix(in srgb, currentColor 20%, transparent); }
  .close:hover:enabled { background: #c42b46; color: white; }
  .close:active:enabled { background: #a2213c; }
  button:disabled { opacity: .32; }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; }
  svg { width: 12px; height: 12px; stroke: currentColor; fill: none; pointer-events: none; }
  @media (width < 400px) {
    .window-controls { --control-width: 32px; }
    .compact { --control-width: 25px; }
  }
</style>
