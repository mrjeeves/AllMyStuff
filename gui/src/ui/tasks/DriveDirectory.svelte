<script lang="ts">
  import { onMount, tick } from "svelte";
  import { app, canonicalNodeId } from "../../store.svelte";
  import type { FilesDriveList } from "../../files-drive-list.svelte";
  import { mappedDrivePath } from "../../files-mapped-drives";
  import { fleetGroupForDevice, fleetGroupForDeviceId } from "../../fleet-groups";
  import { inFleetOrder } from "../../fleet-order";
  import { matches, runRemote, type Item } from "./catalog";
  import DrivePanel from "../DrivePanel.svelte";
  import DriveUsageMeter from "../DriveUsageMeter.svelte";
  import Icon from "./Icon.svelte";

  function appFolder(item:Item) {
    if(item.folderId && item.node)return canonicalNodeId(item.node.id)+":"+item.folderId;
    if(!item.partner || !item.grant)return;
    const cap=app.sharedDriveGrants.find(({person,grant})=>person.id===item.partner && grant.id===item.grant)?.grant.capability;
    const [host,id]=cap?.split(":folder:")??[];
    return host && id ? canonicalNodeId(host)+":"+id : undefined;
  }
  let { items, drives, remember, browse, onShare, query = $bindable(""), expanded = $bindable(""), filter = $bindable("All") }: {
    items: Item[];
    drives: FilesDriveList;
    remember: (key: string) => void;
    browse: (path: string) => void;
    onShare: (key: string) => void;
    query: string;
    expanded: string;
    filter: string;
  } = $props();

  const sections = app.browserWorkspace ? [["Mounted","Saved shortcuts"], ["Available","Available to browse"]] : [
    ["Local","This Device"], ["Mounted","Mapped here"], ["Available","Available to map"], ["Shared","Shared by you"],
  ];
  const order = new Intl.Collator(undefined, { numeric:true, sensitivity:"base" });
  const rows = $derived.by(() => {
    const result: Item[] = [];
    const grants = new Set(app.sharedDriveGrants.map(({person, grant}) => JSON.stringify([person.id, grant.id])));
    const native = drives.groups.native;
    for (const item of items) {
      if (item.page === "sharing" && item.filter === "By you" && grants.has(JSON.stringify([item.partner, item.grant]))) {
        result.push({ ...item, filter:"Shared", status:"Granted", live:true });
      }
      if (item.page !== "files" || item.key === "files") continue;
      if (item.filter === "Local") {
        if (item.kind !== "Drives" || !item.directory || drives.hasPath(item.directory)) continue;
      }
      const group = item.node ? fleetGroupForDevice(item.node) : item.drive
        ? fleetGroupForDeviceId(item.drive.direction === "in" ? item.drive.host : item.drive.target) : undefined;
      result.push({ ...item, group });
    }
    if (app.browserWorkspace) {
      for (const pin of app.browserDrivePins) {
        const node = app.machineByAnyId(pin.peer);
        const live = !!node?.online;
        result.push({ key: JSON.stringify(["shortcut", pin.peer, pin.folder]), kind: "Drives", page: "files",
          title: pin.label, detail: node?.label ?? "Saved device", filter: "Mounted", live,
          status: live ? "Online" : "Offline", pin, node });
      }
    }
    // Windows may still have a mapping after its AMS route disappears.
    // Keep those browsable, with no AMS unmap action for OS-only mappings.
    const known = new Set(result.flatMap(i => i.drive?.direction === "in" ? [mappedDrivePath(i.drive.mount)] : []));
    for (const drive of [...drives.groups.ams.filter(d => !known.has(d.path)), ...native]) {
      result.push({ key:"system:" + drive.path, kind:"Drives", page:"files", filter:"Mounted",
        title:drive.label, detail:drive.path, group:native.includes(drive)
          ? { key:"native", label:"Native mappings" } : { key:"ams", label:"AllMyStuff" },
        status:drive.available ? "Mounted" : "Disconnected", live:drive.available,
        directory:drive.available ? drive.path : undefined });
    }
    // A disconnected drive loses its browse path. Sort by its stable label
    // so reconnecting never moves a row under the user's pointer.
    const label = (item: Item) => item.filter === "Local" ? item.detail : item.title;
    return inFleetOrder(result.sort((a,b) => order.compare(label(a),label(b)) || order.compare(a.key,b.key)));
  });
  const matching = $derived(rows.filter(item => matches(item, query)));
  const groups = $derived(sections.map(([key, name]) => ({
    key, name, rows:matching.filter(i => i.filter === key),
  })));
  const shown = $derived(groups.filter(g => g.key === filter || (filter === "All" && g.rows.length)));
  let limit = $state(50);
  let content: HTMLElement;
  let search: HTMLInputElement;
  let confirm = $state("");

  onMount(() => {
    if (expanded) {
      const index = shown.flatMap(g => g.rows).findIndex(i => i.key === expanded);
      if (index >= limit) limit = Math.ceil((index + 1)/50)*50;
      void tick().then(() => content.querySelector(".expanded")?.scrollIntoView({block:"nearest"}));
    }
  });

  export function resetList() {
    limit = 50;
    content.scrollTop = 0;
    confirm = "";
  }

  function select(next: string) {
    filter = next;
    expanded = "";
    resetList();
  }

  function toggle(item: Item, row: HTMLElement) {
    if (item.manager && item.node && expanded!==item.key && !app.managedAccess(item.node.id)) {
      void runRemote(item.node,item.manager,()=>{ if (row.isConnected) expand(item,row); });
      return;
    }
    expand(item,row);
  }

  function expand(item: Item, row: HTMLElement) {
    confirm = "";
    expanded = expanded === item.key ? "" : item.key;
    if (expanded) {
      remember(item.key);
      void tick().then(() => row.scrollIntoView({ block:"nearest" }));
    }
  }

  function open(item: Item) {
    if (!item.key.startsWith("system:")) remember(item.key);
    if (item.directory) browse(item.directory);
    else if (item.partner) onShare(item.key);
    else item.open?.();
  }

  function focusSearch(e: KeyboardEvent) {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented ||
      (e.target as Element)?.closest("input,textarea,select,[contenteditable]") || document.querySelector('[aria-modal="true"]')) return;
    e.preventDefault();
    search.focus();
  }
</script>

<svelte:window onkeydown={focusSearch} />

<div class="directory">
  <div class="toolbar">
    <label><Icon name="search" size={16}/><input type="search" aria-label="Search drives and sources" placeholder="Search drives and sources"
      bind:this={search} bind:value={query} oninput={() => select(filter)} /></label>
    {#if app.browserWorkspace}
      <a class="btn small" href={app.browserWorkspace.downloadUrl}>Get desktop app to mount drives</a>
    {:else}
      <button class="btn small" onclick={() => app.openShareFlow(null,null)}><Icon name="sharing" size={15}/> Share a folder</button>
    {/if}
  </div>
  <div class="filters" role="group" aria-label="Drive filters">
    <button aria-pressed={filter === "All"} onclick={() => select("All")}>All <b>{matching.length}</b></button>
    {#each groups as group}
      <button aria-pressed={filter === group.key} onclick={() => select(group.key)}>{group.name} <b>{group.rows.length}</b></button>
    {/each}
  </div>
  <div class="content" bind:this={content}>
    {#each shown as group, index (group.key)}
      {@const before = shown.slice(0,index).reduce((sum,g) => sum + g.rows.length,0)}
      {#if before < limit}
        <section aria-label={group.name}>
          {#if filter === "All"}<h2>{group.name}</h2>{/if}
          <div class:volumes={group.key === "Local"}>
            {#each group.rows.slice(0,limit-before) as item, i (item.key)}
              {@const drive = item.drive}
              {@const isOpen = expanded === item.key}
              {@const manageable = !!(drive || item.node || item.pin)}
              {#if item.group && group.rows[i-1]?.group?.key !== item.group.key}<h3>{item.group.label}</h3>{/if}
              {#if group.key === "Local"}
                <button class="volume" onclick={() => open(item)} title={item.detail}>
                  <span class="symbol"><Icon name="Drives" size={23}/></span>
                  <span class="copy"><strong>{item.title}</strong><small>{item.capacity?.summary || item.detail}</small></span>
                  <Icon name="next" size={16}/>
                  {#if item.capacity}
                    <DriveUsageMeter name={item.title} used={item.capacity.used} total={item.capacity.total}/>
                  {/if}
                </button>
              {:else}
                {@const folderKey=appFolder(item)}
                <article class:expanded={isOpen}>
                  <div class="line">
                    <button class="primary-action" title={item.detail} disabled={!item.directory && !item.partner && !manageable}
                      aria-expanded={manageable && !item.directory ? isOpen : undefined}
                      onclick={e => item.directory || item.partner ? open(item) : toggle(item,e.currentTarget.closest("article")!)}>
                      <span class="symbol" class:source={!!item.node} class:shared={group.key === "Shared"}>
                        <Icon name={item.node && !item.folderId ? "remote" : item.kind} size={20}/>
                      </span>
                      <span class="copy"><strong>{item.title}</strong><small>{item.detail}</small></span>
                      {#if item.status}<small class:live={item.live} class:warn={!!item.warning}>{item.status}</small>{/if}
                      {#if item.directory || item.partner || manageable}
                        <span class="link">{item.directory ? "Open" : item.partner ? "View share" : isOpen ? "Close" : app.browserWorkspace ? "Browse" : item.node ? "Map" : "Manage"}</span>
                      {/if}
                    </button>
                    {#if item.folderId && item.node && !app.isMyDevice(item.node.id)}
                      {@const peer=item.node.id}
                      <button class="icon" title="View sharing" aria-label={"View sharing for " + item.title}
                        onclick={()=>app.reviewShare({peer,source:peer,direction:"inc",choice:"folder:"+item.folderId})}><Icon name="sharing" size={16}/></button>
                    {/if}
                    {#if folderKey}
                      <button class="icon" title="Create app with folder" aria-label={"Create app with " + item.title} onclick={() => app.openTask("apps","create-folder",folderKey)}><Icon name="apps" size={16}/></button>
                    {/if}
                    {#if item.open}
                      <button class="icon" title="Browse remote files" aria-label={"Browse " + item.title} onclick={() => open(item)}><Icon name="popout" size={16}/></button>
                    {/if}
                    {#if drive?.direction === "in"}
                      {@const refreshing = app.refreshingDrives.has(drive.id)}
                      <button class="icon" title="Refresh mapping" aria-label={"Refresh " + item.title} aria-busy={refreshing}
                        disabled={refreshing || drive.status === "connecting" || !app.backendConnected}
                        onclick={() => app.refreshDrive(drive.id)}><Icon name="refresh" size={16}/></button>
                      {#if item.directory}<button class="icon" title="Manage mapping" aria-label={"Manage " + item.title}
                        aria-expanded={isOpen} onclick={e => toggle(item,e.currentTarget.closest("article")!)}><Icon name="settings" size={16}/></button>{/if}
                    {/if}
                  </div>
                  {#if isOpen && manageable}
                    <div class="inline">
                      {#if drive}
                        {#if drive.status === "unavailable" && app.routeStates[drive.route.id]?.reason}
                          <p>{app.routeStates[drive.route.id].reason}</p>
                        {/if}
                        {#if confirm === item.key}
                          <p>Remove this mapping from both computers?</p>
                          <button class="btn small" onclick={() => confirm = ""}>Cancel</button>
                          <button class="btn small danger" onclick={() => { confirm = ""; void app.unmapDrive(drive.id); }}>Remove mapping</button>
                        {:else}
                          <div class="mapping-actions">
                            {#if app.driveRelationships.some(m => m.mapping === drive.id)}
                              <label class="notify">
                                <input type="checkbox" checked={app.offlineDriveAlerts.has(drive.id)}
                                  onchange={event => app.setDriveOfflineAlert(drive.id, event.currentTarget.checked)} />
                                <span>Notify when offline<small>Show in Notifications on this computer.</small></span>
                              </label>
                            {/if}
                            <button class="btn small danger" onclick={() => confirm = item.key}>Unmap drive</button>
                          </div>
                        {/if}
                      {:else if app.browserWorkspace && (item.pin || item.node)}
                        {@const peer = item.pin?.peer ?? item.node!.id}
                        {@const folder = item.pin?.folder ?? item.folderId}
                        {@const saved = app.browserDrivePins.some(pin => pin.peer === peer && pin.folder === folder)}
                        <div class="mapping-actions">
                          <button class="btn small" disabled={!item.node?.online} onclick={() => app.openBrowserDrive(peer,folder)}>Open</button>
                          <button class="btn small" onclick={() => app.toggleBrowserDrive(peer,item.title,folder)}>{saved ? "Remove shortcut" : "Save shortcut"}</button>
                        </div>
                      {:else if item.node}
                        <DrivePanel target={item.node.id} sourceOnly folderId={item.folderId} />
                      {/if}
                    </div>
                  {/if}
                </article>
              {/if}
            {:else}
              <p>{query ? "No matches in this group." : group.key === "Available" ? "Online computers and folders shared with you will appear here." :
                group.key === "Shared" ? "You haven’t shared any drives or folders." : group.key === "Local" ? "No local volumes found." : "No drives mapped here."}</p>
            {/each}
          </div>
        </section>
      {/if}
    {:else}
      <p>{query ? "No drives or sources match this search." : "No drives or sources available."}</p>
    {/each}
    {#if shown.reduce((total,g) => total + g.rows.length,0) > limit}
      <button class="btn small" onclick={() => limit += 50}>Show more</button>
    {/if}
  </div>
</div>

<style>
  .directory { display:flex; flex:1; min-height:0; flex-direction:column; padding:.1em 1.55em 0; }
  .toolbar,.toolbar label,.toolbar button,.filters,.line,.primary-action,.icon { display:flex; align-items:center; gap:.65em; }
  .toolbar { justify-content:space-between; }
  .toolbar label { flex:1; max-width:32em; background:var(--surface); border:1px solid var(--line-strong); border-radius:.7em; padding:0 .8em; color:var(--ink-soft); }
  .toolbar input { min-width:0; flex:1; font:inherit; padding:.7em 0; border:0; background:none; color:var(--ink); outline:none; }
  .toolbar label:focus-within { border-color:var(--accent); }
  .filters { flex-wrap:wrap; border-bottom:1px solid var(--line); margin-top:.7em; gap:0 .6em; }
  .filters button { display:flex; gap:.5em; align-items:center; background:none; color:var(--ink-soft); font:inherit;
    padding:.7em .35em; border:0; border-bottom:2px solid transparent; }
  .filters button:hover,.filters [aria-pressed=true] { color:var(--accent-ink); border-color:var(--accent); }
  b { border-radius:1em; font-size:.8em; padding:.15em .5em; background:var(--surface-2); }
  .content { flex:1; min-height:0; overflow:auto; padding:.8em .2em 2em; }
  section { margin-bottom:1.4em; }
  h2 { margin:.4em 0 .7em; font-size:1.3em; letter-spacing:-.025em; }
  h3 { margin:1em 0 .4em .3em; font-size:.95em; color:var(--c-share-ink); }
  .volumes { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(19em,100%),1fr)); gap:.8em; }
  .volume,article { color:var(--ink); border:1px solid var(--line); border-radius:.9em; background:var(--surface); }
  .volume { padding:1em; display:grid; grid-template-columns:auto minmax(0,1fr) auto; text-align:left; align-items:center; font:inherit;
    gap:.9em; background:linear-gradient(115deg,color-mix(in srgb,var(--m-storage) 8%,var(--surface)),var(--surface)); }
  .volume :global(meter) { grid-column:1/-1; height:.48em; }
  .volume:hover,article:hover,article.expanded { border-color:var(--line-strong); background:var(--surface-2); }
  article { margin-bottom:.45em; }
  .line { padding-right:.8em; gap:.4em; }
  .primary-action { padding:.75em; width:100%; flex:1; min-width:0; text-align:left; color:inherit; background:none; border:0; font:inherit; gap:.9em; }
  .symbol { border-radius:.7em; background:color-mix(in srgb,currentColor 10%,transparent); padding:.65em; color:var(--m-storage); display:grid; }
  .symbol.source { color:#87bfff; }
  .symbol.shared { color:var(--c-share-ink); }
  .copy { display:grid; flex:1; min-width:0; gap:.16em; }
  .copy>* { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  small,p { color:var(--ink-soft); font-size:.9em; }
  .live { color:var(--ok); }
  .warn { color:var(--warn); }
  .link { font-size:.9em; color:var(--accent-ink); font-weight:600; }
  .icon { padding:.5em; border-radius:.6em; border:1px solid var(--line-strong); background:var(--surface); color:var(--ink-soft); }
  .icon[aria-expanded=true],.icon:hover:enabled { color:var(--accent-ink); border-color:var(--accent); }
  .icon[aria-busy=true] { opacity:.45; }
  .inline { padding:.8em 1em; border-top:1px solid var(--line); }
  .mapping-actions,.notify { display:flex; align-items:center; gap:.7em; }
  .mapping-actions { flex-wrap:wrap; justify-content:space-between; }
  .notify,.notify input { cursor:pointer; }
  .notify input { margin:0; width:1.1em; height:1.1em; accent-color:var(--accent); }
  .notify small { display:block; margin-top:.15em; }
  .inline :global(.drive-panel .direction-list button strong),.inline :global(.drive-panel .source-list button strong) { font-size:.86rem; }
  .inline :global(.drive-panel .direction-list button small),.inline :global(.drive-panel .source-list button small) { font-size:.74rem; color:var(--ink-soft); }
  @container tasks (max-width:38em) {
    .directory { padding:0 .8em; }
    .toolbar { flex-wrap:wrap; }
    .primary-action { flex-wrap:wrap; gap:.4em; }
    .copy { flex-basis:calc(100% - 4em); }
    .primary-action>small { margin-left:auto; }
    .line { padding-right:.45em; }
    .filters { font-size:.9em; }
  }
</style>
