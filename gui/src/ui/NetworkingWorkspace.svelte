<script lang="ts">
  import { app } from "../store.svelte";
  import { displayName, networkDisplayName } from "../types";

  const joined = $derived(app.normalNetworks.filter((network) => !app.isFleetMesh(network)));
  const disabled = $derived(app.normalDisabledNets.filter((network) => !app.isFleetMesh(network)));
  const fleet = $derived(app.ownedFleet);
  const fleetDevices = $derived.by(() => {
    const members = fleet?.members ?? [];
    if (members.length) return members.map((member) => {
      const device = app.machineByAnyId(member.device);
      const local = app.isMe(member.device);
      return { id: member.device, name: device ? displayName(device) : member.label || "Fleet device", online: local || !!device?.online, local };
    });
    const device = app.localNode;
    return device ? [{ id: device.id, name: displayName(device), online: true, local: true }] : [];
  });
  let changingVenue = $state(false);
  let changingMesh = $state(false);

  function meshSettings(section: "status" | "servers") {
    if (section === "servers") {
      app.serversNetwork = null;
      app.venueDraft = null;
    }
    app.networksSubtab = section;
    app.openSettings("networks");
  }

  async function switchVenue(id: string, on: boolean) {
    changingVenue = true;
    try { await app.toggleVenue(id, on); }
    finally { changingVenue = false; }
  }

  async function switchMesh(id: string, on: boolean) {
    changingMesh = true;
    try { await app.toggleNetworkEnabled(id, on); }
    finally { changingMesh = false; }
  }
</script>

<section class="fleet-setup" aria-label="Fleet setup">
  <header>
    <h2>Fleet setup</h2>
    <button class="btn small" onclick={() => app.openSettings("fleet")}>{app.inFleet ? "Manage fleet" : "Start or join a fleet"}</button>
  </header>
  <div class="setup-columns">
    <div class="card">
      <div class="row">
        <h3>Ready to claim</h3>
        {#if app.claimables.length}
          <button class="btn small primary" onclick={() => app.openClaim()}>Review devices</button>
        {/if}
      </div>
      {#if app.claimables.length}
        <div class="setup-devices">
          {#each app.claimables as device (device.id)}
            <div class="member row"><span>{displayName(device)}</span><span class="on">Ready</span></div>
          {/each}
        </div>
      {:else}
        <p>Choose Make claimable on another device to find it here.</p>
      {/if}
    </div>
    <div class="card">
      <h3>Your devices</h3>
      {#if fleetDevices.length}
        <div class="setup-devices">
          {#each fleetDevices as device (device.id)}
            <div class="member row">
              <span>{device.name}</span>
              <span class:on={device.online}>{device.local ? "This device" : device.online ? "Online" : "Offline"}</span>
            </div>
          {/each}
        </div>
      {:else}
        <p>Devices appear here as they join your fleet.</p>
      {/if}
    </div>
  </div>
</section>

<div class="networking" aria-label="Private networking">
  <section aria-label="Venue">
    <header><h2>Venue</h2><button class="btn small" onclick={() => meshSettings("servers")}>Manage venues</button></header>
    <p>Signaling and relays help devices find each other.</p>
    {#each app.venues as venue (venue.id)}
      {@const enabled = app.isVenueActive(venue.id)}
      {@const meshes = app.normalNetworks.filter((network) => !app.isLocalClaimMesh(network)
        && app.venuesForNetwork(network.network_id).some((candidate) => candidate.id === venue.id))}
      <div class="card">
        <div class="row"><strong>{venue.label}</strong><span class:on={enabled}>{enabled ? "On" : "Off"}</span></div>
        <p>{meshes.length ? meshes.map((network) => app.meshLabel(network)).join(", ") : "No joined meshes use this venue."}</p>
        <button class="btn small" disabled={changingVenue} onclick={() => void switchVenue(venue.id, !enabled)}>
          {enabled ? "Turn off" : "Turn on"}
        </button>
      </div>
    {/each}
  </section>

  <section aria-label="Mesh">
    <header><h2>Mesh</h2><button class="btn small" onclick={() => meshSettings("status")}>Manage meshes</button></header>
    <p>Devices on the same mesh can find and reach each other.</p>
    {#each joined as mesh (mesh.config_id)}
      {@const local = app.isLocalClaimMesh(mesh)}
      <div class="card">
        <div class="row"><strong>{app.meshLabel(mesh)}</strong><span class="on">On</span></div>
        <p>{local ? "Local discovery and claiming" : app.venuesForNetwork(mesh.network_id).map((venue) => venue.label).join(", ") || "No venue assigned"}</p>
        <button class="btn small" disabled={changingMesh} onclick={() => void switchMesh(mesh.config_id, false)}>Turn off</button>
      </div>
    {/each}
    {#each disabled as mesh (mesh.id)}
      <div class="card">
        <div class="row"><strong>{app.isLocalClaimMesh(mesh) ? "Local" : networkDisplayName(mesh)}</strong><span>Off</span></div>
        <button class="btn small" disabled={changingMesh} onclick={() => void switchMesh(mesh.id, true)}>Turn on</button>
      </div>
    {/each}
    {#if !joined.length && !disabled.length}<p>No meshes are configured on this device.</p>{/if}
  </section>

  <section aria-label="Fleet">
    <header><h2>Fleet</h2></header>
    <p>Devices you own and manage together.</p>
    <div class="card">
      {#if app.inFleet}
        <div class="row"><strong>{app.fleetName ? app.fleetName + "’s fleet" : "Your fleet"}</strong><span class="on">Joined</span></div>
        <p>{fleetDevices.length} {fleetDevices.length === 1 ? "device" : "devices"}</p>
      {:else}
        <strong>{fleet ? "This device is outside a fleet" : "Reading fleet status…"}</strong>
      {/if}
    </div>
  </section>
</div>

<style>
  .networking { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 0.8rem; align-items: start; }
  .fleet-setup { margin-bottom: 0.8rem; }
  .setup-columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 0.65rem; align-items: start; }
  .setup-devices { display: grid; gap: 0.45rem; max-height: 11rem; overflow: auto; }
  section { min-width: 0; display: grid; gap: 0.6rem; padding: 0.85rem; background: var(--surface); border: 1px solid var(--line); border-top-color: var(--accent); border-radius: var(--r-md); }
  header, .row { display: flex; justify-content: space-between; align-items: center; gap: 0.45rem; }
  header { flex-wrap: wrap; }
  h2, h3, p { margin: 0; }
  h2 { font-size: 0.96rem; }
  h3 { font-size: 0.83rem; }
  p { color: var(--ink-soft); font-size: 0.8rem; line-height: 1.45; overflow-wrap: anywhere; }
  .card { display: grid; gap: 0.45rem; padding: 0.6rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); font-size: 0.83rem; overflow-wrap: anywhere; }
  .card .btn { justify-self: start; }
  .row span:last-child { color: var(--ink-soft); font-size: 0.73rem; }
  .row span.on { color: var(--ok); }
  .member { border-top: 1px solid var(--line); padding-top: 0.32rem; }
</style>
