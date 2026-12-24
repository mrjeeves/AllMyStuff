<script lang="ts">
  import { app } from "../../store.svelte";
  const lan = $derived(app.browserLan);
</script>

<div class="local">
  <div>
    <strong>Local network</strong>
    <p role="status">
      {#if lan.phase === "idle"}
        Find devices through a nearby AMS computer. Allow local network access when asked.
      {:else if lan.phase === "connecting"}
        Looking for ams.local…
      {:else}
        ams.local · {lan.count} {lan.count === 1 ? "device" : "devices"} nearby
      {/if}
    </p>
    {#if lan.error}<p class="error" role="alert">{lan.error}</p>{/if}
  </div>
  {#if lan.phase === "idle"}
    <button class="btn small" onclick={() => app.browserWorkspace?.discoverLocal("nearby")}>Find nearby</button>
  {:else}
    <button class="btn small" onclick={() => app.browserWorkspace?.discoverLocal(null)}
      disabled={!!app.browserFleetStatus.progress}>{lan.phase === "connecting" ? "Cancel" : "Stop discovery"}</button>
  {/if}
</div>

<style>
  .local { display:flex; align-items:center; flex-wrap:wrap; gap:.75rem; padding-block:.8rem; }
  .local div { flex:1 1 12em; min-width:0; }
  p { color:var(--ink-soft); font-size:.9em; margin:.3rem 0 0; }
  .error { color:var(--danger); }
</style>
