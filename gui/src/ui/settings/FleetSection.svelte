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
  import FleetManagers from "./FleetManagers.svelte";
  import RemoteClaimForm from "./RemoteClaimForm.svelte";
  import {
    fleetMfaEnroll,
    fleetMfaDisable,
    type FleetMfaEnrolled,
  } from "../../tauri";

  const browser = !!app.browserWorkspace;
  const pending = $derived(browser && !!app.browserFleetStatus.progress);
  const linking = $derived(browser && !!(app.browserFleetStatus.joining || app.browserFleetStatus.offering));
  const fleet = $derived(app.ownedFleet);
  const fleetMesh = $derived(app.meshRows.find(row => row.fleet && row.on));
  let starting = $state(false);
  let savingPublicClaims = $state(false);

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

  // ---- infra hubs (governed topology) --------------------------------
  //
  // The owner stages hub toggles on the member rows, then signs the whole
  // shape in one governance transition (`fleet_set_hubs`). Every member's
  // daemon (≥ 0.2.36) converges onto it via the signed log: nothing to
  // configure per device. Draft state mirrors the fleet-name editor:
  // seeded from the converged roster unless the user is mid-edit.

  /** Canonical pubkey half of a device id (mirror of the backend's
   *  `pubkey_part`: base32 has no dash, so everything past the first
   *  dash is display suffix). */
  const canon = (id: string) => id.split("-")[0];

  const governedTopo = $derived(fleet?.topology ?? null);
  const governedHubs = $derived(
    governedTopo?.kind === "hubs" ? governedTopo.hubs : [],
  );
  const governedRedundancy = $derived(
    governedTopo?.kind === "hubs" ? governedTopo.spoke_redundancy : null,
  );

  let hubsDraft = $state<string[]>([]);
  let redundancyDraft = $state<number | null>(null);
  let hubsDirty = $state(false);
  $effect(() => {
    const live = governedHubs;
    const liveR = governedRedundancy;
    if (!hubsDirty) {
      hubsDraft = [...live];
      redundancyDraft = liveR;
    }
  });

  const isHubDraft = (device: string) =>
    hubsDraft.some((h) => canon(h) === canon(device));
  const isHubLive = (device: string) =>
    governedHubs.some((h) => canon(h) === canon(device));

  function toggleHub(device: string) {
    hubsDirty = true;
    const c = canon(device);
    hubsDraft = hubsDraft.some((h) => canon(h) === c)
      ? hubsDraft.filter((h) => canon(h) !== c)
      : [...hubsDraft, c];
  }

  async function applyHubs() {
    await app.setFleetHubs(hubsDraft, redundancyDraft ?? undefined);
    // Converged roster (or the failure toast) is the outcome; either way
    // the draft re-seeds from live state.
    hubsDirty = false;
  }

  function cancelHubs() {
    hubsDirty = false;
    hubsDraft = [...governedHubs];
    redundancyDraft = governedRedundancy;
  }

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
    if (!browser) void app.loadFleetMfa();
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
    if (!app.fleetMfaEnrolled) {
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
  // ClaimFleet checks remote destinations on mount. Defer that work but
  // preserve an in-progress ID or a pending review across collapses.
  let claimVisited = $state(false);
  const query = $derived(search.trim().toLowerCase());
  const visible = $derived(!query ? members : members.filter(member =>
    [memberName(member), member.device, app.fleetRoleOf(member.device)].some(value => value?.toLowerCase().includes(query))));
  function online(id: string) {
    return app.isMe(id) ? app.backendConnected : !!app.machineByAnyId(id)?.online;
  }
  const connected = $derived(members.filter(member => online(member.device)).length);
  const conflict = $derived(app.fleetExternallyManaged && app.fleetMfaEnrolled);
  const security = $derived(!hasKey ? "Waiting for key" : conflict ? "Review access" :
    mfaEnrollResult ? "Save codes" : app.fleetExternallyManaged === null ? "Check status" :
    app.fleetMfaEnrolled ? "Code required" : app.fleetExternallyManaged ? "Managed" : "No code required");
</script>

{#snippet illustration()}
  <span class="art" aria-hidden="true">
    <span class="monitor"><DeviceArt art={{icon:"desktop", color:"#976af6", trim:"#b9b1ee"}} /></span>
    <span class="phone"><DeviceArt art={{icon:"phone", color:"#fc429c", trim:"#f1badb"}} /></span>
  </span>
{/snippet}

<div class="section">
  <header>
    <h3>Fleet</h3>
    {#if hasFleet && app.myFleetRole}
      <span class="role">This device <b>{app.myFleetRole}</b></span>
    {/if}
  </header>

  {#snippet claimingBlock()}
    {#if browser}
      <BrowserFleetSection />
    {:else}
      <section class="claiming">
        {#if app.claimables.length}
          <button class="btn small" onclick={() => { app.settingsOpen = false; app.openClaim(); }}>
            Ready to claim · {app.claimables.length}
          </button>
        {/if}
        <label class="pc-row">
          <input
            type="checkbox"
            id="public-claiming"
            checked={app.publicClaims}
            disabled={app.publicOffer || savingPublicClaims}
            onchange={async (event) => {
              const requested = event.currentTarget.checked;
              // Keep the checkbox on the confirmed value even when a save fails.
              event.currentTarget.checked = app.publicClaims;
              if (requested && app.backendConnected) {
                app.publicReview = "always";
                return;
              }
              savingPublicClaims = true;
              try { await app.setPublicClaims(requested); }
              finally { savingPublicClaims = false; }
            }}
          />
          <span>Allow claiming over the public mesh</span>
        </label>
        <p class="hint">
          Applies to this device only. Leave this off to confirm each remote claim separately.
        </p>
        {#if app.publicOffer}
          <div class="claim-direction">
            <div class="claim-direction-title">Offering on joined meshes</div>
            <p class="hint">Ends after the first claim or five minutes.</p>
            <button class="btn small" onclick={() => void app.setLocalClaimable(false)}>Stop offering</button>
          </div>
        {:else if !hasFleet && !app.publicClaims && app.backendConnected}
          <button class="btn small" onclick={() => app.publicReview = "once"}>Offer on joined meshes…</button>
        {/if}
        {#if app.publicClaims}
          <div class="claim-direction">
            <div class="claim-direction-title">This device's remote claim ID</div>
            {#if localClaimId}
              <div class="local-claim-id-row">
                <code>{localClaimId}</code>
                <button
                  class="btn small"
                  aria-label="Copy this device's remote claim ID"
                  onclick={() => void copyLocalClaimId()}
                >
                  {claimIdCopied ? "Copied" : "Copy"}
                </button>
              </div>
              <p class="hint">
                Enter this ID on the computer that will claim this device.
              </p>
            {:else}
              <p class="hint claim-unavailable">
                Choose <b>Make claimable</b> on this device's graph card to create
                its remote claim ID. A device already in a fleet cannot be claimed.
              </p>
            {/if}
          </div>

        {/if}
        {#if !hasFleet || claimVisited}<RemoteClaimForm />{/if}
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
          <Icon name="devices" size={18} />
          <span>{members.length} device{members.length === 1 ? "" : "s"} in your fleet</span>
          <small><i class:offline={!connected}></i>{connected} online</small>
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
              {@const iOwn = browser ? app.isFleetOwner : app.myFleetRole === "owner"}
              {@const iManage = iOwn || (!browser && app.myFleetRole === "manager")}
              {@const editable = !isSelf && (isOwner ? iOwn && !browser && !isKvm : iManage)}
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
                        {#if iOwn && !browser}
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
          {#if browser && app.isFleetOwner && members.some(m => m.role === "controller")}
            <p class="hint">Make a manager a member before removing it.</p>
          {:else if !browser && app.myFleetRole === "manager"}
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
    </section>

    {#if browser}
      {@render claimingBlock()}
    {:else}
      <div class="options">
        <FleetOption icon="claim" title="Device claiming" description={app.canAddToFleet ? "Claim a remote device by ID or change public claiming." : "Choose when to allow public claiming on this device."}
          ontoggle={open => { if (open) claimVisited = true; }}
          status={app.publicOffer ? "Offering now" : app.publicClaims ? "Public claiming on" : app.claimables.length ? app.claimables.length + " ready" : "Ask each time"}
          warn={app.publicClaims || app.publicOffer} active={!!app.claimables.length}>
          {@render claimingBlock()}
        </FleetOption>
        {#if hasKey && (app.myFleetRole === "owner" || app.myFleetRole === "manager")}
          {#key app.localId + ":" + fleet?.key + ":" + app.myFleetRole}
            <FleetManagers />
          {/key}
        {/if}
        <FleetOption icon="shield" title="Fleet security" description="Authenticator and shared fleet key."
          status={security} warn={!!conflict || !!mfaEnrollResult || !hasKey} active={app.fleetMfaEnrolled}
          ontoggle={open => { if (!open) revealed = false; }}>
          <section class="block mfa-block">
            <h4>Authenticator</h4>
            {#if app.fleetExternallyManaged}
              <p class="hint" class:conflict={app.fleetMfaEnrolled}>
                {#if app.fleetMfaEnrolled}
                  External management needs this device to sign changes without a code.
                  Remove Authenticator here, or move or revoke external management.
                {:else}
                  Authenticator is off while this device hosts external management.
                  Move or remove that access to enroll again.
                {/if}
              </p>
            {:else}
              <p class="hint">Require an authenticator code when this device signs fleet changes.</p>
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
            {:else}
              <button class="btn small primary" disabled={mfaBusy || app.fleetExternallyManaged !== false} onclick={enrollMfa}>
                Enroll an authenticator
              </button>
              {#if app.fleetExternallyManaged === null}
                <button class="btn small" onclick={() => app.loadFleetMfa()}>Check security status</button>
              {/if}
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
        <FleetOption icon="mesh" title="Connections"
          description={app.isFleetOwner && fleetMesh ? "Hubs, fleet venue and servers." : "How devices reach each other."}
          status={hubsDirty ? "Unsaved" : governedTopo?.kind === "hubs" ?
            governedHubs.length + (governedHubs.length === 1 ? " hub" : " hubs") : "Full mesh"} warn={hubsDirty}>
          <h4>Fleet connections</h4>
          {#if governedTopo?.kind === "hubs"}
            <p class="hint">Each device connects through up to {governedRedundancy ?? 2} hubs.</p>
          {:else}
            <p class="hint">Each device connects directly to every other device.</p>
          {/if}
          {#if app.isFleetOwner}
            <p class="hint">To reduce connections in a large fleet, choose devices that stay online as hubs.</p>
            <div class="hub-list">
              {#each members as m (m.device)}
                <button class="hub-toggle" aria-pressed={isHubDraft(m.device)}
                  onclick={() => toggleHub(m.device)} title={m.device}>
                  <Icon name={isHubDraft(m.device) ? "mesh" : "add"} size={15} /> {memberName(m)}
                </button>
              {/each}
            </div>
          {/if}
          {#if app.isFleetOwner && hubsDirty}
            <div class="hub-apply">
              {#if hubsDraft.length > 0}
                <label class="hub-redundancy">
                  Links per device
                  <input
                    type="number"
                    min="1"
                    max={Math.max(hubsDraft.length, 1)}
                    placeholder="2"
                    value={redundancyDraft ?? ""}
                    oninput={(e) => {
                      const v = (e.currentTarget as HTMLInputElement).value;
                      redundancyDraft = v === "" ? null : Math.max(1, Number(v));
                    }}
                  />
                </label>
              {:else}
                <span class="hint-inline">
                  Apply to return to full mesh.
                </span>
              {/if}
              <button class="btn small primary" onclick={() => void applyHubs()}>
                {hubsDraft.length > 0
                  ? `Apply (${hubsDraft.length} hub${hubsDraft.length === 1 ? "" : "s"})`
                  : "Apply full mesh"}
              </button>
              <button class="btn small" onclick={cancelHubs}>Cancel</button>
            </div>
          {/if}
          {#if app.isFleetOwner && fleetMesh}
            <details class="fleet-venue" ontoggle={e => { if (e.currentTarget.open) void app.loadNetworkConfigs(); }}>
              <summary>Fleet venue and servers</summary>
              {#key fleetMesh.configId}<NetworkServers configId={fleetMesh.configId} />{/key}
            </details>
          {/if}
        </FleetOption>
      </div>
    {/if}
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
  .section { container-type:inline-size; color:var(--ink); }
  header, .role, .banner, .welcome, .fleet-members summary, .m-id-wrap, .members li,
  .m-actions, .role-actions, .search, .add, .leave, .hub-list, .hub-toggle, .manage {
    display:flex; align-items:center;
  }
  header { gap:1rem; margin:0 2.1rem 1.05rem 0; flex-wrap:wrap; }
  h3 { margin:0; font-size:1.5rem; letter-spacing:-.035em; }
  .role { gap:.42rem; color:var(--ink-soft); font-size:.8rem; }
  .role b { font-weight:600; color:var(--violet); background:var(--violet-soft); padding:.17rem .55rem; border-radius:1rem; text-transform:capitalize; }
  .identity, .options {
    border-radius:1rem; border:1px solid var(--line-strong); margin-bottom:1rem;
    background:var(--bg); overflow:clip;
  }
  .identity {
    background:radial-gradient(ellipse at 0 0, var(--violet-soft), transparent 70%),
      linear-gradient(110deg,var(--surface-2),var(--surface));
  }
  .banner, .welcome { gap:1rem; padding:1.15rem 1.2rem; }
  .art { position:relative; width:5.7rem; height:4.15rem; flex:none; }
  .monitor, .phone { position:absolute; width:4.65rem; top:0; left:0; }
  .phone { width:3.3rem; bottom:0; right:-.55rem; top:auto; left:auto; }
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
  .fleet-members summary { gap:.65rem; cursor:pointer; padding:.89rem 1.2rem; font-weight:600; font-size:.93rem; list-style:none; }
  .fleet-members summary::-webkit-details-marker { display:none; }
  .fleet-members summary:hover { background:var(--surface-2); }
  .fleet-members summary:focus-visible { outline:2px solid var(--accent); outline-offset:-2px; }
  .fleet-members summary :global(svg:first-child) { color:var(--accent-ink); }
  .fleet-members[open] summary :global(svg:last-child), .manage[aria-expanded=true] :global(svg) { transform:rotate(90deg); }
  .fleet-members small { display:flex; align-items:center; gap:.4rem; white-space:nowrap; margin-left:auto; color:var(--ink-soft); font-size:.8rem; font-weight:500; }
  .fleet-members small i.offline { background:var(--ink-soft); }
  .fleet-members small i { display:block; width:.46rem; height:.46rem; border-radius:50%; background:var(--ok); }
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
  .role-btn, .kick, .hub-toggle {
    cursor:pointer; padding:.36rem .66rem; gap:.3rem; border:1px solid var(--line-strong);
    border-radius:.65rem; color:var(--ink-soft); background:var(--surface); font-size:.8rem; font-weight:600;
  }
  .role-btn:hover, .role-btn.armed, .hub-toggle:hover, .hub-toggle[aria-pressed=true], .manage[aria-expanded=true] {
    border-color:var(--accent); background:var(--accent-soft); color:var(--accent-ink);
  }
  .manage { color:var(--accent-ink); }
  .leave-row { display:flex; align-items:center; flex-wrap:wrap; gap:.4rem .8rem; margin-top:1rem; }
  .leave-row .hint { flex:1 1 12rem; margin:0; }
  .leave { color:var(--ink-soft); border:1px solid transparent; background:transparent; font-weight:600; gap:.42rem; padding:.48rem .35rem; font-size:.85rem; border-radius:.5rem; }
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
  .hub-list { flex-wrap:wrap; gap:.4rem; margin:.85rem 0; }
  .hub-toggle { text-align:left; max-width:100%; overflow-wrap:anywhere; }
  .fleet-venue { margin-top:1rem; padding-top:.7rem; border-top:1px solid var(--line); }
  .fleet-venue summary { cursor:pointer; font-size:.89rem; font-weight:600; }
  .key-block { border-top:1px solid var(--line); padding-top:1rem; margin-top:1rem; }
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
  .hub-apply {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
    margin-top: 0.4rem;
  }
  .hub-redundancy {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.78rem;
    color: var(--ink-soft);
  }
  .hub-redundancy input {
    width: 4.5rem;
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    color: var(--ink);
    font: inherit;
    padding: 0.25rem 0.45rem;
  }
  .hint-inline {
    font-size: 0.78rem;
    color: var(--ink-soft);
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
  .pc-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.9rem;
    cursor: pointer;
    user-select: none;
  }
  .claiming > button { margin:.55rem 0; }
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
  .claim-unavailable {
    margin-bottom: 0;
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

  @container (max-width: 28rem) {
    header { gap:.6rem; margin-right:0; }
    .banner { flex-wrap:wrap; padding:.9rem; gap:.75rem; }
    .add { width:100%; justify-content:center; }
    .art { width:4.6rem; height:3.4rem; }
    .monitor { width:3.9rem; }
    .phone { width:2.7rem; }
    .fleet-members summary { gap:.45rem; font-size:.86rem; padding:.85rem .75rem; }
    .fleet-members small { font-size:.74rem; }
    .name-label { flex-basis:100%; }
    .mfa-kv { display:flex; flex-direction:column; align-items:stretch; }
    .mfa-recovery { grid-template-columns:minmax(0,1fr); }
  }
</style>
