<script lang="ts">
  import type { Snippet } from "svelte";
  import { app } from "../../store.svelte";
  import Icon from "../tasks/Icon.svelte";

  let {
    icon, title, description, section, ownerOnly = false, allowMembers = false, status = "", warn = false, active = false,
    tint, preview,
    open = $bindable(false), panel = $bindable(), ontoggle, children, claiming = false,
  }: {
    section?: typeof app.fleetSettingsTarget;
    icon: string; title: string; description: string | Snippet; status?: string;
    tint?: string; preview?: Snippet;
    ownerOnly?: boolean; allowMembers?: boolean; warn?: boolean; active?: boolean; open?: boolean; panel?: HTMLDetailsElement; claiming?: boolean;
    ontoggle?: (expanded: boolean) => void; children: Snippet;
  } = $props();
  const swatches: Record<string, string> = {claim:"#059da8", users:"#8450df", shield:"#19875b", sites:"#167be9", mesh:"#7750dc"};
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

{#snippet badge()}
  {#if status && !locked}<span class="status" class:active class:warn>{status}</span>{/if}
{/snippet}

{#snippet heading()}
  {#if preview && !locked}
    <span class="preview">{@render preview()}</span>
  {:else}
    <span class="symbol" style:--swatch={swatches[icon]}><Icon name={icon} size={19} /></span>
  {/if}
  <span class="label">
    <span class="title">
      <strong>{title}</strong>
      {#if icon === "claim"}{@render badge()}{/if}
    </span>
    <span class="description" class:secondary={!!status && !locked && icon !== "claim"}>
      <span>{#if typeof description === "string"}{description}{:else}{@render description()}{/if}</span>
      {#if locked}
        <span class="roles" id={hintId} role="tooltip">{ownerOnly ? "Owners only" : "Owners and managers"}</span>
      {/if}
    </span>
  </span>
  {#if icon !== "claim"}{@render badge()}{/if}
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
  <details bind:this={panel} bind:open class:illustrated={!!preview} style:--tint={tint}
    ontoggle={event => ontoggle?.(event.currentTarget.open)}>
    <summary class="row">{@render heading()}</summary>
    <div class="body">{@render children()}</div>
  </details>
{/if}

<style>
  details, .restricted { container-type:inline-size; overflow-wrap:anywhere; scroll-margin-block:1rem; }
  details:not(:first-child), .restricted:not(:first-child) { border-top:1px solid var(--line); }
  .row {
    cursor:pointer; list-style:none; padding:.78rem 1rem; display:flex; gap:.85rem;
    align-items:center; transition:background .14s;
  }
  summary::-webkit-details-marker { display:none; }
  .row:hover { background:var(--surface-2); }
  .row:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .symbol, .arrow { flex:none; display:grid; place-items:center; }
  .arrow { color:var(--ink-soft); transition:transform .16s; }
  details[open] .arrow { transform:rotate(90deg); color:var(--accent-ink); }
  .symbol {
    width:2.25rem; height:2.25rem; color:white; background:linear-gradient(#ffffff26,transparent 85%),var(--swatch,var(--violet));
    border-radius:.61rem; box-shadow:inset 0 1px #ffffff40;
  }
  .illustrated summary {
    background-image:linear-gradient(105deg,color-mix(in srgb,var(--tint) 13%,transparent),transparent 78%);
  }
  .preview { flex:none; width:3rem; height:3rem; display:grid; place-items:center; }
  .label { flex:1; min-width:0; line-height:1.32; }
  .title { display:flex; align-items:center; flex-wrap:wrap; gap:.2rem .6rem; }
  .title .status { max-width:100%; padding:.13rem .52rem; }
  strong { font-size:.96rem; font-weight:650; }
  .restricted .row {
    width:100%; border:0; background:transparent; color:var(--ink-soft); font:inherit;
    text-align:left; cursor:help;
  }
  .restricted .symbol { opacity:.68; }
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
    max-width:38%; overflow-wrap:anywhere;
  }
  .status.active { color:var(--ok); background:var(--ok-soft); }
  .status.warn { color:var(--warn); background:var(--warn-soft); }
  .body { margin:0 1rem; padding:1rem 0; border-top:1px solid var(--line); }
  @container (max-width: 28rem) {
    .row { padding:.75rem .8rem; gap:.2rem .7rem; display:grid; grid-template-columns:auto minmax(0,1fr) auto; }
    .symbol, .preview { grid-area:1 / 1 / 3; width:2rem; height:2rem; }
    .preview { width:2.35rem; height:2.35rem; }
    .arrow { grid-area:1 / 3 / 3; }
    .label, .row > .status { grid-column:2; }
    details:not([open]) .secondary { display:none; }
    .row > .status { justify-self:start; max-width:100%; padding:0; text-align:left; background:none; }
    .body { margin:0 .75rem; }
  }
</style>
