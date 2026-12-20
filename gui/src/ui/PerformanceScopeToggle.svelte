<script lang="ts">
  import type { PerformanceScope } from "../performance";

  let { scope, onChange, compact = false }: {
    scope: PerformanceScope;
    onChange: (scope: PerformanceScope) => void;
    compact?: boolean;
  } = $props();
</script>

<div class="scope-toggle" class:compact role="group" aria-label="Performance scope">
  <button type="button" aria-pressed={scope === "system"} onclick={() => onChange("system")}>System</button>
  <button type="button" aria-pressed={scope === "allmystuff"} onclick={() => onChange("allmystuff")}
    title="Combined usage of AllMyStuff, MyOwnMesh and support apps, including their webviews and services">AllMyStuff</button>
</div>

<style>
  .scope-toggle {
    --scope-font-unit: var(--performance-control-font-unit, var(--performance-font-unit, 1rem));
    display: inline-flex;
    width: max-content;
    max-width: 100%;
    padding: 2px;
    gap: 2px;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    background: var(--bg);
  }
  button {
    min-height: 1.8rem;
    padding-inline: 0.7rem;
    border: 1px solid transparent;
    border-radius: calc(var(--r-sm) - 2px);
    background: transparent;
    color: var(--ink-soft);
    font: inherit;
    font-size: calc(0.78 * var(--scope-font-unit));
    font-weight: 680;
    line-height: 1.2;
    white-space: nowrap;
    cursor: pointer;
  }
  button:hover {
    border-color: var(--line-strong);
    background: var(--surface-2);
    color: var(--ink);
  }
  button[aria-pressed="true"] {
    border-color: color-mix(in oklab, var(--accent) 68%, var(--line-strong));
    background: color-mix(in oklab, var(--accent) 25%, var(--surface-2));
    box-shadow: inset 0 1px 0 color-mix(in oklab, var(--accent-ink) 24%, transparent);
    color: var(--ink);
  }
  button[aria-pressed="true"]:hover {
    border-color: var(--accent-ink);
    background: color-mix(in oklab, var(--accent) 32%, var(--surface-2));
  }
  button:active { box-shadow: inset 0 1px 3px oklch(0 0 0 / 0.4); }
  button:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: -2px; }
  .compact button {
    min-height: max(26px, 1.65em);
    padding-inline: min(0.48rem, 8px);
    font-size: calc(0.72 * var(--scope-font-unit));
  }
  @media (width < 460px) {
    :global(header.framed) .compact button {
      font-size: min(12px, calc(.72 * var(--scope-font-unit)));
      padding-inline: 5px;
    }
  }
</style>
