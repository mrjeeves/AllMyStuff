<script lang="ts">
  // The body of a dedicated video-popout window (opened with
  // `?video=<key>`): boot the store, wait for the stream's facts to land
  // — the capability for a `cap:` key (a console input the popout wires
  // itself), the route for a `share:` key (a room share it merely
  // watches) — then hand the window to the popout and keep the OS title
  // naming the stream. The main window never renders this.
  //
  // Same staged readiness as ConsoleHost: this window's store boots from
  // nothing and presence/routes arrive moments later; a gate that fired
  // on the first look would refuse streams that are perfectly there a
  // beat after.
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { setWindowTitle } from "../tauri";
  import VideoPopout from "./VideoPopout.svelte";
  import Toasts from "./Toasts.svelte";

  let { target }: { target: string } = $props();

  let attempted = $state(false);
  const appletTitle = new URLSearchParams(window.location.search).get("applet");

  const capId = $derived(target.startsWith("cap:") ? target.slice(4) : null);
  const routeId = $derived(target.startsWith("share:") ? target.slice(6) : null);

  const ready = $derived.by(() => {
    if (capId) return !!app.capability(capId) && (!appletTitle || app.canStartAppletPopout());
    if (routeId) return app.catalog.routes.some((r) => r.id === routeId);
    return false;
  });

  onMount(() => {
    if (capId && appletTitle) app.setControlPanelApplet(capId, appletTitle);
    void app.init();
  });

  $effect(() => {
    if (attempted || app.videoPopoutKey || !ready) return;
    attempted = true;
    app.initVideoPopout(target);
  });

  // Title the OS window with resolved labels (the opener seeded a best
  // guess before this window existed).
  $effect(() => {
    if (capId) {
      const cap = app.capability(capId);
      if (!cap) return;
      const machine = app.machineByAnyId(cap.node);
      void setWindowTitle(`${cap.label} · ${machine?.label ?? "AllMyStuff"}`);
    } else if (routeId) {
      const route = app.catalog.routes.find((r) => r.id === routeId);
      const from = route ? app.capabilityForDisplay(route.from) : undefined;
      if (!from) return;
      const who = app.roomWho(from.node);
      const what = route!.media === "video" ? "camera" : "screen";
      void setWindowTitle(`${who.who}'s ${what} · AllMyStuff`);
    }
  });
</script>

<div class="host">
  {#if app.videoPopoutKey}
    <VideoPopout />
  {:else if !capId && !routeId}
    <div class="notice">
      <div class="glyph">🚫</div>
      <p>This window was opened for a stream it can't read. Close it and pop
        the video out again.</p>
    </div>
  {:else}
    <div class="notice">
      <div class="glyph">📡</div>
      <p>Finding this stream on the mesh…</p>
    </div>
  {/if}
  <Toasts />
</div>

<style>
  .host {
    --ui-font-unit: var(--console-font-unit, 1rem);
    font-size: var(--ui-font-unit);
    height: calc(100dvh - var(--title-inset, 0px));
    background: #000;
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
  .glyph {
    font-size: calc(2.6 * var(--ui-font-unit, 1rem));
  }
  .notice p {
    max-width: 26rem;
    font-size: calc(0.9 * var(--ui-font-unit, 1rem));
    line-height: 1.5;
  }
</style>
