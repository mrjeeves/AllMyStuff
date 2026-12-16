<script lang="ts">
  import { app } from "../../store.svelte";

  const lan = $derived(app.browserLan);
  const production = location.origin === "https://allmystuff.works";
  let nearby = $state(production);
  let permission = $state<PermissionState>();
  $effect(() => {
    const name = nearby ? "local-network" : "loopback-network";
    let current: PermissionStatus | undefined;
    let disposed = false;
    permission = undefined;
    const update = () => { permission = current?.state; };
    void navigator.permissions?.query({ name: name as PermissionName }).then(result => {
      if (disposed) return;
      current = result;
      update();
      current.addEventListener("change",update);
    }).catch(() => {});
    return () => { disposed = true; current?.removeEventListener("change",update); };
  });
  const preview = location.hostname === "127.0.0.1" && location.protocol === "http:" && location.port;
</script>

<div class="local">
  <div class="row">
    {#if lan.phase === "idle"}
      <button class="btn small" onclick={() => app.browserWorkspace?.discoverLocal(nearby ? "nearby" : "here")}>Find local devices</button>
      {#if production}
        <label><input type="checkbox" bind:checked={nearby} /> Use another PC</label>
      {/if}
    {:else}
      <span role="status" class:active={lan.phase === "joined"}>
        {lan.phase === "connecting" ? "Connecting to Local…" : `Local · ${lan.count} ${lan.count === 1 ? "device" : "devices"} online`}
      </span>
      <button class="btn small" onclick={() => app.browserWorkspace?.discoverLocal(null)}
        disabled={!!app.browserFleetStatus.progress}>{lan.phase === "connecting" ? "Cancel" : "Stop discovery"}</button>
    {/if}
  </div>
  {#if lan.error}<p class="error" role="alert">{lan.error}</p>{/if}
  {#if lan.phase === "idle"}
    {#if permission === "denied"}
      <p class="error">Allow {nearby ? "local network" : "loopback"} access in your browser’s site settings to use discovery.</p>
    {:else if nearby}
      <p>Search through an AMS computer at <strong>allmystuff.local</strong>. You can use this browser without installing AMS here.</p>
    {:else}
      <p>Local discovery needs a running AMS discovery helper on this computer. You can still claim by remote ID without it.</p>
    {/if}
  {/if}
  {#if lan.phase === "idle" && (nearby || lan.error)}
    <p>Run this on {nearby ? "an AMS computer on this LAN" : "this computer"} and allow local network access when asked.</p>
    <code>allmystuff browser-lan{nearby ? " --lan " + app.identity?.pubkey : preview ? " --preview-port " + preview : ""}</code>
  {/if}
</div>

<style>
  .local { display: grid; gap: 0.4rem; }
  .row, label { display: flex; align-items: center; flex-wrap: wrap; gap: 0.5rem; }
  label, p { margin: 0; color: var(--ink-soft); }
  .active { color: var(--ok); }
  .error { color: var(--danger); }
  code { font-size: 0.9em; overflow-wrap: anywhere; user-select: all; }
</style>
