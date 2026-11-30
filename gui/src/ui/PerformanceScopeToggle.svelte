<script lang="ts">
  import type { PerformanceScope } from "../performance";

  let { scope, onChange }: {
    scope: PerformanceScope;
    onChange: (scope: PerformanceScope) => void;
  } = $props();
</script>

<div class="scope-toggle" role="group" aria-label="Performance scope">
  <button type="button" aria-pressed={scope === "system"} onclick={() => onChange("system")}>System</button>
  <button type="button" aria-pressed={scope === "allmystuff"} onclick={() => onChange("allmystuff")}>AllMyStuff</button>
</div>

<style>
  .scope-toggle { display: inline-flex; width: max-content; max-width: 100%; padding: 2px; gap: 2px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  button { font: inherit; font-size: 0.72rem; font-weight: 650; line-height: 1.2; padding: 0.26rem 0.46rem; border: 1px solid transparent; border-radius: calc(var(--r-sm) - 2px); background: transparent; color: var(--ink-soft); white-space: nowrap; cursor: pointer; }
  button:hover { color: var(--ink); background: var(--surface-2); }
  button[aria-pressed="true"] { color: var(--ink); border-color: var(--line); background: var(--surface-2); }
  button:focus-visible { outline: 2px solid var(--ink-soft); outline-offset: -2px; }
</style>
