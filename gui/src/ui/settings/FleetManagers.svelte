<script lang="ts">
  import FleetOption from "./FleetOption.svelte";
  import { onMount, tick } from "svelte";
  import { browseFleet, connectManagedDevice, rememberRoute, takeManagedTarget, type ManagedPage as Page } from "../../managed-controls.svelte";
  import { app } from "../../store.svelte";
  import { fleetManagement, fleetMfaDisable, fleetMfaStatus } from "../../tauri";

  import Icon from "../tasks/Icon.svelte";
  import { canonicalNodeId } from "../../device-presence";
  import ManagerBridge from "./ManagerBridge.svelte";
  import RemoteClaimForm from "./RemoteClaimForm.svelte";
  import { fleetLabel, managedRequest, routeKey, type Contact, type Link } from "../../claim-destinations";
  interface Policy { share_sync_pending?: string[]; roster?: {groups:Record<string,string[]>;pending:string[]}; home: Contact; host_version?: string; grants: Link[]; inactive: string[]; destinations: Link[] }
  type Device = Page["devices"][number];
  type Action = "claim" | "evict" | "promote" | "demote";
  const verbs = {claim: "Claim", evict: "Remove", promote: "Make manager", demote: "Make member"};
  const owner = $derived(app.myFleetRole === "owner");
  const signers = $derived((app.ownedFleet?.members ?? []).filter(m =>
    ["owner", "manager"].includes(app.fleetRoleOf(m.device) ?? "") && !app.isKvm(app.machineByAnyId(m.device))
  ));
  let mode = $state<"access" | "manage">("manage");
  let gateway = $state("");
  let busy = $state(false);
  let error = $state("");
  let note = $state("");
  let page = $state<Page | null>(null);
  let route = $state<Link[]>([]);
  let action = $state<{op:Action; device:Device} | null>(null);
  let backups = $state<string[]>([]);
  let remoteTarget = $state("");
  const remoteHosts = $derived(page?.devices.filter(d => d.bridge_target && !d.fixed && !d.signer) ?? []);
  let code = $state("");
  let include = $state(false);
  let candidate = $state<Contact | null>(null);
  let securityCode = $state("");
  const localBridge = $derived(app.isMe(gateway));
  const needsCode = $derived(localBridge && app.fleetMfaEnrolled);
  let offer = $state("");
  let adding = $state(false);
  let removing = $state("");
  let open = $state(false);
  let panel = $state<HTMLDetailsElement>();
  onMount(() => {
    const target = takeManagedTarget();
    if (!target) return;
    mode = target.access && owner ? "access" : "manage";
    gateway = target.gateway;
    route = target.route;
    open = true;
    void run(refresh);
    void tick().then(() => {
      panel?.querySelector("summary")?.focus({preventScroll:true});
      panel?.scrollIntoView({block:"start"});
    });
  });
  const hosts = $derived.by(() => {
    const rows = signers.map(m => ({
      id: canonicalNodeId(m.device),
      label: app.deviceLabel(m.device, m.label) || m.device.slice(0,10),
      role: app.fleetRoleOf(m.device),
      online: app.isMe(m.device) || app.machineByAnyId(m.device)?.online === true,
    }));
    if (!rows.some(row => app.isMe(row.id))) {
      rows.unshift({ id:canonicalNodeId(app.localId), label:"This device", role:app.myFleetRole, online:true });
    }
    return rows.sort((a,b)=>Number(app.isMe(b.id))-Number(app.isMe(a.id)) || a.label.localeCompare(b.label));
  });
  function hostName(id: string) {
    return hosts.find(h => h.id===canonicalNodeId(id))?.label || id.slice(0,10);
  }
  function bridgeHost(id: string) {
    const host = hosts.find(h => h.id === id);
    return {id, label:host?.label ?? hostName(id), role:host?.role, online:host?.online ?? false,
      version: policies.find(p => p.home.peer === id)?.host_version};
  }
  let { externalGrant = $bindable(false), checkingGrants = $bindable(false) }: {
    externalGrant?: boolean; checkingGrants?: boolean;
  } = $props();
  export function checkGrants() {
    if (!checking && !busy && owner) void list();
  }
  let policies = $state<Policy[]>([]);
  let missing = $state<string[]>([]);
  let loaded = $state(false);
  const checking = $derived(checkingGrants);
  let revision = 0;
  const grants = $derived(policies.flatMap(p=>p.grants.map(link=>({ link, host:p.home.peer, inactive:p.inactive.includes(link.id) }))));
  const destinations = $derived(policies.flatMap(p=>p.destinations.map(link=>({ link, host:p.home.peer, inactive:false }))));
  const rows = $derived(mode==="manage" ? destinations : grants);
  let details = $state("");
  let operation = $state("");
  const offline = $derived(hosts.filter(h=>!h.online));
  const current = $derived(route.at(-1)?.contact);
  function fingerprint(c: Contact) { return c.fleet.slice(0,8) + " · " + c.peer.slice(0,8); }

  // Look up this fleet's eligible hosts only on open or explicit refresh.
  // An unreachable host shouldn't block the other rosters or erase a link.
  async function list() {
    const ticket = ++revision;
    const queue = hosts.filter(h => h.online);
    checkingGrants = true;
    missing = [];
    policies = [];
    loaded = false;
    async function next() {
      for (let row; (row = queue.shift());) {
        if (ticket !== revision || !panel?.isConnected) return;
        const gateway = row.id;
        try {
          const result = owner
            ? await fleetManagement<Policy>({kind:"settings",gateway,edit:{op:"settings"}})
            : { ...await browseFleet({gateway,route:[]}), grants:[], inactive:[] };
          if (ticket !== revision) return;
          if (canonicalNodeId(result.home.peer)!==gateway) throw new Error("Unexpected bridge host");
          policies = [...policies,result].sort((a,b)=>hostName(a.home.peer).localeCompare(hostName(b.home.peer)));
        } catch { if (ticket === revision) missing.push(row.label); }
      }
    }
    await Promise.all(Array.from({length:Math.min(3,queue.length)},next));
    if (ticket === revision) {
      loaded = true;
      checkingGrants = false;
      externalGrant = grants.length > 0;
      if (details && !route.length) { await tick(); scrollToDetails(); }
    }
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    note = error = "";
    try { await work(); }
    catch (e) { error = String(e); }
    finally { busy = false; }
  }
  function resetForm() {
    adding = include = false;
    securityCode = code = removing = "";
    candidate = action = null;
    remoteTarget = "";
    backups = [];
  }
  async function browse(next: Link[]) {
    page = null;
    const result = await browseFleet({gateway, route:next});
    rememberRoute({gateway, route:next});
    page = result;
    route = next;
    resetForm();
  }
  async function refresh() {
    if (route.length) return browse(route);
    await list();
  }
  function select(next: "access" | "manage") {
    if (busy) return;
    mode = next;
    gateway = canonicalNodeId(app.localId);
    route = [];
    page = null;
    details = error = note = "";
    resetForm();
    if (!loaded && !checking) void list();
  }
  async function showBridge() {
    const key = canonicalNodeId(gateway) + ":" + route[0].id;
    select("manage");
    details = key;
    await tick();
    scrollToDetails();
  }
  function scrollToDetails() {
    panel?.querySelector(".selected")?.scrollIntoView({ block:"nearest" });
  }
  async function reviewGrant() {
    const contact = await fleetManagement<Contact>({kind:"preview",code});
    if (localBridge) {
      const security = await fleetMfaStatus();
      if (security.no_fleet || security.externally_managed == null) {
        throw Error("Couldn’t check the legacy authenticator. Check Always On and update this device before granting access.");
      }
      app.fleetMfaEnrolled = security.enrolled;
      app.fleetExternallyManaged = security.externally_managed;
    }
    candidate = contact;
  }

  // A manager code is an invitation, never a custody credential. Keep the
  // verified removal separate from any request that can leave this machine.
  async function turnOffAuthenticator() {
    if (!needsCode || !securityCode.trim() || !candidate || !owner) return;
    try {
      await fleetMfaDisable(securityCode.trim());
      app.fleetMfaEnrolled = false;
      note = "Legacy authenticator removed. Review the grant to finish.";
      await app.loadFleetMfa();
    } finally {
      securityCode = "";
    }
  }

  function change(edit: Record<string, unknown>, host = gateway) {
    void run(async () => {
      try {
        await fleetManagement({kind:"settings", gateway:host, edit});
      } finally {
        if (app.isMe(host)) await app.loadFleetMfa();
        await list();
      }
      resetForm();
      note = edit.op === "remove" ? "Access removed. Existing membership changes remain." : "Saved.";
    });
  }
  function openRoute(host:string, link:Link) {
    gateway = host;
    route = [link];
    page = null;
    void run(refresh);
  }
  function openDevice(device:Device) {
    if (app.managedAccess(device.id)) {
      app.focusNode(device.id);
      return;
    }
    const target=route.at(-1);
    if (!target || target.contact.fleet!==page?.home.fleet || device.role==="available") return;
    void run(async()=>{
      await connectManagedDevice({gateway,route},device.id,device.fixed);
      if (panel?.isConnected) app.focusNode(device.id);
    });
  }
  function applyAction() {
    const chosen = action;
    if (!chosen) return;
    void run(async () => {
      if (chosen.op === "claim") {
        await fleetManagement(managedRequest({ gateway, route }, { op: "claim", device: chosen.device.id }));
      } else {
        await fleetManagement({kind:"manage",gateway,route:route.map(l=>l.id),task:{op:chosen.op, device:chosen.device.id}});
      }
      action = null;
      await browse(route);
      note = chosen.op === "claim" ? "Claim sent. Refresh after the device accepts." : "Change submitted. Refresh to check the signed roster.";
    });
  }
  function moveRemote() {
    const target = remoteHosts.find(d=>d.id === remoteTarget);
    if (!page || route.length !== 1 || !target) return;
    const { fleet: destination, peer: source } = page.home;
    void run(async()=>{
      operation = "Moving the remote bridge…";
      try {
        await fleetManagement({kind:"manage",gateway,route:[route[0].id],
          task:{op:"relocate",destination,source,target:target.id}});
        page = null;
        route = [];
        resetForm();
        note = "Remote bridge moved to " + (target.label || target.id.slice(0,10)) + ". Reconnect any open sessions.";
        await list();
        void app.refreshNetworks();
      } finally { operation = ""; }
    });
  }
  function move(host:string,link:Link,target:string) {
    void run(async()=>{
      operation = "Moving the bridge to " + hostName(target) + "…";
      try {
        await fleetManagement({kind:"move",gateway:host,id:link.id,grant:mode==="access",target});
        details = "";
        note = "Bridge moved to " + hostName(target) + ". Reconnect any open sessions.";
      } finally {
        operation = "";
        await app.loadFleetMfa();
        await list();
        void app.refreshNetworks();
      }
    });
  }
</script>

<FleetOption section="managers" icon="users" title="External managers"
  description={owner ? "Choose who manages which fleet." : "Access fleets that trust your managers."}
  bind:panel bind:open ontoggle={expanded => {
    if (!expanded) securityCode = "";
    if (expanded && !busy && !route.length) {
      loaded = false;
      select(mode);
    }
  }}>
  {#if open}
    <div class="body">
      {#if route.length && current}
        <div class="line head">
          <button disabled={busy} onclick={()=>route.length===1 ? select("manage") : run(()=>browse(route.slice(0,-1)))}>
            <Icon name="back" size={14}/>{route.length===1?"All fleets":"Back"}
          </button>
          <div class="grow">
            <strong>{fleetLabel(current.name)}</strong>
            <small>Via {hostName(gateway)} · {fingerprint(current)}</small>
          </div>
          {#if owner && route.length===1}
            <button disabled={busy} onclick={showBridge}>Bridge</button>
          {/if}
          <button disabled={busy} onclick={()=>run(refresh)}><Icon name="refresh" size={15}/>Refresh</button>
        </div>
      {:else}
        <div class="line">
          {#if owner}
            <div class="switch" role="group" aria-label="Direction of access">
              <button disabled={busy} aria-pressed={mode==="manage"} onclick={()=>select("manage")}>Fleets we manage <b>{destinations.length}</b></button>
              <button disabled={busy} aria-pressed={mode==="access"} onclick={()=>select("access")}>Who manages us <b>{grants.length}</b></button>
            </div>
          {:else}
            <strong class="grow">Fleets we manage</strong>
          {/if}
          <button class="refresh" disabled={busy || checking} title="Refresh" aria-label="Refresh" onclick={()=>{note=error=""; void list();}}><Icon name="refresh" size={16}/></button>
        </div>
        {#if error}<p class="danger" role="alert">{error}</p>{/if}
        {#if owner && mode==="access"}
          {#each policies as policy}
            {@const waiting = (policy.share_sync_pending ?? []).filter(id=>!app.isKvm(app.machineByAnyId(id)))}
            {#if waiting.length}
              <details class="pending">
                <summary>{waiting.length} {waiting.length===1?"device hasn’t":"devices haven’t"} confirmed share cleanup with {hostName(policy.home.peer)}</summary>
                <p>{waiting.map(id=>app.deviceLabel(id,"") || id.slice(0,10)).join(", ")}</p>
                <p>Old shares may still work on these devices. Update AMS and reconnect them to the bridge host, then refresh here.</p>
              </details>
            {/if}
            {#each policy.roster?.pending ?? [] as id}
              <div class="line callout">
                <p class="grow">Roster withdrawal pending on {hostName(policy.home.peer)}. Offline backups may still agree on the previous roster grant. Reconnect them to finish.</p>
                <button disabled={busy} onclick={()=>change({op:"roster",id,peers:[]},policy.home.peer)}>Retry withdrawal</button>
              </div>
            {/each}
          {/each}
        {/if}
        {#each rows as {link,host,inactive} (host + ":" + link.id)}
          {@const key = host + ":" + link.id}
          {@const roster = policies.find(p=>p.home.peer===host)?.roster}
          {@const group = mode==="access" ? roster?.groups[link.id] : undefined}
          {@const eligible = hosts.filter(h=>h.id!==host && (h.role==="owner" || link.include))}
          {@const canBrowse = mode==="manage" && !link.moving}
          <div class="entry" class:selected={details===key}>
            <div class="line">
              <div class="grow">
                <strong>{fleetLabel(link.contact.name)}</strong>
                <small title={fingerprint(link.contact)}>
                  {#if link.moving}<span class="pending">Move pending</span>
                  {:else if inactive}<span class="pending">Grant inactive</span>
                  {:else if link.bridge==="off"}Bridge paused
                  {:else if link.bridge==="deleted"}Bridge deleted
                  {:else}<span class="on">Bridge on</span>{/if}
                  · Via {hostName(host)}{app.isMe(host) ? " (here)" : ""}
                </small>
              </div>
              {#if canBrowse}
                <button class="primary" disabled={busy} onclick={()=>openRoute(host,link)}>Devices <Icon name="next" size={14}/></button>
              {/if}
              {#if owner}
                {#if link.moving}
                  <button class="primary" disabled={busy} onclick={()=>link.moving && move(host,link,link.moving.target)}>Finish move to {hostName(link.moving.target)}</button>
                {:else}
                  <button disabled={busy} aria-expanded={details===key} onclick={()=>{
                    details = details===key ? "" : key; resetForm();
                  }}>{mode==="access"?"Access":"Bridge"} <span class="down"><Icon name="next" size={14}/></span></button>
                {/if}
              {/if}
            </div>
            {#if mode==="access"}
              <small>{link.include?"Owners and managers":"Owners only"} · {link.device_access===false ? "Roster only" : "Devices and roster"}</small>
            {/if}
            {#if details===key && owner && !link.moving}
              <div class="sub">
                {#if mode==="access"}
                  {#if inactive}<p class="pending">The owner who granted access has changed. Review this grant.</p>{/if}
                  <label class="check"><input type="checkbox" checked={link.include} disabled={busy || inactive || !!group}
                    onchange={(e)=>{e.currentTarget.checked=link.include; change({op:"include",id:link.id,include:!link.include},host);}} />
                    Include their managers</label>
                  <p>This includes managers they trust through other fleets.{link.pin?.manager ? " Turning it off blocks their manager-hosted bridge until it returns to an owner." : ""}</p>
                  {#if link.device_access===false}
                    <p>This older grant covers the roster only. Pair again to grant device access.</p>
                  {/if}
                {/if}
                {#if mode==="access" && roster && !roster.pending.includes(link.id)}
                  {#if group}
                    <div class="line">
                      <div class="grow"><strong>Roster failover · {Math.floor((group.length+1)/2)+1} of {group.length+1}</strong>
                        <small>{[host,...group].map(hostName).join(" · ")}</small>
                        <p>Turn off failover before changing permissions or moving either end.</p>
                      </div>
                      <button disabled={busy} onclick={()=>change({op:"roster",id:link.id,peers:[]},host)}>Turn off failover</button>
                    </div>
                  {:else if !inactive && (link.bridge ?? "on")==="on" && bridgeHost(host).role==="owner"}
                    <details>
                      <summary>Roster failover · Off</summary>
                      <p>Choose two to six other computers that stay online. A majority must agree on each backup read. Changes and device access still require {hostName(host)}.</p>
                      {#each eligible as candidate (candidate.id)}
                        <label class="check"><input type="checkbox" bind:group={backups} value={candidate.id}
                          disabled={busy || !candidate.online || (backups.length>=6 && !backups.includes(candidate.id))} />
                          {candidate.label} · {candidate.role}{candidate.online?"":" · offline"}</label>
                      {/each}
                      {#if eligible.length<2}
                        <small>This fleet needs three eligible computers, including the bridge host.</small>
                      {:else}
                        <button disabled={busy || backups.length<2 || backups.some(id=>!eligible.some(h=>h.id===id && h.online))}
                          onclick={()=>change({op:"roster",id:link.id,peers:backups},host)}>Enable roster failover</button>
                      {/if}
                    </details>
                  {/if}
                {/if}
                <ManagerBridge {link} busy={busy || !!group} change={(edit)=>change(edit,host)}
                  source={bridgeHost(host)} grant={mode==="access"}
                  targets={inactive ? [] : hosts.filter(h=>h.id!==host && (h.role==="owner" || mode==="manage" || link.include)).map(h=>bridgeHost(h.id))}
                  move={inactive ? undefined : (to)=>move(host,link,to)} />
                <div class="line">
                  <small class="grow">Fleet · device ID &nbsp; {fingerprint(link.contact)}</small>
                  {#if removing===key}
                    <button disabled={busy} onclick={()=>removing=""}>Cancel</button>
                    <button class="danger" disabled={busy} onclick={()=>change({op:mode==="access"?"remove":"forget",id:link.id},host)}>
                      {mode==="access"?"Confirm removal":"Confirm forget"}
                    </button>
                  {:else}
                    <button class="danger" disabled={busy} onclick={()=>removing=key}>{mode==="access"?"Remove access":"Forget fleet"}</button>
                  {/if}
                </div>
                {#if removing===key}
                  <p>{mode==="access"?"Stops new requests on every route. Existing membership changes remain.":"Removes this saved destination. Only the other fleet can revoke the grant."}</p>
                {/if}
              </div>
            {/if}
          </div>
        {:else}
          {#if loaded && !busy && !adding && !offer}
            <p class="empty">{mode==="access"?"No external managers found on the devices checked.":"No managed fleets found on the devices checked."}</p>
          {/if}
        {/each}
        {#if loaded && (missing.length || offline.length)}
          <details class="unavailable">
            <summary>{missing.length+offline.length} {missing.length+offline.length===1 ? "host wasn’t checked" : "hosts weren’t checked"}</summary>
            {#if offline.length}<p>Offline · {offline.map(h=>h.label).join(", ")}</p>{/if}
            {#if missing.length}<p>No reply · {missing.join(", ")}. Check that AMS is up to date and refresh.</p>{/if}
          </details>
        {/if}
      {/if}
      {#if mode==="access"}
        {#if adding}
          <div class="entry">
            {#if !candidate}
              <label>Host the bridge on
                <select bind:value={gateway} disabled={busy}>
                  {#each hosts as host}
                    <option value={host.id} disabled={!host.online}>{host.label} · {host.role}{host.online?"":" · offline"}</option>
                  {/each}
                </select>
              </label>
              <label>Manager code
                <input class="field" type="text" autocomplete="off" spellcheck="false" placeholder="Paste code from the other fleet’s owner" bind:value={code} />
              </label>
              <p>Ask them to open Fleet → External managers → Fleets we manage and make a code.</p>
            {:else}
              <strong>{candidate.name || "Unnamed fleet"}</strong>
              {#if needsCode}
                <div class="security-warning" role="alert">
                  <strong>Remove the legacy authenticator to allow external management</strong>
                  <p>This only removes the external authenticator for this device. Canceling the grant afterward will not restore it. Fleet Authenticator rules in Security still apply.</p>
                  <label>Current external authenticator or recovery code
                    <input class="field" type="password" autocomplete="one-time-code" bind:value={securityCode} disabled={busy} />
                  </label>
                </div>
              {:else if !localBridge}
                <p class="pending">If a legacy authenticator is active at {hostName(gateway)}, turn it off there first. Its code stays on that device.</p>
              {:else}
                <p>Fleet Authenticator rules in Security still apply to roster changes.</p>
              {/if}
              <small>Confirm this identity with their owner · {fingerprint(candidate)}</small>
              <p>Trust this fleet’s owners with Remote Control, Terminal, files, services and device management. They can add or remove devices and managers. Only your owners can change ownership or external access.</p>
              <p>Granting access permanently replaces shares from your devices to this fleet as they sync. Removing management won’t bring those shares back. Their shares to you are separate.</p>
              <label class="check"><input type="checkbox" bind:checked={include} />Include their managers</label>
              <p>Includes managers they trust through other fleets, up to five links. Removing access leaves earlier changes in place.</p>
            {/if}
            <div class="line end">
              <button disabled={busy} onclick={resetForm}>Cancel</button>
              {#if candidate && needsCode}
                <button class="danger" disabled={busy || !securityCode.trim()} onclick={()=>run(turnOffAuthenticator)}>Remove legacy authenticator</button>
              {:else if candidate}
                <button class="primary" disabled={busy} onclick={()=>change({op:"add",code,include,device_access:true})}>Grant manager access</button>
              {:else}
                <button class="primary" disabled={!code.trim() || busy} onclick={()=>run(reviewGrant)}>Review fleet</button>
              {/if}
            </div>
          </div>
        {:else}
          <div class="line callout">
            <p class="grow">Have a code from another fleet’s owner? Review their access before granting it.</p>
            <button disabled={busy} class="primary" onclick={()=>{gateway=canonicalNodeId(app.localId); adding=true;}}><Icon name="add" size={16}/>Add external fleet</button>
          </div>
        {/if}
      {:else}
        {#if route.length && !page && !busy}
          <p>Check that both bridge hosts are online and refresh to try again.</p>
        {/if}
        {#if owner && !route.length}
          <div class="line callout">
            <div class="grow">
              <strong>Manage another fleet</strong>
              <p>Give its owner a one-time code. This device will host your end of the bridge. To manage each other, each fleet’s owner must approve a separate code under Who manages us.</p>
            </div>
            {#if offer}
              <input class="field" aria-label="Your manager code" value={offer} readonly onclick={(e)=>e.currentTarget.select()} />
              <small class="grow">Valid for 10 minutes</small>
              <button disabled={busy} onclick={()=>run(async()=>{await fleetManagement({kind:"cancel"});offer="";})}>Cancel code</button>
              <button class="primary" disabled={busy} onclick={()=>run(async()=>{await navigator.clipboard.writeText(offer); note="Copied.";})}><Icon name="copy" size={15}/>Copy code</button>
            {:else}
              <button class="primary" disabled={busy} onclick={()=>run(async()=>{ offer=(await fleetManagement<{code:string}>({kind:"invite"})).code; })}><Icon name="add" size={16}/>Make manager code</button>
            {/if}
          </div>
        {/if}
        {#if page && route.length}
            {#if page.validator}
              <div class="line callout">
                <div class="grow"><strong>Read-only roster</strong>
                  <p>Confirmed live through {page.devices.find(d=>d.id===page?.validator)?.label || page.validator.slice(0,10)}. Reconnect the bridge host for changes or device access.</p>
                </div>
              </div>
            {:else if route.length===1 && remoteHosts.length}
              <div class="callout">
                <div class="line">
                  <div class="grow"><strong>Remote bridge</strong>
                    <small>Hosted by {page.devices.find(d=>d.signer)?.label || page.home.peer.slice(0,10)}</small>
                  </div>
                  <select class="field" aria-label="New remote bridge host" disabled={busy} bind:value={remoteTarget}>
                    <option value="">Choose a new host…</option>
                    {#each remoteHosts as host (host.id)}
                      <option value={host.id}>{host.label || host.id.slice(0,10)} · {host.role==="controller"?"Manager":"Owner"} · {host.id.slice(0,8)}</option>
                    {/each}
                  </select>
                </div>
                {#if remoteTarget}
                  <div class="line">
                    <small class="grow">Both hosts must be online. This closes active sessions and keeps the same grant and permissions.</small>
                    <button disabled={busy} onclick={()=>remoteTarget=""}>Cancel</button>
                    <button class="primary" disabled={busy} onclick={moveRemote}>Move remote bridge</button>
                  </div>
                {/if}
              </div>
            {/if}
            {#if !page.validator}
              {#key routeKey({ gateway, route })}
                <RemoteClaimForm fixed={{ gateway, route }} />
              {/key}
            {/if}
            {#each page.devices as device (device.id)}
              <div class="entry">
                <div class="line">
                  <span class="computer"><Icon name={device.role==="available" ? "claim" : "remote"} size={19}/></span>
                  <div class="grow"><strong>{device.label || device.id.slice(0,12)}</strong>
                    <small>{device.role==="controller" ? "Manager" : device.role==="available" ? "Ready to claim" : device.role}
                      {device.fixed ? " · Hardware KVM" : ""}{device.signer ? " · Signing device" : ""} · {device.id.slice(0,8)}</small>
                  </div>
                  {#if !page.validator && device.role!=="available" && (app.managedAccess(device.id) || (page.device_access!==false &&
                    device.device_access!==false && (!device.fixed || device.device_access===true)))}
                    <button disabled={busy} class="primary" onclick={()=>openDevice(device)}>{app.managedAccess(device.id)?"Show device":"Connect"}</button>
                    {#if app.managedAccess(device.id)}
                      <button disabled={busy} onclick={()=>run(async()=>{await fleetManagement({kind:"disconnect",device:device.id});})}>Disconnect</button>
                    {/if}
                  {/if}
                  {#if !page.validator && device.role!=="owner" && !device.signer && action?.device.id!==device.id}
                    {#if device.role==="available"}
                      <button disabled={busy} onclick={()=>action={op:"claim",device}}>Claim</button>
                    {:else}
                      {#if !device.fixed}
                        <button disabled={busy} onclick={()=>action={op:device.role==="member"?"promote":"demote",device}}>
                          {device.role==="member"?"Make manager":"Make member"}</button>
                      {/if}
                      <button disabled={busy} onclick={()=>action={op:"evict",device}}>Remove</button>
                    {/if}
                  {/if}
                </div>
                {#if !page.validator && action?.device.id===device.id}
                  <div class="line">
                    <span class="grow">Confirm in {fleetLabel(page.home.name)} · {page.home.fleet.slice(0,8)}?</span>
                    <button disabled={busy} onclick={()=>action=null}>Cancel</button>
                    <button disabled={busy} class="primary" onclick={applyAction}>{action.op === "claim" ? "Claim into " + fleetLabel(page.home.name) : verbs[action.op]}</button>
                  </div>
                {/if}
              </div>
            {/each}
          {#if route.length < 5}
            {#each page.destinations.filter(d=>!route.some(r=>r.contact.fleet===d.contact.fleet)) as dest (dest.id)}
              <button class="line" disabled={busy} onclick={()=>run(()=>browse([...route,dest]))}>
                {fleetLabel(dest.contact.name)} · {dest.contact.fleet.slice(0,8)} <Icon name="next" size={14}/>
              </button>
            {/each}
          {/if}
        {/if}
      {/if}
      {#if error && route.length}<p class="danger" role="alert">{error}</p>{/if}
      <div aria-live="polite">{busy ? operation || "Checking fleet access…" : checking && !route.length ? "Checking available hosts…" : note}</div>
    </div>
  {/if}
</FleetOption>

<style>
  .down { display:grid; place-items:center; transform:rotate(90deg) }
  [aria-expanded=true] .down {transform:rotate(-90deg)}
  .body,.entry,.sub {display:grid; gap:11px; min-width:0;grid-template-columns:minmax(0,1fr)}
  .body {font-size:.9rem}
  .entry,.callout {padding:13px; border-radius:12px; border:1px solid var(--line-strong); background:var(--bg)}
  .callout {background:var(--surface-2)}
  .selected {border-color:#6a5197}
  .sub {border-top:1px solid var(--line-strong);padding-top:12px}
  .line,.switch,.check {display:flex; align-items:center; flex-wrap:wrap; gap:9px}
  .grow,.switch {flex:1 1 165px; min-width:0}
  .switch {border-radius:11px; background:var(--bg); padding:3px; border:1px solid var(--line-strong); gap:3px}
  .switch button {flex:1 1 125px; min-width:0; color:var(--ink-soft); background:transparent; border-color:transparent}
  .switch b {font-size:.86em; padding:1px 6px; background:#ffffff12; border-radius:12px}
  .end {justify-content:flex-end}
  strong {font-size:1.07em;line-height:1.5}
  button,select,.field {font:inherit; min-height:34px; max-width:100%; border-radius:9px; border:1px solid var(--line-strong); padding:6px 11px; background:var(--surface-2); color:inherit}
  select,.field {box-sizing:border-box; display:block; margin-top:5px; width:100%; background:var(--bg)}
  button {cursor:pointer; font-weight:600; display:inline-flex; align-items:center; justify-content:center; gap:6px}
  button:enabled:hover,.switch button[aria-pressed=true],button[aria-expanded=true] {border-color:var(--accent); color:#ffd3eb; background:var(--accent-soft)}
  button.primary {color:var(--accent-ink);border-color:#87315e;background:#34132a}
  button.primary:hover {color:white}
  button.refresh {padding:9px}
  button:disabled {opacity:.65; cursor:default}
  :focus-visible {outline:2px solid #65e1d7; outline-offset:2px}
  .check {cursor:pointer; font-weight:600}
  input {accent-color:var(--accent)}
  small,p,.unavailable {display:block;font-weight:400;color:#c3c1d4;font-size:.94em;line-height:1.48;margin:0}
  .unavailable summary {cursor:pointer}
  .empty {padding:8px 4px;text-align:center}
  .on {color:var(--ok)}
  .on::before {content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:currentColor;vertical-align:2px;margin-right:6px}
  .computer {color:#ba9bff;display:flex;align-items:center;padding:7px;border-radius:10px;background:var(--violet-soft)}
  .security-warning { display:grid; gap:8px; border:1px solid color-mix(in srgb,var(--warn) 40%,transparent);
    background:color-mix(in srgb,var(--warn) 7%,transparent); padding:12px; border-radius:10px; }
  .security-warning strong,.pending {color:var(--warn)}
  .danger {color:#ff969d}
  [aria-live] {color:#66e2cf}
  [aria-live]:empty {display:none}
  @container (max-width:430px) {
    .body {padding:0 9px 10px}
    .entry,.callout {padding:10px}
    .grow {flex-basis:100%}
    .computer {display:none}
    .switch button {padding-inline:5px}
  }
</style>
