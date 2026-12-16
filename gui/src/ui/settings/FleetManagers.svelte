<script lang="ts">
  import { onMount, tick } from "svelte";
  import { browseFleet, rememberRoute, takeManagedTarget, type ManagedPage as Page } from "../../managed-controls.svelte";
  import { app } from "../../store.svelte";
  import { fleetManagement } from "../../tauri";

  import ManagerBridge from "./ManagerBridge.svelte";
  import RemoteClaimForm from "./RemoteClaimForm.svelte";
  import { fleetLabel, managedRequest, routeKey, type Contact, type Link } from "../../claim-destinations";
  interface Policy { home: Contact; grants: Link[]; inactive: string[]; destinations: Link[] }
  type Device = Page["devices"][number];
  type Action = "claim" | "evict" | "promote" | "demote";
  const verbs = {claim: "Claim", evict: "Remove", promote: "Make manager", demote: "Make member"};
  const owner = $derived(app.myFleetRole === "owner");
  const signers = $derived((app.ownedFleet?.members ?? []).filter(m =>
    ["owner", "manager"].includes(app.fleetRoleOf(m.device) ?? "") && !app.isKvm(app.machineByAnyId(m.device))
  ));
  let mode = $state<"access" | "manage">("access");
  let gateway = $state("");
  let busy = $state(false);
  let error = $state("");
  let note = $state("");
  let policy = $state<Policy | null>(null);
  let page = $state<Page | null>(null);
  let route = $state<Link[]>([]);
  let action = $state<{op:Action; device:Device} | null>(null);
  let code = $state("");
  let include = $state(false);
  let candidate = $state<Contact | null>(null);
  let offer = $state("");
  let adding = $state(false);
  let removing = $state("");
  let open = $state(false);
  let panel: HTMLDetailsElement;
  onMount(() => {
    const target = takeManagedTarget();
    if (!target) return;
    mode = "manage";
    gateway = target.gateway;
    route = target.route;
    open = true;
    void run(refresh);
    void tick().then(() => {
      panel?.querySelector("summary")?.focus({preventScroll:true});
      panel?.scrollIntoView({block:"start"});
    });
  });
  const choices = $derived(signers.filter(m => mode === "access" || app.fleetRoleOf(m.device) === "owner"));
  function fingerprint(c: Contact) { return c.fleet.slice(0,8) + " · " + c.peer.slice(0,8); }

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
    code = removing = "";
    candidate = action = null;
  }
  async function browse(next: Link[]) {
    const result = await browseFleet({gateway, route:next});
    rememberRoute({gateway, route:next});
    page = result;
    route = next;
    resetForm();
  }
  async function refresh() {
    if (!gateway) throw new Error("Choose an online owner device.");
    if (mode === "manage") return browse(route);
    policy = await fleetManagement<Policy>({kind:"settings",gateway,edit:{op:"settings"}});
    resetForm();
  }
  function select(next: "access" | "manage", device?: string) {
    if (busy) return;
    mode = next;
    gateway = device ?? (owner ? app.localId : signers.find(m => app.fleetRoleOf(m.device)==="owner")?.device ?? "");
    route = [];
    policy = page = null;
    resetForm();
    void run(refresh);
  }
  function change(edit: Record<string, unknown>) {
    void run(async () => {
      await fleetManagement({kind:"settings", gateway, edit});
      resetForm();
      await refresh();
      note = edit.op === "remove" ? "Access removed. Existing membership changes remain." : "Saved.";
    });
  }
  function openDevice(device:Device) {
    if (app.managedAccess(device.id)) {
      app.focusNode(device.id);
      return;
    }
    const target=route.at(-1);
    if (!target || target.contact.fleet!==page?.home.fleet || device.role==="available" || device.fixed) return;
    void run(async()=>{
      await fleetManagement({kind:"connect",gateway,route:route.map(l=>l.id),destination:target.contact.fleet,device:device.id});
      // Allow the new private session to advertise its endpoints before focusing it.
      for(let i=0;i<60;i++) {
        if (!panel?.isConnected) return;
        if (app.managedAccess(device.id) && app.machineByAnyId(device.id)?.online) {
          app.focusNode(device.id);
          return;
        }
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      throw new Error("Waiting for the device. Check that both devices are online and up to date, then try again.");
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
</script>

<details class="managers" bind:this={panel} bind:open ontoggle={(e) => {
  if (e.currentTarget.open && !busy && !route.length && !policy && !page) select(owner ? "access" : "manage");
}}>
  <summary><span>External managers</span><small>Fleet-to-fleet access</small></summary>
  {#if open}
    <div class="body">
      {#if owner}
        <div class="switch">
          <button disabled={busy} aria-pressed={mode==="access"} onclick={()=>select("access")}>Who can manage us</button>
          <button disabled={busy} aria-pressed={mode==="manage"} onclick={()=>select("manage")}>Fleets we manage</button>
        </div>
      {/if}
      <div class="line">
        <label class="grow">{mode==="access" ? "Sign changes on" : "Connect through"}
          <select value={gateway} disabled={busy} onchange={(e)=>select(mode,e.currentTarget.value)}>
            {#if !choices.some(m=>app.isMe(m.device)) && owner}<option value={app.localId}>This device</option>{/if}
            {#each choices as m (m.device)}
              <option value={app.isMe(m.device) ? app.localId : m.device}>
                {app.isMe(m.device) ? "This device" : app.deviceLabel(m.device,m.label) || m.device.slice(0,10)} · {app.fleetRoleOf(m.device)}
              </option>
            {/each}
          </select>
        </label>
        <button disabled={busy} onclick={()=>run(refresh)}>Refresh</button>
      </div>
      {#if mode==="access" && policy}
        <p>Linked fleets get device access, including Remote Control, Terminal and files. They can manage members and managers. Only your owners can change ownership or grant external access.</p>
        <p>Off pauses just the private bridge. Remove the grant to end access on every route.</p>
        {#each policy.grants as link (link.id)}
          <div class="entry">
            <div class="line">
              <div class="grow"><strong>{link.contact.name || "Unnamed fleet"}</strong>
                <small>{fingerprint(link.contact)} {policy.inactive.includes(link.id) ? "· Inactive · granting owner changed" : ""}</small>
              </div>
              {#if removing===link.id}
                <button disabled={busy} onclick={()=>removing=""}>Cancel</button>
                <button class="danger" disabled={busy} onclick={()=>change({op:"remove",id:link.id})}>Confirm removal</button>
              {:else}
                <button disabled={busy} onclick={()=>removing=link.id}>Remove</button>
              {/if}
            </div>
            <label class="check"><input type="checkbox" checked={link.include} disabled={busy || policy.inactive.includes(link.id)}
              onchange={(e)=>{const box=e.currentTarget; box.checked=link.include; change({op:"include",id:link.id,include:!link.include});}} />
              Include their managers</label>
            {#if link.device_access===false}
              <p>Older roster-only grant. Remove it and add the fleet again to enable device access.</p>
            {/if}
            <ManagerBridge {link} {busy} {change}/>
            {#if removing===link.id}<p>Stops future requests. Devices and managers they added will stay.</p>{/if}
          </div>
        {:else}
          <p>No external fleets manage you through this device.</p>
        {/each}
        {#if adding}
          <div class="entry">
            {#if !candidate}
              <label>Manager code
                <input class="field" type="text" autocomplete="off" spellcheck="false" placeholder="Paste code from the other fleet’s owner" bind:value={code} />
              </label>
              <p>Ask them to open Fleet → External managers → Fleets we manage and make a code.</p>
            {:else}
              <strong>{candidate.name || "Unnamed fleet"}</strong>
              <small>Confirm this identity with their owner · {fingerprint(candidate)}</small>
              <p>Trust this fleet’s owners with Remote Control, Terminal, files, Sites and device management. They can add or remove devices and managers. Only your owners can change ownership or external access.</p>
              <label class="check"><input type="checkbox" bind:checked={include} />Include their managers</label>
              <p>Includes managers they trust through other fleets, up to five links. Removing access leaves earlier changes in place.</p>
            {/if}
            <div class="line end">
              <button disabled={busy} onclick={resetForm}>Cancel</button>
              {#if candidate}
                <button class="primary" disabled={busy} onclick={()=>change({op:"add",code,include,device_access:true})}>Grant manager access</button>
              {:else}
                <button class="primary" disabled={!code.trim() || busy} onclick={()=>run(async()=>{candidate=await fleetManagement<Contact>({kind:"preview",code});})}>Review fleet</button>
              {/if}
            </div>
          </div>
        {:else}
          <button disabled={busy} class="primary" onclick={()=>adding=true}>+ Add external fleet</button>
          <small>Their owners get manager rights. “Include their managers” also admits managers from linked fleets.</small>
        {/if}
      {:else if mode==="manage"}
        {#if route.length && !page}
          {@const target = route[route.length - 1].contact}
          <div class="entry">
            <strong>{fleetLabel(target.name)}</strong><small>{fingerprint(target)}</small>
            {#if busy}
              <p>Checking manager access…</p>
            {:else}
              <p>Keep both linked devices online. Refresh to try a shared mesh, the bridge or their Connect Number.</p>
              <button onclick={()=>select("manage",gateway)}>← All managed fleets</button>
            {/if}
          </div>
        {:else if !route.length}
          <p>The private bridge connects the linked devices. With it off, AMS can use a shared mesh or their Connect Number.</p>
        {/if}
        {#if owner && !route.length && app.isMe(gateway)}
          <div class="entry">
            <strong>Offer to manage another fleet</strong>
            <p>Give their owner this single-use code. Keep this device online to handle requests.</p>
            {#if offer}
              <input class="field" aria-label="Your manager code" value={offer} readonly onclick={(e)=>e.currentTarget.select()} />
              <small>Valid for 10 minutes · {page ? fingerprint(page.home) : ""}</small>
              <div class="line">
                <button disabled={busy} onclick={()=>run(async()=>{await navigator.clipboard.writeText(offer); note="Copied.";})}>Copy code</button>
                <button disabled={busy} onclick={()=>run(async()=>{await fleetManagement({kind:"cancel"});offer="";})}>Cancel code</button>
              </div>
            {:else}
              <button disabled={busy} onclick={()=>run(async()=>{ offer=(await fleetManagement<{code:string}>({kind:"invite"})).code; })}>Make manager code</button>
            {/if}
          </div>
        {/if}
        {#if page}
          {#if route.length}
            <div class="line">
              <button disabled={busy} onclick={()=>run(()=>browse(route.slice(0,-1)))}>← Back</button>
              <div class="grow"><strong>{fleetLabel(page.home.name)}</strong><small>{fingerprint(page.home)}</small></div>
            </div>
            {#key routeKey({ gateway, route })}
              <RemoteClaimForm fixed={{ gateway, route }} />
            {/key}
            {#each page.devices as device (device.id)}
              <div class="entry">
                <div class="line">
                  <div class="grow"><strong>{device.label || device.id.slice(0,12)}</strong>
                    <small>{device.role==="controller" ? "Manager" : device.role==="available" ? "Ready to claim" : device.role}
                      {device.signer ? " · Signing device" : ""} · {device.id.slice(0,8)}</small>
                  </div>
                  {#if device.role!=="available" && !device.fixed}
                    <button disabled={busy} class="primary" onclick={()=>openDevice(device)}>{app.managedAccess(device.id)?"Show device":"Connect"}</button>
                    {#if app.managedAccess(device.id)}
                      <button disabled={busy} onclick={()=>run(async()=>{await fleetManagement({kind:"disconnect",device:device.id});})}>Disconnect</button>
                    {/if}
                  {/if}
                  {#if device.role!=="owner" && !device.signer && action?.device.id!==device.id}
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
                {#if action?.device.id===device.id}
                  <div class="line">
                    <span class="grow">Confirm in {fleetLabel(page.home.name)} · {page.home.fleet.slice(0,8)}?</span>
                    <button disabled={busy} onclick={()=>action=null}>Cancel</button>
                    <button disabled={busy} class="primary" onclick={applyAction}>{action.op === "claim" ? "Claim into " + fleetLabel(page.home.name) : verbs[action.op]}</button>
                  </div>
                {/if}
              </div>
            {/each}
          {/if}
          {#if route.length < 5}
            {#each page.destinations.filter(d=>!route.some(r=>r.contact.fleet===d.contact.fleet)) as dest (dest.id)}
              <div class="entry">
              <div class="line">
                <button class="grow" disabled={busy} onclick={()=>run(()=>browse([...route,dest]))}>
                  {dest.contact.name || "Fleet"} · {dest.contact.fleet.slice(0,8)} →
                </button>
                {#if !route.length && owner}
                  {#if removing===dest.id}
                    <button class="danger" disabled={busy} onclick={()=>change({op:"forget",id:dest.id})}>Confirm forget</button>
                    <button disabled={busy} onclick={()=>removing=""}>Cancel</button>
                  {:else}
                    <button disabled={busy} onclick={()=>removing=dest.id}>Forget</button>
                  {/if}
                {/if}
              </div>
              {#if !route.length && owner}<ManagerBridge link={dest} {busy} {change}/>{/if}
              </div>
            {:else}
              {#if !route.length}<p>No managed fleets on this owner device. Refresh when their owner has added you.</p>{/if}
            {/each}
          {/if}
        {/if}
      {/if}
      {#if error}<p class="danger" role="alert">{error}</p>{/if}
      <div aria-live="polite">{busy ? "Checking fleet access…" : note}</div>
    </div>
  {/if}
</details>

<style>
  .managers {margin: 14px 0; padding: 14px 16px; border-radius: 14px; border:1px solid #36314c; background:#12111e; color:#f4f2fa; overflow-wrap:anywhere}
  summary {cursor:pointer; font-weight:700; font-size:1.04em}
  summary::marker {color:#ff68b3}
  summary small {display:inline; margin-left:10px}
  .body,.entry {display:grid; gap:10px; min-width:0; margin-top:12px}
  .entry {padding:12px; border-radius:10px; border:1px solid #333147; background:#0c0b15; margin:0}
  .line,.switch,.check {display:flex; align-items:center; flex-wrap:wrap; gap:8px}
  .grow,.switch button {flex:1 1 140px; min-width:0}
  .line {align-items:end}
  .end {justify-content:flex-end}
  button,select,.field {font:inherit; min-height:32px; border-radius:8px; border:1px solid #39394f; padding:6px 10px; background:#1e1e30; color:inherit}
  select,.field {box-sizing:border-box; display:block; margin-top:5px; width:100%; background:#0a0912}
  button {cursor:pointer; font-weight:600}
  button:enabled:hover,button[aria-pressed=true] {border-color:#fe56b8; color:#ffd3eb; background:#3b1734}
  button.primary {background:#a70b60; border-color:#e43391; color:white; justify-self:start}
  button:disabled {opacity:.55; cursor:default}
  :focus-visible {outline:2px solid #65e1d7; outline-offset:2px}
  .check {cursor:pointer; font-weight:600}
  input {accent-color:#ff359b}
  small,p {display:block; font-weight:400; color:#c3c1d4; font-size:.93em; line-height:1.42; margin:0}
  .danger {color:#ff9195}
  [aria-live] {color:#66e2cf}
  [aria-live]:empty {display:none}
</style>
