<script lang="ts">
  import { app } from "../store.svelte";
  import { notifications } from "../notifications.svelte";
  import Icon from "./tasks/Icon.svelte";
  import NotificationHistory from "./NotificationHistory.svelte";
  import type { AttentionList } from "../attention";

  let { attention }: { attention?: AttentionList } = $props();
  const unseen = $derived.by(() => {
    if (!attention) return 0;
    const { rows, marks } = attention;
    return rows.filter(item => !marks.has(item.token)).length;
  });
  let open = $state(false);
  let host: HTMLDivElement;
  let button: HTMLButtonElement;
  const count = $derived(notifications.log.unread);
  const label = $derived("Notifications" + (count ? ", " + count.toLocaleString() + " unread" : "")
    + (unseen ? ", " + unseen + " unseen needing attention" : ""));

  function outside(event: Event) {
    if (open && !event.composedPath().includes(host)) open = false;
  }
  $effect(() => {
    if (app.settingsOpen) open = false;
  });
</script>

<svelte:window onpointerdown={outside} onfocusin={outside}
  onkeydown={e => {
    if (open && e.key === "Escape") { e.preventDefault(); open = false; button.focus(); }
  }} />

<div class="host" bind:this={host}>
  <button class="btn bell" bind:this={button} aria-label={label} title={label}
    aria-expanded={open} onclick={() => open = !open}>
    <Icon name="bell" size={18}/>
    {#if count || unseen}
      <span class="dots" aria-hidden="true">
        {#if unseen}<span class="attention"></span>{/if}
        {#if count}<span class="unread"></span>{/if}
      </span>
    {/if}
  </button>
  {#if open && attention}
    <div class="flyout">
      <NotificationHistory {attention} compact close={() => open = false} />
    </div>
  {/if}
</div>

<style>
  .host { display:flex; }
  .bell { position:relative; justify-content:center; font-size:1rem; padding:.5rem .62rem; min-height:2.35rem; }
  .bell[aria-expanded=true] { border-color:var(--accent); color:var(--accent-ink); background:var(--accent-soft); }
  .dots { position:absolute; inset:0; pointer-events:none; filter:drop-shadow(0 1px 1px #0009); }
  /* Mirror the two centers across the 45° radius. A single dot sits midway along the arc. */
  .dots span { position:absolute; width:min(.5em,21%); aspect-ratio:1; border-radius:50%; transform:translate(50%,-50%); }
  .attention { top:8%; right:28%; background:#ffd044; }
  .unread { top:28%; right:8%; background:#ff3949; }
  .dots span:only-child { top:16.5%; right:16.5%; }
  .flyout { position:absolute; inset-inline-end:.7rem; top:calc(100% + .45rem); z-index:2;
    width:min(25rem, calc(100% - 1.4rem)); font-size:var(--ui-font-unit,1rem);
    max-height:calc(100dvh - 8rem); overflow:auto; border-radius:var(--r-lg); box-shadow:0 1em 3em #0008; }
  @media (hover:none) { .bell { padding:.7rem .8rem; } }
  @media (max-width:700px) {
    :global(.topbar:not(.framed)) .bell { width:var(--tap); height:var(--tap); min-height:0; padding:0; }
  }
  @container toolbar (width < 39rem) {
    :global(.framed) .bell { width:32px; height:32px; min-height:0; padding:0; }
  }
</style>
