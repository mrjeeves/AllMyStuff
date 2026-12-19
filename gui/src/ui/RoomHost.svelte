<script lang="ts">
  // A dedicated call window requests its live session from the main
  // window. No saved directory is needed to open or close the call.
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { closeThisWindow, isTauri, onThisWindowClose, setWindowTitle } from "../tauri";
  import RoomPanel from "./RoomPanel.svelte";
  import Toasts from "./Toasts.svelte";

  let { target }: { target: string } = $props();

  let joined = $state(false);
  let closing = false;
  const room = $derived(app.calls.find((r) => r.id === target));
  // The handoff and local device identity can arrive in either order.
  const identityReady = $derived(!isTauri() || app.localId !== "this");

  async function hangUp() {
    if (closing) return;
    closing = true;
    if (joined) app.leaveRoom(target);
    else app.cancelCallWindow(target);
    // The leave broadcast is fire-and-forget; one beat lets it reach the
    // backend before the webview dies. Bounded — a wedged daemon must
    // never hold a closing window hostage.
    await new Promise((r) => setTimeout(r, 250));
    void closeThisWindow();
  }

  onMount(() => {
    void app.init();
    let unlisten: (() => void) | null = null;
    void onThisWindowClose(() => void hangUp()).then((u) => (unlisten = u));
    const timeout = setTimeout(() => { if (!joined) void hangUp(); }, 20_000);
    return () => { clearTimeout(timeout); unlisten?.(); };
  });

  $effect(() => {
    if (closing || joined || !room || !identityReady) return;
    joined = true;
    app.joinRoomHere(room.id);
  });

  $effect(() => {
    if (room) void setWindowTitle(`${room.name} · AllMyStuff call`);
  });

  // Close when we hang up, are removed, or the host ends the call.
  $effect(() => {
    if (joined && !app.isJoined(target)) void hangUp();
  });
</script>

<div class="host">
  {#if app.roomOpenId === target}
    <RoomPanel windowed={true} />
  {:else if !joined}
    <div class="notice">
      <p>{room ? "Joining " + room.name + "…" : "Connecting to the call…"}</p>
      <button class="btn" onclick={hangUp}>Cancel</button>
    </div>
  {/if}
  <Toasts />
</div>

<style>
  .host {
    height: calc(100dvh - var(--title-inset, 0px));
    background: #14121f;
  }
  .notice {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.6rem;
    color: #9a93b8;
    text-align: center;
    padding: 2rem;
  }
  .notice p {
    max-width: 26rem;
    font-size: 0.9rem;
    line-height: 1.5;
  }
</style>
