<script lang="ts">
  import { tick, untrack } from "svelte";
  import { matchesResource, readShareKey, resolveShare, type ShareTarget } from "../../sharing-target";
  import { sharedFolders } from "../../app-folders";
  import { SvelteSet } from "svelte/reactivity";
  import { fleetColor } from "../../fleet-grid";
  import { fleetOverview, managementLabel, managementDetail, withManagement, type Management, type Fleet, type Group, type ShareRow } from "../../sharing-overview";
  import { sharingManagement } from "../../sharing-management.svelte";
  import { reviewManagement } from "../../managed-controls.svelte";
  import SharingMap from "./SharingMap.svelte";
  import BrowserShares from "./BrowserShares.svelte";
  import { app, canonicalNodeId as canon } from "../../store.svelte";
  import { clipboardWrite, sharingConnection, pickDriveFolder, shareFolderFrom } from "../../tauri";
  import { useSupportNumber } from "../../support-number.svelte";
  import { displayName, isAppNode, type MeshNode } from "../../types";
  import { sharingDirectory } from "../../fleet-groups";
  import { connectDisplay, type Item } from "./catalog";
  import { choices, itemCount } from "../../device-shares";
  import { diffSelection, toggleChoice, type Draft, type Choice } from "../../sharing-grid";
  import Icon from "./Icon.svelte";
  import ShareEditor from "../ShareEditor.svelte";
  import ShareSourcePicker from "../ShareSourcePicker.svelte";
  import ShareReview from "../ShareReview.svelte";
  import { accessDetail, addedAccess, sensitiveAccess } from "../../share-access";
  import RemoteFolderPicker from "../RemoteFolderPicker.svelte";
  import "./sharing.css";

  import ConnectFleet from "./ConnectFleet.svelte";

  let connecting = $state<"find" | "requests" | null>(null);
  let { initial, inline }: { initial?: Item; inline: boolean } = $props();
  const number = useSupportNumber();
  const request = $derived.by(():ShareTarget | undefined=>{
    const explicit=readShareKey(app.taskLocation.selected);
    if (!initial?.partner) return explicit;
    const {partner,grant}=initial;
    if (initial.filter==="With you") {
      // A legacy bundle may contain a device that has since moved fleets.
      const record=app.sharingRecords.find(p=>p.person.id===partner);
      const host=record?.sharedWithYou.find(r=>r.grant.id===grant)?.grant.capability?.split(":")[0];
      return host ? {peer:canon(host),source:canon(host),grant,direction:"inc"} : {partner,grant,direction:"inc"};
    }
    return {partner,grant,direction:grant ? "out" : undefined};
  });
  let focus = $state<ShareTarget>();
  let focusFleet = $state("");
  let requestedPeer = $state("");
  let linkedNotice = $state("");
  let selected = $state("");
  let searching = $state("");
  let more = $state("");
  let device = $state("");
  let reviewing = $state(false);
  let pending = $state(false);
  let picking = $state<Draft>();
  let drafts = $state<Record<string,Draft>>({});
  let undo = $state<Record<string,Draft>>({});
  let notice = $state("");
  let removing = $state(false);
  let forget = $state("");
  const count = (n: number) => n + (n === 1 ? " item" : " items");
  const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase();
  const directory = $derived(sharingDirectory(app.webShares));
  let publishing = $state(false);
  const recipients = $derived(app.webPeers.filter(id => !app.isMe(id) && !app.isFleetMember(id)));
  function showPublication(grant:string) {
    const fleet = connections.find(c => c.sent.some(row => row.grant.id === grant));
    if (fleet) void follow(fleet, {fleet:fleet.id, direction:"out", grant});
  }
  const management = sharingManagement();
  const connections = $derived(withManagement(directory.connections,management()));
  const requestedFleet = $derived(request && resolveShare(connections,request));
  let archive = $state(false);
  const hiddenCount = $derived(connections.reduce((sum,c)=>sum+itemCount(c.dismissed),0));
  const dismissed = $derived(archive && hiddenCount > 0);
  const received = (c:Fleet) => dismissed ? c.dismissed : c.incoming;
  function showDismissed(value:boolean) {
    archive=value;
    closePanel();
    map = showRisks = false;
    searching="";
  }
  function showFleet(id: string) {
    showDismissed(false);
    connecting = null;
    void reveal(id);
  }
  async function visibility(groups: Group[]) {
    if (dirty) return;
    const action = dismissed ? "restore" : "dismiss";
    const items = groups.flatMap(g=>g.items.flatMap(item=>item.rows.map(r=>({source:g.source,id:r.grant.id}))));
    pending=true;
    try {
      await sharingConnection({action,items});
      await app.refreshSession();
      if (!hiddenCount) archive=false;
      app.toast("ok",count(itemCount(groups))+(action==="dismiss" ? " dismissed for your fleet" : " restored for your fleet"));
    } catch(e) {app.toast("warn",String(e));}
    finally {pending=false;}
  }
  function labelFor(id: string) {
    const n = app.machineByAnyId(id);
    return n ? displayName(n) : app.deviceLabel(id) || id.slice(0,10) + "…";
  }
  function openResource(node: MeshNode | undefined, item: Group["items"][number]) {
    if (!node?.online) return;
    if (item.kind === "remote" && app.consoleAccess(node).remote) return () => connectDisplay(node);
    if (item.kind === "terminal" && app.consoleAccess(node).terminal) return () => app.openTerminal(node.id);
    if (item.kind === "files") {
      const id = item.rows[0].grant.capability?.split(":folder:")[1];
      if (id && app.browserWorkspace) return () => app.openBrowserDrive(node.id,id);
      if (id && app.sharedFoldersFrom(node).some(folder => folder.id === id)) {
        return () => app.openTask("files", "Available", "folder:" + canon(node.id) + ":" + id);
      }
      if (app.filesAllowed(node)) return () => app.openFiles(node.id);
    }
    if (item.kind === "sites") {
      const id = item.rows[0].grant.capability?.split(":site:")[1];
      return () => app.openTask("sites", undefined, id ? "service:" + canon(node.id) + ":" + id : undefined);
    }
    return undefined;
  }
  // An incoming-only fleet can leave the list without blocking a future
  // outgoing share. Search still finds available recipients on the mesh.
  function listed(c: Fleet) {
    if (c.management || c.link || c.incoming.length || c.outgoing.length) return true;
    if (c.id === requestedFleet?.id) return true;
    return c.targets.length > 0 && !c.dismissed.length;
  }
  function inDirectory(c: Fleet) {
    return dismissed ? c.dismissed.length > 0 : listed(c) || (c.targets.length > 0 && !!searching.trim());
  }
  const finderFleets = $derived(connections.filter(c => c.id !== "mine" && !c.managementOnly && listed(c)).map(c => ({
    key: c.id, title: c.name, hint: directory.hints.get(c.id),
    peers: c.devices.map(d => ({id:d.id, online:!!d.node?.online})),
  })));
  const filtered = $derived(connections.filter(c => {
    // A live rename or grant refresh must not strand changes behind a search.
    if (dirty && c.id === selected) return true;
    if (!inDirectory(c)) return false;
    const terms = [c.name, directory.hints.get(c.id), c.link?.number, directOnly(c) ? "Visibility" : "",
      ...(Object.values(c.management ?? {}).map(managementLabel)),
      ...c.devices.map(d => d.node ? displayName(d.node) : d.label), ...c.partners.map(p => p.name),
      ...[...(dismissed ? [] : c.outgoing),...received(c)].flatMap(g => [labelFor(g.source),...g.items.map(i => i.label)])];
    return terms.join(" ").toLowerCase().includes(searching.trim().toLowerCase());
  }));
  const views = $derived.by(() => {
    const colors = new Map(connections.map((c,i) => [c.id,fleetColor(c.id,i)]));
    return filtered.map(c => ({ ...fleetOverview(c,directory.hints.get(c.id),colors.get(c.id)!,dismissed),
      visibility: !dismissed && directOnly(c) ? () => manage(c, "routes") : undefined }));
  });
  const managementRisks = $derived(views.flatMap(v=>v.management?.out ? [{fleet:v.fleet,link:v.management.out}] : []));
  const alerts = $derived([...managementRisks,...views.flatMap(v => v.alerts)]);
  function review(link: Management) {
    if (!dirty) reviewManagement(link.target,link.side==="out");
  }
  const welcome = $derived(!filtered.length && !searching && !hiddenCount);
  const current = $derived(connections.find(c => c.id === selected));
  let map = $state(false);
  const overview = $derived(map && !dismissed);
  let width = $state(0);
  const compact = $derived(width <= 730);
  const expanded = new SvelteSet<string>();
  let showRisks = $state(false);
  let access = $state(false);
  let root: HTMLDivElement;
  let editor: ShareEditor | undefined = $state();

  function closePanel() {
    selected = device = notice = more = forget = requestedPeer = "";
    removing = reviewing = access = false;
    undo = drafts = {};
    picking = undefined;
  }

  async function reveal(id: string, editor = false) {
    map = false;
    expanded.add(id);
    await tick();
    if (!root?.isConnected) return;
    const row = [...root.querySelectorAll<HTMLElement>("[data-fleet]")].find(el => el.dataset.fleet === id);
    const target = editor ? row?.querySelector<HTMLElement>(".panel") : row;
    target?.scrollIntoView({block:"nearest", inline:"nearest"});
  }
  let handled = $state.raw<typeof app.taskLocation>();
  $effect(() => {
    const location = app.taskLocation;
    if (handled===location || dirty) return;
    if (!request) { focus=undefined; focusFleet=linkedNotice=""; return; }
    if (!requestedFleet) return;
    const target = request;
    const fleet = requestedFleet;
    handled = location;
    untrack(()=>void follow(fleet,target));
  });

  async function follow(c:Fleet, target:ShareTarget) {
    showFleet(c.id);
    focusFleet=c.id;
    focus=target;
    linkedNotice="";
    const side = target.direction;
    if (!side) return;
    if (c.management?.[side]) return;
    const groups = side==="inc" ? c.incoming : c.outgoing;
    const hit = groups.find(g=>g.items.some(item=>matchesResource(target,{direction:side,source:g.source,item})));
    if (target.grant && !hit) {
      linkedNotice="This permission is no longer listed. Review the current access below.";
      return;
    }
    if (side==="inc" || app.browserWorkspace) {
      if (side==="inc" && !hit && target.choice) linkedNotice="This resource isn’t listed in the current shares.";
      await tick();
      root?.querySelector<HTMLElement>(".port.linked")?.scrollIntoView({block:"nearest"});
      return;
    }
    const sourceId=hit?.source ?? target.source;
    const host=sourceId ? sources.find(n=>canon(n.id)===sourceId) : undefined;
    if (!host || c.managementOnly) {
      if (sourceId && !host) linkedNotice="The sharing device is unavailable. The fleet map shows its saved access.";
      return;
    }
    manage(c,"access",host.id);
    requestedPeer=target.peer ?? "";
    await tick();
    if (current?.id!==c.id || editing?.sender!==host.id) return;
    const option=editing.options.find(o=>target.grant ? o.grants.some(g=>g.id===target.grant) : o.key===target.choice);
    if (option || target.choice==="files") await editor?.revealChoice(option?.key ?? "files");
    else if (target.grant || target.choice) linkedNotice="This item is unavailable on the selected device. Review its current shares.";
  }
  $effect(() => {
    if (selected && (!current || (!dirty && access && current.management?.out)) && !pending) closePanel();
  });

  function toggleFleet(c: Fleet) {
    if (expanded.has(c.id)) {
      if (selected === c.id) {
        if (dirty) return;
        closePanel();
      }
      expanded.delete(c.id);
    } else {
      void reveal(c.id);
    }
  }

  function manage(c: Fleet, mode: "devices" | "access" | "routes", sender?: string) {
    if (dirty) return;
    if (mode==="access" && c.management?.out) return review(c.management.out);
    if (selected !== c.id) closePanel();
    selected = c.id;
    removing = false;
    access = mode === "access";
    more = access ? "" : mode;
    if (sender) device = sender;
    void reveal(c.id, true);
  }

  async function manageRow(row: ShareRow) {
    if (dirty) return;
    const node = sources.find(n => canon(n.id) === row.source);
    if (!node || app.browserWorkspace) return reveal(row.fleet.id);
    manage(row.fleet, "access", node.id);
    await tick();
    if (current?.id !== row.fleet.id || editing?.sender !== node.id) return;
    const ids = new Set(row.item.rows.map(r => r.grant.id));
    const option = editing.options.find(o => o.grants.some(g => ids.has(g.id)));
    if (option) await editor?.revealChoice(option.key);
  }

  function launch(row: ShareRow) {
    return openResource(app.machineByAnyId(row.source), row.item);
  }
  function hide(row: ShareRow) {
    return visibility([{source:row.source,items:[row.item]}]);
  }

  const online = (c: Fleet) => c.devices.filter(d => d.node?.online).length;
  function sharedMeshes(c: Fleet) {
    const live = c.devices.flatMap(d => d.node?.online ? [d.node] : []);
    // Wire IDs distinguish e.g. two different meshes both named "Home".
    // Older presence snapshots may only have labels.
    return app.normalNetworks.filter(net => !app.isFleetMesh(net) && live.some(n =>
      n.networkIds?.length ? n.networkIds.includes(net.network_id) :
        n.networks?.includes(app.meshLabel(net)))).map(net => app.meshLabel(net));
  }
  function directOnly(c:Fleet) {
    return !!c.link && !c.managementOnly && sharedMeshes(c).length === 0;
  }
  const routes = $derived(current ? sharedMeshes(current) : []);
  const routeName = $derived([current?.link && "Direct", routes.length && routes.length + (routes.length===1 ? " mesh" : " meshes")].filter(Boolean).join(" + ") || "No route");
  const sources = $derived(app.catalog.nodes.filter(n => isAppNode(n) && app.isMyDevice(n.id) && !app.isKvm(n))
    .sort((a,b) => Number(app.isMe(b.id)) - Number(app.isMe(a.id)) || a.label.localeCompare(b.label)));

  function source(c:Fleet, node:MeshNode): Draft {
    const sender = node.id;
    const key = canon(sender);
    const grant=focusFleet===c.id && focus?.direction==="out" ? focus.grant : undefined;
    const bound = app.isMe(sender) ? app.sharingRecords.find(p => p.sharedByYou.some(r=>!grant || r.grant.id===grant) && c.partners.some(peer=>peer.id===p.person.id))?.bound
      : app.direct.meshSources?.[key]?.find(r => r.nodes.some(n => c.members.has(canon(n))) && (!grant || r.grants.some(g=>g.id===grant)))?.nodes;
    // An appliance shown with its host can be a shared resource but can
    // never receive a new share. Roster-only devices aren't recipients either.
    const targets = c.targets.filter(n=>app.canReceiveShare(n.id));
    const exact = targets.find(n=>canon(n.id)===requestedPeer);
    const receiver = c.link?.remote.anchor || (grant && bound?.[0]) || exact?.id || bound?.[0] ||
      (requestedPeer ? "" : targets.find(n=>n.online)?.id || targets[0]?.id || "");
    const route = app.shareRoute(receiver);
    const original = app.deviceSelection(sender, receiver);
    const options:Choice[] = choices(original, sender, canon);
    const selected = options.map(o => o.key);
    const name = displayName(node);
    const person = "person:" + canon(receiver);
    for (const cap of ["console","terminal"] as const) {
      if (!selected.includes(cap)) options.push({key:cap,label:cap==="console" ? "Remote Control" : "Terminal",
        grants:app.shareCapGrants(person,cap,sender,name),available:app.shareFlowCapAvailable(sender,cap)});
    }
    for (const site of app.availableShareSites(sender)) {
      const id = "site:" + site.id;
      const known = options.find(o => o.key === id);
      if (known) known.detail = "Port " + site.port;
      else options.push({key:id,label:site.label,detail:"Port "+site.port,grants:app.shareCapGrants(person,"sites",sender,name,[],[site])});
    }
    // A linked app folder may be available but not yet shared with this fleet.
    // Only resolve local records and leave the new option unchecked.
    if (focusFleet===c.id && focus?.source===key && focus.choice?.startsWith("folder:") && !selected.includes(focus.choice)) {
      const folder=sharedFolders().find(f=>f.ref.host===key && "folder:"+f.ref.id===focus?.choice);
      if (folder) options.push({key:focus.choice,label:folder.label,
        grants:app.shareCapGrants(person,"files",sender,name,[{id:folder.ref.id,label:folder.label,path:""}])});
    }
    return {sender, receiver, route, name, original, options, selected};
  }
  const editing = $derived.by(() => {
    const node = sources.find(n => n.id === device) ?? sources[0];
    return current && access && !dismissed && node ? drafts[node.id] ?? source(current,node) : undefined;
  });
  // The inventory reflects saved grants, even for an offline or removed source.
  // Keep pending edits in the editor and review strip until the source accepts them.
  const changes = $derived(Object.values(drafts).map(diffSelection).filter(d => d.changes.length));
  const total = $derived(changes.reduce((n,d) => n + d.changes.length,0));
  const risks = $derived(changes.flatMap(({row,next}) => addedAccess(row.name, row.original, next)));
  const dirty = $derived(total > 0 || pending || !!picking);
  function editOptions(row: Draft) {
    return row.options.map(option => {
      const selected = row.selected.includes(option.key);
      const key = option.key;
      let detail = option.detail;
      if (key === "console" || key === "terminal") {
        detail = option.available === false ? app.shareCapReason(row.sender,key) ?? undefined
          : key === "console" && row.original.some(g => option.grants.some(v => v.id === g.id))
            ? option.grants.map(sensitiveAccess).filter(Boolean).join(" · ") : accessDetail(key);
      }
      return { ...option, detail, selected };
    });
  }
  function toggle(row:Draft,key:string) {
    drafts[row.sender] = toggleChoice(row,key);
    notice = "";
    undo = {};
  }
  async function folder(row:Draft, path?:string,label?:string) {
    const fleet = current?.id;
    if (!path && !app.isMe(row.sender)) { picking = row; return; }
    pending = true;
    picking = undefined;
    try {
      path ||= await pickDriveFolder("Choose a folder or drive to share") || "";
      if (!path || current?.id !== fleet) return;
      label ||= path.split(/[\\/]/).filter(Boolean).at(-1)?.replace(/:$/, "") || "Shared drive";
      const mount = await shareFolderFrom(row.sender,path,label);
      if (!mount?.id || current?.id !== fleet) return;
      const key = "folder:" + mount.id;
      if (row.selected.includes(key)) return;
      const option = {key,label:mount.label || label,detail:path,grants:app.shareCapGrants(
        "person:" + canon(row.receiver),"files",row.sender,row.name,[{...mount,path}])};
      toggle({...row,options:[...row.options.filter(o=>o.key!==key),option]},key);
    } catch(e) { app.toast("warn",String(e)); }
    finally { pending = false; }
  }

  async function apply(confirmed = false) {
    if (pending || !current) return;
    if (current.management?.out) {
      app.toast("warn","This fleet manages yours. Discard these changes and review external access.");
      return;
    }
    if (risks.length && !confirmed) { reviewing = true; return; }
    reviewing = false;
    pending = true;
    const fleet = current.id;
    const saved: Record<string,Draft> = {};
    const edits = changes;
    try {
      for (const {row,next} of edits) {
        if (current?.id !== fleet) break;
        if (!await app.replaceDeviceShare(row.sender,row.receiver,next,row.original.map(g => g.id),row.route)) break;
        const before = new Set(row.original.map(g=>g.id));
        saved[row.sender] = {...row,original:next,selected:row.options.filter(o=>o.grants.some(g=>before.has(g.id))).map(o=>o.key)};
        delete drafts[row.sender];
      }
      if (current?.id === fleet) {
        undo = saved;
        const n = Object.keys(saved).length;
        if (n === edits.length) {
          drafts = {};
          notice = "Changes applied";
        } else notice = n ? "Saved on " + n + " devices. Review the remaining changes." : "No changes confirmed. Discard to reload the latest access.";
      }
    } finally {pending=false;}
  }

  async function disconnect(id:string) {
    pending=true;
    try {
      await app.disconnectFleet(id);
    } catch(e) {app.toast("warn",String(e));}
    finally {pending=false;removing=false;}
  }
  async function copyNumber() {
    try { await clipboardWrite(number.raw); app.toast("ok","Connect Number copied"); }
    catch { app.toast("warn","Couldn’t copy your Connect Number"); }
  }
</script>

{#snippet dot(live: boolean)}
  <span aria-hidden="true" class="dot" class:on={live}></span>
{/snippet}

{#snippet caret()}
  <span class="caret" aria-hidden="true"></span>
{/snippet}

{#if connecting}
  <ConnectFleet caption="Show fleet" close={()=>connecting=null} proceed={id=>showFleet("direct:"+id)}
    finder={connecting==="find" ? {destination:"Sharing", fleets:finderFleets, open:showFleet} : undefined}/>
{/if}
<div id="ams-inline-sharing" bind:this={root} bind:clientWidth={width}>
  <header class="bar">
    {#if number.formatted}
      <button class="number hrow" title="Copy your Connect Number" onclick={copyNumber}>Your Connect Number <strong>{number.formatted}</strong></button>
    {:else if number.error}
      <button class="txt" onclick={number.retry}>Retry Connect Number</button>
    {/if}
    {#if hiddenCount}
      <button class="pill archive" class:active={dismissed} aria-pressed={dismissed} disabled={dirty}
        onclick={()=>showDismissed(!dismissed)}>{dismissed ? "Back to Sharing" : "Dismissed ("+hiddenCount+")"}</button>
    {/if}
    {#if app.browserWorkspace && !dismissed && (publishing || recipients.length)}
      <button class="pill add-share" aria-expanded={publishing} onclick={()=>publishing=!publishing}>
        <Icon name={publishing?"close":"add"}/>{publishing?"Cancel":"New share"}
      </button>
    {/if}
    {#if !welcome || app.direct.requests.length}
      <button class="pill" disabled={dirty} aria-haspopup="dialog" onclick={()=>connecting=app.direct.requests.length ? "requests" : "find"}>
        <Icon name="add" />{app.direct.requests.length ? "Connection requests (" + app.direct.requests.length + ")" : "Connect a fleet"}
      </button>
    {/if}
  </header>
  {#if app.browserWorkspace && !dismissed}
    <BrowserShares {recipients} onpublish={showPublication} bind:picking={publishing} peer={request?.direction==="out" ? request.peer : undefined}/>
  {/if}
  {#if request && !requestedFleet && !dirty}
    <p class="link-note" role="status">The requested fleet isn’t available. Showing current connections.</p>
  {:else if linkedNotice}
    <p class="link-note" role="status">{linkedNotice}</p>
  {/if}

  <div class="share-toolbar">
    {#if welcome}
      <strong class="hrow"><Icon name="mesh"/>Fleet connections</strong>
    {:else}
      <label class="lookup hrow"><Icon name="search" />
        <input type="search" disabled={dirty} aria-label="Find a fleet, device or item"
          placeholder={width<460?"Search sharing":"Find a fleet, device or item"} bind:value={searching} />
      </label>
    {/if}
    {#if !dismissed}
      <div class="share-modes" role="group" aria-label="Sharing view">
        <button aria-pressed={!overview} onclick={()=>map=false}><Icon name="list"/>List</button>
        <button aria-pressed={overview} disabled={dirty} onclick={()=>{closePanel();map=true}}><Icon name="mesh"/>Map</button>
      </div>
    {/if}
  </div>

  {#if welcome && !overview}
    <section class="welcome">
      <div class="symbols"><Icon name="files"/><Icon name="sharing"/><Icon name="sites"/></div>
      <h2>{app.browserWorkspace ? "No connected fleets in this browser" : "Share a folder or a service"}</h2>
      <p>Connect with someone using their Connect Number or a mesh you both use. You choose what to share after you connect.</p>
      <button class="apply" aria-haspopup="dialog" onclick={()=>connecting="find"}><Icon name="add"/> Find a fleet</button>
    </section>
  {:else}
    {#if alerts.length}
      <section class="share-alerts" class:compact={inline} class:show-all={showRisks} aria-label={managementRisks.length?"High-risk access":"High-risk shares"}>
        <strong class="hrow"><Icon name="alert"/>{alerts.length} {managementRisks.length ? (alerts.length===1?"access warning":"access warnings") : "high-risk "+(alerts.length===1?"share":"shares")}</strong>
        {#each alerts.slice(0,showRisks ? alerts.length : 3) as row}
          {#if "link" in row}
            <button disabled={dirty} onclick={()=>review(row.link)}>
              <strong>{row.fleet.name} · {row.fleet.management?.inc ? "Mutual management" : "External management"}</strong>
              <span>{managementDetail(row.link)}</span>
              {#if row.fleet.sent.length}<span>Old shares still reported. Check device sync.</span>{/if}
            </button>
          {:else}
            <button disabled={dirty} onclick={()=>manageRow(row)}>
              <strong>{directory.title(row.fleet.id,row.fleet.name)}</strong>
              <span>{row.warning} on {labelFor(row.source)}</span>
            </button>
          {/if}
        {/each}
        {#if alerts.length > 3 || inline}
          <button class="alert-toggle" aria-expanded={showRisks} onclick={()=>showRisks=!showRisks}>
            {showRisks ? "Show less" : "Review all"}
          </button>
        {/if}
      </section>
    {/if}

    {#if !views.length && !welcome}
      <div class="nothing">{searching ? "No matching fleets" : "No other fleets yet"}</div>
    {:else if overview}
      <SharingMap {views} overview {compact} {dismissed} locked={dirty} manage={manageRow} connect={()=>connecting="find"}
        inspect={c=>compact ? void reveal(c.id) : manage(c,"devices")} open={launch} {hide}/>
    {:else}
      {#snippet managerSummary(link: Management)}
        <span class="share-summary manager-summary {link.side}">
          <Icon name="shield"/>
          <span class="summary-labels"><b>{managementLabel(link)}</b>
            <span>{link.side==="out" ? (link.include?"Owners and managers":"Owners only") : "Devices and roster"}</span>
          </span>
        </span>
      {/snippet}
      {#snippet summary(items: ShareRow[], out: boolean)}
        {@const risky = items.filter(r=>r.warning)}
        {@const ordinary = items.filter(r=>!r.warning)}
        {@const limit = risky.length ? 2 : 3}
        <span class="share-summary" class:out class:inc={!out}>
          <span class="mobile-label">{out?"↗ From you":dismissed?"Dismissed":"↙ To you"}</span>
          <b class:zero={!items.length}>{items.length}</b>
          <span class="summary-labels">
            {#each risky as row}
              <span class="danger"><Icon name="alert"/>{row.item.label} on {labelFor(row.source)}</span>
            {/each}
            {#if ordinary.length}
              <span>{ordinary.slice(0,limit).map(r=>r.item.label).join(", ")}
                {#if ordinary.length > limit}<b>+{ordinary.length-limit} more</b>{/if}
              </span>
            {/if}
          </span>
        </span>
      {/snippet}
      <div class="share-list" class:archive-view={dismissed}>
        <div class="headings" aria-live="polite">
          <span class="hrow"><Icon name="mesh"/>{views.length} {views.length===1?"fleet":"fleets"}</span>
          {#if !dismissed}
            <span class="out">↗ Shared by you <span class="count">{views.reduce((n,v)=>n+v.out.length,0)}</span></span>
          {/if}
          <span class="inc">{dismissed?"Dismissed":"↙ Shared with you"} <span class="count">{views.reduce((n,v)=>n+v.inc.length,0)}</span></span>
        </div>
        {#each views as v (v.fleet.id)}
          {@const c = v.fleet}
          {@const active = selected === c.id}
          {@const shown = expanded.has(c.id)}
          <section class="fleet-row" class:selected={shown} style:--tint={v.color} data-fleet={c.id}>
            <div class="fleet-header">
              <button class="person" aria-expanded={shown}
                disabled={dirty && active}
                aria-label={(shown?"Collapse ":"Expand ")+directory.title(c.id,c.audience)+
                  (v.management?.out ? ", they manage us" : ", "+v.out.length+" shared by you")+
                  (v.management?.inc ? ", we manage them" : ", "+v.inc.length+(dismissed?" dismissed":" shared with you"))+
                  (v.alerts.length ? ", "+v.alerts.length+" high-risk" : "")}
                onclick={()=>toggleFleet(c)}>
                <span class="identity">
                  <Icon name="next"/>
                  <span class="avatar">{initials(c.name)}</span>
                  <span class="contact"><strong>{c.name}</strong>
                    {#if v.hint}<em>{v.hint}</em>{/if}
                    {#if !c.devices.length}<small>External management</small>{:else}<small>{c.devices.length} {c.devices.length===1?"device":"devices"} · {online(c)} online</small>{/if}
                  </span>
                </span>
                {#if !shown}
                  {#if v.management?.out}{@render managerSummary(v.management.out)}{:else if !dismissed}{@render summary(v.out,true)}{/if}
                  {#if v.management?.inc}{@render managerSummary(v.management.inc)}{:else}{@render summary(v.inc,false)}{/if}
                {:else if v.alerts.length}
                  <span class="danger"><Icon name="alert"/>{v.alerts.length} high-risk {v.alerts.length===1?"share":"shares"}</span>
                {/if}
              </button>
              {#if shown && !dismissed && !app.browserWorkspace && !v.management?.out && !c.managementOnly}
                <button class="pill add-share" disabled={dirty} onclick={()=>manage(c,"access")}><Icon name="add"/>Share</button>
              {/if}
              {#if v.visibility && !shown}
                <button class="pill direct-visibility" disabled={dirty} onclick={v.visibility}
                  aria-label={"Manage Visibility with "+c.name}><Icon name="sharing"/>Visibility</button>
              {/if}
              {#if c.managementOnly && c.management}
                {@const link = c.management.out ?? c.management.inc!}
                <button class="fleet-options" aria-label={"Review external management for "+c.name}
                  disabled={dirty} onclick={()=>review(link)}><Icon name="shield"/></button>
              {:else}
                <button class="fleet-options" aria-label={"Connection options for "+directory.title(c.id,c.name)}
                  disabled={dirty} onclick={()=>manage(c,"routes")}>•••</button>
              {/if}
            </div>
            {#if shown}
              <SharingMap views={[v]} {dismissed} locked={dirty} focus={focusFleet===c.id ? focus : undefined}
                manage={manageRow} inspect={fleet=>manage(fleet,"devices")} open={launch} {hide}/>
              {#if v.inc.length || c.dismissed.length}
                <div class="incoming-actions">
                  {#if v.inc.length}
                    <span>{dismissed ? "Restore items while the sender still shares them." : "Dismissing hides items for your fleet and keeps access intact."}</span>
                    <button class="txt" disabled={dirty} onclick={()=>visibility(received(c))}>{dismissed ? "Restore all" : "Dismiss all"}</button>
                  {/if}
                  {#if !dismissed && c.dismissed.length}
                    <button class="txt" disabled={dirty} onclick={()=>showDismissed(true)}>View dismissed ({itemCount(c.dismissed)})</button>
                  {/if}
                </div>
              {/if}
              {#if active && current}{@render connection(current)}{/if}
            {/if}
          </section>
        {/each}
      </div>
    {/if}

    {#snippet connection(c: Fleet)}
      {@const hint = directory.hints.get(c.id)}
      <article class="panel">
        <div class="who spread">
          <div>
            <h2>{c.audience}{hint ? " · " + hint : ""}</h2>
            <button class="info" aria-expanded={more==="devices"} onclick={()=>more=more==="devices"?"":"devices"}>
              {@render dot(online(c)>0)} {c.devices.length} {c.devices.length===1?"device":"devices"} · {online(c)} online {@render caret()}
            </button>
          </div>
          <div class="hrow">
            <button class="route" aria-expanded={more==="routes"} onclick={()=>{removing=false;more=more==="routes"?"":"routes"}}>
              <Icon name={c.link?"sharing":"devices"}/>{routeName}{@render caret()}
            </button>
            <button class="pill" disabled={dirty} onclick={closePanel}>Done</button>
          </div>
        </div>
        {#if more==="devices"}
          <div class="detail">
            {#each c.devices as d (d.id)}
              <div class="spread"><div class="hrow"><Icon name="remote"/>{d.node ? displayName(d.node) : d.label}</div>
                <small class:online={d.node?.online}>{d.node?.online ? "Online" : "Offline"}</small>
              </div>
            {/each}
          </div>
        {:else if more==="routes"}
          <section class="detail" aria-label="Connection options">
            <div class="spread">
              <span class="hrow"><Icon name="sharing"/>{directOnly(c) ? "Visibility · Direct connection" : "Direct connection"}</span>
              {#if c.link}
                {@const link = c.link}
                {#if app.isMe(link.local.anchor)}
                  {#if removing}
                    <button class="txt muted" onclick={()=>removing=false}>Cancel</button>
                    <button class="txt warn" disabled={dirty} onclick={()=>disconnect(link.id)}>Confirm disconnect</button>
                  {:else}
                    <button class="txt warn" disabled={dirty} onclick={()=>removing=true}>Disconnect</button>
                  {/if}
                {:else}
                  <small>Manage on {labelFor(link.local.anchor)}</small>
                {/if}
              {:else}
                <button class="txt" disabled={dirty} aria-haspopup="dialog" onclick={()=>connecting="find"}>Connect a fleet</button>
              {/if}
            </div>
            {#if directOnly(c)}
              <p class="sub">This connection lets you find each other. Access to files and controls is managed separately.</p>
            {/if}
            {#each routes as network}
              <div class="spread"><span class="hrow"><Icon name="devices"/>{network}</span><small class="online">Joined</small></div>
            {/each}
            <p class="sub">{c.link ? routes.length ? "After disconnecting, you can still reach each other over a shared mesh." :
              "After disconnecting, you’ll need another route to reach each other." :
              routes.length ? "You can share over the mesh without a direct connection." : "Reconnect or join a shared mesh to use these items."}
              Changing how you connect keeps your permissions intact.</p>
          </section>
        {/if}

        {#if access && c.management?.out}
          <p>This fleet manages yours. Ordinary shares to them have been replaced.</p>
          {#if dirty}<button class="txt" onclick={closePanel}>Discard changes</button>{/if}
        {:else if access && !app.browserWorkspace && !dismissed}
        <section class="sec access">
          <div class="hrow headline"><b class="pink">↗</b><h3>Shared by you</h3>
            <span class="count">{count(itemCount(c.outgoing))}</span>
          </div>
          <p class="sub">Everyone in {c.name}’s fleet can use these items on current and future devices.</p>
          {#if editing}
            {@const row = editing}
            {@const ready = !!row.receiver && app.shareSourceReady(row.sender,row.receiver)}
            <ShareSourcePicker {sources} {connections} value={row.sender} disabled={pending} choose={id=>device=id}/>
            {#if !row.receiver}
              <p class="offline">No connected recipient is available in this fleet.</p>
            {:else if !ready}
              <p class="offline">To edit these shares, bring the source online and use an owner or manager device.</p>
            {/if}
            {#key row.sender}
              <ShareEditor bind:this={editor} items={editOptions(row)} disabled={!ready || pending}
                folderReason={app.shareCapReason(row.sender,"files")}
                onfolder={()=>folder(row)} ontoggle={key=>toggle(row,key)}/>
            {/key}
          {/if}

          {#if total}
            <div class="changes" aria-live="polite">
              <div>
                <strong>{total} {total===1?"change":"changes"} for {c.name}’s fleet</strong>
                {#each changes as edit}
                  <div class="delta">{edit.row.name} · {edit.changes.join(" · ")}</div>
                {/each}
              </div>
              <div class="tools">
                <button class="txt muted" disabled={pending} onclick={()=>{drafts={};notice=""}}>Discard</button>
                <button class="apply" disabled={pending} onclick={()=>apply()}>{pending?"Applying…":risks.length?"Review access":"Apply changes"}</button>
              </div>
            </div>
          {/if}
          {#if notice}
            <div class="notice" role="status">
              {notice}
              {#if Object.keys(undo).length && !total}
                <button class="txt" onclick={()=>{drafts=undo;undo={};notice=""}}>Undo</button>
              {:else}
                <button class="txt muted" onclick={()=>notice=""}>Dismiss</button>
              {/if}
            </div>
          {/if}
        </section>
        {/if}
        {#if app.browserWorkspace && !dismissed && c.partners.length}
          <div class="detail">
            {#each c.partners as partner (partner.id)}
              {#if forget === partner.id}
                <div class="spread">
                  <span>Forget shares from {partner.name} on this browser? The owner can share again.</span>
                  <button class="txt" onclick={()=>forget=""}>Cancel</button>
                  <button class="txt warn" onclick={()=>{forget="";app.stopSharingWith(partner.id);}}>Forget</button>
                </div>
              {:else}
                <button class="txt muted" onclick={()=>forget=partner.id}>Forget {partner.name} on this browser</button>
              {/if}
            {/each}
          </div>
        {/if}
      </article>
    {/snippet}
  {/if}
  {#if app.browserWorkspace && !dismissed}
    <p class="browser-scope">
      {#if app.inFleet}
        Showing shares reported by online devices and files shared from this tab.
        {#if management.checking()}Checking external managers…
        {:else if management.incomplete()}Some management connections couldn’t be verified.
        {:else if !app.canManageFleet}Only owners and managers can review fleet management.{/if}
      {:else}
        Join your fleet to review its shares. You can also share files from this tab.
      {/if}
    </p>
  {/if}
</div>
{#if reviewing && current && risks.length}
  {#key JSON.stringify([current.id, current.name, changes.map(c => [c.row.sender,c.row.receiver,c.row.route,c.next])])}
    <ShareReview audience={directory.title(current.id,current.name+"’s fleet")} entries={risks}
      cancel={()=>reviewing=false} confirm={()=>apply(true)}/>
  {/key}
{/if}
{#if picking}
  {@const row = picking}
  <RemoteFolderPicker source={row.sender} onpick={(path,label)=>folder(row,path,label)} oncancel={()=>picking=undefined}/>
{/if}
