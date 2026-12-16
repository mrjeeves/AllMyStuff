<script lang="ts">
  import { app } from "../../store.svelte";
  import { browserPush } from "../../browser/browser-push.svelte";
  import { supportsPush, webHint } from "../../browser/browser-notifications";
  import { notifications as alerts } from "../../notifications.svelte";
  const push = browserPush.state;
  const supported = supportsPush();
  const senders = $derived(push.plan?.senders ?? []);
  const computers = $derived([...new Set([...app.webFleetPeers,...senders.map(s=>s.peer)])]);
  const busy = $derived(push.busy || alerts.busy);
  let choice = $derived(push.plan?.only ?? "");
  function label(id:string) {
    return app.machineByAnyId(id)?.label || app.ownedFleet?.members.find(m=>m.device===id)?.label || id.slice(0,12);
  }
  async function select(id:string) {
    choice=id;
    if (push.plan) {
      await alerts.enablePush(id);
      choice=push.plan?.only ?? "";
    }
  }
</script>

<div class="push">
  <strong>Chat senders</strong>
  <small>With Automatic, this app pairs with fleet PCs it meets while open. Any paired PC can send an alert. Always On keeps AMS running. Message text stays in Chat.</small>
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
        <option value="">Automatic · Any PC</option>
        {#each computers as id}
          <option value={id}>{label(id)}{app.webFleetPeers.includes(id) ? "" : " (offline)"}</option>
        {/each}
      </select>
      {#if !push.plan}
        <button class="btn primary small" disabled={busy} onclick={()=>alerts.enablePush(choice)}>{alerts.prefs.enabled && alerts.permission==="granted" ? "Pair sender" : "Enable notifications"}</button>
      {/if}
    </div>
  {/if}
  {#if push.plan}
    <div class="actions">
      <span role="status">
        {#if push.plan.removing}{push.error ? "Removal incomplete." : "Removing senders…"}
        {:else if senders.length}
          Paired with {#each senders as s,i}{i ? ", " : ""}<b>{label(s.peer)}</b>{app.webFleetPeers.includes(s.peer) ? "" : " (offline)"}{/each}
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
  {:else if push.error || (push.plan && !senders.length && app.webFleetPeers.length)}
    <div class="actions">
      {#if push.error}<small role="alert">{push.error}</small>{/if}
      {#if push.plan && !push.plan.removing && supported && app.inFleet && alerts.permission==="granted"}
        <button class="btn small" disabled={busy} onclick={()=>alerts.enablePush(choice)}>Retry pairing</button>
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
