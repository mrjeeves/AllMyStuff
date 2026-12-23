<script lang="ts">
  import { app } from "../store.svelte";
  import { isMobile } from "../tauri";

  // Mobile windows replace the Home toolbar. Desktop popouts have WindowControls.
  let { mobileOnly = false }: { mobileOnly?: boolean } = $props();
</script>

{#if !mobileOnly || isMobile()}
  <button type="button" class="btn refresh" class:mobile-header={mobileOnly}
    aria-label="Refresh" aria-busy={app.refreshing} disabled={app.refreshing}
    title={app.browserWorkspace ? "Refresh this browser and reconnect meshes" : "Rescan this device and refresh connections"}
    onclick={() => void app.restartNetwork()}>
    <span aria-hidden="true">↻</span>
  </button>
{/if}

<style>
  .refresh { font-size: 1rem; padding: .5rem .7rem; }
  @media (hover: none) {
    .refresh { padding: .7rem .85rem; }
  }
  .mobile-header {
    flex: none;
    width: 44px;
    height: 44px;
    padding: 0;
    justify-content: center;
    font-size: 1.15rem;
  }
  .refresh:disabled { cursor: progress; }
  @media (prefers-reduced-motion: no-preference) {
    .refresh:disabled span { animation: refresh-spin .9s linear infinite; }
  }
  @keyframes refresh-spin { to { transform: rotate(360deg); } }
</style>
