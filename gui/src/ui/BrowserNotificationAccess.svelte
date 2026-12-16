<script lang="ts">
  import { app } from "../store.svelte";
  import { notifications as alerts } from "../notifications.svelte";
  import { browserPush } from "../browser/browser-push.svelte";
  import { supportsPush, webHint } from "../browser/browser-notifications";
  import type { BrowserWorkspace } from "../browser/browser-workspace";

  let { workspace, close }: { workspace: BrowserWorkspace; close: () => void } = $props();
  const push = browserPush.state;
  const fleet = $derived(app.inFleet && alerts.web.closed && alerts.prefs.chat && supportsPush());
  const busy = $derived(alerts.busy || push.busy);
  let requested = $state(false);

  // Use the same permission gesture and pairing path as the tour. Never prompt
  // on upgrade, when opening the bell, or when reading notification history.
  function enable() {
    requested = true;
    void alerts.set("enabled",true);
  }
</script>

{#if alerts.permission === "install" && workspace.addToHomeScreen}
  <div class="access">
    <span>Open AllMyStuff from your Home Screen to enable notifications.</span>
    <button class="btn small" onclick={() => { close(); workspace.addToHomeScreen?.(); }}>Add to Home Screen</button>
  </div>
{:else if alerts.permission !== "default" && alerts.permission !== "granted"}
  <div class="access" role="status">{webHint(alerts.permission)}</div>
{:else if fleet && push.plan && (push.plan.removing || push.error || !push.plan.senders.length)}
  <div class="access" role="status">
    {push.error || (busy ? "Updating notifications…" : "Keep this app open while a compatible fleet PC is online to finish pairing.")}
    <button class="btn small" onclick={() => { close(); app.openSettings("notifications"); }}>Manage notifications</button>
  </div>
{:else if !alerts.prefs.enabled || alerts.permission !== "granted"}
  <div class="access">
    <span>{fleet ? "Get Chat alerts from your fleet even when this app is closed." : "Get alerts on this device while AllMyStuff is open."}</span>
    <button class="btn primary small" disabled={busy} onclick={enable}>Enable notifications</button>
    {#if requested && alerts.error}<span role="alert">{alerts.error}</span>{/if}
  </div>
{:else if fleet && !push.plan && !busy}
  <div class="access"><button class="btn small" onclick={() => { close(); app.openSettings("notifications"); }}>Choose a Chat sender</button></div>
{:else if requested && !busy}
  <div class="access" role="status">{fleet ? "Chat notifications are enabled." : "Notifications are on while AllMyStuff is open."}</div>
{/if}

<style>
  .access {
    display:flex; align-items:center; flex-wrap:wrap; gap:.65em 1em;
    margin-top:.8em; padding:.8em 1em; border-radius:var(--r-sm);
    background:var(--surface-2); color:var(--ink-soft); font-size:.94em;
    line-height:1.45; overflow-wrap:anywhere;
  }
  span { flex:1 1 18em; }
  button { flex:1 0 auto; max-width:min(100%,23rem); min-height:2.65rem; justify-content:center; }
  [role="alert"] { color:var(--danger); }
</style>
