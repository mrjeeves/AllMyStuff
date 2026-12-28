<script lang="ts">
  // Fleet roles and external management links have separate trust boundaries.
  import Icon from "../tasks/Icon.svelte";
  import DeviceArt from "../DeviceArt.svelte";
  import { deviceArt } from "../../device-appearance.svelte";
  import FleetOption from "./FleetOption.svelte";
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { displayName } from "../../types";
  import NetworkServers from "./NetworkServers.svelte";
  import BrowserFleetSection from "./BrowserFleetSection.svelte";
  import FleetBridges from "./FleetBridges.svelte";
  import FleetManagers from "./FleetManagers.svelte";
  import { sharingManagement } from "../../sharing-management.svelte";
  import { managementDetail, managementLabel } from "../../sharing-overview";
  import { fleetLabel } from "../../claim-destinations";
  import JoinByNumber from "../JoinByNumber.svelte";
  import ClaimDiscovery from "../tasks/ClaimDiscovery.svelte";
  import FleetConnections from "./FleetConnections.svelte";
  import FleetDiagram from "../FleetDiagram.svelte";
  import { connectionType } from "../../fleet-hubs";
  import { canonicalNodeId } from "../../device-presence";
  import {
    fleetMfaEnroll,
    fleetMfaDisable,
    type FleetMfaEnrolled,
  } from "../../tauri";

  const browser = !!app.browserWorkspace;
  let reviewingManagers = $state(false);
  const browserManagers = sharingManagement(()=>browser && reviewingManagers,true);
  const pending = $derived(browser && !!app.browserFleetStatus.progress);
  const linking = $derived(browser && !!(app.browserFleetStatus.joining || app.browserFleetStatus.offering));
  const fleet = $derived(app.ownedFleet);
  const fleetMesh = $derived(app.meshRows.find(row => row.fleet && row.on));
  let starting = $state(false);
  let offering = $state(false);
  async function offerId() {
    if (offering) return;
    offering = true;
    try { await app.setLocalClaimable(true, undefined, true); }
    finally { offering = false; }
  }

  async function startFleet() {
    if (starting || !nameDraft.trim() || app.inFleet) return;
    starting = true;
    try {
      await app.startFleet(nameDraft.trim());
      nameDirty = false;
    } catch (error) {
      app.toast("warn", String(error));
    } finally { starting = false; }
  }
  const members = $derived(fleet?.members ?? []);
  // One membership truth, shared with the graph and the drawer: the backend's
  // `in_fleet`. So the settings pane can't say "no fleet" while the drawer says
  // you're in one. A keyless member (claimed, awaiting its key) is in a fleet
  // too: it just has no key block to show.
  const hasFleet = $derived(app.inFleet);
  const hasKey = $derived(!!fleet?.key);

  let revealed = $state(false);
  let copied = $state(false);
  // The fleet-name editor. Seeded from the roster whenever it converges
  // (a rename gossiped from another member lands here too), unless the
  // user is mid-edit.
  let nameDraft = $state("");
  let nameDirty = $state(false);
  $effect(() => {
    const live = app.fleetName;
    if (!nameDirty) nameDraft = live;
  });

  function saveName() {
    nameDirty = false;
    if (nameDraft.trim() === app.fleetName) return;
    void app.setFleetName(nameDraft);
  }

  const topology = $derived(fleet?.topology);
  const connection = $derived(connectionType(topology));
  const governedHubs = $derived(topology?.kind === "hubs" ? topology.hubs : topology?.kind === "star" ? [topology.hub] : []);
  const isHubLive = (device: string) => governedHubs.some(id => canonicalNodeId(id) === canonicalNodeId(device));
  const config = $derived(fleetMesh && app.networkConfig(fleetMesh.configId));
  const fleetVenues = $derived(config ? app.fleetVenues(config) : []);
  const venueStatus = $derived(!fleetMesh ? "Not connected" : !config ? "" :
    fleetVenues.length > 1 ? fleetVenues.length + " venues" : fleetVenues[0]?.label || "Custom servers");
  let connectionDirty = $state(false);
  let managers = $state<FleetManagers>();
  let externalGrant = $state(false);
  let checkingGrants = $state(false);
  const managed = $derived(externalGrant || app.fleetExternallyManaged === true);

  let claimIdCopied = $state(false);
  const localClaimId = $derived(fleet?.claim_code?.trim() ?? "");

  async function copyLocalClaimId() {
    if (!localClaimId) return;
    try {
      await navigator.clipboard.writeText(localClaimId);
      claimIdCopied = true;
      setTimeout(() => (claimIdCopied = false), 1500);
    } catch {
      app.toast("warn", "Couldn't copy the remote claim ID");
    }
  }

  // Two-step confirm: first click arms (shows "sure?"), second acts. The
  // armed id is the member's device (or "leave" for the leave button).
  let armed = $state<string | null>(null);

  onMount(() => {
    void app.loadOwnedFleet();
    if (!browser) {
      void app.loadFleetMfa();
      if (fleetMesh && !config) void app.loadNetworkConfigs();
    }
  });

  function confirmThen(id: string, act: () => void) {
    if (armed === id) {
      armed = null;
      act();
    } else {
      armed = id;
      setTimeout(() => {
        if (armed === id) armed = null;
      }, 3500);
    }
  }

  // Show the key as a short, safe-to-glance fingerprint unless revealed.
  const keyShown = $derived.by(() => {
    const k = fleet?.key ?? "";
    if (!k) return "";
    if (revealed) return k;
    return `${k.slice(0, 6)}…${k.slice(-4)}`;
  });

  async function copyKey() {
    if (!fleet?.key) return;
    try {
      await navigator.clipboard.writeText(fleet.key);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      app.toast("warn", "Couldn't copy the key");
    }
  }

  function memberName(m: { device: string; label: string }): string {
    const self = app.isMe(m.device);
    const node = (self && app.localNode) || app.machineByAnyId(m.device);
    const label = app.deviceLabel(m.device, node?.label) || node?.hostname || m.label || (self ? "This device" : m.device.slice(0, 12));
    return displayName({label, hostname:node?.hostname});
  }

  // "View on the graph": the explicit way out of Settings to a device. Clicking
  // a row no longer yanks you to the graph; this dedicated button does. It
  // resolves the roster id to the live node first (a roster id is often a
  // different *form* of the same machine's id than the graph lays out under, so
  // selecting the raw id highlighted nothing), then selects and centres it.
  function viewOnGraph(device: string) {
    app.focusNode(device);
  }

  function changeManager(device: string, promote: boolean) {
    if (browser) {
      confirmThen(device + ":role", () => {
        void app.browserFleet?.setManager(device, promote).catch(error => app.toast("warn", String(error)));
      });
    } else if (promote) promoteToManager(device);
    else demoteToMember(device);
  }

  // The daemon checks every role proposal against signed governance.
  function promoteToManager(device: string) {
    void app.grantFleetRole(device, "manager");
  }
  function promoteToOwner(device: string) {
    void app.grantFleetRole(device, "owner");
  }
  // An owner steps back to manager by re-granting the lower role; a manager
  // steps back to a plain member by a revoke (which drops to Member).
  function demoteToManager(device: string) {
    void app.grantFleetRole(device, "manager");
  }
  function demoteToMember(device: string) {
    void app.withdrawFleetRole(device);
  }

  // ---- fleet custody (TOTP / MFA) ----
  // The fleet is a closed network underneath; enrolling an authenticator on
  // this device tells the daemon to refuse a fleet governance change (kind
  // flip, owner grant/revoke) without a fresh code. It guards *this device's*
  // signing key for the fleet: it doesn't replace the shared fleet key.
  let mfaBusy = $state(false);
  let mfaError = $state<string | null>(null);
  let mfaEnrollResult = $state<FleetMfaEnrolled | null>(null);
  let mfaDisableCode = $state("");
  let mfaDisableOpen = $state(false);

  $effect(() => {
    if (!app.isFleetOwner) connectionDirty = false;
    if (!app.canManageFleet) {
      revealed = false;
      mfaError = null;
      externalGrant = false;
      checkingGrants = false;
    }
    if (!app.canManageFleet || !app.fleetMfaEnrolled) {
      mfaEnrollResult = null;
      mfaDisableOpen = false;
      mfaDisableCode = "";
    }
  });

  async function enrollMfa() {
    mfaBusy = true;
    mfaError = null;
    try {
      mfaEnrollResult = await fleetMfaEnroll();
      app.fleetMfaEnrolled = true;
      await app.loadFleetMfa();
    } catch (e) {
      mfaError = e instanceof Error ? e.message : String(e);
    }
    mfaBusy = false;
  }

  async function disableMfa() {
    const code = mfaDisableCode.trim();
    if (!code) return;
    mfaBusy = true;
    mfaError = null;
    try {
      await fleetMfaDisable(code);
      app.fleetMfaEnrolled = false;
      await app.loadFleetMfa();
      mfaEnrollResult = null;
      mfaDisableCode = "";
      mfaDisableOpen = false;
    } catch (e) {
      mfaError = e instanceof Error ? e.message : String(e);
    }
    mfaBusy = false;
  }

  let { addDevice }: { addDevice: () => void } = $props();
  let search = $state("");
  let managing = $state("");
  let rosterOpen = $state(false);
  let connectionsVisited = $state(false);
  let connectionsOpen = $state(false);
  // ClaimFleet checks remote destinations on mount. Defer that work but
  // preserve an in-progress ID or a pending review across collapses.
  let claimVisited = $state(false);
  const query = $derived(search.trim().toLowerCase());
  const visible = $derived(!query ? members : members.filter(member =>
    [memberName(member), member.device, app.fleetRoleOf(member.device)].some(value => value?.toLowerCase().includes(query))));
  const onlineIds = $derived(app.onlineFleetIds);
  const onlineSet = $derived(new Set(onlineIds));
  const online = (id: string) => onlineSet.has(canonicalNodeId(id));
  const connected = $derived(onlineIds.length);
  const conflict = $derived(managed && app.fleetMfaEnrolled);
  const security = $derived(!hasKey ? "Waiting for key" : conflict ? "Review access" :
    mfaEnrollResult ? "Save codes" : app.fleetExternallyManaged === null ? "Check status" :
    app.fleetMfaEnrolled ? "Code required" : managed ? "Managed" : "No code required");
</script>

{#snippet illustration()}
  <svg class="art" viewBox="0 0 126 84" fill="none" aria-hidden="true" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
    <ellipse cx="63" cy="42" rx="52" ry="29" stroke="#bdadff" opacity=".45" stroke-width="1.3" stroke-dasharray="2 5"/>
    <path d="M23 22 63 42 104 17M21 67 63 42 105 66" stroke="#ad98ff" stroke-width="1.6"/>
    <circle cx="63" cy="42" r="16" fill="#a589ff" opacity=".17"/>
    <circle cx="63" cy="42" r="10" fill="#523787" stroke="#dbcfff"/>
    <circle cx="63" cy="42" r="4" fill="#f1eaff"/>
    <g stroke="#bcb1ff" fill="#302958">
      <rect x="4" y="5" width="37" height="24" rx="4"/>
      <path d="M22 30v5m-8 0h16M10 23V11h25" stroke-width="2.5"/>
    </g>
    <g stroke="#62deca" fill="#153643">
      <rect x="89" y="4" width="30" height="11" rx="3"/>
      <rect x="89" y="17" width="30" height="11" rx="3"/>
      <path d="M95 9h1m-1 13h1m6-13h11m-11 13h11"/>
    </g>
    <g stroke="#77baff" fill="#1d315e">
      <rect x="9" y="52" width="34" height="21" rx="3"/>
      <path d="M4 74h44l-4 4H8zM15 58h13"/>
    </g>
    <g stroke="#ff87cb" fill="#542244">
      <rect x="94" y="46" width="20" height="34" rx="4"/>
      <path d="M101 51h6m-5 24h4"/>
    </g>
  </svg>
{/snippet}

<div class="section">
  <header>
    <h3>Fleet</h3>
    {#if hasFleet && app.myFleetRole}
      <span class="role">This device <b>{app.myFleetRole}</b></span>
    {/if}
  </header>

  {#if app.direct.links.length}
    <FleetBridges showManagers={false} />
    <p class="hint">Disconnect here to end a direct fleet connection. Manage devices in your own fleet under Members.</p>
  {/if}

  {#snippet claimingBlock()}
    {#if browser}
      <BrowserFleetSection />
    {:else}
      <section class="claiming">
        {#if !hasFleet && app.backendConnected}
          <div class="claim-direction">
            {#if app.ownedFleet?.approved_number}
              <div class="claim-direction-title">Joining the fleet you approved…</div>
              <button class="btn small" onclick={() => void app.setLocalClaimable(false)}>Cancel</button>
            {:else if app.publicOffer}
              <div class="claim-direction-title">{localClaimId ? "This device’s private ID" : "Offering on joined meshes"}</div>
              {#if localClaimId}
                <div class="local-claim-id-row">
                  <code>{localClaimId}</code>
                  <button class="btn small" aria-label="Copy this device's remote claim ID"
                    onclick={() => void copyLocalClaimId()}>{claimIdCopied ? "Copied" : "Copy"}</button>
                </div>
              {/if}
              <p class="hint">Ends after one claim or five minutes.</p>
              <button id="stop-claim-offer" class="btn small" onclick={() => void app.setLocalClaimable(false)}>Stop offering</button>
            {:else}
              <div class="claim-direction-title">Join another fleet</div>
              <JoinByNumber/>
              <details><summary>Other ways to join</summary>
              <p class="hint">Anyone with the ID can claim and control this device. It expires in five minutes or after one claim.</p>
              <div class="offer-buttons">
                <button class="btn small" disabled={offering} onclick={offerId}>Create private ID</button>
                <button class="btn small" disabled={offering} onclick={() => app.publicReview = "once"}>Offer on joined meshes…</button>
              </div>
              </details>
            {/if}
          </div>
        {/if}
        {#if !app.publicOffer && (!hasFleet || claimVisited)}
          {#if app.nearbyClaimBlockReason}
            <p class="hint">{app.nearbyClaimBlockReason}</p>
          {:else}
            <ClaimDiscovery showNumber={hasFleet} review={id => { app.openClaim(id); if (app.claimSheet) app.settingsOpen = false; }} />
          {/if}
        {/if}
      </section>
    {/if}
  {/snippet}

  {#if linking}
    {@render claimingBlock()}
  {:else if hasFleet}
    <section class="identity">
      <div class="banner">
        {@render illustration()}
        <div class="person">
          {#if app.isFleetOwner}
            <label for="fleet-owner-name" title="Edit the name shown on the graph and in Chat">
              Fleet owner <Icon name="edit" size={14} />
            </label>
            <input id="fleet-owner-name" disabled={pending} maxlength={browser ? 120 : undefined}
              placeholder="Add a name" title="Edit the name shown on the graph and in Chat"
              bind:value={nameDraft}
              oninput={() => (nameDirty = true)}
              onkeydown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
              onblur={saveName} />
          {:else}
            <span>Fleet owner</span>
            <strong>{app.fleetName || "Unnamed owner"}</strong>
          {/if}
        </div>
        <button class="btn primary add" onclick={() => { app.settingsOpen = false; addDevice(); }}>
          <Icon name="add" size={17} /> Add device
        </button>
      </div>
      <details class="fleet-members" bind:open={rosterOpen}
        ontoggle={e => { if (!e.currentTarget.open) { search = ""; managing = ""; } }}>
        <summary>
          <span class="roster-label">{members.length} device{members.length === 1 ? "" : "s"} in your fleet</span>
          {#if members.length > 1}
            <span class="presence" class:continuous={members.length > 32} aria-hidden="true">
              {#if members.length <= 32}
                {#each members as _, i}<i class:live={i < connected}></i>{/each}
              {:else}
                <i class="live" style:width={100 * connected / members.length + "%"}></i>
              {/if}
            </span>
            <small><b class:online={connected > 0}>{connected} online</b> · {members.length - connected} offline</small>
          {:else if members.length === 1}
            <small><b class:online={connected > 0}>{connected ? "Online" : "Offline"}</b></small>
          {/if}
          <Icon name="next" size={17} />
        </summary>
        {#if rosterOpen}
          {#if members.length > 5 || search}
            <label class="search">
              <Icon name="search" size={16} />
              <input type="search" aria-label="Find a device" placeholder="Search by device, ID or role" bind:value={search} />
            </label>
          {/if}
          <ul class="members">
            {#each visible as m (m.device)}
              {@const isSelf = app.isMe(m.device)}
              {@const role = app.fleetRoleOf(m.device)}
              {@const isOwner = role === "owner"}
              {@const isManager = role === "manager"}
              {@const memberNode = isSelf ? app.localNode ?? undefined : app.machineByAnyId(m.device)}
              {@const isKvm = app.isKvm(memberNode)}
              {@const editable = !isSelf && (isOwner ? app.isFleetOwner && !browser && !isKvm : app.canManageFleet)}
              <li>
                <div class="m-id-wrap">
                  <span class="m-avatar"><DeviceArt art={memberNode ? deviceArt(memberNode) : {icon:"desktop"}} /></span>
                  <div class="m-id">
                    <div class="m-name">
                      {memberName(m)}
                      {#if isSelf}<span class="self-tag">This device</span>{/if}
                      {#if isOwner}<span class="owner-tag">Owner</span>
                      {:else if isManager}<span class="mgr-tag">Manager</span>{/if}
                      {#if isHubLive(m.device)}<span class="hub-tag">Hub</span>{/if}
                    </div>
                    <div class="m-sub" title={m.device}>
                      <span class:online={online(m.device)}>{online(m.device) ? "Online" : "Offline"}</span> · {m.device.slice(0, 18)}{m.device.length > 18 ? "…" : ""}
                    </div>
                  </div>
                </div>
                <div class="m-actions">
                  <button class="role-btn" title="View on the device graph" onclick={() => viewOnGraph(m.device)}>View</button>
                  {#if editable}
                    <button class="role-btn manage" aria-expanded={managing === m.device}
                      onclick={() => { managing = managing === m.device ? "" : m.device; armed = null; }}>
                      Manage <Icon name="next" size={13} />
                    </button>
                  {/if}
                </div>
                {#if editable && managing === m.device}
                  <div class="role-actions">
                    {#if isOwner}
                      <button class="role-btn" title="Keep member management rights and give up ownership"
                        onclick={() => demoteToManager(m.device)}>Make manager</button>
                    {:else}
                      {#if !isKvm}
                        {#if app.isFleetOwner && !browser}
                          <button class="role-btn" class:armed={armed === m.device + ":owner"}
                            title="Give this device full authority alongside existing owners"
                            onclick={() => confirmThen(m.device + ":owner", () => promoteToOwner(m.device))}>
                            {armed === m.device + ":owner" ? "Confirm owner?" : "Make owner"}
                          </button>
                        {/if}
                        <button class="role-btn" disabled={pending} class:armed={browser && armed === m.device + ":role"}
                          title={isManager ? "Remove this device’s management rights" : "Allow this device to manage members and managers"}
                          onclick={() => changeManager(m.device, !isManager)}>
                          {#if browser && armed === m.device + ":role"}
                            {isManager ? "Confirm demotion?" : "Confirm manager?"}
                          {:else}
                            {isManager ? "Make member" : "Make manager"}
                          {/if}
                        </button>
                      {/if}
                      {#if !browser || !isManager || isKvm}
                        <button class="kick" disabled={pending} class:armed={armed === m.device}
                          title="Remove this device from the fleet"
                          onclick={() => confirmThen(m.device, () => void app.kickFleetMember(m.device))}>
                          {armed === m.device ? "Confirm removal?" : "Remove"}
                        </button>
                      {/if}
                    {/if}
                  </div>
                {/if}
              </li>
            {:else}
              <li>{query ? "No matching devices" : "Waiting for the device list…"}</li>
            {/each}
          </ul>
          {#if browser && app.canManageFleet && members.some(m => m.role === "controller")}
            <p class="hint">Make a manager a member before removing it.</p>
          {:else if app.myFleetRole === "manager"}
            <p class="hint">
              You can admit devices, change managers and remove members or managers.
              Only direct owners can change ownership or grant external access.
            </p>
          {:else if app.myFleetRole !== "owner"}
            <p class="hint">
              Owners and managers can manage members. This device can leave on its own below.
            </p>
          {/if}
        {/if}
      </details>
      <div class="claim-card">
        {#if browser}
          {@render claimingBlock()}
        {:else}
          <FleetOption icon="claim" title="Device claiming" claiming
            description={app.canRequestLocalClaim ? "Ask an owner or manager to add a device." : "Nearby or by Connect Number."}
            ontoggle={open => { if (open) claimVisited = true; }}
            status={app.claimStatus} active={!!app.claimStatus}>
            {@render claimingBlock()}
          </FleetOption>
        {/if}
      </div>
    </section>

    <h4 class="group-title">Access &amp; security</h4>
    <div class="options">
      {#if browser}
        <FleetOption section="managers" icon="users" title="External managers" bind:open={reviewingManagers}
          description="Review access between fleets.">
          {#each browserManagers() as link}
            <div class="manager-read">
              <strong>{fleetLabel(link.contact.name)} · {managementLabel(link)}</strong>
              <p class="hint">{managementDetail(link)}.</p>
              {#if link.devices.length}<p class="hint">{link.devices.map(d=>d.label).join(", ")}</p>{/if}
            </div>
          {/each}
          {#if browserManagers.checking()}<p class="hint">Checking external managers…</p>
          {:else if browserManagers.incomplete()}<p class="hint">Some connections couldn’t be verified. Check that an owner or manager computer is online.</p>
          {:else if !browserManagers().length}<p class="hint">No active management connections reported.</p>{/if}
          <p class="hint">Use the desktop app to change management access.</p>
        </FleetOption>
      {:else}
        {#if hasKey && app.canManageFleet}
          {#key app.localId + ":" + fleet?.key + ":" + app.myFleetRole}
            <FleetManagers bind:this={managers} bind:externalGrant bind:checkingGrants />
          {/key}
        {:else}
          <FleetOption section="managers" icon="users" title="External managers" description="Manage access between fleets.">
            <p class="hint">Waiting for the shared fleet key.</p>
          </FleetOption>
        {/if}
        <FleetOption icon="shield" title="Fleet security" description="Authenticator and shared fleet key."
          status={security} warn={!!conflict || !!mfaEnrollResult || !hasKey} active={app.fleetMfaEnrolled}
          ontoggle={open => {
            if (!open) revealed = false;
            else if (app.isFleetOwner) managers?.checkGrants();
          }}>
          <section class="block mfa-block">
            <h4>Authenticator</h4>
            <div class="auth-choice" class:blocked={managed}>
              <div inert={managed}>
                <p class="hint">Require a code when this device signs fleet changes.</p>
                {#if !app.fleetMfaEnrolled}
                  <button class="btn small primary" disabled={mfaBusy || checkingGrants || managed || app.fleetExternallyManaged !== false} onclick={enrollMfa}>
                    {checkingGrants && !managed ? "Checking management…" : "Enroll an authenticator"}
                  </button>
                  {#if app.fleetExternallyManaged === null && !managed}
                    <button class="btn small" onclick={() => app.loadFleetMfa()}>Check security status</button>
                  {/if}
                {/if}
              </div>
              {#if managed}
                <div class="auth-overlay">
                  <Icon name="shield" size={22} />
                  <div><strong>Managed externally</strong>
                    <p class="hint">An external manager needs to sign changes without a code. Remove external access before enrolling an authenticator.</p>
                  </div>
                </div>
              {/if}
            </div>
            {#if conflict}
              <p class="hint conflict">Remove this authenticator or revoke external management to resolve the conflict.</p>
            {/if}

            {#if app.fleetMfaEnrolled}
              <div class="mfa-status on">✓ An authenticator is enrolled on this device for the fleet.</div>

              <div class="mfa-disable">
                <button
                  class="btn small"
                  onclick={() => (mfaDisableOpen = !mfaDisableOpen)}
                >
                  {mfaDisableOpen ? "Cancel" : "Remove authenticator"}
                </button>
                {#if mfaDisableOpen}
                  <div class="mfa-disable-row">
                    <input
                      class="mfa-input"
                      type="text"
                      inputmode="numeric"
                      autocomplete="one-time-code"
                      placeholder="Current 6-digit or recovery code"
                      bind:value={mfaDisableCode}
                      onkeydown={(e) => e.key === "Enter" && disableMfa()}
                    />
                    <button
                      class="btn small danger"
                      disabled={mfaBusy || !mfaDisableCode.trim()}
                      onclick={disableMfa}
                    >
                      Disable
                    </button>
                  </div>
                {/if}
              </div>
            {/if}

            {#if mfaEnrollResult}
              <div class="mfa-enroll">
                <p class="mfa-enroll-lead">
                  <b>Add this to your authenticator app now, and save the recovery
                  codes</b>: they won't be shown again.
                </p>
                <div class="mfa-kv"><span>Secret</span><code>{mfaEnrollResult.secret}</code></div>
                <div class="mfa-kv"><span>otpauth URI</span><code class="wrap">{mfaEnrollResult.otpauth_uri}</code></div>
                <div class="mfa-kv">
                  <span>Recovery codes</span>
                  <ul class="mfa-recovery">
                    {#each mfaEnrollResult.recovery_codes as rc (rc)}
                      <li><code>{rc}</code></li>
                    {/each}
                  </ul>
                </div>
                <button class="btn small" onclick={() => (mfaEnrollResult = null)}>
                  I've saved these
                </button>
              </div>
            {/if}

            {#if mfaError}
              <div class="mfa-status err" role="alert">⚠ {mfaError}</div>
            {/if}
          </section>
          {#if hasKey}
            <section class="block key-block">
              <div class="key-head">
                <span class="key-title">Fleet key</span>
                <span class="muted">v{fleet?.version}</span>
              </div>
              <div class="key-row">
                <code class:revealed>{keyShown}</code>
                <button class="btn small" onclick={() => (revealed = !revealed)}>{revealed ? "Hide" : "Reveal"}</button>
                <button class="btn small" onclick={copyKey}>{copied ? "Copied ✓" : "Copy"}</button>
              </div>
              <p class="hint">Every fleet device holds this key. Keep it private.</p>
            </section>
          {:else}
            <section class="block">
              <p class="hint">
                Waiting for the fleet owner to provide the shared key.
              </p>
            </section>
          {/if}
        </FleetOption>
      {/if}
    </div>

    <h4 class="group-title">Connections</h4>
    <div class="options">
      <FleetOption ownerOnly icon="sites" tint="#338ff8" title="Fleet Venues"
        description="Where your devices find each other." status={venueStatus}
        ontoggle={open => { if (open && fleetMesh && !config) void app.loadNetworkConfigs(); }}>
        {#snippet preview()}
          <svg viewBox="0 0 48 48" fill="none" stroke="#76baff" stroke-width="1.5" aria-hidden="true">
            <circle cx="24" cy="24" r="19" fill="#338ff81c"/>
            <ellipse cx="24" cy="24" rx="9" ry="19"/>
            <path d="M5 24h38M9 12q15 8 30 0M9 36q15-8 30 0"/>
            <g fill="#b2eaff" stroke="#175991">
              <circle cx="16" cy="15" r="3"/><circle cx="33" cy="24" r="3"/><circle cx="17" cy="33" r="3"/>
            </g>
          </svg>
        {/snippet}
        {#if fleetMesh}
          {#key fleetMesh.configId}<NetworkServers configId={fleetMesh.configId} />{/key}
        {:else}
          <p class="hint">Connect to your fleet to view its venues.</p>
        {/if}
      </FleetOption>
      <FleetOption section="connections" ownerOnly icon="mesh" tint={connection.color} title="Connection type"
        description={app.isFleetOwner ? connection.summary : "How traffic moves between devices."}
        bind:open={connectionsOpen} ontoggle={open => { if (open) connectionsVisited = true; }}
        status={connectionDirty ? "Unsaved" : connection.label} warn={connectionDirty}>
        {#snippet preview()}
          <span class="topology" style:--tone={connection.color}><FleetDiagram mode={connection.id} /></span>
        {/snippet}
        {#if connectionsOpen || connectionsVisited}
          {#key [app.localId, fleet?.network_id, app.isFleetOwner].join(":")}
            <FleetConnections open={connectionsOpen} {memberName} {members} {onlineIds} {topology} {governedHubs} bind:dirty={connectionDirty} />
          {/key}
        {/if}
      </FleetOption>
    </div>
    {#if !browser || !app.isFleetOwner || members.length === 1}
      {@const dissolve = browser && app.isFleetOwner}
      <!-- The exit lives at the very bottom, away from the everyday stuff. -->
      <div class="leave-row">
        <button
          class="leave" disabled={pending}
          class:armed={armed === "leave"}
          title="Remove this device from the fleet (its owner is released too)"
          onclick={() => confirmThen("leave", () => void app.leaveFleet())}
        >
          <Icon name="leave" size={16} /> {dissolve ? (armed === "leave" ? "Confirm dissolution?" : "Dissolve fleet") : armed === "leave" ? "Confirm leaving?" : "Leave the fleet"}
        </button>
        <span class="hint">
          {browser ? "Removes the saved membership from this browser." : "Leaving removes this device’s fleet key and ownership."}
        </span>
      </div>
    {/if}
  {:else}
    <section class="identity empty-block">
      <div class="welcome">
        {@render illustration()}
        <div><h4>Start your fleet</h4>
          <p class="hint">Use your name to group the devices you own.</p>
        </div>
      </div>
      <form class="name-row" onsubmit={e => { e.preventDefault(); void startFleet(); }}>
        <label class="name-label" for="new-fleet-owner">Fleet owner</label>
        <input id="new-fleet-owner" class="name-input" placeholder="Your name" bind:value={nameDraft}
          oninput={() => nameDirty = true} maxlength={browser ? 120 : undefined} disabled={starting || pending} />
        <button class="btn small primary" disabled={starting || pending || !nameDraft.trim()}>Start fleet</button>
      </form>
      <p class="hint">
        {#if browser}This browser will own the fleet. Clearing site data removes its owner identity.
        {:else}You can add more devices later.{/if}
      </p>
    </section>

    {#if !browser}<h4>Claim a device</h4>{/if}
    {@render claimingBlock()}
  {/if}
</div>

<style>
  .manager-read { padding:.7rem 0; overflow-wrap:anywhere; border-bottom:1px solid var(--line); }
  .section { container-type:inline-size; color:var(--ink); }
  header, .role, .banner, .welcome, .fleet-members summary, .m-id-wrap, .members li,
  .m-actions, .role-actions, .search, .add, .leave, .manage {
    display:flex; align-items:center;
  }
  header { gap:1rem; margin:0 0 .8rem; flex-wrap:wrap; justify-content:space-between; }
  h3 { margin:0; font-size:1.5rem; letter-spacing:-.035em; }
  .role { gap:.42rem; color:var(--ink-soft); font-size:.8rem; }
  .role b { font-weight:600; color:var(--ink); background:var(--violet-soft); padding:.17rem .55rem; border-radius:1rem; text-transform:capitalize; }
  .group-title { font-size:1.08rem; letter-spacing:-.02em; margin:1rem 0 .5rem .15rem; }
  .topology { display:block; width:100%; height:100%; }
  .claim-card { background:var(--bg); border-top:1px solid var(--line); }
  .identity, .options {
    border-radius:1rem; border:1px solid var(--line-strong); margin-bottom:1rem;
    background:var(--bg); overflow:clip;
  }
  .identity {
    background:radial-gradient(ellipse at 0 0, var(--violet-soft), transparent 70%),
      linear-gradient(110deg,var(--surface-2),var(--surface));
  }
  .banner, .welcome { gap:1rem; padding:.92rem 1.1rem; }
  .art { width:6rem; height:auto; flex:none; }
  .person { flex:1; min-width:0; }
  .person label, .person span { color:var(--ink-soft); font-size:.84rem; display:flex; align-items:center; gap:.42rem; }
  .person label { cursor:text; }
  .person strong, #fleet-owner-name {
    margin-top:.15rem; color:var(--ink); background:none; padding:.08rem 0; font-weight:700;
    font-size:1.32rem; letter-spacing:-.025em; display:block; width:100%; min-width:0;
    border:none; overflow-wrap:anywhere; text-overflow:ellipsis;
  }
  #fleet-owner-name { border-bottom:1px dashed transparent; border-radius:0; }
  .person:hover #fleet-owner-name, #fleet-owner-name:focus { border-color:var(--accent); outline:none; }
  .btn.add { gap:.35rem; font-size:.89rem; padding:.58rem .95rem; }
  .fleet-members { border-top:1px solid var(--line-strong); background:var(--bg); }
  .fleet-members summary { gap:1rem; cursor:pointer; padding:1rem 1.1rem; font-weight:600; font-size:.96rem; list-style:none; }
  .fleet-members summary::-webkit-details-marker { display:none; }
  .fleet-members summary:hover { background:var(--surface-2); }
  .fleet-members summary:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .roster-label { margin-right:auto; }
  .presence { display:flex; width:28%; height:.5rem; gap:3px; }
  .presence i { flex:1; border-radius:.16rem; background:var(--line-strong); }
  .presence i.live { background:var(--ok); }
  .presence.continuous { border-radius:.16rem; overflow:hidden; background:var(--line-strong); }
  .continuous i { flex:none; }
  .fleet-members[open] summary :global(svg:last-child), .manage[aria-expanded=true] :global(svg) { transform:rotate(90deg); }
  .fleet-members small { color:var(--ink-soft); font-size:.8rem; font-weight:500; }
  .fleet-members small b { font-weight:600; }
  .fleet-members > .hint { margin:0; padding:.3rem 1rem 1rem; }
  .search { gap:.5rem; margin:0 .8rem .65rem; padding:0 .7rem; background:var(--surface-2); border:1px solid var(--line); border-radius:.6rem; color:var(--ink-soft); }
  .search:focus-within { border-color:var(--accent); }
  .search input { width:100%; padding:.55rem 0; border:0; background:none; color:var(--ink); outline:none; font-size:.87rem; }
  .members { list-style:none; margin:0; padding:0 .9rem .5rem; }
  .members li { padding:.72rem .2rem; border-top:1px solid var(--line); gap:.55rem; flex-wrap:wrap; }
  .m-id-wrap { flex:1 1 14rem; min-width:0; gap:.75rem; }
  .m-avatar { width:2.3rem; flex:none; }
  .m-id { min-width:0; }
  .m-actions, .role-actions { margin-left:auto; gap:.4rem; flex-wrap:wrap; }
  .role-actions { flex-basis:100%; justify-content:flex-end; }
  .m-name { font-size:.92rem; font-weight:600; display:flex; align-items:center; gap:.35rem; flex-wrap:wrap; overflow-wrap:anywhere; }
  .m-name span { font-size:.7rem; font-weight:600; color:var(--ink-soft); background:var(--surface-2); border-radius:.38rem; padding:.1rem .36rem; }
  .m-name .owner-tag { color:var(--c-fleet-ink); background:var(--c-fleet-soft); }
  .m-name .mgr-tag, .m-name .hub-tag { color:var(--violet); background:var(--violet-soft); }
  .m-sub { margin-top:.17rem; font-size:.76rem; color:var(--ink-soft); overflow-wrap:anywhere; }
  .online { color:var(--ok); }
  .role-btn, .kick {
    cursor:pointer; padding:.36rem .66rem; gap:.3rem; border:1px solid var(--line-strong);
    border-radius:.65rem; color:var(--ink-soft); background:var(--surface); font-size:.8rem; font-weight:600;
  }
  .role-btn:hover, .role-btn.armed, .manage[aria-expanded=true] {
    border-color:var(--accent); background:var(--accent-soft); color:var(--accent-ink);
  }
  .manage { color:var(--accent-ink); }
  .leave-row { display:flex; align-items:center; flex-wrap:wrap; gap:.4rem .8rem; margin-top:1rem; }
  .leave-row .hint { flex:1 1 12rem; margin:0; }
  .leave { color:var(--danger); border:1px solid transparent; background:transparent; font-weight:600; gap:.42rem; padding:.48rem .35rem; font-size:.85rem; border-radius:.5rem; }
  .kick:hover, .kick.armed, .leave:hover, .leave.armed { color:var(--danger); background:var(--danger-soft); }
  .empty-block { padding:1.1rem; }
  .welcome { padding:0; }
  .empty-block h4 { font-size:1.1rem; margin:0; }
  .name-row { display:flex; align-items:center; gap:.5rem; flex-wrap:wrap; margin:1.1rem 0 .6rem; }
  .name-label { font-size:.87rem; font-weight:600; }
  .name-input { flex:1 1 10rem; min-width:0; border-radius:.6rem; padding:.55rem; background:var(--bg); color:var(--ink); border:1px solid var(--line-strong); }
  .hint { color:var(--ink-soft); line-height:1.45; margin:.4rem 0 0; font-size:.83rem; }
  .muted { font-size:.8rem; color:var(--ink-soft); }
  h4 { margin:0 0 .48rem; font-size:.94rem; }
  .auth-choice { display:grid; }
  .auth-choice > div { grid-area:1/1; }
  .auth-choice .hint { margin:.3rem 0 .7rem; }
  .blocked { background:var(--surface-2); border:1px solid var(--line); border-radius:.8rem; overflow:hidden; }
  .blocked [inert] { opacity:.15; filter:blur(1px); padding:.6rem 1rem; }
  .auth-overlay { position:relative; display:flex; gap:.75rem; padding:1rem; align-items:center;
    background:color-mix(in srgb, var(--surface) 78%,transparent); color:var(--violet); }
  .auth-overlay :global(svg) { flex:none; }
  .auth-overlay .hint { margin:0; }
  .auth-choice + .mfa-status, .auth-choice + .hint, .mfa-block + .block { margin-top:.75rem; }
  .offer-buttons { display:flex; flex-wrap:wrap; gap:.5rem; margin-top:.6rem; }
  .key-row, .mfa-disable-row, .mfa-kv { flex-wrap:wrap; }
  .mfa-block .conflict { color:var(--warn); }
  .mfa-block > .hint:first-of-type { margin-bottom:.85rem; }
  .key-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.4rem;
  }
  .key-title {
    font-size: 0.9rem;
    font-weight: 650;
  }
  .key-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  code {
    flex: 1;
    min-width: 0;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    padding: 0.4rem 0.6rem;
    font-size: 0.82rem;
    font-family: var(--mono);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    letter-spacing: 0.02em;
  }
  code.revealed {
    word-break: break-all;
    white-space: normal;
  }
  .mfa-status {
    font-size: 0.8rem;
    border-radius: var(--r-sm);
    padding: 0.45rem 0.6rem;
    margin: 0.5rem 0;
  }
  .mfa-status.on {
    color: var(--ok);
    background: var(--ok-soft);
  }
  .mfa-status.err {
    color: var(--danger);
    background: var(--danger-soft);
  }
  .btn.danger {
    color: var(--danger);
    border-color: oklch(0.7 0.19 14 / 0.5);
    background: var(--danger-soft);
  }
  .mfa-disable {
    margin-top: 0.5rem;
  }
  .claim-direction {
    margin-top: 0.65rem;
    padding: 0.65rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    background: var(--surface-2);
  }
  .claim-direction-title {
    color: var(--ink);
    font-size: 0.82rem;
    font-weight: 700;
  }
  .local-claim-id-row {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    margin-top: 0.5rem;
  }
  .local-claim-id-row code {
    flex: 1;
    min-width: 0;
    padding: 0.42rem 0.6rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    background: var(--surface);
    color: var(--ink);
    font-family: var(--mono);
    font-size: 0.88rem;
    font-weight: 650;
    letter-spacing: 0.035em;
    user-select: all;
  }
  .mfa-disable-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-top: 0.5rem;
  }
  .mfa-input {
    flex: 1;
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    padding: 0.4rem 0.6rem;
    font-size: 0.84rem;
    font-family: var(--mono);
    background: var(--surface);
    color: var(--ink);
  }
  .mfa-enroll {
    margin-top: 0.7rem;
    padding: 0.7rem 0.8rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    background: var(--surface-2);
  }
  .mfa-enroll-lead {
    margin: 0 0 0.5rem;
    font-size: 0.8rem;
    color: var(--ink-soft);
    line-height: 1.45;
  }
  .mfa-kv {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    margin: 0.35rem 0;
    font-size: 0.78rem;
  }
  .mfa-kv > span {
    min-width: 6.5rem;
    flex-shrink: 0;
    color: var(--ink-faint);
  }
  .mfa-kv code {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    padding: 0.15rem 0.4rem;
    font-size: 0.76rem;
    font-family: var(--mono);
  }
  .mfa-kv code.wrap {
    word-break: break-all;
  }
  .mfa-recovery {
    margin: 0;
    padding-left: 1rem;
    columns: 2;
    list-style: none;
  }
  .mfa-recovery code {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    padding: 0.1rem 0.3rem;
    font-size: 0.74rem;
    font-family: var(--mono);
  }

  @container (max-width: 35rem) {
    .fleet-members summary { display:grid; grid-template-columns:1fr auto; gap:.25rem .5rem; padding:.75rem .85rem; }
    .fleet-members summary :global(svg) { grid-area:1 / 2 / 3; }
    .presence { grid-area:3 / 1 / 4 / 3; width:100%; margin-top:.35rem; height:.35rem; }
  }
  @container (max-width: 28rem) {
    header { gap:.6rem; margin-right:0; }
    .banner { flex-wrap:wrap; padding:.85rem; gap:.65rem; }
    .person { flex-basis:6rem; }
    .person:has(strong) { flex-basis:max-content; max-width:calc(100% - 4.15rem); }
    .person strong, #fleet-owner-name { font-size:1.13rem; }
    .person label, .person span { font-size:.76rem; }
    .btn.add { flex:auto; font-size:.82rem; padding:.55rem .7rem; min-height:44px; justify-content:center; }
    .art { width:3.5rem; }
    .group-title { margin-top:1rem; font-size:1rem; }
    .name-label { flex-basis:100%; }
    .mfa-kv { display:flex; flex-direction:column; align-items:stretch; }
    .mfa-recovery { grid-template-columns:minmax(0,1fr); }
  }
  @container (max-width: 20rem) {
    .btn.add { width:100%; }
  }
</style>
