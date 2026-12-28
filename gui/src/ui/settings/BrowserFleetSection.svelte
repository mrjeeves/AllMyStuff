<script lang="ts">
  import { app } from "../../store.svelte";
  import { clipboardWrite } from "../../tauri";

  import JoinByNumber from "../JoinByNumber.svelte";
  import ClaimDiscovery from "../tasks/ClaimDiscovery.svelte";
  import FleetOption from "./FleetOption.svelte";
  import Icon from "../tasks/Icon.svelte";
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
     time-limited offers need a separate view. -->
<div class="browser-fleet" class:joined={fleet?.in_fleet && !status.joining && !status.offering}>
  {#if status.joining}
    <p>Waiting for the fleet to verify this device…</p>
    <button class="btn small" onclick={() => void app.leaveFleet()}>Cancel enrollment</button>
  {:else if status.meshOffer}
    <strong class="online">Published for claiming</strong>
    <p>Anyone on <b>{app.networks.find(n => n.config_id === status.meshOffer?.key)?.network_id}</b> can claim this browser for up to five minutes.</p>
    <button class="btn small" onclick={() => app.browserFleet?.cancelClaim()}>Stop publishing</button>
  {:else if status.approvedNumber}
    <p>Joining the fleet you approved…</p>
    <button class="btn small" onclick={() => app.browserFleet?.cancelClaim()}>Cancel</button>
  {:else if status.phonePin || status.phoneNumber}
    <strong>Linking to your PC</strong>
    <p>{status.phoneNumber ? "Check your phone’s Connect Number and approve the request on the PC." : "Enter the pairing PIN shown on Home into the PC you scanned."}</p>
    <button class="btn small" onclick={() => { app.settingsOpen = false; app.openTask("home"); }}>Back to setup</button>
    <button class="btn small" onclick={() => app.browserFleet?.cancelClaim()}>Stop linking</button>
  {:else if status.code}
    <p>On the owner device, enter this ID under <strong>Settings → Fleet → Device claiming → More options → Use a remote claim ID</strong>. If prompted, allow public claiming once for this ID.</p>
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
    <JoinByNumber/>
    <button class="btn small" disabled={!!status.progress} onclick={() => app.browserFleet?.startClaim()}>Use a remote ID</button>
  {:else if !fleet?.in_fleet}
    <p>Name this browser to add it to a fleet.</p>
    <button class="btn small" onclick={() => { app.settingsOpen = false; app.openTask("device"); }}>Name this device</button>
  {/if}
  {#if app.browserFleet && !status.offering && !status.joining}
    {#snippet discovery()}
      <section class="discovery" aria-label="Fleet setup">
        <ClaimDiscovery showNumber={!!fleet?.in_fleet} review={id => { app.openClaim(id); if (app.claimSheet) app.settingsOpen = false; }} />
      </section>
    {/snippet}
    {#if fleet?.in_fleet}
      <div class="options">
        <FleetOption icon="claim" title="Device claiming" description="By mesh or Connect Number."
          status={app.claimables.length ? app.claimables.length + " ready" : ""} active={!!app.claimables.length}
          ontoggle={open => { if (open) discoveryVisited = true; }}>
          {#if discoveryVisited}{@render discovery()}{/if}
        </FleetOption>
      </div>
    {:else if app.canAddToFleet}
      {@render discovery()}
    {/if}
  {/if}
  {#if status.error}<p class="error" role="status">{status.error}</p>{/if}
  {#if app.browserWorkspace && !status.joining && !status.offering}
    {@const done = app.browserWorkspace.setup.step === "done"}
    <button class={app.inFleet ? "setup" : "btn small"} disabled={!!status.progress} onclick={() => {
      const workspace = app.browserWorkspace!;
      if (workspace.setup.step === "done") workspace.restartSetup();
      app.settingsOpen = false;
      app.openTask("home");
    }}>
      {#if app.inFleet}<Icon name={done ? "bell" : "sites"} size={18}/>{/if}
      {done ? app.inFleet ? "Set up notifications" : "Set up this browser" : "Continue browser setup"}
      {#if app.inFleet}<Icon name="next" size={17}/>{/if}
    </button>
  {/if}
</div>

<style>
  .discovery { display: grid; gap: .75rem; border-top: 1px solid var(--line); padding-top: .8rem; }
  .options .discovery { border-top:none; padding-top:0; }
  .browser-fleet { margin-top: 0.75rem; font-size: .85rem; display: grid; grid-template-columns: minmax(0, 1fr); gap: .6rem; }
  .browser-fleet.joined { margin:0; gap:0; }
  .joined > p { margin:.5rem .85rem .8rem; }
  .setup {
    display:flex; align-items:center; gap:.75rem; width:100%; min-height:44px;
    background:transparent; border:0; border-top:1px solid var(--line); padding:.65rem 1rem;
    color:var(--ink-soft); font:inherit; font-weight:600; text-align:start;
  }
  .setup:hover { background:var(--surface-2); }
  .setup:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .setup :global(svg:first-child) { color:var(--accent-ink); width:2rem; }
  .setup :global(svg:last-child) { margin-left:auto; }
  .public-offer { display: flex; align-items: center; gap: 0.5rem; }
  .row { display: flex; align-items: baseline; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .online { color: var(--ok); }
  p { margin: 0; color: var(--ink-soft); line-height: 1.45; }
  code { font-size: 0.85em; overflow-wrap: anywhere; user-select: all; }
  button { justify-self: start; }
  .error { color: var(--danger); }
</style>
