<script lang="ts">
  import type { Snippet } from "svelte";
  import { app } from "../../store.svelte";
  import Icon from "../tasks/Icon.svelte";

  let {
    icon, title, description, section, ownerOnly = false, allowMembers = false, status = "", warn = false, active = false,
    open = $bindable(false), panel = $bindable(), ontoggle, children, claiming = false,
  }: {
    section?: typeof app.fleetSettingsTarget;
    icon: string; title: string; description: string | Snippet; status?: string;
    ownerOnly?: boolean; allowMembers?: boolean; warn?: boolean; active?: boolean; open?: boolean; panel?: HTMLDetailsElement; claiming?: boolean;
    ontoggle?: (expanded: boolean) => void; children: Snippet;
  } = $props();
  const locked = $derived(ownerOnly ? !app.isFleetOwner : claiming ? !(app.canAddToFleet || app.canRequestLocalClaim) : !allowMembers && !app.canManageFleet);
  const hintId = $props.id();
  let restricted = $state<HTMLButtonElement>();

  // Consume a Networking deep link once, after the requested row is mounted.
  // A restricted row stays locked and shows its normal role hint on focus.
  $effect(() => {
    if (!section || app.fleetSettingsTarget !== section) return;
    const row = locked ? restricted : panel?.querySelector("summary");
    if (!row) return;
    if (!locked) open = true;
    const frame = requestAnimationFrame(() => {
      if (!row.isConnected || app.fleetSettingsTarget !== section) return;
      app.fleetSettingsTarget = undefined;
      row.focus({preventScroll:true});
      (locked ? row : panel)?.scrollIntoView({block:"start", inline:"nearest"});
    });
    return () => cancelAnimationFrame(frame);
  });
  $effect(() => {
    if (locked && open) {
      open = false;
      ontoggle?.(false);
    }
  });
</script>

{#snippet heading()}
  <span class="symbol"><Icon name={icon} size={19} /></span>
  <span class="label">
    <strong>{title}</strong>
    <span class="description">
      <span>{#if typeof description === "string"}{description}{:else}{@render description()}{/if}</span>
      {#if locked}
        <span class="roles" id={hintId} role="tooltip">{ownerOnly ? "Owners only" : "Owners and managers"}</span>
      {/if}
    </span>
  </span>
  {#if status && !locked}<span class="status" class:active class:warn>{status}</span>{/if}
  <span class="arrow"><Icon name={locked ? "lock" : "next"} size={17} /></span>
{/snippet}

{#if locked}
  <!-- Stay focusable so keyboard and touch users can discover the required roles.
       Never mount the restricted content or start its requests. -->
  <div class="restricted">
    <button type="button" bind:this={restricted} class="row" aria-label="{title} locked" aria-disabled="true" aria-describedby={hintId}
      onclick={e => e.currentTarget.focus({preventScroll:true})}
      onkeydown={e => { if (e.key === "Escape") { e.stopPropagation(); e.currentTarget.blur(); } }}>
      {@render heading()}
    </button>
  </div>
{:else}
  <details bind:this={panel} bind:open ontoggle={event => ontoggle?.(event.currentTarget.open)}>
    <summary class="row">{@render heading()}</summary>
    <div class="body">{@render children()}</div>
  </details>
{/if}

<style>
  details, .restricted { container-type:inline-size; overflow-wrap:anywhere; scroll-margin-block:1rem; }
  details:not(:first-child), .restricted:not(:first-child) { border-top:1px solid var(--line); }
  .row {
    cursor:pointer; list-style:none; padding:.87rem 1rem; display:flex; gap:.85rem;
    align-items:center; transition:background .14s;
  }
  summary::-webkit-details-marker { display:none; }
  .row:hover { background:var(--surface-2); }
  .row:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .symbol, .arrow { flex:none; display:grid; place-items:center; }
  .symbol { width:2.25rem; height:2.25rem; border-radius:.72rem; color:var(--violet); background:var(--violet-soft); }
  .arrow { color:var(--ink-soft); transition:transform .16s; }
  details[open] .arrow { transform:rotate(90deg); color:var(--accent-ink); }
  details[open] .symbol, summary:hover .symbol { color:var(--accent-ink); background:var(--accent-soft); }
  .label { flex:1; min-width:0; line-height:1.32; }
  strong { font-size:.96rem; font-weight:650; }
  .restricted .row {
    width:100%; border:0; background:transparent; color:var(--ink-soft); font:inherit;
    text-align:left; cursor:help;
  }
  .restricted .symbol { background:var(--surface-2); color:var(--ink-soft); }
  .restricted .row:is(:hover,:focus) { background:var(--surface-2); }
  .restricted .row:is(:hover,:focus) .arrow { color:var(--accent-ink); }
  .description { display:grid; color:var(--ink-soft); margin-top:.18rem; font-size:.82rem; }
  .description > span { grid-area:1 / 1; }
  .roles { visibility:hidden; align-self:center; color:var(--accent-ink); font-weight:600; }
  .restricted .row:is(:hover,:focus) .description > :first-child { visibility:hidden; }
  .restricted .row:is(:hover,:focus) .roles { visibility:visible; }
  .status {
    border-radius:1rem; background:var(--surface-2); color:var(--ink-soft);
    padding:.23rem .6rem; font-size:.76rem; font-weight:600; text-align:center;
  }
  .status.active { color:var(--ok); background:var(--ok-soft); }
  .status.warn { color:var(--warn); background:var(--warn-soft); }
  .body { margin:0 1rem; padding:1rem 0; border-top:1px solid var(--line); }
  @container (max-width: 25rem) {
    .row { padding:.85rem .7rem; gap:.6rem; display:grid; grid-template-columns:auto minmax(0,1fr) auto; }
    .symbol { width:1.9rem; height:1.9rem; align-self:start; }
    .arrow { grid-area:1 / 3; }
    .status { grid-column:2; justify-self:start; }
    .body { margin:0 .75rem; }
  }
</style>
