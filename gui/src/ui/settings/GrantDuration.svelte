<script lang="ts">
  import { durations, durationOf, type Duration } from "../../app-permissions";
  let {
    value,
    label,
    change,
    once,
  }: { value?: Duration | null; label: string; change: (value: Duration) => void; once?: () => void } = $props();
</script>

<select
  aria-label={label}
  value={once && value === null ? "once" : durationOf(value)}
  onchange={(e) =>
    e.currentTarget.value === "once" ? once?.() : change(durationOf(Number(e.currentTarget.value)))}
>
  {#if once}<option value="once">This session only</option>{/if}
  {#each durations as [months, text]}<option value={months}>{text}</option>{/each}
</select>

<style>
  select {
    font: inherit;
    font-size: 0.93em;
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: 0.55em;
    padding: 0.55em;
    max-width: 100%;
  }
</style>
