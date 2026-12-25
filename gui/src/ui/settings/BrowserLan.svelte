<script lang="ts">
  import { app } from "../../store.svelte";
  import type { BrowserWorkspace } from "../../browser/browser-workspace";
  import Icon from "../tasks/Icon.svelte";

  let {nearby, prompt = false}: {nearby: BrowserWorkspace["nearby"]; prompt?: boolean} = $props();
  const lan = $derived(app.browserLan);
</script>

<div class="local" class:prompt class:naming={prompt && app.browserWorkspace?.setup.step === "name"}>
  <div class="intro">
    <Icon name="wifi" size={19}/>
    <div>
      <strong>{prompt ? "Find devices on this network?" : "Local network"}</strong>
      <p role="status">
        {#if prompt}
          Nearby devices can see this browser too.
        {:else if nearby.off}
          Automatic discovery is off on this device.
        {:else if nearby.blocked}
          Allow local network access in your browser’s site settings, then try again.
        {:else if lan.phase === "connecting"}
          Looking for nearby devices…
        {:else if lan.phase === "joined"}
          {lan.error || ("ams.local · " + lan.count + (lan.count === 1 ? " device nearby" : " devices nearby"))}
        {:else if lan.error}
          {lan.error}
        {:else if nearby.paused}
          Paused until you reopen the app.
        {:else}
          Find devices through a nearby AMS computer. They can see this browser too.
        {/if}
      </p>
    </div>
  </div>
  <div class="actions">
    {#if lan.phase === "idle"}
      <button class="btn small primary" onclick={nearby.start}>{nearby.blocked && !nearby.off ? "Try again" : "Find nearby"}</button>
      {#if prompt}<button class="link" onclick={() => nearby.stop()}>Not now</button>{/if}
      {#if !nearby.off}<button class="link" onclick={() => nearby.stop(true)}>Don’t ask again</button>{/if}
    {:else}
      <button class="btn small" onclick={() => nearby.stop()} disabled={!!app.browserFleetStatus.progress}>
        {lan.phase === "connecting" ? "Cancel" : "Stop discovery"}
      </button>
    {/if}
  </div>
</div>

<style>
  .local,.intro,.actions {display:flex;align-items:center;gap:.7em}
  .local,.actions {flex-wrap:wrap}
  .prompt {flex:none;background:var(--surface);border-bottom:1px solid var(--line-strong);padding:.6em 1em}
  .intro {flex:1 1 18em}
  .intro :global(svg) {color:var(--accent-ink)}
  p {color:var(--ink-soft);font-size:.87em;line-height:1.35;margin:.2em 0 0}
  .link {font:inherit;font-size:.85em;font-weight:600;color:var(--ink-soft);padding:.6em .2em;
    background:none;border:none;cursor:pointer}
  .link:hover {color:var(--ink);text-decoration:underline}
  /* Keep Next above the phone keyboard. The prompt returns at Link or on resize. */
  @media (max-height:470px) {
    .prompt.naming {display:none}
  }
  @media (max-height:500px) and (min-width:640px) {
    .prompt {padding:.25em .9em;font-size:.84em}
    .prompt p {margin:0;line-height:1.15}
    .prompt .intro {flex-basis:15em}
  }
  @media (max-width:560px) {
    .actions {flex:1 1 auto;justify-content:space-between;gap:.4em}
    .prompt {gap:.35em}
  }
</style>
