<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "../tasks/Icon.svelte";

  let {
    icon, title, description, status = "", warn = false, active = false,
    open = $bindable(false), panel = $bindable(), ontoggle, children,
  }: {
    icon: string; title: string; description: string; status?: string;
    warn?: boolean; active?: boolean; open?: boolean; panel?: HTMLDetailsElement;
    ontoggle?: (expanded: boolean) => void; children: Snippet;
  } = $props();
</script>

<details bind:this={panel} bind:open ontoggle={event => ontoggle?.(event.currentTarget.open)}>
  <summary>
    <span class="symbol"><Icon name={icon} size={19} /></span>
    <span class="label">
      <strong>{title}</strong>
      <span class="description">{description}</span>
    </span>
    {#if status}<span class="status" class:active class:warn>{status}</span>{/if}
    <span class="arrow"><Icon name="next" size={17} /></span>
  </summary>
  <div class="body">{@render children()}</div>
</details>

<style>
  details { container-type:inline-size; overflow-wrap:anywhere; scroll-margin-block:1rem; }
  details:not(:first-child) { border-top:1px solid var(--line); }
  summary {
    cursor:pointer; list-style:none; padding:.87rem 1rem; display:flex; gap:.85rem;
    align-items:center; transition:background .14s;
  }
  summary::-webkit-details-marker { display:none; }
  summary:hover { background:var(--surface-2); }
  summary:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .symbol, .arrow { flex:none; display:grid; place-items:center; }
  .symbol { width:2.25rem; height:2.25rem; border-radius:.72rem; color:var(--violet); background:var(--violet-soft); }
  .arrow { color:var(--ink-soft); transition:transform .16s; }
  details[open] .arrow { transform:rotate(90deg); color:var(--accent-ink); }
  details[open] .symbol, summary:hover .symbol { color:var(--accent-ink); background:var(--accent-soft); }
  .label { flex:1; min-width:0; line-height:1.32; }
  strong { font-size:.96rem; font-weight:650; }
  .description { display:block; color:var(--ink-soft); margin-top:.18rem; font-size:.82rem; }
  .status {
    border-radius:1rem; background:var(--surface-2); color:var(--ink-soft);
    padding:.23rem .6rem; font-size:.76rem; font-weight:600; text-align:center;
  }
  .status.active { color:var(--ok); background:var(--ok-soft); }
  .status.warn { color:var(--warn); background:var(--warn-soft); }
  .body { margin:0 1rem; padding:1rem 0; border-top:1px solid var(--line); }
  @container (max-width: 25rem) {
    summary { padding:.85rem .7rem; gap:.6rem; display:grid; grid-template-columns:auto minmax(0,1fr) auto; }
    .symbol { width:1.9rem; height:1.9rem; align-self:start; }
    .arrow { grid-area:1 / 3; }
    .status { grid-column:2; justify-self:start; }
    .body { margin:0 .75rem; }
  }
</style>
