<script lang="ts">
  import { tick } from "svelte";
  import { app } from "../../store.svelte";
  import { builtInKey } from "../../app-options.svelte";
  import { appKey, canMakeMine, mayShare, visibilityLabel, type Installation } from "../../fleet-apps";
  import { shelves as byTag, newerOriginal } from "../../app-catalog";
  import { fleetLibrary } from "../../fleet-library.svelte";
  import { memberKey } from "../../app-layout";
  import MakeMine from "./MakeMine.svelte";
  import FleetCollections from "./FleetCollections.svelte";
  import WebInstall from "./WebInstall.svelte";
  import {allowOrigin,resumeDevice,resumeWeb,openSavedPage} from "../../web-install";
  let web = $state<WebInstall>();
  import type { AppLibrary } from "../../app-library.svelte";
  import type { AppGroup } from "../../app-layout";
  import type { AppTile } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import IconProgress from "./IconProgress.svelte";
  import { activities, activityLabel } from "../../app-activity";
  import Icon from "./Icon.svelte";

  let { library, tiles, fleet, shareApp, editApp, open, install, page = false }: {
    library: AppLibrary; tiles: AppTile[]; fleet: boolean; page?: boolean;
    install?:(entry:Installation)=>void;
    shareApp:(id:string) => void;
    editApp:(id:string) => void;
    open:(action:"Create app"|"Install app") => void;
  } = $props();
  import {bytesLabel} from "../../app-bundle";
  import {storageReport,quotaMiB,setQuota,getBundle} from "../../bundle-cache";
  let limit=$state(quotaMiB());
  $effect(()=>{
    if(page && library.ready && app.pendingWebInstall && web) {
      const address=app.pendingWebInstall;
      app.pendingWebInstall="";
      void web.open(address);
    }
  });
  let usage=$state("");
  async function space(action="") {
    try {
      if(action==="set") setQuota(limit);
      const summary=await storageReport(action==="clean");
      usage=bytesLabel(summary.used)+" used on this device · "+bytesLabel(summary.reclaimable)+" unused in this fleet";
    } catch(e){usage=String(e);}
  }
  let dialog: HTMLDialogElement;
  let query = $state("");
  let filter = $state("All");
  let selectedFleet=$state("");
  $effect(()=>{
    const location=app.taskLocation;
    if (location.page!=="library" || !location.selected) return;
    selectedFleet=query="";
    filter="All";
    void tick().then(()=>{
      const row=document.getElementById("library-alert-"+location.selected);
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
  const shelves = $derived(categories.flatMap(c=>{
    const local=matches.filter(t => source(t.sharing?.record)===c.tab);
    return byTag(local,t=>t.sharing?.record.app.tags).map(({label,items,tagged})=>({
      tab:JSON.stringify([c.tab,label,tagged]), title:tagged?label+" · "+c.title:c.title, apps:items
    }));
  }));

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
  <WebInstall bind:this={web} {library}/>
  <section class="library" aria-label="App Library">
    <div class="web-search">
    <label class="search"><Icon name="search" size={19}/>
      <input type="search" aria-label="Search App Library" placeholder="Search apps, fleets and tags" bind:value={query}
        oninput={()=>{expanded=notice=error="";}}/>
    </label>
    <button class="btn small" disabled={!library.ready} onclick={()=>web?.open()}>
      <Icon name="download" size={16}/>Install from web
    </button>
    </div>
    {#if !selectedFleet}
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
      <FleetCollections {library} {install} {term} bind:selected={selectedFleet} show={filter==="All"} showUpdates={filter==="All" || filter==="Received"}/>
    {/if}
    {#if !selectedFleet}
    <div class="filters" role="group" aria-label="Filter apps">
      {#each ["All","Yours","Received","Built-in","Hidden"] as tab}
        <button aria-pressed={filter===tab} onclick={()=>{filter=tab; expanded=notice="";}}>{tab}</button>
      {/each}
    </div>
    {#if notice}<p role="status">{notice}</p>{/if}
    {#if error && !target}<p role="alert">{error}</p>{/if}
    {#each shelves as shelf (shelf.tab)}
    <section class="shelf" aria-label={shelf.title}>
      <h2>{shelf.title}</h2>
      <div class="list">
      {#each shelf.apps as tile (tile.key)}
        {@const record = tile.sharing?.record}
        {@const hidden = library.hidden.has(tile.key)}
        {@const self = tile.key === "library"}
        {@const job = activities.get(tile.key)}
        <div class="entry" id={record?"library-"+record.app.id:undefined} class:expanded={expanded===tile.key}>
          <button class="launch" aria-label={job ? tile.title + ", " + activityLabel(job) : tile.title} aria-busy={job ? true : undefined}
            disabled={busy} onclick={self ? () => toggleManage(tile.key) : tile.run}>
            <span class="face"><AppIcon id={tile.icon} size={54}/>{#if job}<IconProgress {job}/>{/if}</span>
            <span><strong>{tile.title}</strong>
              <small>{job ? activityLabel(job) : subtitle(tile)}</small>
              {#if record || hidden || library.shortcuts.includes(tile.key)}
                <small class="meta">{record ? "v"+record.app.version+" · " : ""}{location(tile.key)}</small>
              {/if}
              {#if record?.app.basedOn}
                {@const version=newerOriginal(record,library.installed,fleetLibrary.fleets)}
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
                {@const webSource=library.webSources.get(record.app.id)}
                {@const savedPage=library.webPages.get(record.app.id)}
                {@const remote=resumeDevice(library,record)}
                <small>{record.app.publisher ? record.app.publisher+" · " : ""}{visibilityLabel(record.app)} · {record.app.id}</small>
                {#if webSource}
                  <small>{record.app.page?"Offline copy":"Online"} · {webSource.start}</small>
                  {#if savedPage}
                    <small>Saved page · {savedPage}</small>
                    <button class="btn small" onclick={()=>apply(()=>openSavedPage(library,record,savedPage),"Opened in browser.")}>Open saved page</button>
                    <button class="btn small" onclick={()=>apply(()=>library.saveWebPage(record),"Saved page cleared.")}>Clear saved page</button>
                  {/if}
                  <button class="btn small" onclick={()=>web?.open(webSource.url,record,true)}>Check for updates</button>
                  {#if record.app.page}
                    <button class="btn small" disabled={busy} onclick={()=>apply(async()=>{
                      await getBundle(record.app.page!.bundle!);
                      const volume=library.data(record,app.fleetNetworkId,app.localId);
                      if ((await volume.status()).enabled) {
                        await volume.sync();
                        await volume.cache();
                      }
                    },"Downloaded for offline use.")}>Keep on this device</button>
                    <details class="website">
                      <summary>Website access · {allowOrigin(library,record)?"On":"Off"}</summary>
                      <p>This version can request public files from {new URL(webSource.start).hostname} and send data in the request path. No browser cookies are sent.</p>
                      <button class="btn small" onclick={()=>{
                        try {allowOrigin(library,record,!allowOrigin(library,record));}
                        catch(e){app.toast("warn",String(e));}
                      }}>{allowOrigin(library,record)?"Turn off":"Allow on this device"}</button>
                    </details>
                  {:else if remote}
                    <details class="website">
                      <summary>Remote Control · {remote.label}</summary>
                      <p>You last opened this app there. Remote Control opens the whole desktop, including any open tabs.</p>
                      <button class="btn small" onclick={()=>{
                        try {resumeWeb(library,record,remote.id);}
                        catch(e){app.toast("warn",String(e));}
                      }}>Open Remote Control</button>
                    </details>
                  {/if}
                {/if}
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
    </section>
    {:else}
      <p class="empty" role="status">{!library.ready ? "Loading apps…" : term ? "No matching installed apps" : filter==="Hidden" ? "No apps are hidden from Home." : "No apps in this category yet."}</p>
    {/each}
    {/if}
    <details class="space" ontoggle={e=>{if(e.currentTarget.open)void space();}}>
      <summary>App storage</summary>
      <p aria-live="polite">{usage}</p>
      <label>Device limit in MiB <input type="number" min="1" step="1" bind:value={limit}/></label>
      <button class="btn small" onclick={()=>space("set")}>Save limit</button>
      <button class="btn small" onclick={()=>space("clean")}>Clear unused packages</button>
      <p>Applies to compressed storage and each expanded app. Clearing unused versions keeps installed apps and saves.</p>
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
  .library {max-width:68rem;margin:auto;padding:clamp(.9rem,3cqw,2rem);container-type:inline-size;
    --link:#76baff; --fill:color-mix(in srgb,var(--ink) 9%,var(--surface));}
  .search,.actions,.filters,.more,.launch,.entry,.feature-title {display:flex;align-items:center;gap:.64rem;}
  .more,.entry {flex-wrap:wrap;}
  .space {margin:1.15rem 0 1.5rem;border-top:1px solid var(--line);padding-top:1rem;font-size:.9rem;color:var(--ink-soft)}
  .space summary {cursor:pointer;width:fit-content}
  .space input {width:6.4rem}
  .space p,.space button {margin:.4rem .3rem .2rem 0}
  .search {min-width:0;background:var(--fill);border-radius:.84rem;padding:0 .85rem;color:var(--ink-soft)}
  .web-search{display:flex;gap:.6rem;flex-wrap:wrap}
  .web-search .search{flex:1 1 14rem}
  .website{flex-basis:100%;font-size:.9rem;overflow-wrap:anywhere}
  .website summary{cursor:pointer;color:var(--link)}
  .website p{margin:.5rem 0}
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
  .shelf h2 {font-size:1.48rem;letter-spacing:-.035em;font-weight:760;margin-bottom:.45rem}
  .list {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:2.3rem;align-items:start}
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
    .launch {gap:.64rem}
    .pill {padding-inline:.78rem}
    .manage,.share {min-width:2.24rem}
  }
  @container (max-width:20rem) {
    .filters {justify-content:flex-start}
    .filters button {font-size:.78rem;padding-inline:.35rem}
    .entry .actions {gap:0}
    .feature-title :global(svg) {display:none}
    .pill.restore {max-width:5.5rem;line-height:1.1}
    .launch {gap:.46rem}
  }
</style>
