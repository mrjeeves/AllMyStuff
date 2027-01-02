<script lang="ts">
  import {onMount,untrack} from "svelte";
  import {app} from "../../store.svelte";
  import {deviceLock} from "../../device-lock.svelte";
  import {onAmsRefresh} from "../../window-refresh";
  import type {AppLibrary} from "../../app-library.svelte";
  import type {Installation} from "../../fleet-apps";
  import type {AppTile} from "./catalog";
  import {activities,libraryActivity} from "../../app-activity";
  import LibraryProgress from "./LibraryProgress.svelte";
  import IconProgress from "./IconProgress.svelte";
  import {installedSource,reviewSwitch,type LibraryInstaller} from "../../library-switch";
  import {memberKey} from "../../app-layout";
  import {shelves} from "../../app-catalog";
  import {type Verified,type Pin,type Category,verifyPage,pageLimit,checkPin} from "../../domain-format";
  import {available,childPage,descend,domainCheckKey,fetchRoot,host,intent,listingPath,onlineLibraryURL,fetchEntry,mayLink,release,sourceOf,updates,
    type Offer} from "../../domain-library";
  import {releaseLinks} from "../../domain-publisher";
  import {bytesLabel} from "../../app-bundle";
  import Icon from "./Icon.svelte";
  import AppIcon from "./AppIcon.svelte";
  import DomainLibraryIcon from "./DomainLibraryIcon.svelte";
  import LibraryAppDetail from "./LibraryAppDetail.svelte";
  import DomainCategory from "./DomainCategory.svelte";
  import {readListing} from "../../app-catalog";

  let {library,tiles,install,term,visible,expanded=$bindable(false),reset,openInstalled}:{
    library:AppLibrary;tiles:AppTile[];install:LibraryInstaller;
    term:string;visible:boolean;expanded:boolean;reset:()=>void;
    openInstalled:(key:string,link:string)=>void;
  }=$props();
  let stack=$state.raw<Verified[]>([]), page=$derived(stack.at(-1)), address=$state("");
  let expected=$state.raw<Pin>(), target=$state(""), busy=$state(""), message=$state(""), error=$state("");
  let links=$state.raw<Offer[]>([]),progress=$state(0), controller:AbortController|undefined;
  let pending=$state.raw<{entry:Installation;offer:Offer;existing:Installation}>();
  let stopChecks=$state(false), problems=$state.raw<string[]>([]);
  let remove=$state.raw<Pin>(), searching=$state.raw<Offer[]>(), alive=true, seq=0;
  const saved=$derived(library.domains.sites.find(p=>p.url===page?.pin.url));
  const origins=$derived(library.installed.flatMap(record=>{
    const r=sourceOf(library,record);
    return r?[{record,r}]:[];
  }));
  const matches=(s:string)=>!term||s.toLocaleLowerCase().includes(term);
  const offers=$derived(searching??page?.body.apps?.map(item=>({item,page:page!}))??[]);
  const detail=$derived(target?offers.find(o=>o.item.id===target):undefined);
  const related=$derived(detail?.page.body.apps?.filter(a=>a.id!==target).slice(0,4));
  const groups=$derived(shelves(offers
    .filter(({item})=>matches([item.name,item.description,...item.tags].join(" "))),o=>o.item.tags));
  const current=(scope:string,n:number)=>alive&&seq===n&&!deviceLock.locked&&library.ready&&scope===library.securityScope;
  function clear(){
    seq++;controller?.abort();busy=error=message=target="";stack=[];pending=remove=expected=searching=undefined;
  }
  export function back(){
    if(!expanded)return false;
    if(busy){controller?.abort();seq++;busy="";}
    error=message="";
    if(pending||remove){pending=remove=undefined;return true;}
    if(target){target="";return true;}
    if(searching){searching=undefined;return true;}
    if(stack.length>1){stack=stack.slice(0,-1);return true;}
    clear();expanded=false;address="";return true;
  }
  export function start(value="",pin?:Pin){
    clear();reset();expanded=true;address=value;expected=pin;
    if(value)void load();
  }
  function safeDestination(link:string){
    try{return intent(link);}catch{return undefined;}
  }
  let last:typeof app.taskLocation|undefined;
  $effect(()=>{
    const t=app.taskLocation;
    if (t.page==="library" && t.selected && t!==last && !t.filter?.startsWith("domain:")) {
      last=t;
      untrack(()=>{if(expanded){clear();expanded=false;address="";}});
    }
    if(library.ready && !deviceLock.locked && t.page==="library" && t!==last && t.filter?.startsWith("domain:")){
      last=t;untrack(()=>{
        const value=t.filter!.slice(7);
        // Library Online links carry an ID, not the device's install state.
        // Show our own record immediately, even offline or on a different
        // version. Only an explicit visit to the listing can change sources.
        const link=!t.selected ? safeDestination(value) : undefined;
        if(link?.id && link.url===onlineLibraryURL){
          const record=library.installed.find(r=>r.app.id===link.id);
          if(record){
            clear();expanded=false;address="";reset();
            openInstalled(memberKey(record),value);
            return;
          }
        }
        try{start(value,t.selected?checkPin(JSON.parse(t.selected)):undefined);}
        catch{error="Open the library file again.";}
      });
    }
  });
  $effect(()=>{
    void library.securityScope;
    if(!library.ready || deviceLock.locked)untrack(()=>{clear();expanded=false;links=[];problems=[];first=true;});
  });
  let first=$state(true);
  $effect(()=>{
    if(library.ready && !deviceLock.locked && first){
      first=false;
      untrack(()=>void refresh());
    }
  });
  async function work(name:string,fn:(ok:()=>boolean)=>Promise<void>){
    if(busy)return;
    const n=++seq,scope=library.securityScope;
    busy=name;error=message="";progress=0;
    const ok=()=>current(scope,n);
    try{await fn(ok);}catch(e){if(ok())error=e instanceof Error?e.message:String(e);}
    finally{if(seq===n)busy="";}
  }
  async function load(){
    await work("Checking",async ok=>{
      const link=intent(address.trim());
      const root=await fetchRoot(library,link.url,expected);
      if(!ok())return;
      const pages=await listingPath(root,link.path,link.id,ok);
      if(!ok())return;
      if(link.id){
        if(!pages.at(-1)?.body.apps?.some(a=>a.id===link.id))throw Error("This app is no longer listed.");
      }else if(!library.domains.sites.some(p=>p.url===link.url)){
        if(root.cachedAt)throw Error("Reconnect to add this library.");
        await library.rememberSite(root.pin);
        if(!ok())return;
        message="Library added.";
      }
      stack=pages;target=link.id;
    });
  }
  async function pick(f?:File){
    if(!f)return;
    let pin:Pin|undefined;
    await work("Reading",async ok=>{
      if(f.size>pageLimit)throw Error("Choose an .amslib under 256 KiB.");
      const root=await verifyPage(new Uint8Array(await f.arrayBuffer()));
      if(!ok())return;
      pin=root.pin;
    });
    if(pin && alive)start(pin.url,pin);
  }
  function visit(p:Pin){start(p.url,p);}
  async function choose(o:Offer){
    const state=available(library,o);
    const previous=library.installed.find(r=>r.app.id===o.item.id);
    if(state==="Conflict" && previous && sourceOf(library,previous)?.pin.url===o.page.pin.url)
      throw Error("The signed release changed. Refresh the library.");
    if(state==="Open"){const record=library.installed.find(r=>r.app.id===o.item.id);if(record)tiles.find(t=>t.key===memberKey(record))?.run();return;}
    await work(o.item.id,async ok=>{
      controller=new AbortController();
      const entry=await fetchEntry(o,n=>{if(ok())progress=n;},controller.signal);
      if(!ok()||controller.signal.aborted)return;
      if(library.installed.find(r=>r.app.id===o.item.id)!==previous || available(library,o)!==state)throw Error("The installation changed. Review it again.");
      if(previous && (state==="Link" || state==="Conflict")){
        if(state==="Link"){
          try {
            mayLink(previous,entry);
            pending={entry,offer:o,existing:previous};return;
          } catch { /* A different local build needs a switch, never a new receipt alone. */ }
        }
        install(entry,release(o),reviewSwitch(library,previous,host(o.page.pin.url)));
        return;
      }
      install(entry,release(o));
    });
  }
  async function refresh(){
    const scope=library.securityScope;
    const result=await updates(library);
    if(alive && scope===library.securityScope && !deviceLock.locked){links=result.offers;problems=result.failures;}
  }
  onAmsRefresh(async()=>{
    const here=page, revision=seq;
    await refresh();
    // Keep the current listing visible while checking it. A background check
    // must never pull someone out of a category or an active review.
    if(!here || page!==here || seq!==revision || busy || pending || remove || searching || !alive)return;
    await work("Checking",async ok=>{
      const root=await fetchRoot(library,here.pin.url,here.pin);
      const pages=await descend(root,here.path);
      if(ok())stack=pages;
    });
  });
  onMount(()=>{return()=>{alive=false;controller?.abort();};});
  // Each verified parent owns its category objects. Going back can reuse its
  // previews, while a refresh or a new library creates a fresh set of keys.
  const previews=new WeakMap<Category,Promise<Verified>>();
  async function category(parent:Verified,card:Category){
    let pending=previews.get(card);
    if(!pending){
      pending=childPage(parent,card);
      previews.set(card,pending);
      pending.catch(()=>previews.delete(card));
    }
    const next=await pending;
    if(Date.parse(next.body.expires)<=Date.now())throw Error("Refresh this expired listing.");
    return next;
  }
  function openCategory(parent:Verified,card:Category,choice?:string|Category){
    void work("Opening",async ok=>{
      const next=await category(parent,card);
      if(!ok())return;
      if(choice && typeof choice!=="string"){
        const nested=await category(next,choice);
        if(ok())stack=[...stack,next,nested];
      }else{
        target=choice??"";
        stack=[...stack,next];
      }
    });
  }
  async function copy(url:string){
    try{await navigator.clipboard.writeText(url);message="Link copied. Paste it in Chat to share a card.";}
    catch{message=url;}
  }
  async function searchAll(){
    const root=stack[0];
    await work("Searching",async ok=>{
      const found=new Map<string,Offer>(),seen=new Set<string>();
      async function walk(p:Verified){
        if(!ok())return;
        if(seen.has(p.body.page)||seen.size>=32)throw Error("Repeated page or too many categories.");
        seen.add(p.body.page);
        for(const item of p.body.apps??[]){
          const prev=found.get(item.id);
          if(prev&&prev.item.package.sha256!==item.package.sha256)throw Error("Conflicting app versions.");
          found.set(item.id,{page:p,item});
        }
        for(const c of p.body.categories??[])await walk(await childPage(p,c));
      }
      await walk(root);
      if(ok()){searching=[...found.values()];target="";}
    });
  }
</script>

{#snippet offer(o:Offer,full=false)}
  {@const state=available(library,o)}
  {@const currentApp=library.installed.find(r=>r.app.id===o.item.id)}
  {@const blocked=state==="Conflict" && currentApp && sourceOf(library,currentApp)?.pin.url===o.page.pin.url}
  {@const activity=libraryActivity(o.item.id) ?? activities.get(domainCheckKey(o.item.id))}
  {#snippet actions()}
    {#if busy===o.item.id}
      <button class="pill progress" aria-busy="true" onclick={()=>controller?.abort()}>
        <IconProgress inline job={progress===100?{phase:"Verifying"}:{phase:"Downloading",percent:progress||undefined}}/>
        {progress===100?"Verifying":progress+"%"} · Cancel
      </button>
    {:else if activity}<LibraryProgress job={activity}/>
    {:else if busy==="Checking" || !library.ready}<LibraryProgress/>
    {:else if !blocked}
      <button class="pill" disabled={!!busy || !!o.page.cachedAt && state!=="Open"} onclick={()=>choose(o)}>{state==="Conflict"?"Switch":state==="Link"?"Review":state}</button>
    {/if}
  {/snippet}
  {#snippet status()}
      {#if blocked}<small>The signed release changed. Refresh this library before updating.</small>
      {:else if state==="Conflict" && currentApp}
        <small>Installed · {installedSource(library,currentApp)}{currentApp.app.version!==o.item.version?" · v"+currentApp.app.version:""}</small>
      {:else if state==="Link"}<small>Compare this copy before linking or switching.</small>{/if}
  {/snippet}
  {#snippet share()}
    <button class="link" onclick={()=>copy(releaseLinks(o.page.pin.url,o.page.path,o.item.id).web)}>Copy app link</button>
  {/snippet}
  {#if full}
    <LibraryAppDetail item={o.item} icon={readListing(o.item).icon??"code:lagoon"}
      source={host(o.page.pin.url)} pin={o.page.pin} file={o.item.package}>
      {@render actions()}{@render share()}{@render status()}
    </LibraryAppDetail>
  {:else}
    <div class="entry">
      <button class="identity" aria-label={"View "+o.item.name} onclick={()=>{
        if(expanded){target=o.item.id;message=error="";}
        else start(releaseLinks(o.page.pin.url,o.page.path,o.item.id).web,o.page.pin);
      }}>
        <AppIcon id={readListing(o.item).icon??"code:lagoon"} size={50}/>
        <span class="grow"><b>{o.item.name}</b>
          <small>v{o.item.version} · {bytesLabel(o.item.package.bytes)} · {host(o.page.pin.url)}</small>
          {#if o.item.description}<small>{o.item.description}</small>{/if}
          {@render status()}
        </span>
      </button>
      {@render share()}{@render actions()}
    </div>
  {/if}
{/snippet}
{#if expanded}
  <section class="domain" aria-label="Domain library">
    <button class="link" onclick={back}>‹ {target&&searching?"Search results":target&&page?page.body.title:stack.length>1?stack[stack.length-2].body.title:"App Library"}</button>
    {#if !page}
      {#if busy}
        <p role="status">{safeDestination(address)?.id?"Opening app…":"Opening library…"}</p>
      {:else}
        <h2>Add a library</h2>
        <form onsubmit={e=>{e.preventDefault();void load();}}>
          <label>Library or app link<input placeholder="https://example.org/apps.amslib" bind:value={address} oninput={()=>expected=undefined}/></label>
          <div class="row">
            <label class="btn">Open .amslib<input type="file" class="file" accept=".amslib" onchange={e=>pick(e.currentTarget.files?.[0])}/></label>
            <button class="btn primary" disabled={!address.trim()}>{safeDestination(address.trim())?.id?"View app":"Add library"}</button>
          </div>
        </form>
      {/if}
    {:else}
      {#if !target}
      <div class="row">
        {#if stack[0].body.icon}<AppIcon id={stack[0].body.icon} size={48}/>{/if}
        <div class="grow"><h2>{searching?"Search all":page.body.title}</h2><small>{host(page.pin.url)}{saved?" · In your library":""}</small></div>
        {#if saved}
          <button class="btn small" onclick={()=>{stopChecks=false;remove=saved}}>Remove library</button>
        {:else}
          <button class="btn primary" disabled={!!busy||!!page.cachedAt} onclick={()=>work("Adding",async()=>{await library.rememberSite(page!.pin);message="Library added.";})}>Add library</button>
        {/if}
      </div>
      {/if}
      {#if page.cachedAt}<small>Offline · Last checked {new Date(page.cachedAt).toLocaleString()}. Refresh to install.</small>{/if}
      {#if remove}
        {@const followed=origins.filter(({r})=>r.follow && r.pin.url===remove?.url)}
        <div class="box"><p>Remove this library from your fleet? Installed apps stay on Home.</p>
          {#if followed.length}
            <p>{followed.map(o=>o.record.app.name).join(", ")} will keep checking this site for updates.</p>
            <label><input type="checkbox" bind:checked={stopChecks}/> Stop all checks for this site</label>
          {/if}
          <button class="btn" onclick={()=>remove=undefined}>Cancel</button>
          <button class="btn danger" disabled={!!busy} onclick={()=>work("Removing",async()=>{await library.rememberSite(remove!,true,stopChecks);clear();expanded=false;})}>Confirm removal</button></div>
      {/if}
      {#if pending}
        {@const match=pending}
        <div class="box"><p>Use {host(match.offer.page.pin.url)} for future updates to {match.entry.app.name}? The existing version matches. Updates can read your saved data.</p>
          <button class="btn" onclick={()=>pending=undefined}>Cancel</button>
          <button class="btn primary" disabled={!!busy} onclick={()=>work("Linking",async()=>{
            await library.followSite(match.existing,release(match.offer));pending=undefined;message="Updates linked.";
          })}>Link updates</button></div>
      {/if}
      {#if target}
        {#if detail}
          {#key detail.item.id}{@render offer(detail,true)}{/key}
          {#if related?.length}
            <h3>More in {detail.page.body.title}</h3>
            <div class="related">
              {#each related as item}
                <button disabled={!!busy || !!pending} onclick={()=>{target=item.id;error=message="";}}>
                  <AppIcon id={readListing(item).icon??"code:lagoon"} size={46}/>{item.name}
                </button>
              {/each}
            </div>
          {/if}
        {:else}<p role="status">This app is no longer listed.</p>{/if}
      {:else}
      <div class="row">
        <button class="link" onclick={()=>copy(releaseLinks(page!.pin.url,page!.path).web)}>Copy library link</button>
        {#if !searching && stack[0].body.categories?.length}<button class="link" disabled={!!busy} onclick={searchAll}>Search all categories</button>{/if}
      </div>
      {#if !searching && page.body.categories?.length}
        <div class="cards">
          {#each page.body.categories as card (card)}
            {@const parent=page}
            <DomainCategory {card} {parent} disabled={!!busy} load={category}
              open={choice=>openCategory(parent,card,choice)}/>
          {/each}
        </div>
      {/if}
      {#each groups as group}
        {#if groups.length>1 || (group.tagged && (searching || group.label.toLowerCase()!==page.body.title.toLowerCase()))}
          <h3>{group.label}</h3>
        {/if}
        {#each group.items as o (o.item.id)}{@render offer(o)}{/each}
      {:else}
        {#if term || searching}<small>No matching apps here.</small>{/if}
      {/each}
      {/if}
      <details><summary>Source details</summary><small>{page.pin.url}<br/>Revision {page.pin.revision} · Expires {new Date(page.body.expires).toLocaleDateString()}<br/>Signing key {page.pin.key}</small></details>
    {/if}
  </section>
{:else if visible}
  <section class="domain">
    {#each links.filter(o=>origins.some(({record,r})=>record.app.id===o.item.id && r.follow && r.pin.url===o.page.pin.url && r.version!==o.item.version)) as o}
      {@render offer(o)}
    {/each}
    <div class="row">
      <h2>Domain libraries</h2>
      {#if library.domains.sites.length}
        <button class="btn small" onclick={()=>start()}>＋ Add library</button>
      {/if}
    </div>
    {#if !library.domains.sites.length}
      <button class="site entry add-library" onclick={()=>start()}>
        <span class="glyph"><Icon name="add" size={26}/></span>
        <span class="grow"><b>Add library</b><small>Paste a link or open an .amslib file.</small></span>
        <span aria-hidden="true">›</span>
      </button>
    {/if}
    {#each library.domains.sites.filter(p=>matches(p.title+" "+host(p.url))) as p (p.url)}
      <button class="site entry" onclick={()=>visit(p)}>
        <DomainLibraryIcon {library} pin={p}/>
        <span class="grow"><b>{host(p.url)}</b>{#if p.title!==host(p.url)}<small>{p.title}</small>{/if}</span>
        <span aria-hidden="true">›</span>
      </button>
    {/each}
    {#if origins.length}
      <details><summary>App update sources · {origins.length}</summary>
        {#each problems as problem}<small>{problem}</small>{/each}
        {#each origins as {record,r}}
          <div class="entry">
            <button class="identity" onclick={()=>start(releaseLinks(r.pin.url,r.path,record.app.id).web,r.pin)}>
              <AppIcon id={record.app.icon??"code:lagoon"} size={44}/>
              <span class="grow"><b>{record.app.name}</b><small>{host(r.pin.url)} · {r.follow?"Following":"Stopped"}</small></span>
            </button>
            <button class="pill" disabled={!!busy} onclick={()=>work("Saving",async()=>{
              await library.followSite(record,{...r,follow:!r.follow});
              if(!r.follow)await refresh();
            })}>{r.follow?"Stop updates":"Follow updates"}</button></div>
        {/each}
      </details>
    {/if}
  </section>
{/if}
{#if message}<p role="status">{message}</p>{/if}
{#if error}<p role="alert">{error}</p>{/if}
<style>
  .pill.progress{display:inline-flex;align-items:center;gap:.35em;font-variant-numeric:tabular-nums}
  .domain{display:grid;grid-template-columns:minmax(0,1fr);gap:.85rem;margin:1.2rem 0;overflow-wrap:anywhere;min-width:0}
  .domain:has(:global([data-app-detail])){margin-top:0}
  .related{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:.7rem}
  .related button{display:flex;align-items:center;gap:.72rem;background:none;border:0;color:inherit;font:inherit;font-weight:600;text-align:left;padding:.5rem 0;cursor:pointer}
  .related button:hover{color:var(--link)}
  .identity{flex:1 1 16rem;display:flex;align-items:center;gap:.8rem;min-width:0;border:0;color:inherit;background:none;font:inherit;padding:0;text-align:left;cursor:pointer}
  .identity:hover b{color:var(--link)}
  .row,.entry{display:flex;align-items:center;gap:.8rem;justify-content:space-between;flex-wrap:wrap}
  h2,h3,p{margin:0}h2{font-size:1.3rem}small{display:block;color:var(--ink-soft);margin-top:.2rem}
  .grow{min-width:7rem;flex:1;text-align:left}.site{width:100%;font:inherit;flex-wrap:nowrap;text-align:left;background:linear-gradient(115deg,#204e684f,#20194338);border:1px solid #608bd44f;color:inherit;border-radius:1rem;padding:1rem}
  .site:hover{border-color:var(--accent-ink)}.entry:not(.site){border-bottom:1px solid var(--line);padding:.8em 0}
  .add-library{border-style:dashed;border-color:#74baff75;color:var(--link)}
  .add-library:focus-visible{outline:2px solid var(--link);outline-offset:3px}
  .site .grow{min-width:0}
  .add-library .glyph{flex:none}
  .site > span:last-child{font-size:1.25rem}
  .glyph{display:grid;place-items:center;width:2.9rem;height:2.9rem;color:white;border-radius:.85rem;background:linear-gradient(135deg,#166bca,#18b2ac)}
  .pill,.link{font-weight:700;color:#82c4ff;border:none;background:none;padding:.45em 0}.link{text-align:left;justify-self:start}
  .pill{padding:.5em 1.2em;border-radius:2em;background:#7b8fc22b}.pill:hover,.link:hover{color:var(--accent-ink)}
  .cards{display:grid;gap:.9rem;grid-template-columns:repeat(auto-fill,minmax(min(19rem,100%),1fr))}
  form{display:grid;gap:1rem}input:not(.file,[type=checkbox]){margin-top:.4rem;width:100%;box-sizing:border-box}
  .file{position:absolute;width:1px;height:1px;opacity:0}.box{padding:1rem;border-radius:1rem;background:#6b77b322}
  summary{cursor:pointer;font-size:.9rem;color:var(--ink-soft)}[role=alert]{color:#ffad85}[role=status]{overflow-wrap:anywhere}
</style>
