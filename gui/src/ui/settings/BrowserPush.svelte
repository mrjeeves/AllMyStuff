<script lang="ts">
  import { app } from "../../store.svelte";
  import { browserPush } from "../../browser/browser-push.svelte";
  import { managedSender } from "../../browser/fleet-push";
  import { supportsPush, webHint } from "../../browser/browser-notifications";
  import { notifications as alerts } from "../../notifications.svelte";
  const push = browserPush.state;
  const supported = supportsPush();
  const senders = $derived(push.plan?.senders ?? []);
  const computers = $derived([...new Set([...app.webFleetPeers,...senders.map(s=>s.peer).filter(id=>!managedSender(id))])]);
  const managers = $derived([...new Set([...push.providers.map(p=>p.key),...senders.map(s=>s.peer).filter(id=>managedSender(id))])]);
  const busy = $derived(push.busy || alerts.busy);
  const unconfirmed = $derived(push.plan?.only && managedSender(push.plan.only) && push.plan.only!==push.confirmedManager);
  let choice = $derived(push.plan?.only ?? "");
  function available(id:string) {
    return app.webFleetPeers.includes(id) || push.providers.some(p=>p.key===id);
  }
  function label(id:string):string {
    const route=managedSender(id);
    if(route)return (push.providers.find(p=>p.key===id)?.name || "External manager")+" via "+label(route.host);
    return app.machineByAnyId(id)?.label || app.ownedFleet?.members.find(m=>m.device===id)?.label || id.slice(0,12);
  }
  async function select(id:string) {
    choice=id;
    if (push.plan && !managedSender(id)) {
      await alerts.enablePush(id);
      choice=push.plan?.only ?? "";
    }
  }
</script>

<div class="push">
  <strong>Chat senders</strong>
  <small>Automatic pairs with your own fleet PCs while this app is open. Keep a paired PC online with Always On.</small>
  {#if alerts.permission!=="default" && alerts.permission!=="granted"}
    <small>{webHint(alerts.permission)}</small>
  {:else if !supported}
    <small>Web Push isn’t available here. Alerts inside AllMyStuff still work.</small>
  {:else if !alerts.prefs.chat}
    <small>Turn on Chat above to receive message alerts.</small>
  {:else if !app.inFleet}
    <small>Join a fleet to get alerts when the app is closed.</small>
  {:else}
    <div class="actions">
      <label for="push-sender">Send from</label>
      <select id="push-sender" value={choice} disabled={busy || push.plan?.removing}
        onchange={e=>select(e.currentTarget.value)}>
        <option value="">Automatic · My fleet PCs</option>
        {#each computers as id}
          <option value={id}>{label(id)}{app.webFleetPeers.includes(id) ? "" : " (offline)"}</option>
        {/each}
        {#if managers.length}
          <optgroup label="External managers">
            {#each managers as id}
              <option value={id}>{label(id)}{available(id) ? "" : " (offline)"}</option>
            {/each}
          </optgroup>
        {/if}
      </select>
      {#if managedSender(choice) && push.plan?.only!==choice}
        <button class="btn primary small" disabled={busy || !available(choice)} onclick={()=>alerts.enablePush(choice)}>Use manager</button>
      {:else if !push.plan}
        <button class="btn primary small" disabled={busy} onclick={()=>alerts.enablePush(choice)}>{alerts.prefs.enabled && alerts.permission==="granted" ? "Pair sender" : "Enable notifications"}</button>
      {/if}
    </div>
    {#if managedSender(choice)}
      <small>Both PCs must be online for new alerts. The manager gets this browser’s push address and can hold encrypted messages for up to three days. Alerts contain no message text.</small>
    {/if}
  {/if}
  {#if push.plan}
    <div class="actions">
      <span role="status">
        {#if push.plan.removing}{push.error ? "Removal incomplete." : "Removing senders…"}
        {:else if senders.length}
          Paired with {#each senders as s,i}{i ? ", " : ""}<b>{label(s.peer)}</b>{available(s.peer) ? "" : " (offline)"}{/each}
        {:else if !busy}
          Waiting for a compatible computer. Open this app while your PC is online to finish pairing.
        {/if}
      </span>
      {#if push.plan.removing && push.error}
        <button class="btn small" disabled={busy} onclick={()=>browserPush.remove()}>Retry removal</button>
      {/if}
    </div>
  {/if}
  {#if push.busy}<small role="status">Updating senders…</small>
  {:else if push.error || unconfirmed || (push.plan && !senders.length && app.webFleetPeers.length)}
    <div class="actions">
      {#if push.error}<small role="alert">{push.error}</small>
      {:else if unconfirmed}<small>Manager connection unconfirmed. Check both computers.</small>{/if}
      {#if push.plan && !push.plan.removing && supported && app.inFleet && alerts.permission==="granted"}
        <button class="btn small" disabled={busy} onclick={()=>alerts.enablePush(push.plan?.only ?? "")}>Retry pairing</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .push { display:grid; gap:.4rem; padding:.85rem 1rem; border:1px solid var(--line); border-radius:var(--r-sm); background:var(--surface-2); font-size:.9rem; }
  small { color:var(--ink-soft); line-height:1.45; font-size:.82rem; }
  .actions { display:flex; flex-wrap:wrap; align-items:center; gap:.6rem; justify-content:space-between; margin-top:.15rem; }
  span { overflow-wrap:anywhere; }
  select { flex:1 1 12rem; min-width:0; max-width:100%; background:var(--surface); color:var(--ink); padding:.4rem; border:1px solid var(--line); border-radius:var(--r-sm); }
  [role="alert"] { color:var(--danger); }
</style>
