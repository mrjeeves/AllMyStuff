<script lang="ts">
  import { app } from "../../store.svelte";
  import { clipboardWrite } from "../../tauri";

  import RemoteClaimForm from "./RemoteClaimForm.svelte";
  import FleetOption from "./FleetOption.svelte";
  import BrowserLan from "./BrowserLan.svelte";
  import { displayName, LOCAL_CLAIM_NETWORK_ID } from "../../types";
  let changingOffer = $state(false);

  let discoveryVisited = $state(false);
  const fleet = $derived(app.ownedFleet);
  const status = $derived(app.browserFleetStatus);

  async function copy(code: string) {
    try { await clipboardWrite(code); }
    catch { app.toast("warn", "Could not copy the claim code."); }
  }
</script>

<!-- The shared Fleet section owns the roster and roles. Only the browser's
     time-limited offers and optional LAN helper need a separate view. -->
<div class="browser-fleet">
  {#if status.joining}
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
  {:else if !fleet?.in_fleet && app.browserFleet}
    <strong>Join an existing fleet</strong>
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
  {:else if !fleet?.in_fleet}
    <p>Name this browser to add it to a fleet.</p>
    <button class="btn small" onclick={() => { app.settingsOpen = false; app.openTask("device"); }}>Name this device</button>
  {/if}
  {#if app.browserFleet && !status.offering && !status.joining && app.canAddToFleet}
    {#snippet discovery()}
      <section class="discovery" aria-label="Fleet setup">
        <strong>Ready to claim</strong>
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
        <details open={app.browserLan.phase !== "idle"}>
          <summary>Find devices on the local network</summary>
          <BrowserLan />
        </details>
      </section>
    {/snippet}
    {#if fleet?.in_fleet}
      <div class="options">
        <FleetOption icon="claim" title="Device claiming" description="Find a device on your network or claim it by ID."
          status={app.claimables.length ? app.claimables.length + " ready" : ""} active={!!app.claimables.length}
          ontoggle={open => { if (open) discoveryVisited = true; }}>
          {#if discoveryVisited}{@render discovery()}{/if}
        </FleetOption>
      </div>
    {:else}
      {@render discovery()}
    {/if}
  {/if}
  {#if status.error}<p class="error" role="status">{status.error}</p>{/if}
  {#if app.browserWorkspace && !status.joining && !status.offering}
    <button class="btn small" disabled={!!status.progress} onclick={() => {
      const workspace = app.browserWorkspace!;
      if (workspace.setup.step === "done") workspace.restartSetup();
      app.settingsOpen = false;
      app.openTask("home");
    }}>{app.browserWorkspace.setup.step === "done" ? app.inFleet ? "Set up notifications" : "Set up this browser" : "Continue browser setup"}</button>
  {/if}
</div>

<style>
  .discovery { display: grid; gap: .75rem; border-top: 1px solid var(--line); padding-top: .8rem; }
  .options { background:var(--bg); border:1px solid var(--line-strong); border-radius:1rem; overflow:clip; }
  .options .discovery { border-top:none; padding-top:0; }
  .browser-fleet { margin-top: 0.75rem; font-size: .85rem; display: grid; grid-template-columns: minmax(0, 1fr); gap: .6rem; }
  .public-offer { display: flex; align-items: center; gap: 0.5rem; }
  .row { display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .row span { overflow-wrap: anywhere; }
  .online { color: var(--ok); }
  details summary { cursor:pointer; color:var(--accent-ink); padding-block:.45rem; font-weight:600; }
  p { margin: 0; color: var(--ink-soft); line-height: 1.45; }
  code { font-size: 0.85em; overflow-wrap: anywhere; user-select: all; }
  button { justify-self: start; }
  .error { color: var(--danger); }
</style>
