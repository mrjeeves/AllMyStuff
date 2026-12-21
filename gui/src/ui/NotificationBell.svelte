<script lang="ts">
  import { app } from "../store.svelte";
  import { notifications } from "../notifications.svelte";
  import Icon from "./tasks/Icon.svelte";
  import NotificationHistory, {type Attention} from "./NotificationHistory.svelte";

  let { attention }: { attention: Attention[] } = $props();
  let open = $state(false);
  let host: HTMLDivElement;
  let button: HTMLButtonElement;
  const count = $derived(notifications.log.unread);
  const label = $derived("Notifications" + (count ? ", " + count.toLocaleString() + " unread" : "")
    + (attention.length ? ", " + attention.length + " needing attention" : ""));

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
    {#if count || attention.length}<span class="dot" aria-hidden="true"></span>{/if}
  </button>
  {#if open}
    <div class="flyout">
      <NotificationHistory {attention} compact close={() => open = false} />
    </div>
  {/if}
</div>

<style>
  .host { display:flex; }
  .bell { position:relative; justify-content:center; font-size:1rem; padding:.5rem .62rem; min-height:2.35rem; }
  .bell[aria-expanded=true] { border-color:var(--accent); color:var(--accent-ink); background:var(--accent-soft); }
  .dot { position:absolute; top:.3em; right:.36em; width:.54em; height:.54em; border-radius:50%;
    background:var(--accent); box-shadow:0 0 0 2px var(--surface); }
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
