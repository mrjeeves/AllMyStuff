<script lang="ts">
  import { app } from "../../store.svelte";
  import { notifications as alerts } from "../../notifications.svelte";
  import { browserPush } from "../../browser/browser-push.svelte";
  import { notificationStatus, supportsPush, webHint } from "../../browser/browser-notifications";
  import AndroidNotificationHelp from "../AndroidNotificationHelp.svelte";
  import Icon from "./Icon.svelte";

  let { finish }: { finish: () => void } = $props();
  const push = browserPush.state;
  const supported = supportsPush();
  const permission = $derived(alerts.permission);
  const busy = $derived(alerts.busy || push.busy);
  const status = $derived(notificationStatus({
    permission, enabled: alerts.prefs.enabled, chat: alerts.prefs.chat, closed: alerts.web.closed,
    supported, fleet: app.fleetNetworkId, online: app.webFleetPeers, push,
  }));
  const ready = $derived(status.severity === "ready");
  const sender = $derived(push.plan?.senders.find(s => app.webFleetPeers.includes(s.peer) || push.direct.includes(s.peer) || push.providers.some(p=>p.key===s.peer))?.peer);
  const manager = $derived(sender?.startsWith("relay:"));
  const optedOut = $derived(!alerts.prefs.chat || !alerts.web.closed || push.plan?.removing);
  const waiting = $derived(permission === "granted" && alerts.prefs.enabled && !!push.plan);
  let request: AbortController | undefined;
  async function enable() {
    request = new AbortController();
    await alerts.enablePush(push.plan?.only ?? "", request.signal);
    request = undefined;
  }
  function skip() {
    // A late answer to a browser prompt must not opt the user in after skipping.
    // Once enabled, let the sender handshake finish independently of the tour.
    request?.abort();
    finish();
  }

  function computer(id: string) {
    if (id.startsWith("relay:")) return push.providers.find(p=>p.key===id)?.name || "Your external manager";
    return app.machineByAnyId(id)?.label ||
      app.ownedFleet?.members.find(member => member.device === id)?.label || "Your PC";
  }
</script>

<div role="status">
  {#if ready && sender}
    <h2>Ready for Chat alerts</h2>
    <div class="sender">
      <Icon name="remote" size={23} />
      <strong>{computer(sender)}</strong>
      <span>● {manager ? "Paired" : "Online"}</span>
    </div>
    <p>{manager ? "Your external manager can relay Chat and game alerts." : "Keep this PC awake, online and running AllMyStuff. Your phone needs internet too."}</p>
  {:else if permission === "install"}
    <h2>Open the Home Screen app</h2>
    <p>Tap the AllMyStuff icon. If asked, link the app to your PC again.</p>
  {:else if permission === "denied"}
    <h2>Allow alerts on this device</h2>
    <p>Allow AllMyStuff in your device’s notification settings, then return here.</p>
  {:else if permission === "unsupported" || permission === "insecure" || !supported}
    <h2>Check the bell for alerts</h2>
    <p>{permission === "insecure" ? webHint(permission) : "This browser can’t get alerts when closed."}</p>
  {:else if optedOut}
    <h2>Check your alert settings</h2>
    <p>{#if push.plan?.removing}Finish removing the previous sender.{:else}Turn on <strong>Chat</strong> and <strong>Chat when the app is closed</strong>.{/if}</p>
  {:else if !app.fleetNetworkId || busy}
    <div class="connected">✓ Device linked</div>
    {#if busy && permission === "default"}
      <h2>Waiting for permission…</h2>
      <p>Tap Allow if asked. You can also turn on alerts later in Settings → Notifications.</p>
    {:else}
      <h2>{push.phase || "Connecting to your PC…"}</h2>
      <p>You can continue while we connect. Check progress in Settings → Notifications.</p>
    {/if}
  {:else if waiting || push.error}
    <h2>{push.error ? "Couldn’t set up alerts" : "Waiting for your PC"}</h2>
    <p>{push.error || status.detail}</p>
    {#if !push.error}<p>Open AllMyStuff on <strong>{push.plan?.only ? computer(push.plan.only) : "your PC"}</strong>.</p>{/if}
  {:else}
    <div class="connected">✓ Device linked</div>
    <h2>Get Chat alerts</h2>
    <p>{push.plan?.only ? computer(push.plan.only) : "An online PC"} can send Chat alerts and call invites while the app is closed.</p>
    {#if permission === "default"}<p>Tap <strong>Allow</strong> when asked.</p>{/if}
  {/if}
</div>
{#if !ready && alerts.error && !busy && permission !== "denied"}<p role="alert">{alerts.error}</p>{/if}
<div class="actions">
  {#if ready}
    <button class="btn primary" onclick={finish}>Done <Icon name="next" size={16} /></button>
  {:else}
    {#if permission === "install" && app.browserWorkspace?.addToHomeScreen}
      <button class="btn primary" onclick={app.browserWorkspace.addToHomeScreen}>Add to Home Screen</button>
    {:else if optedOut || !supported || !["granted", "default"].includes(permission)}
      <button class="btn" onclick={() => app.openSettings("notifications")}>Notification settings</button>
    {:else}
      <button class="btn primary" disabled={busy || !app.fleetNetworkId}
        onclick={enable}>
        <Icon name="bell" size={17} />{busy ? "Connecting…" : waiting || push.error || alerts.error ? "Try again" : "Turn on notifications"}
      </button>
    {/if}
    <button class="later" onclick={skip}>Not now</button>
  {/if}
</div>
<AndroidNotificationHelp installed={!!app.browserWorkspace?.installed} linked
  needsPermission={permission === "denied" || (permission === "default" && (busy || !!alerts.error))} />

<style>
  .connected { color:var(--ok); font-weight:700; font-size:.93em; }
  h2 { margin:.4em 0; font-size:1.5em; line-height:1.2; }
  p { margin:.5em 0; line-height:1.5; color:var(--ink-soft); overflow-wrap:anywhere; }
  strong { color:var(--ink); }
  .sender { display:flex; align-items:center; gap:.65em; background:var(--surface-2);
    padding:.9em; border:1px solid var(--line); border-radius:.75em; margin:1em 0; }
  .sender :global(svg) { flex:none; }
  .sender strong { flex:1; min-width:0; overflow-wrap:anywhere; }
  .sender span { font-size:.88em; color:var(--ok); white-space:nowrap; }
  .actions { display:flex; flex-wrap:wrap; align-items:center; gap:.75em; margin-top:1em; }
  .actions button { min-height:2.8em; }
  .later { background:none; border:0; color:var(--ink-soft); cursor:pointer; }
  .later:hover { color:var(--ink); text-decoration:underline; }
  @container guide (max-width:35em) {
    .actions { gap:.25em; }
    .actions button { width:100%; justify-content:center; }
  }
</style>
