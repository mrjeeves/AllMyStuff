<script lang="ts">
  import { frame } from "../window-frame.svelte";
  import { windowClose } from "../window-close";
  import { app } from "../store.svelte";
  let { compact = false, refresh = true }: { compact?: boolean; refresh?: boolean } = $props();
  const maximize = $derived(frame.maximized ? "Restore" : "Maximize");
</script>

{#if frame.controls || (refresh && frame.popoutBar)}
  <div class="window-controls" class:compact role="group" aria-label="Window controls">
    {#if refresh}
      <button type="button" class="refresh" aria-label="Refresh" title="Refresh this window and connections"
        disabled={app.refreshing} aria-busy={app.refreshing} onclick={() => void app.restartNetwork()}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M13.2 6a5.5 5.5 0 1 0 .1 3.6M13.2 2v4h-4" />
        </svg>
      </button>
    {/if}
    {#if frame.controls}
      <button type="button" aria-label="Minimize" title="Minimize" onclick={frame.minimize}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6.5h10" /></svg>
      </button>
      <button type="button" aria-label={maximize} title={maximize} disabled={!frame.resizable}
        onclick={frame.toggle} use:frame.snapTarget>
        <svg viewBox="0 0 12 12" aria-hidden="true">
          {#if frame.maximized}
            <path d="M3.5 3V1.5h7v7H9M1.5 3.5h7v7h-7z" />
          {:else}
            <rect x="1.5" y="1.5" width="9" height="9" rx=".7" />
          {/if}
        </svg>
      </button>
      <span class="close-slot">
        <button type="button" class="close" data-window-close aria-label="Close window" title="Close" use:windowClose={frame.close}>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m1.5 1.5 9 9m0-9-9 9" /></svg>
        </button>
      </span>
    {/if}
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
  button:hover:enabled, button:global(.snap-hover):enabled { background: color-mix(in srgb, currentColor 12%, transparent); }
  button:active:enabled { background: color-mix(in srgb, currentColor 20%, transparent); }
  .close-slot { width: var(--control-width); min-height: 28px; }
  .close {
    position: fixed;
    inset: auto;
    margin: 0;
    z-index: 2147483647;
    color: var(--ink);
    overflow: hidden;
  }
  .close:global([popover]:not(:popover-open)) { display: none; }
  .close::backdrop { pointer-events: none; background: transparent; }
  .close:hover:enabled { background: #c42b46; color: white; }
  .close:active:enabled { background: #a2213c; }
  button:disabled { opacity: .32; }
  .refresh svg { width: 16px; height: 16px; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .refresh:disabled { opacity: 1; color: var(--accent); cursor: progress; }
  @media (prefers-reduced-motion: no-preference) {
    .refresh:disabled svg { animation: spin 1s linear infinite; }
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  button:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; }
  svg { width: 12px; height: 12px; stroke: currentColor; fill: none; pointer-events: none; }
  @media (width < 400px) {
    .window-controls { --control-width: 32px; }
    .compact { --control-width: 25px; }
  }
</style>
