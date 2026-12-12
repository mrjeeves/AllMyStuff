<script lang="ts">
  import type { AlwaysOnSeverity } from "../../always-on";

  let { severity }: { severity: AlwaysOnSeverity } = $props();
  const alert = $derived(severity === "off" || severity === "partial");
</script>

<svg viewBox="0 0 122 64" fill="none" stroke="currentColor" stroke-width="1.8"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M31 30H92" stroke-dasharray={severity === "ready" ? undefined : "2 5"} opacity=".78"/>
  <g stroke="var(--ink-soft)" fill="var(--surface-2)">
    <rect x="3" y="15" width="37" height="28" rx="4"/>
    <path d="M21.5 43v6m-9 0h18"/>
    <rect x="85" y="19" width="32" height="23" rx="3"/>
    <path d="M81 43h40l-3 4H84z"/>
  </g>
  <path d="M13 34l8.5-11L30 34z" stroke="var(--accent-ink)" stroke-width="1.5"/>
  <g fill="var(--accent-ink)" stroke="none">
    <circle cx="13" cy="34" r="2.4"/><circle cx="21.5" cy="23" r="2.4"/><circle cx="30" cy="34" r="2.4"/>
  </g>
  <path d="M94 27l4 4-4 4m8 0h6" stroke="var(--ink-soft)"/>
  {#if alert}
    <path d="M59.5 17a2.9 2.9 0 0 1 5 0l13 23a2.9 2.9 0 0 1-2.5 4.3H49a2.9 2.9 0 0 1-2.5-4.3z"
      fill="var(--surface)" stroke-width="2.3"/>
    <path d="M62 25v8" stroke-width="3"/>
    <circle cx="62" cy="38" r="1.65" fill="currentColor" stroke="none"/>
  {:else}
    <circle cx="62" cy="30" r="13" fill="var(--surface)"/>
    {#if severity === "ready"}
      <path d="M56.5 30l4 4 7-8" stroke-width="2.5"/>
    {:else}
      <path d="M56 30h.1m5.9 0h.1m5.9 0h.1" stroke-width="3"/>
    {/if}
  {/if}
</svg>

<style>
  svg { display:block; width:100%; color:var(--always-on-color); }
</style>
