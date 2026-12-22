<script lang="ts">
  import { tick } from "svelte";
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
  import ShareReview from "../ShareReview.svelte";
  import { accessDetail, addedAccess, sensitiveAccess } from "../../share-access";
  import RemoteFolderPicker from "../RemoteFolderPicker.svelte";
  import "./sharing.css";

  import ConnectFleet from "./ConnectFleet.svelte";

  let connecting = $state<"find" | "requests" | null>(null);
  let { initial, inline }: { initial?: Item; inline: boolean } = $props();
  const number = useSupportNumber();
  const fleetRequest = $derived(app.taskLocation.selected?.startsWith("share-fleet:")
    ? app.taskLocation.selected.slice("share-fleet:".length) : undefined);
  let selected = $state("");
  let searching = $state("");
  let folded = $state(false);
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
  const colors = ["#ff6cba","#82cdfa","#63e19c","#af9cff"];
  const count = (n: number) => n + (n === 1 ? " item" : " items");
  const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("").toUpperCase();
  const directory = $derived(sharingDirectory());
  const connections = $derived(directory.connections);
  type Connection = typeof connections[number];
  type Group = Connection["outgoing"][number];
  let archive = $state(false);
  const hiddenCount = $derived(connections.reduce((sum,c)=>sum+itemCount(c.dismissed),0));
  const dismissed = $derived(archive && hiddenCount > 0);
  const received = (c:Connection) => dismissed ? c.dismissed : c.incoming;
  function showDismissed(value:boolean) {
    archive=value;
    folded=false;
    searching="";
    more=device=notice="";
    removing=false;
  }
  function showFleet(id: string) {
    showDismissed(false);
    selected = id;
    connecting = null;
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
    return n ? displayName(n) : id.slice(0,10) + "…";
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
  function listed(c: Connection) {
    if (c.link || c.incoming.length || c.outgoing.length) return true;
    if (c.id === fleetRequest || c.partners.some(p => p.id === initial?.partner)) return true;
    return c.targets.length > 0 && !c.dismissed.length;
  }
  function inDirectory(c: Connection) {
    return dismissed ? c.dismissed.length > 0 : listed(c) || (c.targets.length > 0 && !!searching.trim());
  }
  const finderFleets = $derived(connections.filter(c => c.id !== "mine" && listed(c)).map(c => ({
    key: c.id, title: c.name, hint: directory.hints.get(c.id),
    peers: c.devices.map(d => ({id:d.id, online:!!d.node?.online})),
  })));
  const filtered = $derived(connections.filter(inDirectory).filter(c => [c.name, directory.hints.get(c.id), c.link?.number, ...c.devices.map(d => d.node ? displayName(d.node) : d.label),
    ...c.partners.map(p => p.name),
    ...[...(dismissed ? [] : c.outgoing),...received(c)].flatMap(g => [labelFor(g.source),...g.items.map(i => i.label)])]
    .join(" ").toLowerCase().includes(searching.trim().toLowerCase())));
  const current = $derived(filtered.find(c => c.id === selected)
    ?? filtered.find(c => c.id === fleetRequest)
    ?? filtered.find(c => initial?.grant && initial.filter === "With you"
      && c.received.some(row => row.grant.id === initial?.grant))
    ?? filtered.find(c => initial?.partner && c.partners.some(p => p.id === initial?.partner)) ?? filtered[0]);
  let lastInitial = $state<string>();
  const welcome = $derived(!current && !searching && !hiddenCount);
  let lastFleet = $state("");
  $effect(() => {
    const request = fleetRequest ?? initial?.key;
    if (request !== lastInitial) {
      lastInitial = request;
      selected = searching = "";
      folded = false;
      archive=false;
    }
    if (lastFleet !== (current?.id ?? "")) {
      lastFleet = current?.id ?? "";
      more = device = notice = "";
      reviewing = false;
      undo = drafts = {};
      removing = false;
      picking = undefined;
    }
  });
  async function selectFleet(c: Connection, row: HTMLButtonElement) {
    if (showInline && current?.id === c.id) {
      if (!dirty) folded = true;
      return;
    }
    selected = c.id;
    folded = false;
    if (inline) {
      await tick();
      row.scrollIntoView({block:"start", inline:"nearest"});
    }
  }

  const online = (c: Connection) => c.devices.filter(d => d.node?.online).length;
  const routes = $derived.by(() => {
    const active = new Set(app.normalNetworks.map(n => app.meshLabel(n)));
    return [...new Set(current?.devices.flatMap(d => d.node?.networks ?? []) ?? [])].filter(name => active.has(name));
  });
  const routeName = $derived([current?.link && "Direct", routes.length && routes.length + (routes.length===1 ? " mesh" : " meshes")].filter(Boolean).join(" + ") || "No route");
  const sources = $derived(app.catalog.nodes.filter(n => isAppNode(n) && app.isMyDevice(n.id) && !app.isKvm(n))
    .sort((a,b) => Number(app.isMe(b.id)) - Number(app.isMe(a.id)) || a.label.localeCompare(b.label)));

  function source(c:Connection, node:MeshNode): Draft {
    const sender = node.id;
    const key = canon(sender);
    const bound = app.isMe(sender) ? app.sharingRecords.find(p => p.sharedByYou.length && c.partners.some(peer=>peer.id===p.person.id))?.bound
      : app.direct.meshSources?.[key]?.find(r => r.nodes.some(n => c.members.has(canon(n))))?.nodes;
    const receiver = c.link?.remote.anchor || bound?.[0] || c.targets.find(n => n.online)?.id || c.devices[0]?.id || "";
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
    return {sender, receiver, route, name, original, options, selected};
  }
  const rows = $derived(current && !dismissed ? sources.map(node => ({node,row:drafts[node.id] ?? source(current!,node)})) : []);
  const editing = $derived(rows.find(r => r.row.sender === device) ?? rows[0]);
  // The inventory reflects saved grants, even for an offline or removed source.
  // Keep pending edits in the editor and review strip until the source accepts them.
  function selectSource(sender: string, button: HTMLButtonElement) {
    device = sender;
    button.closest(".access")?.querySelector(".source-picker")?.scrollIntoView({block:"nearest"});
  }
  const changes = $derived(Object.values(drafts).map(diffSelection).filter(d => d.changes.length));
  const total = $derived(changes.reduce((n,d) => n + d.changes.length,0));
  const risks = $derived(changes.flatMap(({row,next}) => addedAccess(row.name, row.original, next)));
  const dirty = $derived(total > 0 || pending || !!picking);
  const showInline = $derived(inline && !folded && !!(dirty || (selected ? current?.id === selected : fleetRequest || initial)));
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
      await sharingConnection({action:"remove",id});
      await app.refreshSession();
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

{#snippet machine(name:string,live:boolean,note:string)}
  <div class="machine">
    <span class="glyph"><Icon name="remote" />{@render dot(live)}</span>
    <div><strong>{name}</strong>{#if note}<small>{note}</small>{/if}</div>
  </div>
{/snippet}

{#snippet caret()}
  <span class="caret" aria-hidden="true"></span>
{/snippet}

{#if connecting}
  <ConnectFleet caption="Show fleet" close={()=>connecting=null} proceed={id=>showFleet("direct:"+id)}
    finder={connecting==="find" ? {destination:"Sharing", fleets:finderFleets, open:showFleet} : undefined}/>
{/if}
<div id="ams-inline-sharing">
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
    {#if !welcome || app.direct.requests.length}
      <button class="pill" disabled={dirty} aria-haspopup="dialog" onclick={()=>connecting=app.direct.requests.length ? "requests" : "find"}>
        <Icon name="add" />{app.direct.requests.length ? "Connection requests (" + app.direct.requests.length + ")" : "Connect a fleet"}
      </button>
    {/if}
  </header>
  {#if app.browserWorkspace && !dismissed}<BrowserShares />{/if}

  {#if welcome}
    <section class="welcome">
      <div class="symbols"><Icon name="files"/><Icon name="sharing"/><Icon name="sites"/></div>
      <h2>{app.browserWorkspace ? "Share a file with another device" : "Share a folder or a service"}</h2>
      <p>Connect with someone using their Connect Number or a mesh you both use. You choose what to share after you connect.</p>
      <button class="apply" aria-haspopup="dialog" onclick={()=>connecting="find"}><Icon name="add"/> Find a fleet</button>
    </section>
  {:else}
  <div class="body" class:inline>
    <nav class="directory" aria-label="Fleets">
      <div class="navContent">
        <div class="navTitle spread">{dismissed ? "DISMISSED" : "FLEETS"} <span class="count">{filtered.length}</span></div>
        <label class="lookup hrow"><Icon name="search" />
          <input type="search" disabled={dirty} aria-label="Find a fleet, device or item" placeholder="Find a fleet, device or item" bind:value={searching} />
        </label>
        {#each filtered as c (c.id)}
          {@const out = dismissed ? 0 : itemCount(c.outgoing)}
          {@const inc = itemCount(received(c))}
          {@const expandedHere = showInline && current?.id === c.id}
          <button class="person" aria-current={inline ? expandedHere : current?.id===c.id}
            aria-expanded={inline ? expandedHere : undefined} disabled={dirty && current?.id!==c.id}
            title={dirty ? "Apply or discard your changes first" : c.audience} onclick={e=>selectFleet(c,e.currentTarget)}>
            <span class="avatar" style:--tint={colors[connections.indexOf(c)%colors.length]}>{initials(c.name)}</span>
            <span class="contact"><strong>{c.name}</strong>
              {#if directory.hints.has(c.id)}<em>{directory.hints.get(c.id)}</em>{/if}
              <span class="stats">
                {#if out}<span><b>↗</b> {out} by you</span>{/if}
                {#if out && c.sent.some(r => sensitiveAccess(r.grant))}<span class="alert">Device access</span>{/if}
                {#if inc}<span><b class="cyan">↙</b> {inc} {dismissed ? "dismissed" : "with you"}</span>{/if}
                {#if !out && !inc}No items shared{/if}
              </span>
            </span>
            {#if online(c)}{@render dot(true)}{/if}
            {#if inline}{@render caret()}{/if}
          </button>
          {#if expandedHere}{@render connection(c)}{/if}
        {:else}
          <div class="nothing">{searching ? "No matching fleets" : "No other fleets yet"}</div>
        {/each}
      </div>
    </nav>

    {#snippet connection(c: Connection)}
      {@const name = c.name.split(" ")[0]}
      {@const hint = directory.hints.get(c.id)}
      <article class="panel">
        <div class="who spread">
          <div>
            <h2>{c.name}’s fleet{hint ? " · " + hint : ""}</h2>
            <button class="info" aria-expanded={more==="devices"} onclick={()=>more=more==="devices"?"":"devices"}>
              {@render dot(online(c)>0)} {c.devices.length} {c.devices.length===1?"device":"devices"} · {online(c)} online {@render caret()}
            </button>
          </div>
          <button class="route" aria-expanded={more==="routes"} onclick={()=>{removing=false;more=more==="routes"?"":"routes"}}>
            <Icon name={c.link?"sharing":"devices"}/>{routeName}{@render caret()}
          </button>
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
              <span class="hrow"><Icon name="sharing"/>Direct connection</span>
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
            {#each routes as network}
              <div class="spread"><span class="hrow"><Icon name="devices"/>{network}</span><small class="online">Joined</small></div>
            {/each}
            <p class="sub">{c.link ? routes.length ? "After disconnecting, you can still reach each other over a shared mesh." :
              "After disconnecting, you’ll need another route to reach each other." :
              routes.length ? "You can share over the mesh without a direct connection." : "Reconnect or join a shared mesh to use these items."}
              Changing how you connect keeps your permissions intact.</p>
          </section>
        {/if}

        {#if !app.browserWorkspace && !dismissed}
        <section class="sec access">
          <div class="hrow headline"><b class="pink">↗</b><h3>Shared by you</h3>
            <span class="count">{count(itemCount(c.outgoing))}</span>
          </div>
          <p class="sub">Everyone in {c.name}’s fleet can use these items on current and future devices.</p>
          {#if c.outgoing.length}
            <div class="inventory" aria-label="Shares by device" role="group">
              {#each c.outgoing as group (group.source)}
                {@const source = rows.find(r => canon(r.row.sender) === group.source)}
                {@const live = !!source && (app.isMe(source.node.id) || !!source.node.online)}
                <button class="summary" aria-pressed={!!source && editing?.row.sender === source.row.sender}
                  disabled={!source || pending} onclick={e=>source && selectSource(source.row.sender, e.currentTarget)}>
                  <span class="source-name">{@render dot(live)} {source?.row.name || labelFor(group.source)}{!live ? " · Offline" : ""}</span>
                  <span class="chips">
                    {#each group.items as item}
                      {@const risk = item.rows.some(r => sensitiveAccess(r.grant))}
                      <span class:site={item.kind==="sites"} class:alert={risk}>
                        <Icon name={risk?"alert":item.kind}/>{item.label}
                      </span>
                    {/each}
                  </span>
                  {#if source}<Icon name="edit"/>{/if}
                </button>
              {/each}
            </div>
          {:else}
            <p class="sub">Nothing shared yet. Pick a device, then choose a folder or service.</p>
          {/if}
          {#if editing}
            {@const row = editing.row}
            {@const ready = app.shareSourceReady(row.sender,row.receiver)}
            <label class="source-picker">
              <strong>Share from</strong>
              <select value={row.sender} disabled={pending} onchange={e=>device=e.currentTarget.value}>
                {#each rows as source (source.row.sender)}
                  <option value={source.row.sender}>{source.row.name}{app.isMe(source.row.sender) ? " · This device" : !source.node.online ? " · Offline" : ""}</option>
                {/each}
              </select>
            </label>
            {#if !ready}
              <p class="offline">To edit these shares, bring the source online and use an owner or manager device.</p>
            {/if}
            {#key row.sender}
              <ShareEditor items={editOptions(row)} disabled={!ready || pending}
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
        <section class="sec incoming">
          <div class="hrow headline"><b class="cyan">↙</b><h3>{dismissed ? "Dismissed" : "Shared with you"}</h3><span class="count">{count(itemCount(received(c)))}</span>
            {#if received(c).length}
              <button class="txt bulk" disabled={dirty} onclick={()=>visibility(received(c))}>{dismissed ? "Restore all" : "Dismiss all"}</button>
            {/if}
          </div>
          {#if received(c).length}
            <p class="sub">{dismissed ? "Restore items to your fleet while the sender still shares them." : "Dismiss hides an item across your fleet. Restore it anytime from Dismissed."}</p>
          {/if}
          {#each received(c) as group (group.source)}
            {@const node = app.machineByAnyId(group.source)}
            {@const label = node ? displayName(node) : c.members.get(group.source)?.label || labelFor(group.source)}
            <div class="their">
              {@render machine(label,!!node?.online,node?.online ? "" : "Offline")}
              <div class="tools">
                {#each group.items as item}
                  {@const launch = openResource(node,item)}
                  <span class="receivedItem">
                    {#if dismissed}
                      <span class="hrow"><Icon name={item.kind}/>{item.label}</span>
                    {:else}
                      <button class="launch" disabled={!launch} onclick={launch} aria-label={"Open "+item.label+" on "+label}>
                        <Icon name={item.kind}/>{item.label}<span aria-hidden="true">↗</span>
                      </button>
                    {/if}
                    <button class="visibility" disabled={dirty}
                      aria-label={(dismissed ? "Restore " : "Dismiss ")+item.label+" from "+label}
                      title={dismissed ? "Restore to your fleet" : "Dismiss for your fleet"}
                      onclick={()=>visibility([{source:group.source,items:[item]}])}>{dismissed ? "Restore" : "×"}</button>
                  </span>
                {/each}
              </div>
            </div>
          {:else}
            <div class="nothing">{#if c.dismissed.length}
              <button class="txt" disabled={dirty} onclick={()=>{selected=c.id;showDismissed(true)}}>View dismissed items from {name}</button>
            {:else}{name} hasn’t shared anything with you yet.{/if}</div>
          {/each}
        </section>
      </article>
    {/snippet}
    {#if !inline && current}
      {@render connection(current)}
    {:else if !inline}
      <div class="nothing">Try a different name or item.</div>
    {/if}
  </div>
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
