<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { onAmsRefresh } from "../../window-refresh";
  import { visibleRoutes } from "../../fleet-library.svelte";
  import AppPermissionCard from "./AppPermissionCard.svelte";
  import { libraryView as actions } from "../../library-window.svelte";
  const store = $derived(actions.current);
  import { app } from "../../store.svelte";
  import { fleetLabel } from "../../claim-destinations";
  import { categories, shelves, previewListings, type Listing, type Offer } from "../../app-catalog";
  import { reviewSwitch, type LibraryInstaller } from "../../library-switch";
  import { libraryActivity } from "../../app-activity";
  import LibraryProgress from "./LibraryProgress.svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import { memberKey } from "../../app-layout";
  import type { AppTile } from "./catalog";
  import LibraryAppDetail from "./LibraryAppDetail.svelte";
  import PublishLibrary from "./PublishLibrary.svelte";
  import IconProgress from "./IconProgress.svelte";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let {library,tiles,install,term,show,showUpdates,selected=$bindable("")}:{
    tiles:AppTile[];
    library:AppLibrary;install:LibraryInstaller;term:string;show:boolean;showUpdates:boolean;selected:string;
  }=$props();
  let detailId=$state("");
  let tag=$state(""),error=$state("");
  const routes=$derived(JSON.stringify(visibleRoutes()));
  // "own" is excluded from remote routes. Preview entries have no sender,
  // request or download target. They never participate in update detection.
  const own=$derived({thread:"own", title:fleetLabel(app.fleetName),
    apps:previewListings(library.installed).map(item=>({item}))});
  const preview=$derived(selected==="own");
  const fleet=$derived(preview ? own : store.fleets.find(f=>f.thread===selected));
  const detail=$derived(fleet?.apps.find(a=>a.item.id===detailId));
  const downloads=$derived(store.jobs.map(j=>({...j})));
  const matches=(a:Listing)=>[a.name,a.description,a.id,...a.tags].some(v=>v?.toLocaleLowerCase().includes(term));
  const fleets=$derived(store.fleets.filter(f=>f.title.toLocaleLowerCase().includes(term) || f.apps.some(a=>matches(a.item))));
  const matchOwn=$derived(!term || own.title.toLocaleLowerCase().includes(term) || "yours".includes(term));
  const cards=$derived(matchOwn || own.apps.some(a=>matches(a.item)) ? [own,...fleets] : fleets);
  const updates=$derived(fleets.flatMap(f=>f.apps.filter(a=>a.availability.state==="update" &&
    (matches(a.item) || f.title.toLocaleLowerCase().includes(term))).map(offer=>({offer,title:f.title}))));
  const sameRelease=(a:Offer,b:Offer)=>a.device===b.device && a.thread===b.thread &&
    a.item.id===b.item.id && a.item.version===b.item.version && a.item.visibility===b.item.visibility;
  const separateDownloads=$derived(!selected && showUpdates
    ? downloads.filter(j=>!updates.some(u=>sameRelease(u.offer,j)))
    : downloads.filter(j=>j.thread!==selected || !store.fleets.find(f=>f.thread===selected)?.apps.some(
        a=>a.availability.state==="conflict" && sameRelease(j,a))));
  type Row = Offer | {item:Listing};
  const available=$derived<Row[]>(fleet?.apps.filter(a=>(preview ? matchOwn : fleet.title.toLocaleLowerCase().includes(term))||matches(a.item))??[]);
  const tags=$derived(categories(available,a=>a.item.tags));
  const filtered=$derived(tags.find(t=>t.label===tag)?.items);
  const groups=$derived(filtered ? [{label:tag,items:filtered}] : shelves(available,a=>a.item.tags));
  const installed=(offer:Offer)=>library.installed.some(r=>r.app.id===offer.item.id && r.receivedFrom===offer.device &&
    (r.customizedFrom??r.app.version)===offer.item.version);
  function installedTile(offer:Offer) {
    const copy=library.installed.find(r=>r.app.id===offer.item.id && r.source==="copy" && r.receivedFrom===offer.device);
    return copy && tiles.find(tile=>tile.key===memberKey(copy));
  }
  let waiting = $state.raw<Offer>();
  function choose(thread:string) {waiting=undefined;selected=thread;detailId=tag=error="";}
  $effect(()=>{ if (!selected && detailId) choose(""); });
  export function back() {
    if (!selected) return false;
    if(detailId){detailId=error="";return true;}
    choose("");
    return true;
  }
  function run(fn:()=>unknown, background=false) {
    if(!background)error="";
    return Promise.resolve().then(fn).catch(e=>{
      if(!background || !error)error=e instanceof Error?e.message:String(e);
    });
  }
  function refresh() { run(actions.scan); }
  // An automatic scan must not erase a failed install review.
  function rescan() { run(actions.scan,true); }
  let reviewing=false, active=true;
  function review(nonce:string) {
    if(reviewing)return;
    reviewing=true;
    run(async()=>{
      const job=downloads.find(j=>j.nonce===nonce);
      if(!job)throw Error("Refresh App Library to review this download.");
      const current=library.installed.find(r=>r.app.id===job.item.id);
      const entry=await actions.review(nonce);
      if(!active || !store.jobs.some(j=>j.nonce===nonce && j.entry))return;
      if(job.availability.state!=="conflict")return install(entry);
      if(!current || !library.installed.includes(current) || entry.receivedFrom!==job.device)
        throw Error("This app changed. Review the listing again.");
      install(entry,undefined,reviewSwitch(library,current,job.title));
    }).finally(()=>{reviewing=false;});
  }
  async function requestSwitch(offer: Offer) {
    error="";
    waiting=offer.item.visibility==="public" ? offer : undefined;
    try { await actions.request(offer); }
    catch(e) {
      waiting=undefined;
      error=e instanceof Error?e.message:String(e);
    }
  }
  // Only continue a public switch opened here. Approval may arrive much later.
  $effect(()=>{
    const target=waiting;
    if(!target)return;
    const job=downloads.find(j=>sameRelease(target,j));
    if(!job || !["Ready","Declined","Failed"].includes(job.state))return;
    untrack(()=>{
      waiting=undefined;
      if(job.entry && selected===job.thread && !document.hidden)review(job.nonce);
    });
  });
  $effect(()=>{
    void routes;
    if (library.ready) {
      const timer=setTimeout(rescan,200);
      return ()=>clearTimeout(timer);
    }
    return;
  });
  onMount(()=>{
    const timer=setInterval(()=>{if (!document.hidden && !store.scanning) rescan();},60_000);
    return ()=>{active=false;clearInterval(timer);};
  });
  onAmsRefresh(refresh);
  $effect(()=>{
    const complete=store.jobs.filter(j=>j.state==="Ready" && installed(j));
    untrack(()=>complete.forEach(j=>run(()=>actions.dismiss(j.nonce),true)));
  });
</script>

{#snippet appRow(row:Row, publisher?:string, full=false)}
  {@const a="availability" in row ? row : undefined}
  {@const job=a && downloads.find(j=>sameRelease(j,a))}
  {@const ask=row.item.visibility==="requestable"}
  {@const info=a?.availability}
  {@const busy=a && libraryActivity(a.item.id)}
  {@const checking=a && (store.checking.includes(a.device) || !library.ready)}
  {#snippet controls()}
    {#if !a || !info}
      <span class="pill sample" class:yes={!ask}>{ask?"Request":"Get"}</span>
    {:else if busy}<LibraryProgress job={busy}/>
    {:else if job && !job.entry && job.state!=="Failed" && job.state!=="Declined"}
      {@const percent=job.state==="Downloading" && job.size ? Math.floor(job.done*100/job.size) : undefined}
      <button class="pill pending" disabled aria-busy="true" aria-live="polite">
        {#if job.state==="Requested"}Requested
        {:else}
          <IconProgress inline job={{phase:job.state==="Verifying" ? "Verifying" : "Downloading",percent}}/>
          {percent===undefined ? job.state : percent+"%"}
        {/if}
      </button>
      {#if publisher || info.state==="conflict"}
        <button class="icon" aria-label={"Dismiss "+job.item.name+" download"} onclick={()=>run(()=>actions.dismiss(job.nonce))}><Icon name="close" size={16}/></button>
      {/if}
    {:else if info.state==="installed" || info.state==="newer"}
      {@const tile=installedTile(a)}
      {#if tile}
        <button class="pill yes" disabled={!library.ready} onclick={tile.run}>Open</button>
      {:else}<small>Installed</small>{/if}
    {:else if info.state==="conflict" && job?.entry}
      <button class="pill yes" onclick={()=>review(job.nonce)}>Review</button>
      <button class="icon" aria-label={"Dismiss "+job.item.name+" download"} onclick={()=>run(()=>actions.dismiss(job.nonce))}><Icon name="close" size={16}/></button>
    {:else if checking}<LibraryProgress/>
    {:else if info.state==="conflict"}
      <button class="pill" class:yes={!ask} onclick={()=>requestSwitch(a)}>{job?.error ? "Retry" : ask ? "Request" : "Switch"}</button>
      {#if job}<button class="icon" aria-label={"Dismiss "+job.item.name+" download"} onclick={()=>run(()=>actions.dismiss(job.nonce))}><Icon name="close" size={16}/></button>{/if}
    {:else if publisher && job}
      {#if job.entry}<button class="pill yes" onclick={()=>review(job.nonce)}>Review</button>{/if}
      {#if job.state==="Failed"}<button class="pill" onclick={()=>run(()=>actions.retry(job.nonce))}>Retry</button>{/if}
      {#if job.state==="Declined"}<button class="pill" onclick={()=>run(()=>actions.request(a))}>Request again</button>{/if}
      <button class="icon" aria-label={"Dismiss "+job.item.name+" update"} onclick={()=>run(()=>actions.dismiss(job.nonce))}><Icon name="close" size={16}/></button>
    {:else if job?.entry}<button class="pill" onclick={()=>review(job.nonce)}>Review</button>
    {:else}
      {@const label=info.state==="update" ? (ask?"Request update":"Update") : (ask?"Request":"Get")}
      <button class="pill" class:yes={!ask} onclick={()=>run(()=>actions.request(a))}>{job?.error ? "Retry" : label}</button>
    {/if}
  {/snippet}
  {#if full}
    <LibraryAppDetail item={row.item} icon={row.item.icon??"code:lagoon"} source={fleet?.title??""}>
      {@render controls()}
      {#if job?.error}<small role="status">{job.error}</small>{/if}
    </LibraryAppDetail>
  {:else}
  <article class="row" tabindex="-1" id={publisher && job ? "library-alert-"+job.ref : undefined}>
    <button class="identity" aria-label={"View "+row.item.name} onclick={()=>{
      if(publisher && a)choose(a.thread);
      detailId=row.item.id;
    }}>
    <AppIcon id={row.item.icon??"code:lagoon"} size={54}/>
    <span class="info"><strong>{row.item.name}</strong>
      {#if publisher}<small>{publisher}</small>
      {:else if row.item.description}<small>{row.item.description}</small>{/if}
      {#if info?.state==="update"}
        <small>{info.replacesEdits?"Edited copy":"v"+info.from} → v{row.item.version}</small>
        {#if publisher && job && (job.error || job.state==="Declined")}
          <small role="status">{job.error || job.state}</small>
        {/if}
      {:else}
        <small>{ask?"Approval required":"Public"} · v{row.item.version}</small>
        {#if info?.state==="conflict" && (job?.error || job?.state==="Declined")}
          <small role="status">{job.error || "Request declined"}</small>
        {/if}
      {/if}
    </span>
    </button>
    {@render controls()}
  </article>
  {/if}
{/snippet}

{#if error}<p role="alert">{error}</p>{/if}
{#if !detailId && !preview && store.permissions.length}
  <section aria-label="Fleet app permissions">
    <h2>App permissions <small>{store.permissions.length}</small></h2>
    {#each store.permissions as request (request.ref)}
      <div id={"library-alert-"+request.ref} tabindex="-1">
        <AppPermissionCard {request} respond={choice=>run(()=>actions.respond(request.ref,choice))}/>
      </div>
    {/each}
  </section>
{/if}
{#if !detailId && !preview && store.requests.length}
  <section aria-label="App requests">
    <h2>Requests <small>{store.requests.length}</small></h2>
    {#each store.requests as r}
      <div class="row box" id={"library-alert-"+r.ref} tabindex="-1">
        <AppIcon id={r.icon??"code:lagoon"} size={44}/>
        <div class="info"><strong>{r.title} wants {r.name}</strong>
          <small>One copy · v{r.version} · No service or drive access</small>
        </div>
        <div class="buttons">
          <button class="pill" onclick={()=>run(()=>actions.decide(r.ref,false))}>Decline</button>
          <button class="pill yes" onclick={()=>run(()=>actions.decide(r.ref,true))}>Approve</button>
        </div>
      </div>
    {/each}
  </section>
{/if}
{#if !detailId && !preview && separateDownloads.length}
  <section aria-label="App downloads">
    <h2>Downloads</h2>
    {#each separateDownloads as j (j.nonce)}
      {@const progress=libraryActivity(j.item.id)}
      <div class="row box" id={"library-alert-"+j.ref} tabindex="-1">
        <AppIcon id={j.item.icon??"code:lagoon"} size={42}/>
        <div class="info"><strong>{j.item.name}</strong>
          <small role="status">{j.title} · v{j.item.version} · {j.error || (j.state==="Requested" ? "Waiting for approval" : j.state)}
            {j.state==="Downloading" && j.size ? Math.floor(j.done*100/j.size)+"%" : ""}</small>
        </div>
        {#if j.entry && progress}<LibraryProgress job={progress}/>
        {:else if j.entry}<button class="pill yes" onclick={()=>review(j.nonce)}>Review</button>{/if}
        {#if j.state==="Failed"}<button class="pill" onclick={()=>run(()=>actions.retry(j.nonce))}>Retry</button>{/if}
        <button class="icon" aria-label={"Dismiss "+j.item.name} onclick={()=>run(()=>actions.dismiss(j.nonce))}><Icon name="close" size={16}/></button>
      </div>
    {/each}
  </section>
{/if}
{#if !selected && showUpdates && updates.length}
  <section aria-label="Available updates" id="library-alert-updates" tabindex="-1">
    <h2>Updates <small>{updates.length}</small></h2>
    <div class="grid">
      {#each updates as {offer,title}}{@render appRow(offer,title)}{/each}
    </div>
  </section>
{/if}
{#if selected}
  <section class="detail" aria-label="Fleet apps">
    <button class="back" onclick={back}>‹ {detailId && fleet?fleet.title:"All fleets"}</button>
    {#if fleet && detailId}
      {#if detail}{@render appRow(detail,undefined,true)}
      {:else}<p role="status">This app is no longer listed.</p>{/if}
    {:else if fleet}
      {#if preview}<div class="preview"><b class="yours">Yours</b> Visible to connected fleets</div><PublishLibrary {library}/>{/if}
      <div class="title"><h2>{fleet.title}</h2><small>{fleet.apps.length} {fleet.apps.length===1?"app":"apps"}</small></div>
      {#if tags.length}
        <div class="tags" aria-label="Categories">
          <button class="pill" aria-pressed={!filtered} onclick={()=>tag=""}>All</button>
          {#each tags as t}
            <button class="pill" aria-pressed={tag===t.label} onclick={()=>tag=t.label}>{t.label} <span>{t.items.length}</span></button>
          {/each}
        </div>
      {/if}
      {#each groups as group}
        <h3>{group.label}</h3>
        <div class="grid">
          {#each group.items as a}{@render appRow(a)}{/each}
        </div>
      {:else}
        <p>{preview && !own.apps.length ? "Nothing listed yet. Choose Requestable or Public when creating or editing an app." : "No matching apps"}</p>
      {/each}
    {:else}
      <p role="status">{store.scanning?"Checking this fleet…":"This fleet’s apps are unavailable."}</p>
    {/if}
    {#if !preview}<small>Copies use your own connections. You review each app before installing.</small>{/if}
  </section>
{:else if show && cards.length}
  <section aria-label="Fleet libraries">
    <div class="title">
      <h2>Fleet libraries</h2>
      <button class="icon" aria-label="Refresh fleet libraries" disabled={store.scanning} onclick={refresh}><Icon name="refresh" size={17}/></button>
    </div>
    <div class="cards">
      {#each cards as f (f.thread)}
        {@const ask=f.apps.filter(a=>a.item.visibility==="requestable").length}
        <button class="card" class:own={f.thread==="own"} onclick={()=>choose(f.thread)}>
          <span class="art" class:single={f.apps.length<=1} class:pair={f.apps.length===2}>
            {#each f.apps.slice(0,4) as a}
              <span><AppIcon id={a.item.icon??"code:lagoon"} size={f.apps.length===1?50:f.apps.length===2?36:26}/></span>
            {:else}
              <AppIcon id="library" size={48}/>
            {/each}
          </span>
          <span class="info">
            {#if f.thread==="own"}<b class="yours">Yours</b>{/if}
            <strong>{f.title}</strong>
            <small>{!f.apps.length?"No published apps":[f.apps.length>ask?(f.apps.length-ask)+" public":"",ask?ask+" by request":""].filter(Boolean).join(" · ")}</small>
          </span>
          <span class="arrow" aria-hidden="true">›</span>
        </button>
      {/each}
    </div>
    {#if !fleets.length && routes!=="[]" && !term}<small role="status">{store.scanning?"Looking for apps…":"No apps available from connected fleets right now."}</small>{/if}
  </section>
{/if}

<style>
  [id^="library-alert-"]:focus {outline:2px solid var(--accent);outline-offset:2px;border-radius:1em}
  section {margin:1.1rem 0 1.4rem;min-width:0}
  h2,h3,p {margin:0}
  h2 {font-size:1.38rem;letter-spacing:-.032em;overflow-wrap:anywhere}
  h2 small {display:inline-flex;vertical-align:middle;padding:.16rem .54rem;margin:0 0 .15rem .3rem;background:var(--fill);border-radius:2rem;color:var(--link)}
  h3 {margin:1.25rem 0 .3rem;font-size:1.1rem}
  button {font:inherit;color:inherit;cursor:pointer;border:0}
  button:disabled {opacity:.65;cursor:default}
  .title,.row,.buttons,.tags,.card,.icon {display:flex;align-items:center;gap:.72rem}
  .title {justify-content:space-between;margin:.6rem 0}
  .cards {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,17.5rem),1fr));gap:.8rem}
  .card,.box {background:linear-gradient(118deg,color-mix(in srgb,var(--link) 11%,var(--surface)),var(--surface));
    border:1px solid color-mix(in srgb,var(--link) 22%,var(--line));border-radius:1.12rem;padding:.94rem;text-align:left}
  .card:nth-child(3n+2) {--link:#b699ff}
  .card:nth-child(3n) {--link:#45d8b1}
  .card.own {--link:var(--accent-ink)}
  .yours {display:block;width:fit-content;font-size:.76rem;font-weight:700;border-radius:2em;
    padding:.12em .65em;color:var(--accent-ink);background:color-mix(in srgb,var(--accent) 14%,transparent)}
  .card .yours {margin-bottom:.28em}
  .preview {display:flex;align-items:center;gap:.55em;color:var(--ink-soft);font-size:.88rem}
  .sample {cursor:default}
  .card:hover {border-color:var(--link)}
  .art {background:#10132742;display:grid;grid-template-columns:repeat(2,26px);grid-auto-rows:26px;
    gap:4px;padding:6px;border-radius:1rem;flex:none;min-height:56px;box-sizing:content-box}
  .art>span {display:grid}
  .art.pair {display:grid;grid-template-columns:56px;grid-template-rows:56px}
  .pair>span {grid-area:1/1;justify-self:start;align-self:start}
  .pair>span+span {justify-self:end;align-self:end;filter:drop-shadow(-2px -2px 4px #10102477)}
  .art.single {display:grid;grid-template-columns:56px;grid-auto-rows:56px;place-items:center}
  .arrow {font-size:1.65rem;color:var(--link)}
  .identity {display:flex;align-items:center;gap:.72rem;flex:1;min-width:0;padding:0;background:none;text-align:left}
  .identity:hover strong {color:var(--link)}
  .info {flex:1;min-width:0;overflow-wrap:anywhere;line-height:1.3}
  .info strong {font-size:1.02rem;letter-spacing:-.017em}
  small {color:var(--ink-soft);font-size:.84rem;display:block;margin-top:.22rem}
  .title small {flex:none}
    .grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,23rem),1fr));column-gap:1.7rem}
  article {border-top:1px solid var(--line);padding:.95rem 0}
  .box {margin-top:.5rem;flex-wrap:wrap}
  .box .info {min-width:min(9rem,100%)}
  .tags {overflow:auto;padding:.4rem 0;gap:.4rem}
  .pill,.icon {background:var(--fill);color:var(--link);padding:.54rem .93rem;border-radius:3rem;font-weight:680;font-size:.87rem;white-space:nowrap}
  .pill.yes,.pill[aria-pressed=true] {background:var(--link);color:#0a1731}
  .pill span {opacity:.76;margin-left:.28rem}
  .pill.pending {display:inline-flex;align-items:center;gap:.3em;opacity:1;cursor:progress;font-variant-numeric:tabular-nums}
  .icon {padding:.6rem;justify-content:center}
  .back {background:none;color:var(--link);padding:.5rem 0;font-weight:650}
  @container (max-width:27rem) {
    .row {gap:.48rem}
    .pill {font-size:.81rem;padding:.58rem .72rem}
    .buttons {margin-left:auto}
  }
  @container (max-width:19rem) {
    article.row {flex-wrap:wrap}
    article .info {min-width:7rem}
    article .pill {margin-left:auto}
  }
</style>
