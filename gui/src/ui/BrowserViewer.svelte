<script lang="ts">
  import RefreshButton from "./RefreshButton.svelte";
  import { mount, unmount } from "svelte";
  import VideoPopout from "./VideoPopout.svelte";
  import type { WebVideo } from "../browser/browser-windows";
  import { app } from "../store.svelte";
  let { viewer }: { viewer: WebVideo } = $props();
  $effect(() => {
    const win = viewer.popup;
    if (!win) return;
    if (win.closed) { viewer.close(true); return; }
    const instance = mount(VideoPopout, { target: win.document.body, props: { viewer } });
    const closed = () => viewer.close(true);
    win.addEventListener("pagehide", closed, { once: true });
    return () => {
      win.removeEventListener("pagehide", closed);
      void unmount(instance);
      if (!win.closed) win.close();
    };
  });
  function detach() {
    const win = reserveViewer(app.localId, viewer.cap, viewer.title);
    if (win) viewer.popup = win;
    else app.toast("warn", "Allow pop-ups to use a separate window.");
  }
  import { reserveViewer } from "../browser/browser-windows";
</script>
{#if !viewer.popup}
  <section class="overlay" class:mobile-app={viewer.mobileApp} aria-label={viewer.title}
    inert={viewer.mobileApp && app.webVideos.filter(v => !v.popup).at(-1)?.cap !== viewer.cap}>
    <header><strong title={viewer.title}>{viewer.title}</strong>
      {#if !viewer.mobileApp}
        <button class="btn small" onclick={detach}>Pop out</button>
      {/if}
      <button class="btn small" onclick={() => viewer.close(true)}>Close</button>
      <RefreshButton mobileOnly />
    </header>
    <VideoPopout {viewer} />
  </section>
{/if}
<style>
  .overlay { position:fixed; inset:4vh 4vw; z-index:160; background:var(--panel); border:1px solid var(--line);
    display:grid; grid-template-rows:auto minmax(0,1fr); box-shadow:0 0 0 100vmax #0009; border-radius:12px; overflow:hidden; }
  header { display:flex; gap:8px; align-items:center; padding:8px; background:var(--surface); }
  strong { flex:1; }
  .overlay :global(.popout) { height:100%; }
  .mobile-app {
    inset: 0; border: 0; border-radius: 0; background: var(--bg);
    padding: var(--safe-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    grid-template-columns: minmax(0, 1fr);
  }
  .mobile-app :global(.popout) { touch-action: none; }
  .mobile-app :global(.popout canvas) { transform: var(--app-touch-view, none); }
  .mobile-app header { padding: 4px 10px; }
  .mobile-app strong, :global(html.is-mobile) strong { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mobile-app button { min-height: 44px; padding-inline: 1rem; color: var(--accent-ink); }
</style>
