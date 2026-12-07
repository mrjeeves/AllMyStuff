<script lang="ts">
  import { app } from "../store.svelte";
  import { isTauri } from "../tauri";
  import { displayName, networkDisplayName } from "../types";

  const meshes = $derived.by(() => {
    const joined = app.normalNetworks.filter((network) => !app.isFleetMesh(network));
    const joinedIds = new Set(joined.map((network) => network.config_id));
    // The node parks a mesh before leaving it, so a refresh can briefly see both.
    const parked = app.normalDisabledNets.filter((network) => !joinedIds.has(network.id) && !app.isFleetMesh(network));
    return [
      ...joined.map((mesh) => ({
        id: mesh.config_id,
        label: app.meshLabel(mesh),
        detail: app.isLocalClaimMesh(mesh) ? "Local discovery and claiming"
          : app.venuesForNetwork(mesh.network_id).map((venue) => venue.label).join(", ") || "No venue assigned",
        enabled: true,
      })),
      ...parked.map((mesh) => ({
        id: mesh.id,
        label: app.isLocalClaimMesh(mesh) ? "Local" : networkDisplayName(mesh),
        detail: app.isLocalClaimMesh(mesh) ? "Local discovery and claiming" : "Saved on this device",
        enabled: false,
      })),
    ];
  });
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
  let ownerName = $state("");
  let editingOwner = $state(false);
  let savingOwner = $state(false);
  let ownerError = $state("");
  const startingFleet = $derived(!app.inFleet);
  const canEditOwner = $derived(startingFleet || app.isFleetOwner);
  const namePending = $derived(ownerName.trim() !== app.fleetName);
  const nodeReady = $derived(!isTauri() || app.backendConnected);

  $effect(() => {
    const liveName = app.fleetName;
    if (!editingOwner) ownerName = liveName;
  });

  async function saveOwnerName(event: SubmitEvent) {
    event.preventDefault();
    const name = ownerName.trim();
    if (!nodeReady || !canEditOwner || savingOwner || !name || !namePending) return;
    savingOwner = true;
    ownerError = "";
    try {
      if (startingFleet) {
        await app.startFleet(name);
      } else if (await app.setFleetName(name)) {
        await app.loadOwnedFleet();
      } else {
        return;
      }
      editingOwner = false;
    } catch (error) {
      ownerError = error instanceof Error ? error.message : String(error);
    } finally {
      savingOwner = false;
    }
  }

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

{#snippet switchControl(label: string, enabled: boolean, busy: boolean, change: () => void)}
  <button class="switch-control" role="switch" aria-label={label} aria-checked={enabled}
    aria-disabled={busy} onclick={() => { if (!busy) change(); }}>
    <span class:on={enabled}>{enabled ? "On" : "Off"}</span>
    <span class="track" aria-hidden="true"></span>
  </button>
{/snippet}

<section class="fleet-setup" aria-label="Fleet setup">
  <header>
    <h2>Fleet setup</h2>
    {#if !app.inFleet}
      <button class="btn small" onclick={() => app.openSettings("fleet")}>Join a fleet</button>
    {/if}
  </header>
  <div class="card owner-card">
    {#if canEditOwner}
      <form class="owner-row" onsubmit={saveOwnerName}>
        <label for="workspace-fleet-owner">Fleet Owner Name</label>
        <input id="workspace-fleet-owner" type="text" placeholder="Enter your name"
          maxlength="120" autocomplete="name" bind:value={ownerName}
          aria-describedby={startingFleet ? "workspace-fleet-owner-hint" : undefined}
          oninput={() => { editingOwner = true; ownerError = ""; }}
          disabled={savingOwner} />
        {#if startingFleet || namePending || savingOwner}
          <button class="btn small primary" type="submit"
            disabled={!nodeReady || savingOwner || !ownerName.trim() || !namePending}>
            {savingOwner ? "Saving…" : startingFleet ? "Start fleet" : "Save"}
          </button>
        {/if}
      </form>
      {#if startingFleet}
        <p id="workspace-fleet-owner-hint">Start a private fleet with just this device. You can claim your other devices afterward.</p>
      {/if}
      {#if ownerError}<p class="owner-error" role="alert">{ownerError}</p>{/if}
    {:else}
      <div class="owner-row"><strong>Fleet Owner Name</strong><span>{app.fleetName || "Unnamed owner"}</span></div>
      <p>Fleet owners can edit this name.</p>
    {/if}
  </div>
  <div class="setup-columns">
    <div class="card">
      <h3>Ready to claim</h3>
      {#if app.claimables.length}
        <div class="setup-devices">
          {#each app.claimables as device (device.id)}
            {@const name = displayName(device)}
            {@const detail = [device.summary?.os, ...(device.networks ?? [])].filter(Boolean).join(" · ")}
            {@const sending = app.isSendingClaim(device.id)}
            <div class="member row">
              <div class="card-copy">
                <strong title={name}>{name}</strong>
                {#if detail}<p title={detail}>{detail}</p>{/if}
              </div>
              <button class="btn small primary claim-button" aria-label={sending ? "Sending claim for " + name : "Claim " + name}
                disabled={!nodeReady || sending} onclick={() => app.claim(device.id)}>
                {sending ? "Sending…" : "Claim"}
              </button>
            </div>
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
    <p>Virtual "places" for devices to gather and signal to each other.</p>
    {#each app.venues as venue (venue.id)}
      {@const enabled = app.isVenueActive(venue.id)}
      {@const venueMeshes = app.normalNetworks.filter((network) => !app.isLocalClaimMesh(network)
        && app.venuesForNetwork(network.network_id).some((candidate) => candidate.id === venue.id))}
      {@const detail = venueMeshes.map((network) => app.meshLabel(network)).join(", ") || "No joined meshes use this venue."}
      <div class="card compact">
        <div class="card-copy"><strong title={venue.label}>{venue.label}</strong><p title={detail}>{detail}</p></div>
        {@render switchControl(venue.label + " venue", enabled, changingVenue, () => void switchVenue(venue.id, !enabled))}
      </div>
    {/each}
  </section>

  <section aria-label="Mesh">
    <header><h2>Mesh</h2><button class="btn small" onclick={() => meshSettings("status")}>Manage meshes</button></header>
    <p>Signal "names" that devices gather under at Venues.</p>
    {#each meshes as mesh (mesh.id)}
      <div class="card compact">
        <div class="card-copy"><strong title={mesh.label}>{mesh.label}</strong><p title={mesh.detail}>{mesh.detail}</p></div>
        {@render switchControl(mesh.label + " mesh", mesh.enabled, changingMesh, () => void switchMesh(mesh.id, !mesh.enabled))}
      </div>
    {/each}
    {#if !meshes.length}<p>No meshes are configured on this device.</p>{/if}
  </section>

  <section aria-label="Fleet">
    <header><h2>Fleet</h2></header>
    <p>Private Mesh for only your personal devices to find each other across Venues.</p>
    <div class="card compact">
      {#if app.inFleet}
        {@const label = app.fleetName ? app.fleetName + "’s fleet" : "Your fleet"}
        <div class="card-copy"><strong title={label}>{label}</strong><p>{fleetDevices.length} {fleetDevices.length === 1 ? "device" : "devices"}</p></div>
        <div class="fleet-status"><span class="on">Joined</span><button class="btn small" onclick={() => app.openSettings("fleet")}>Manage</button></div>
      {:else}
        <div class="card-copy"><strong>This device</strong><p>{fleet ? "Outside a fleet" : "Reading fleet status…"}</p></div>
        {#if fleet}<span class="fleet-status">Not joined</span>{/if}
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
  h2 { font-size: calc(0.96 * var(--ui-font-unit, 1rem)); }
  h3 { font-size: calc(0.83 * var(--ui-font-unit, 1rem)); }
  p { color: var(--ink-soft); font-size: calc(0.8 * var(--ui-font-unit, 1rem)); line-height: 1.45; overflow-wrap: anywhere; }
  .card { display: grid; gap: 0.45rem; padding: 0.6rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); font-size: calc(0.83 * var(--ui-font-unit, 1rem)); overflow-wrap: anywhere; }
  .owner-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem 0.7rem; }
  .owner-row label { font-weight: 650; }
  .owner-row input {
    flex: 1 1 9rem; min-width: 0; max-width: 17rem; color: var(--ink);
    background: transparent; border: 1px solid transparent; border-bottom: 1px dashed var(--line-strong);
    border-radius: 0; padding: 0.3rem 0.4rem;
  }
  .owner-row input::placeholder { color: var(--ink-soft); font-style: italic; }
  .owner-row input:hover, .owner-row input:focus {
    background: var(--surface-2); border-bottom-color: var(--accent-ink);
  }
  .owner-row span { color: var(--ink-soft); }
  .owner-card .owner-error { color: var(--danger); }
  .claim-button { flex-shrink: 0; }
  .row span:last-child { color: var(--ink-soft); font-size: calc(0.73 * var(--ui-font-unit, 1rem)); }
  .row span.on, .switch-control .on, .fleet-status .on { color: var(--ok); }
  .compact { grid-template-columns: minmax(0, 1fr) auto; align-items: center; padding-block: 0.45rem; }
  .card-copy { min-width: 0; }
  .card-copy strong, .card-copy p { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card-copy p { font-size: calc(0.72 * var(--ui-font-unit, 1rem)); }
  .fleet-status, .switch-control { display: inline-flex; align-items: center; gap: 0.4rem; color: var(--ink-soft); font-size: calc(0.73 * var(--ui-font-unit, 1rem)); }
  .switch-control { border: 0; border-radius: var(--r-sm); background: transparent; padding: 0.3rem 0.15rem 0.3rem 0.3rem; }
  .switch-control[aria-disabled="true"] { cursor: wait; opacity: 0.65; }
  .track { position: relative; width: 1.85rem; height: 1rem; border: 1px solid var(--line-strong); background: var(--surface-2); border-radius: var(--r-pill); }
  .track::before { content: ""; position: absolute; top: 0.125rem; left: 0.15rem; width: 0.62rem; height: 0.62rem; background: var(--ink-soft); border-radius: 50%; }
  .switch-control[aria-checked="true"] .track { background: var(--ok-soft); border-color: var(--ok); }
  .switch-control[aria-checked="true"] .track::before { left: auto; right: 0.15rem; background: var(--ok); }
  .member { border-top: 1px solid var(--line); padding-top: 0.32rem; }
</style>
