<script lang="ts">
  import { app } from "../../store.svelte";
  import { clipboardWrite } from "../../tauri";

  import RemoteClaimForm from "./RemoteClaimForm.svelte";
  import BrowserLan from "./BrowserLan.svelte";
  import { displayName, LOCAL_CLAIM_NETWORK_ID } from "../../types";
  import FleetOwnerForm from "../FleetOwnerForm.svelte";

  let { settings = false }: { settings?: boolean } = $props();
  let confirm = $state("");
  let changingOffer = $state(false);

  const fleet = $derived(app.ownedFleet);
  const status = $derived(app.browserFleetStatus);

  async function copy(code: string) {
    try { await clipboardWrite(code); }
    catch { app.toast("warn", "Could not copy the claim code."); }
  }
</script>

{#if settings}
  <h2>Fleet</h2>
{/if}
{#if settings && app.browserFleet && !status.joining && !status.offering}
  {#if app.browserWorkspace}
    <button class="btn small" disabled={!!status.progress} onclick={() => {
      const workspace = app.browserWorkspace!;
      if (workspace.setup.step === "done") workspace.restartSetup();
      app.settingsOpen = false;
      app.openTask("home");
    }}>{app.browserWorkspace.setup.step === "done" ? app.inFleet ? "Set up notifications" : "Set up this browser" : "Continue browser setup"}</button>
  {/if}
  <FleetOwnerForm id="settings-fleet-owner" />
{/if}
<div class="browser-fleet">
  {#if fleet?.in_fleet}
    <div class="row">
      <strong>{fleet.name ? fleet.name + "\u2019s fleet" : "Your fleet"}</strong>
      <span class="online">Joined</span>
    </div>
    {#if settings}
      <ul>
        {#each fleet.members as member (member.device)}
          {@const device = app.machineByAnyId(member.device)}
          {@const local = app.isMe(member.device)}
          <li class="row">
            <span>{app.deviceLabel(member.device, device?.label) || member.label}</span>
            <span class:online={local || device?.online}>{local ? "This device" : device?.online ? "Online" : "Offline"}</span>
            <small>{member.role === "controller" ? "Manager" : member.role === "owner" ? "Owner" : "Member"}</small>
            {#if app.isFleetOwner && !local && member.role !== "owner"}
              <button class="btn small" disabled={!!status.progress} onclick={() => {
                const promote = member.role !== "controller";
                if (window.confirm(promote
                  ? "Allow this device to manage membership and appoint other managers?"
                  : "Remove manager privileges and keep this device as a member?")) {
                  void app.browserFleet?.setManager(member.device, promote).catch(error => app.toast("warn", String(error)));
                }
              }}>{member.role === "controller" ? "Make member" : "Make manager"}</button>
              {#if member.role === "controller"}
                <small>Make a member before removal.</small>
              {:else if confirm === member.device}
                <button class="btn small danger" onclick={() => { confirm = ""; void app.kickFleetMember(member.device); }}>Confirm removal</button>
                <button class="btn small" onclick={() => confirm = ""}>Cancel</button>
              {:else}
                <button class="btn small" onclick={() => confirm = member.device}>Remove</button>
              {/if}
            {/if}
          </li>
        {/each}
      </ul>
      {#if !app.isFleetOwner || fleet.members.length === 1}
        {#if confirm === "leave"}
          <p>{app.isFleetOwner ? "Dissolve this fleet?" : "Leave this fleet?"} This removes the saved membership from this browser.</p>
          <div class="row">
            <button class="btn small danger" onclick={() => { confirm = ""; void app.leaveFleet(); }}>Confirm</button>
            <button class="btn small" onclick={() => confirm = ""}>Cancel</button>
          </div>
        {:else}
          <button class="btn small" onclick={() => confirm = "leave"}>{app.isFleetOwner ? "Dissolve fleet" : "Leave fleet"}</button>
        {/if}
      {/if}
    {:else}
      <button class="btn small" onclick={() => app.openSettings("fleet")}>Manage fleet</button>
    {/if}
  {:else if status.joining}
    <p>Waiting for the fleet to verify this device…</p>
    <button class="btn small" onclick={() => void app.leaveFleet()}>Cancel enrollment</button>
  {:else if status.meshOffer}
    <strong class="online">Published for claiming</strong>
    <p>Anyone on <b>{app.networks.find(n => n.config_id === status.meshOffer?.key)?.network_id}</b> can claim this browser for up to five minutes.</p>
    <button class="btn small" onclick={() => app.browserFleet?.cancelClaim()}>Stop publishing</button>
  {:else if status.localOffer}
    <strong class="online">Claimable on Local</strong>
    <p>Any device on this LAN can claim this browser for five minutes. Public claiming is off.</p>
    <button class="btn small" onclick={() => app.browserFleet?.cancelClaim()}>Stop claiming</button>
  {:else if status.phonePin}
    <strong>Linking to your PC</strong>
    <p>Enter the six digits shown on Overview into the PC you scanned.</p>
    <button class="btn small" onclick={() => { app.settingsOpen = false; app.openTask("home"); }}>Back to setup</button>
    <button class="btn small" onclick={() => app.browserFleet?.cancelClaim()}>Stop linking</button>
  {:else if status.code}
    <p>On the owner device, enter this ID under <strong>Claim a remote device</strong> in Settings → Fleet. If prompted, allow public claiming once for this ID.</p>
    <div class="row">
      <code>{status.code}</code>
      <button class="btn small" onclick={() => copy(status.code!)}>Copy code</button>
    </div>
    <label class="public-offer">
      <input type="checkbox" checked={!!status.publicClaims} disabled={changingOffer}
        onchange={async e => {
          const requested = e.currentTarget.checked;
          e.currentTarget.checked = !!status.publicClaims;
          changingOffer = true;
          try { await app.setPublicClaims(requested); }
          finally { changingOffer = false; }
        }} />
      Show in Ready to claim on my joined meshes
    </label>
    <p>Anyone on those meshes can claim this browser while checked. The offer expires after five minutes.</p>
    <button class="btn small" onclick={() => app.browserFleet?.cancelClaim()}>Stop claiming</button>
  {:else if app.browserFleet}
    {#if app.browserLan.phase === "joined"}
      <p>For five minutes, anyone on this LAN can claim this browser. Only do this on a trusted network.</p>
      <div class="row">
        <button class="btn small primary" disabled={!!status.progress} onclick={() => app.browserFleet?.startLocalClaim()}>Make claimable on Local</button>
        <button class="btn small" disabled={!!status.progress} onclick={() => app.browserFleet?.startClaim()}>Use a remote ID</button>
      </div>
    {:else}
      <p>Make this browser claimable to join an existing fleet.</p>
      <button class="btn small primary" disabled={!!status.progress} onclick={() => app.browserFleet?.startClaim()}>Make claimable</button>
    {/if}
  {:else}
    <p>Name this browser to add it to a fleet.</p>
    <button class="btn small" onclick={() => { app.settingsOpen = false; app.openTask("device"); }}>Name this device</button>
  {/if}
  {#if settings && app.browserFleet && !status.offering && !status.joining && (!fleet?.in_fleet || app.isFleetOwner)}
    <section class="discovery" aria-label="Fleet setup">
      <strong>Ready to claim</strong>
      <BrowserLan />
      {#each app.claimables as device (device.id)}
        {@const name = displayName(device)}
        {@const sending = app.isSendingClaim(device.id)}
        <div class="row">
          <span>{name} · {(device.networks ?? []).map(id => id === LOCAL_CLAIM_NETWORK_ID ? "Local" : id).join(", ")}</span>
          <button class="btn small primary" aria-label={"Claim " + name} disabled={!app.canClaimDevice || sending}
            onclick={() => app.claim(device.id)}>{sending ? "Sending…" : "Claim"}</button>
        </div>
      {:else}
        <p>Choose Make claimable on the device you want to add.</p>
      {/each}
      <RemoteClaimForm />
    </section>
  {/if}
  {#if status.error}<p class="error" role="status">{status.error}</p>{/if}
</div>

<style>
  .discovery { display: grid; gap: .75rem; border-top: 1px solid var(--line); padding-top: .8rem; }
  .browser-fleet { margin-top: 0.75rem; font-size: calc(0.83 * var(--ui-font-unit, 1rem)); display: grid; gap: 0.6rem; padding: 0.7rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  .public-offer { display: flex; align-items: center; gap: 0.5rem; }
  .row { display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .row span:last-child { color: var(--ink-soft); font-size: 0.85em; }
  .online, .row span.online { color: var(--ok); }
  p, ul { margin: 0; }
  p { color: var(--ink-soft); line-height: 1.45; }
  ul { display: grid; gap: 0.4rem; padding: 0; list-style: none; }
  code { font-size: 0.85em; overflow-wrap: anywhere; user-select: all; }
  button { justify-self: start; }
  .error { color: var(--danger); }
</style>
