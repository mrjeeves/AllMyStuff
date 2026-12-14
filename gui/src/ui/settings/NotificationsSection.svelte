<script lang="ts">
  import { notifications as alerts } from "../../notifications.svelte";
  import type { Preferences } from "../../notifications";

  const options = [
    ["chat", "Chat", "New messages from fleets, groups and rooms."],
    ["supportChat", "Support messages", "Messages from a technician or someone you’re helping."],
    ["approvals", "Support requests and decisions", "Someone asks to connect, accepts your request or declines it."],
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
      disabled={alerts.busy || (key !== "enabled" && !alerts.prefs.enabled)}
      onchange={e => toggle(e.currentTarget, key)} />
  </label>
{/snippet}

<section>
  <h3>Notifications</h3>
  <div class="block">
    {@render option("enabled", "Show system notifications", "Get alerts on this device while AllMyStuff is running.")}
    {#each options as item}
      {@render option(item[0], item[1], item[2])}
    {/each}
  </div>
  <div class="block">
    {@render option("previews", "Show message previews", "Include the sender and message text, even on the lock screen if your system allows it. Turn off to show just the sender.")}
    <div class="example">
      <strong>Alex · Studio</strong>
      <span>{alerts.prefs.previews ? "Can you check the new mix?" : "New message"}</span>
    </div>
  </div>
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
  section { display: grid; gap: .9rem; }
  h3 { margin: 0; font-size: 1.2rem; }
  .block, .example { padding: 0 1rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-2); }
  label, .test { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  label { padding: .85rem 0; cursor: pointer; }
  label + label { border-top: 1px solid var(--line); }
  label:has(:disabled) { opacity: .62; cursor: default; }
  label span, .example { display: grid; gap: .2rem; }
  strong { font-size: .9rem; }
  small, .example span { font-size: .82rem; color: var(--ink-soft); line-height: 1.45; overflow-wrap: anywhere; }
  .example { background: var(--surface); margin: 0 0 .9rem; padding: .7rem .9rem; border-left: 3px solid var(--accent); }
  .test { flex-wrap: wrap; gap: .6rem; }
  .test small { flex: 1 1 14rem; }
  input { appearance: none; margin: 0; flex: none; width: 2.2rem; height: 1.25rem; padding: .14rem;
    border-radius: 1rem; border: 1px solid var(--line-strong); background: var(--surface); cursor: inherit; }
  input:checked { background: var(--accent); }
  input::before { content: ""; display: block; width: .83rem; height: .83rem; border-radius: 50%; background: var(--ink); }
  input:checked::before { transform: translateX(.95rem); background: white; }
  [role="alert"] { color: var(--danger); }
</style>
