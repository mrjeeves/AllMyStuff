<script lang="ts">
  import { app } from "../../store.svelte";
  import { browserPush, securityPush } from "../../browser/browser-push.svelte";
  import AndroidNotificationHelp from "../AndroidNotificationHelp.svelte";
  import BrowserPush from "./BrowserPush.svelte";
  import { webHint, supportsPush } from "../../browser/browser-notifications";
  import { notifications as alerts } from "../../notifications.svelte";
  import { parseLimit, historyLimit, type Preferences } from "../../notifications";

  // Re-read counts before confirming a smaller limit in a separate window.
  if (app.appWindow === "settings") void alerts.page(0);
  const security = securityPush.state;
  let computer = $state("");
  const sender = $derived(app.webFleetPeers.includes(computer) ? computer : app.webFleetPeers[0]);
  let draft = $state(String(alerts.limit));
  let confirming = $state(false);
  const count = $derived(parseLimit(draft));
  const remove = $derived(count ? Math.max(0, alerts.log.total - count) : 0);
  function applyLimit(event: SubmitEvent) {
    event.preventDefault();
    if (!count) return;
    if (remove && !confirming) { confirming = true; return; }
    confirming = false;
    draft = String(count);
    void alerts.setLimit(count);
  }

  const webOptions = [
    ["tab", "Tab title", "Show the unread count beside AllMyStuff."],
    ["badge", "App icon badge", "Show the unread count on your installed app icon where supported."],
    ["away", "Only alert in the background", "Skip system banners while you’re using this tab."],
    ["closed", "Chat when the app is closed", "Choose a computer to send Chat alerts after you close this app."],
    ["silent", "Silent notifications", "Ask the system to skip sound and vibration."],
  ] as const;
  const options = [
    ["chat", "Chat", "New messages from fleets and groups."],
    ["supportChat", "Support messages", "Messages from a technician or someone you’re helping."],
    ["approvals", "Fleet and Support requests", "Fleet connection requests, Support requests and Support decisions."],
    ["apps", "App Library", "App requests, downloads and available updates while AMS is open."],
  ] as const;
  function toggle(node: HTMLInputElement, key: keyof Preferences) {
    const next = node.checked;
    node.checked = alerts.prefs[key];
    void alerts.set(key, next);
  }
</script>

{#snippet option(key: keyof Preferences, title: string, detail: string)}
  <label>
    <span><strong>{title}</strong><small>{detail}</small></span>
    <input type="checkbox" role="switch" checked={alerts.prefs[key]}
      disabled={alerts.busy}
      onchange={e => toggle(e.currentTarget, key)} />
  </label>
{/snippet}

<section>
  <h3>Notifications</h3>
  <small>Choose what appears under the bell and in This Device. History stays on this device.</small>
  <div class="block">
    {@render option("enabled", "Show system notifications", app.browserWorkspace
      ? "Allow alerts on this device, including Chat and game turns from paired senders when enabled."
      : "Show alerts outside the app while AllMyStuff is running.")}
    {#each options as item}
      {@render option(item[0], item[1], item[2])}
    {/each}
  </div>
  {#if app.browserWorkspace}
    <div class="block">
      <strong>In this browser</strong>
      <small role="status">{webHint(alerts.permission)}</small>
      <AndroidNotificationHelp installed={app.browserWorkspace.installed} linked={app.inFleet}
        needsPermission={alerts.permission === "default" || alerts.permission === "denied"} />
      {#if alerts.permission === "install" && app.browserWorkspace.addToHomeScreen}
        <button class="btn small" onclick={app.browserWorkspace.addToHomeScreen}>Add to Home Screen</button>
      {/if}
      {#each webOptions as [key,title,detail]}
        {#if key !== "badge" || typeof navigator.setAppBadge === "function"}
          <label>
            <span><strong>{title}</strong><small>{detail}</small></span>
            <input type="checkbox" role="switch" checked={alerts.web[key]}
              disabled={key==="closed" ? alerts.busy : key==="silent" && !alerts.prefs.enabled}
              onchange={e => alerts.updateWeb(key,e.currentTarget.checked)}/>
          </label>
        {/if}
      {/each}
    </div>
    {#if alerts.web.closed || browserPush.state.plan?.removing}<BrowserPush />{/if}
    {#if security.plan || (app.inFleet && supportsPush())}
      <div class="block">
        <strong>Security alerts while closed</strong>
        <small>One computer in your fleet can send “Review security activity in AMS.” Keep AMS open there. Details stay inside Security.</small>
        {#if security.plan}
          <small>{security.plan.removing ? "Removing…" : security.plan.senders.length ? "Paired with " + app.deviceLabel(security.plan.only) : "Waiting for the computer to confirm."}</small>
          <button class="btn small" disabled={security.busy} onclick={()=>securityPush.remove()}>{security.plan.removing ? "Retry removal" : "Turn off security alerts"}</button>
        {:else if !alerts.prefs.enabled || alerts.permission!=="granted"}
          <small>Allow system notifications above to set this up.</small>
        {:else if !sender}
          <small>Bring a fleet computer online to pair it.</small>
        {:else}
          <select aria-label="Security alert sender" disabled={security.busy} value={sender} onchange={e=>computer=e.currentTarget.value}>
            {#each app.webFleetPeers as id}<option value={id}>{app.deviceLabel(id)}</option>{/each}
          </select>
          <button class="btn small" disabled={security.busy} onclick={()=>securityPush.enable(sender)}>Enable security alerts</button>
        {/if}
        {#if security.error}<small role="alert">{security.error}</small>{/if}
      </div>
    {/if}
  {/if}
  <div class="block">
    {@render option("previews", "Show message previews", "Include senders, messages and app names, even on the lock screen if your system allows it. Turning this off also removes details from saved previews.")}
    <div class="example">
      <strong>Alex · Studio</strong>
      <span>{alerts.prefs.previews ? "Can you check the new mix?" : "New message"}</span>
    </div>
  </div>
  <form class="block" onsubmit={applyLimit}>
    <div class="retention">
      <label for="notification-limit"><strong>History limit</strong></label>
      <input id="notification-limit" type="text" inputmode="numeric" autocomplete="off"
        aria-invalid={!count} aria-describedby="limit-info" bind:value={draft}
        oninput={() => confirming = false} />
      <button class="btn small" disabled={!count || count === alerts.limit || alerts.loading}>
        {confirming && remove ? "Confirm limit" : "Apply"}
      </button>
    </div>
    <small id="limit-info">Older alerts drop off automatically. Default {historyLimit.toLocaleString()}. Larger limits use more storage.</small>
    {#if !count}
      <small role="alert">Enter a positive whole number using digits only.</small>
    {:else if confirming && remove}
      <small role="alert">This removes the oldest {remove.toLocaleString()} {remove === 1 ? "notification" : "notifications"} from this device.</small>
      <button class="btn small" type="button" onclick={() => { confirming = false; draft = String(alerts.limit); }}>Cancel</button>
    {/if}
    {#if alerts.storageError}<small role="alert">Couldn’t update notification history. Check available storage.</small>{/if}
  </form>
  <div class="test">
    <button class="btn" disabled={!alerts.prefs.enabled || alerts.busy} onclick={() => alerts.test()}>Send test notification</button>
    <small>Open AllMyStuff to review a request. Alerts never grant access.</small>
  </div>
  {#if alerts.error}
    <small role="alert">{alerts.error}</small>
  {:else if alerts.tested}
    <small role="status">Test sent. If you didn’t see it, check your system notification settings and Do Not Disturb.</small>
  {/if}
</section>

<style>
  section { display: grid; gap: .68rem; }
  h3 { margin: 0; font-size: 1.2rem; }
  .block, .example { padding: 0 1rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-2); }
  label, .test { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  label { padding: .58rem 0; cursor: pointer; }
  label + label { border-top: 1px solid var(--line); }
  label:has(:disabled) { opacity: .62; cursor: default; }
  label span, .example { display: grid; gap: .2rem; }
  strong { font-size: .9rem; }
  small, .example span { font-size: .82rem; color: var(--ink-soft); line-height: 1.45; overflow-wrap: anywhere; }
  .example { display:flex; gap:.65rem; align-items:baseline; flex-wrap:wrap; background: var(--surface); margin: 0 0 .65rem; padding: .5rem .75rem; border-left: 3px solid var(--accent); }
  .test { flex-wrap: wrap; gap: .6rem; }
  .test small { flex: 1 1 14rem; }
  form.block { display:grid; gap:.36rem; padding-block:.7rem; }
  .retention { display:flex; flex-wrap:wrap; gap:.6rem; align-items:center; }
  .retention label { margin-right:auto; padding:0; }
  .retention input { background:var(--surface); border:1px solid var(--line-strong); border-radius:var(--r-sm);
    width:9em; min-width:0; padding:.42em .65em; color:var(--ink); font:inherit; font-variant-numeric:tabular-nums; }
  input[type="checkbox"] { appearance: none; margin: 0; flex: none; width: 2.2rem; height: 1.25rem; padding: .14rem;
    border-radius: 1rem; border: 1px solid var(--line-strong); background: var(--surface); cursor: inherit; }
  input:checked { background: var(--accent); }
  input[type="checkbox"]::before { content: ""; display: block; width: .83rem; height: .83rem; border-radius: 50%; background: var(--ink); }
  input[type="checkbox"]:checked::before { transform: translateX(.95rem); background: white; }
  [role="alert"] { color: var(--danger); }
</style>
