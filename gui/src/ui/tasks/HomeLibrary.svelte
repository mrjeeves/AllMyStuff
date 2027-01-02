<script lang="ts">
  import { tick } from "svelte";
  import { app } from "../../store.svelte";
  import { builtInKey } from "../../app-options.svelte";
  import { appKey, canMakeMine, mayShare, visibilityLabel, type Installation } from "../../fleet-apps";
  import { shelves as byTag, newerOriginal } from "../../app-catalog";
  import { libraryView } from "../../library-window.svelte";
  import { memberKey } from "../../app-layout";
  import MakeMine from "./MakeMine.svelte";
  import DomainCollections from "./DomainCollections.svelte";
  import LibraryAppDetail from "./LibraryAppDetail.svelte";
  import {sourceOf,host} from "../../domain-library";
  import type {LibraryInstaller} from "../../library-switch";
  import FleetCollections from "./FleetCollections.svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { AppGroup } from "../../app-layout";
  import type { AppTile } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import IconProgress from "./IconProgress.svelte";
  import { activities, activityLabel } from "../../app-activity";
  import Icon from "./Icon.svelte";

  let { library, tiles, fleet, shareApp, editApp, open, install, page = false }: {
    library: AppLibrary; tiles: AppTile[]; fleet: boolean; page?: boolean;
    install?:LibraryInstaller;
    shareApp:(id:string) => void;
    editApp:(id:string) => void;
    open:(action:"Create app"|"Install app") => void;
  } = $props();
  import PackageStorage from "../settings/PackageStorage.svelte";
  let showSpace = $state(false);
  let dialog: HTMLDialogElement;
  let query = $state("");
  let filter = $state("All");
  let selectedFleet=$state("");
  let selection=$state.raw<{key:string;link?:string}>();
  const listing=$derived(selection ? tiles.find(t=>t.key===selection?.key && t.sharing) : undefined);
  let expandedDomain=$state(false), domains=$state<ReturnType<typeof DomainCollections>>();
  let collections = $state<ReturnType<typeof FleetCollections>>();
  export function back() {
    if(listing){selection=undefined;return true;}
    return domains?.back() || collections?.back() || false;
  }
  function resetList(){
    selection=undefined;
    selectedFleet=query="";
    filter="All";
  }
  $effect(()=>{
    const location=app.taskLocation;
    if (location.page==="library" && location.selected && !location.filter?.startsWith("domain:")) resetList();
  });
  // A newly opened library can receive its queue after the navigation event.
  let focused: typeof app.taskLocation | undefined;
  $effect(()=>{
    const location=app.taskLocation;
    if (location.page!=="library" || !location.selected || location===focused) return;
    void libraryView.current;
    void tick().then(()=>{
      if (app.taskLocation!==location) return;
      const row=document.getElementById("library-alert-"+location.selected);
      if (row) focused=location;
      row?.focus({preventScroll:true});
      row?.scrollIntoView({block:"center"});
    });
  });
  let busy = $state(false);
  let error = $state("");
  let notice = $state("");
  let expanded = $state("");
  let inspiration = $state.raw<Installation>();
  async function closeMine(saved?:Installation) {
    inspiration=undefined;
    if (!saved) return;
    query=error="";
    filter="Yours";
    expanded=memberKey(saved);
    notice=saved.app.name+" is ready. Use Edit app to make changes.";
    library.reveal=expanded;
    await tick();
    const group=sections.find(s=>s.tab==="Yours")?.groups.find(g=>g.items.some(t=>t.key===expanded));
    if (group) {
      opened[group.key]=true;
      await tick();
    }
    document.getElementById("library-"+saved.app.id)?.scrollIntoView({block:"nearest"});
  }
  function toggleManage(key:string) {
    expanded = expanded === key ? "" : key;
    notice = error = "";
  }
  type Target = { key: string; title: string; group?: AppGroup };
  let target = $state.raw<Target>();
  let uninstall = $state.raw<Installation>();
  const location = (key: string) => library.hidden.has(key) ? "Hidden" : library.shortcuts.includes(key) ? "Quick launch" : "On Home";
  const source = (r?: Installation) => !r ? "Built-in" : r.source === "own" ? "Yours" : "Received";
  function subtitle(tile: AppTile) {
    if (!tile.sharing) return tile.detail;
    const {record, caption} = tile.sharing;
    return caption || record.app.description || (record.app.publisher && "By " + record.app.publisher)
      || {own:"Your original", copy:"Your copy", client:"Shared client", hosted:"Hosted app"}[record.source];
  }
  const categories = [
    {tab:"Yours", title:"Made by you"},
    {tab:"Received", title:"Shared with you"},
    {tab:"Built-in", title:"Built into AMS"}
  ];
  const term = $derived(query.trim().toLocaleLowerCase());
  const matches = $derived(tiles.filter(t => {
    const r = t.sharing?.record;
    if (filter !== "All" && filter !== source(r) && !(filter === "Hidden" && library.hidden.has(t.key))) return false;
    return [t.title, r?.app.id, r?.app.publisher,...(r?.app.tags??[])].some(s => s?.toLocaleLowerCase().includes(term));
  }).sort((a,b) => Number(!a.sharing) - Number(!b.sharing) || a.title.localeCompare(b.title)));
  const opened = $state<Record<string,boolean>>({});
  const sections = $derived(categories.map(c=>{
    const local=matches.filter(t=>source(t.sharing?.record)===c.tab);
    const groups=byTag(local,t=>t.sharing?.record.app.tags).map(group=>({
      ...group, key:JSON.stringify([c.tab,group.label.toLowerCase(),group.tagged])
    }));
    // Keep small collections one click away. Search and Hidden always
    // reveal matches without disturbing the user's browsing position.
    const collapsible=groups.length>1 && !term && filter!=="Hidden";
    return {...c, count:local.length, groups, collapsible};
  }).filter(s=>s.count));
  type Section = typeof sections[number];
  const isOpen=(section:Section,key:string)=>!section.collapsible || (opened[key] ?? section.count<12);
  function setOpen(group:Section["groups"][number],open:boolean) {
    opened[group.key]=open;
    if (!open && group.items.some(tile=>expanded===tile.key)) expanded="";
  }
  function setAllOpen(section:Section,open:boolean) {
    for (const group of section.groups) setOpen(group,open);
  }

  export async function show(card: Target, remove?: Installation) {
    if (busy) return;
    target = card;
    uninstall = remove;
    error = notice = "";
    await tick();
    if (!dialog?.isConnected) return;
    dialog.showModal();
  }

  async function apply(change: () => Promise<unknown>, message: string) {
    if (busy) return;
    busy = true;
    error = notice = "";
    try {
      await change();
      expanded = "";
      if (dialog.open) dialog.close();
      if (page) notice = message;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
  function confirm(card: Target) {
    const record = uninstall;
    if (record) {
      if (!library.installed.includes(record)) { error = "This app changed. Review it again."; return; }
      return apply(() => library.remove(record.app.id), card.title + " removed.");
    }
    if (card.group) return apply(() => library.saveGroup(card.group!, card.title, []), "Group removed.");
    return apply(() => library.showOnHome(card.key, false), card.title + " removed from Home.");
  }
</script>

{#if page}
  <section class="library" aria-label="App Library">
    {#if listing?.sharing}
      {@const record=listing.sharing.record}
      {@const receipt=sourceOf(library,record)}
      <button class="listing-back" onclick={back}>‹ App Library</button>
      {#key selection}
      <LibraryAppDetail item={record.app} icon={listing.icon} source={receipt?host(receipt.pin.url):record.app.publisher || source(record)}
        file={receipt?.file} pin={receipt?.follow?receipt.pin:undefined}>
        <button class="pill" disabled={busy} onclick={listing.run}>Open</button>
        <button class="btn small" onclick={()=>app.openAppSettings(appKey(record.app.id))}>App settings</button>
        {#if selection?.link}
          <button class="btn small" onclick={()=>domains?.start(selection?.link)}>View online listing</button>
        {/if}
      </LibraryAppDetail>
      {/key}
    {:else}
    <label class="search"><Icon name="search" size={19}/>
      <input type="search" aria-label="Search App Library" placeholder="Search apps, fleets and tags" bind:value={query}
        oninput={()=>{expanded=notice=error="";}}/>
    </label>
    {/if}
    {#if !listing && !selectedFleet && !expandedDomain}
    <div class="features" class:compact={!!term || filter!=="All"}>
      <button class="feature create" aria-label="Create app" disabled={!library.ready} onclick={()=>open("Create app")}>
        <span class="art" aria-hidden="true">
          <span class="rear"><AppIcon id="rooms" size={68}/></span>
          <span class="front"><AppIcon id="agents" size={78}/></span>
        </span>
        <span class="feature-title"><Icon name="add" size={21}/>Create app</span>
        <span class="caption">Make a tool or game to share.</span>
      </button>
      <button class="feature install" aria-label="Install app" disabled={!library.ready} onclick={()=>open("Install app")}>
        <span class="art" aria-hidden="true">
          <span class="rear"><AppIcon id="library" size={68}/></span>
          <span class="front"><AppIcon id="files" size={78}/></span>
        </span>
        <span class="feature-title"><Icon name="download" size={20}/>Install app</span>
        <span class="caption">Open an .amsapp file.</span>
      </button>
    </div>
    {/if}
    {#if install}
      {#if !listing && !expandedDomain}<FleetCollections bind:this={collections} {library} {tiles} {install} {term} bind:selected={selectedFleet} show={filter==="All"} showUpdates={filter==="All" || filter==="Received"}/>{/if}
      <DomainCollections bind:this={domains} {library} {tiles} {install} {term} bind:expanded={expandedDomain}
        visible={!listing && !selectedFleet && filter==="All"} reset={resetList}
        openInstalled={(key,link)=>selection={key,link}}/>
    {/if}
    {#if !listing && !selectedFleet && !expandedDomain}
    <div class="filters" role="group" aria-label="Filter apps">
      {#each ["All","Yours","Received","Built-in","Hidden"] as tab}
        <button aria-pressed={filter===tab} onclick={()=>{filter=tab; expanded=notice="";}}>{tab}</button>
      {/each}
    </div>
    {#if notice}<p role="status">{notice}</p>{/if}
    {#if error && !target}<p role="alert">{error}</p>{/if}
    {#each sections as section (section.tab)}
    <section class="shelf" aria-label={section.title}>
      <div class="section-heading">
        <h2>{section.title} <span class="count">{section.count}</span></h2>
        {#if section.collapsible}
          {@const allOpen=section.groups.every(group=>isOpen(section,group.key))}
          <button class="all" onclick={()=>setAllOpen(section,!allOpen)}>
            {allOpen?"Collapse all":"Expand all"}
          </button>
        {/if}
      </div>
      {#each section.groups as group (group.key)}
        {@const visible=isOpen(section,group.key)}
        {#if section.collapsible}
          <h3>
            <button class="category" aria-expanded={visible} onclick={()=>setOpen(group,!visible)}>
              <span class="arrow"><Icon name="next" size={17}/></span>
              <span class="label">{group.label}</span>
              <span class="count">{group.items.length}</span>
              {#if !visible}
                <span class="preview" aria-hidden="true">
                  {#each group.items.slice(0,8) as tile (tile.key)}
                    <span title={tile.title}><AppIcon id={tile.icon} size={32}/></span>
                  {/each}
                  {#if group.items.length>8}<span class="rest">+{group.items.length-8}</span>{/if}
                </span>
              {/if}
            </button>
          </h3>
        {:else if group.tagged || section.groups.length>1}
          <h3 class="category-name">{group.label}</h3>
        {/if}
        {#if visible}{@render appRows(group.items)}{/if}
      {/each}
    </section>
    {:else}
      <p class="empty" role="status">{!library.ready ? "Loading apps…" : term ? "No matching installed apps" : filter==="Hidden" ? "No apps are hidden from Home." : "No apps in this category yet."}</p>
    {/each}
    {#snippet appRows(apps:AppTile[])}
      <div class="list">
      {#each apps as tile (tile.key)}
        {@const record = tile.sharing?.record}
        {@const hidden = library.hidden.has(tile.key)}
        {@const self = tile.key === "library"}
        {@const job = activities.get(tile.key)}
        <div class="entry" id={record?"library-"+record.app.id:undefined} class:expanded={expanded===tile.key}>
          <button class="launch" aria-label={job ? tile.title + ", " + activityLabel(job) : tile.title} aria-busy={job ? true : undefined}
            disabled={busy} onclick={self ? () => toggleManage(tile.key) : record ? ()=>selection={key:tile.key} : tile.run}>
            <span class="face"><AppIcon id={tile.icon} size={54}/>{#if job}<IconProgress {job}/>{/if}</span>
            <span><strong>{tile.title}</strong>
              <small>{job ? activityLabel(job) : subtitle(tile)}</small>
              {#if record || hidden || library.shortcuts.includes(tile.key)}
                <small class="meta">{record ? "v"+record.app.version+" · " : ""}{location(tile.key)}</small>
              {/if}
              {#if record?.app.basedOn}
                {@const version=newerOriginal(record,library.installed,libraryView.current.fleets)}
                {#if version}<small class="original">{record.app.basedOn.name} v{version} is available separately</small>{/if}
              {/if}
            </span>
          </button>
          <div class="actions">
            {#if hidden}
              <button class="pill restore" disabled={busy} aria-label={"Add " + tile.title + " to Home"}
                onclick={() => apply(() => library.showOnHome(tile.key, true), tile.title + " added to Home.")}>Add to Home</button>
            {:else if !self}
              {#if record && mayShare(record)}
                <button class="share" disabled={busy} aria-label={"Share " + tile.title} title="Share app" onclick={()=>shareApp(record.app.id)}>
                  <Icon name="sharing" size={18}/>
                </button>
              {/if}
              <button class="pill" aria-label={"Open " + tile.title} disabled={busy} onclick={tile.run}>Open</button>
            {/if}
            <button class={self && !hidden ? "pill" : "manage"} title="Manage app" aria-label={"Manage "+tile.title}
              aria-expanded={expanded===tile.key} onclick={()=>toggleManage(tile.key)}>{self && !hidden ? "Manage" : "•••"}</button>
          </div>
          {#if expanded===tile.key}
            <div class="more">
              {#if record}
                <small>{record.app.publisher ? record.app.publisher+" · " : ""}{visibilityLabel(record.app)} · {record.app.id}</small>
                {#if record.app.basedOn}
                  {@const base=record.app.basedOn}
                  <small>Based on {base.name} v{base.version}{base.publisher?" by "+base.publisher:""} · {base.id}</small>
                {/if}
                {#if record.source==="own" || record.source==="copy"}
                  <button class="btn small" onclick={()=>editApp(record.app.id)}><Icon name="edit" size={16}/>Edit app</button>
                {/if}
                {#if canMakeMine(record)}
                  <button class="btn small" disabled={busy} onclick={()=>inspiration=record}><Icon name="copy" size={16}/>Make my own</button>
                {/if}
                {#if hidden && mayShare(record)}<button class="btn small" onclick={()=>shareApp(record.app.id)}>Share app</button>{/if}
              {/if}
              <button class="btn small" onclick={()=>app.openAppSettings(record ? appKey(record.app.id) : builtInKey(tile.key))}>
                <Icon name="settings" size={16}/>App settings
              </button>
              {#if !hidden}
                <button class="btn small" disabled={busy} onclick={()=>show(tile)}><Icon name="exclude" size={16}/>Remove from Home</button>
              {/if}
              {#if record}
                <button class="btn small danger" disabled={busy} onclick={()=>show(tile,record)}>
                  <Icon name="trash" size={16}/>{fleet ? "Remove from fleet" : "Uninstall app"}
                </button>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
      </div>
    {/snippet}
    {/if}
    <details class="space" bind:open={showSpace}>
      <summary>App storage</summary>
      {#if showSpace}<PackageStorage />{/if}
    </details>
  </section>
{/if}

{#if inspiration}
  <MakeMine {library} source={inspiration} close={closeMine}/>
{/if}
<dialog bind:this={dialog} aria-labelledby="library-title" oncancel={e=>{if(busy)e.preventDefault()}}
  onclose={()=>{target=undefined;uninstall=undefined;error="";}}>
  {#if target}
    {@const card = target}
    <h2 id="library-title">{card.group ? "Ungroup" : "Remove"} “{card.title}”{card.group ? "?" : uninstall ? fleet ? " from the fleet?" : " from this device?" : " from Home?"}</h2>
    {#if uninstall}
      <p>{fleet ? "This uninstalls the app on every device in your fleet." : "This uninstalls the app from this device."}
        Reinstalling starts a new installation. Existing service grants remain in Sharing.</p>
      {#if uninstall.source==="own"}<p>Keep a copy of your original before removing it. Copies already sent to others stay with them.</p>{/if}
    {:else}
      <p>{card.group ? "The apps will appear separately on Home." : "The app stays installed. You can open it or restore its icon in App Library."}
        {library.shortcuts.includes(card.key) ? "This also clears its Quick launch slot." : ""}
        {fleet ? "Changes sync across devices using this layout or a linked page." : "This changes the current layout."}</p>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    <div class="actions">
      <button class="btn" disabled={busy} onclick={()=>dialog.close()}>Cancel</button>
      <button class="btn" class:danger={!!uninstall} class:primary={!uninstall} disabled={busy} onclick={()=>confirm(card)}>
        {card.group ? "Ungroup" : uninstall ? "Confirm removal" : "Remove from Home"}
      </button>
    </div>
  {/if}
</dialog>

<style>
  .listing-back {justify-self:start;text-align:left;background:none;border:none;font:inherit;font-weight:700;color:var(--link);padding:.5rem 0}
  .library:has(:global([data-app-detail])) :is(.search,.space) {display:none}
  .library {max-width:68rem;margin:auto;padding:clamp(.9rem,3cqw,2rem);container-type:inline-size;
    --link:#76baff; --fill:color-mix(in srgb,var(--ink) 9%,var(--surface));}
  .search,.actions,.filters,.more,.launch,.entry,.feature-title {display:flex;align-items:center;gap:.64rem;}
  .more,.entry {flex-wrap:wrap;}
  .space {margin:1.15rem 0 1.5rem;border-top:1px solid var(--line);padding-top:1rem;font-size:.9rem;color:var(--ink-soft)}
  .space summary {cursor:pointer;width:fit-content}
  .search {min-width:0;background:var(--fill);border-radius:.84rem;padding:0 .85rem;color:var(--ink-soft)}
  .search:focus-within {outline:2px solid var(--link)}
  .search input {flex:1;min-width:0;color:var(--ink);padding:.66rem 0;min-height:44px;border:0;outline:none;background:none;font:inherit;font-size:max(1rem,16px);}
  .search input::placeholder {color:var(--ink-soft)}
  .features {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.15rem;margin:1.25rem 0}
  .feature {isolation:isolate;position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:flex-start;
    justify-content:center;gap:.35rem;min-height:9.5rem;padding:1.45rem;color:#fff;text-align:left;
    font:inherit;border-radius:1.32rem;border:0;box-shadow:inset 0 1px 1px #ffffff35,0 6px 18px #05051329;}
  .create {background:radial-gradient(ellipse at 96% 110%,#ff89c6 0%,transparent 64%),linear-gradient(120deg,#422482,#823cd8 68%,#cd65ef)}
  .install {background:radial-gradient(ellipse at 98% 110%,#59f1d8,transparent 64%),linear-gradient(120deg,#0d3379,#0668c7 66%,#3596f0)}
  .art {position:absolute;top:50%;right:3%;width:37%;height:100%;z-index:-1;
    display:grid;place-items:center;transform:translateY(-50%);pointer-events:none}
  .art::before {content:"";position:absolute;aspect-ratio:1;width:116%;border-radius:50%;
    border:1px solid #ffffff35;box-shadow:0 0 0 1.4rem #ffffff0a,0 0 0 2.9rem #ffffff0a}
  .art span {position:absolute;display:grid;filter:drop-shadow(0 10px 12px #10082f42)}
  .rear {transform:translate(-38%,-13%) rotate(-17deg)}
  .front {transform:translate(26%,11%) rotate(13deg)}
  .feature-title {font-size:clamp(1.15rem,2.6cqw,1.65rem);font-weight:750;letter-spacing:-.035em;line-height:1.12}
  .caption {max-width:57%;font-size:.95em;line-height:1.35;color:#fffffff0}
  .compact .feature {min-height:44px;align-items:center;padding:.75rem .3rem;border-radius:.9rem}
  .compact .art,.compact .caption {display:none}
  .compact .feature-title {font-size:1rem}
  .filters {gap:.28rem;flex-wrap:wrap}
  .filters button {font:inherit;font-weight:600;font-size:.93em;color:var(--ink-soft);border:0;border-radius:2rem;padding:.55em .96em;background:transparent;}
  .filters button[aria-pressed=true] {color:var(--link);background:color-mix(in srgb,var(--link) 15%,var(--surface));}
  .shelf {margin-top:1.15rem;padding-top:1.15rem;border-top:1px solid var(--line-strong)}
  .section-heading,.shelf h2,.category,.preview,.arrow {display:flex;align-items:center}
  .section-heading {justify-content:space-between;gap:.6rem;flex-wrap:wrap;margin-bottom:.5rem}
  .shelf h2 {font-size:1.48rem;letter-spacing:-.035em;font-weight:760;gap:.6rem}
  .count {font-size:.8rem;font-weight:650;letter-spacing:0;color:var(--ink-soft);font-variant-numeric:tabular-nums;
    padding:.16rem .47rem;border-radius:1rem;background:var(--fill)}
  .all {font:inherit;font-weight:650;font-size:.9rem;color:var(--link);border:0;background:none;padding:.65rem .4rem}
  .all:hover {text-decoration:underline}
  .shelf h3 {font-size:1.06rem;letter-spacing:-.015em;margin:.55rem 0 0}
  .category-name {padding-top:.4rem;color:var(--ink-soft)}
  .category {gap:.65rem;width:100%;text-align:left;min-height:4.1rem;padding:.7rem 1rem .7rem .8rem;
    border-radius:1rem;border:1px solid var(--line);background:var(--surface);font:inherit;letter-spacing:inherit;color:inherit}
  .category:hover,.category[aria-expanded=true] {background:color-mix(in srgb,var(--link) 7%,var(--surface));border-color:var(--line-strong)}
  .arrow {color:var(--link);flex:none}
  .category[aria-expanded=true] .arrow {transform:rotate(90deg)}
  .label {overflow-wrap:anywhere;min-width:0}
  .preview {margin-left:auto;gap:.52rem;flex:none}
  .preview span {display:flex}
  .rest {color:var(--ink-soft);font-size:.85rem}
  .list {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:2.3rem;align-items:start}
  .list + h3 {margin-top:1.1rem}
  .empty {text-align:center;padding:2rem 1rem;color:var(--ink-soft)}
  .entry {position:relative;gap:.25rem;min-width:0;justify-content:space-between;padding:.83rem 0}
  .entry::after {position:absolute;content:"";bottom:0;left:4.15rem;right:0;height:1px;background:var(--line)}
  .launch {gap:.8rem;min-width:0;flex:1;background:none;border:0;text-align:left;color:inherit;font:inherit;padding:0;}
  .launch>span {min-width:0;overflow-wrap:anywhere;}
  .face { position:relative; display:flex; flex:none; }
  .launch strong {display:block;font-size:1.04em;letter-spacing:-.015em;font-weight:650;}
  small {display:block;margin-top:.19rem;color:var(--ink-soft);font-size:.85em;line-height:1.28}
  .launch small {display:-webkit-box;line-clamp:2;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .meta {font-size:.75em}
  .launch:hover strong {color:var(--link)}
  .entry .actions {gap:.18rem}
  .manage,.share,.pill {display:inline-flex;align-items:center;justify-content:center;color:var(--link);font:inherit;
    font-weight:700;background:none;border:0;border-radius:2rem;min-width:2.35rem;min-height:2.5rem;padding:0 .2rem}
  .manage {letter-spacing:.08em}
  .pill {position:relative;background:var(--fill);font-size:.94em;min-height:2.1rem;padding:.3rem 1.05rem;}
  .pill::after {content:"";position:absolute;inset:-.35rem 0}
  .pill.restore {padding-inline:.75rem;font-size:.86rem}
  .manage[aria-expanded=true],.manage:hover,.share:hover,.filters button:hover {background:var(--fill)}
  .pill:hover {background:var(--link);color:var(--bg)}
  .feature:hover {filter:brightness(1.09)}
  .more {width:100%;padding:.8rem;border-radius:1rem;background:var(--surface);margin-top:.65rem}
  .more small {width:100%;overflow-wrap:anywhere;}
  .launch small.original {color:var(--link);white-space:normal}
  .more .btn {display:inline-flex;align-items:center;gap:.42rem;min-height:2.35rem}
  .danger {color:#ff9cae;border-color:#b45669;}
  dialog {margin:auto;width:min(30rem,94vw);padding:1.25rem;color:var(--ink);background:var(--surface);border:1px solid var(--line-strong);border-radius:1.35rem;}
  dialog::backdrop {background:#060514ac;backdrop-filter:blur(7px);}
  h2 {margin:0;font-size:1.25rem;overflow-wrap:anywhere;}
  dialog .actions {justify-content:flex-end;flex-wrap:wrap;}
  @container (max-width:51rem) {
    .list {grid-template-columns:minmax(0,1fr)}
    .feature {min-height:8.5rem;padding:1rem}
    .features {gap:.75rem}
    .art {scale:.8;transform-origin:50% 0}
  }
  @container (max-width:38rem) {
    .features {gap:.65rem;margin:1rem 0}
    .feature {padding:.85rem .45rem;min-height:8.7rem;justify-content:flex-end;align-items:center;border-radius:1.1rem}
    .feature-title,.compact .feature-title {font-size:1.03rem;gap:.32rem}
    .caption {display:none}
    .art {right:auto;top:35%;width:7.5rem;scale:.75;}
    .filters {justify-content:space-between;gap:.1rem;}
    .filters button {font-size:.84rem;padding:.68rem .44rem}
    .shelf h2 {font-size:1.35rem}
    .category {gap:.45rem;min-height:3.65rem;padding:.64rem .72rem .64rem .5rem}
    .shelf h3 {font-size:.97rem}
    .preview {gap:.2rem}
    .preview span:nth-child(n+4) {display:none}
    .launch {gap:.64rem}
    .pill {padding-inline:.78rem}
    .manage,.share {min-width:2.24rem}
  }
  @container (max-width:20rem) {
    .preview span:nth-child(n+3) {display:none}
    .filters {justify-content:flex-start}
    .filters button {font-size:.78rem;padding-inline:.35rem}
    .entry .actions {gap:0}
    .feature-title :global(svg) {display:none}
    .pill.restore {max-width:5.5rem;line-height:1.1}
    .launch {gap:.46rem}
  }
</style>
