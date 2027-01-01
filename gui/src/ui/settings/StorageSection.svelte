<script lang="ts">
  import { onMount, tick } from "svelte";
  import { app } from "../../store.svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import { humanBytes } from "../../types";
  import { distribution, storagePages, storageUsage, type StoragePage } from "../../settings-storage";
  import type { FleetfilesActivity } from "../../files-availability";
  import { fleetfilesActivity, fleetStorageLocalVolumes, fleetStorageSetPolicy, fleetStorageStatus, onFleetStorage,
    onFleetfilesChanged, type FleetStorageStatus, type FleetStorageVolume, type FleetStoragePolicy } from "../../tauri";
  import { storageReport } from "../../bundle-cache";
  import { browserCommand } from "../../browser/browser-backend";
  import SettingsSwitch from "./SecuritySwitch.svelte";
  import AttachmentStorage from "./AttachmentStorage.svelte";
  import StorageDevices from "./StorageDevices.svelte";
  import StorageFiles from "./StorageFiles.svelte";
  import StorageApps from "./StorageApps.svelte";
  import PackageStorage from "./PackageStorage.svelte";
  import Icon from "../tasks/Icon.svelte";

  let {page = $bindable(), library}: {page:StoragePage; library:AppLibrary} = $props();
  const browser = !!app.browserWorkspace;
  let status = $state.raw<FleetStorageStatus>();
  let localVolumes = $state.raw<FleetStorageVolume[]>([]);
  let estimate = $state<StorageEstimate>();
  let activity = $state.raw<FleetfilesActivity>();
  let sent = $state<number>();
  let downloads = $state<number>();
  let loading = $state(false), saving = $state(false), error = $state(""), failure = $state("");
  let heading: HTMLHeadingElement;
  let generation = 0;
  const policy = $derived(status?.plan.policy.value);
  const editable = $derived(!app.inFleet || app.canManageFleet);
  const dist = $derived(status && distribution(status, id=>app.machineByAnyId(id)?.id ?? id,
    id=>app.isMe(id) || !!app.machineByAnyId(id)?.online));
  const usage = $derived(browser
    ? estimate?.usage != null && estimate.quota != null ? storageUsage(estimate.usage,estimate.quota) : undefined
    : status && storageUsage(status.logicalUsedBytes,status.protectedCapacityBytes,status.attachmentUsedBytes));
  const copies = $derived(policy?.replicas ?? 1);
  const warning = $derived(!dist ? "" :
    dist.devices < copies ? "The copy target needs "+copies+" contributing devices. Add storage or lower the copy target." :
    !usage?.capacity ? "No protected capacity available." :
    dist.online < copies ? "Some contributors are offline. New copies may have to wait." : "");
  const apps = $derived(library.installed.filter(r => r.app.page));
  const size = (n?:number) => n == null ? "—" : humanBytes(n);
  const total = $derived(usage && (usage.over ? size(usage.over) + " over capacity" : size(usage.remaining) + " available"));

  async function refresh(includePackages=false) {
    const seq=++generation;
    error="";
    loading=true;
    if(includePackages) void storageReport().then(v=>downloads=v.used+v.expanded+v.partial).catch(()=>downloads=undefined);
    try {
      if (browser) {
        const [quota, attachments] = await Promise.allSettled([
          navigator.storage?.estimate?.(),
          browserCommand("chat_action")?.({payload:{action:"attachment_space"}})
        ]);
        if (generation!==seq) return;
        estimate=quota.status==="fulfilled"?quota.value:undefined;
        sent=attachments.status==="fulfilled"?(attachments.value as {used?:number}|undefined)?.used:undefined;
      } else {
        const [snapshot, volumes, transfers] = await Promise.all([
          fleetStorageStatus(),
          fleetStorageLocalVolumes().catch(()=>[]),
          page==="policy" ? fleetfilesActivity([]).catch(()=>undefined) : undefined
        ]);
        if (generation!==seq) return;
        status=snapshot;
        localVolumes=volumes;
        activity=transfers;
      }
    } catch {
      if(generation===seq) error="Can’t refresh Fleetfiles. Check that AMS is running on this device.";
    } finally {
      if(generation===seq) loading=false;
    }
  }
  onMount(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    let closed=false;
    const schedule=()=>{
      if(timer || closed)return;
      timer=setTimeout(()=>{timer=undefined;void refresh();},500);
    };
    const focus=()=>void refresh(true);
    focus();
    window.addEventListener("focus",focus);
    const listeners=browser ? [] : [onFleetStorage(schedule),onFleetfilesChanged(schedule)];
    return ()=>{
      closed=true;
      generation++;
      clearTimeout(timer);
      window.removeEventListener("focus",focus);
      for(const off of listeners)void off.then(stop=>stop());
    };
  });
  let prior: StoragePage = "overview";
  $effect(()=>{
    if(prior===page)return;
    prior=page;
    if(page==="overview" || page==="policy")void refresh(page==="overview");
    failure="";
    void tick().then(()=>{
      heading?.closest(".content")?.scrollTo(0,0);
      heading?.focus({preventScroll:true});
    });
  });
  async function save(run:()=>Promise<unknown>){
    if(saving)return;
    saving=true;
    failure="";
    try {await run();}
    catch(e){failure=String(e);}
    finally {await refresh();saving=false;}
  }
  function updatePolicy(patch:Partial<FleetStoragePolicy>){
    if(!editable)return;
    void save(async()=>{
      const current=await fleetStorageStatus();
      await fleetStorageSetPolicy({...current.plan.policy.value,...patch});
    });
  }
</script>

{#snippet row(id:StoragePage,icon:string,color:string,description:string,value="")}
  <button class="entry" onclick={()=>{ if(browser && id==="files") app.openTask("files"); else page=id; }}>
    <span class="symbol" style:background={color}><Icon name={icon} size={20}/></span>
    <span class="copy"><b>{storagePages[id]}</b><small>{description}</small></span>
    {#if value}<span class="value">{value}</span>{/if}
    <Icon name="next" size={16}/>
  </button>
{/snippet}

<section class="storage">
  <header>
    <h2 tabindex="-1" bind:this={heading}>{page==="overview" ? browser?"Browser storage":"Fleetfiles" : storagePages[page]}</h2>
    {#if page==="overview" || page==="policy" || page==="devices"}
      <button class="btn small" aria-label="Refresh storage" title="Refresh storage" disabled={loading} onclick={()=>refresh(true)}><Icon name="refresh" size={17}/></button>
    {/if}
  </header>
  {#if error || failure}<p class="warning" role="alert">{error || failure}</p>{/if}
  {#if page==="overview"}
    <section class="box hero" aria-label="Storage usage">
      {#if usage}
        <div class="numbers"><div><strong>{size(usage.used)}</strong> of {size(usage.capacity)} used</div>
          <b class:warning={usage.over>0}>{total}</b></div>
        <div class="bar" role="img" aria-label={size(usage.used)+" used, "+total}>
          <span class="files" style:width={usage.filesPercent+"%"}></span>
          {#if usage.attachmentsPercent}<span class="chat" style:width={usage.attachmentsPercent+"%"}></span>{/if}
        </div>
        <div class="legend">
          <span><i class="files"></i>{browser ? "Site data" : usage.attachments==null ? "All files" : "Files"} · {size(usage.files)}</span>
          {#if usage.attachments!=null}<span><i class="chat"></i>Attachments · {size(usage.attachments)}</span>{/if}
          <span><i></i>Available · {size(usage.remaining)}</span>
        </div>
        <p>{browser?"Estimates for this site on this device. The browser sets the quota.":"Each file counts once. Capacity accounts for the copy target and reserve."}</p>
      {:else if loading}
        <p role="status">Checking storage…</p>
      {:else}
        <p>{browser?"This browser hasn’t provided a storage estimate.":"Storage totals unavailable."}</p>
      {/if}
    </section>
    {#if dist && policy}
      <h3>Availability</h3>
      <div class="box">
        {@render row("devices","device","#357bd5",size(dist.allocated)+" contributed across "+dist.devices+" "+(dist.devices===1?"device":"devices"),dist.online+" online")}
        {@render row("policy","shield","#7754db",policy.reservePercent+"% reserve · "+(policy.pauseOnMetered?"Pause on metered networks":"Allow metered networks"),copies+(copies===1?" copy":" copies"))}
      </div>
      {#if warning}<p class="warning">{warning}</p>{/if}
    {:else if browser}
      <p>Manage Fleetfiles contributions and copies in Storage on a desktop.</p>
    {/if}
    <h3>Storage bins</h3>
    <div class="box">
      {@render row("files","files","#1785ee",browser?"Browse files available to this browser":"Fleetfiles excluding Chat attachments",browser?"":size(usage?.attachments==null?undefined:usage.files))}
      {@render row("attachments","rooms","#059c91","Sent files and attachment limit",size(browser?sent:usage?.attachments))}
      {@render row("apps","apps","#a14dd4","Offline files, databases and sync limits",apps.length+(apps.length===1?" app":" apps"))}
      {@render row("packages","storage","#c26823","Packages and installed files on this device",size(downloads))}
    </div>
    {#if !browser && status?.appReplicaBytes!=null}
      <p>Fleetfiles also holds {size(status.appReplicaBytes)} of verified app copies on this device. The bar shows fleet files only.</p>
    {/if}
  {:else if page==="attachments"}
    <AttachmentStorage/>
    {#if !browser}<StorageFiles attachments />{/if}
  {:else if page==="packages"}
    <section class="box padded"><PackageStorage/></section>
  {:else if page==="apps"}
    <StorageApps {library} {apps} replicas={status?.appReplicaBytes}/>
  {:else if page==="files"}
    {#if !browser}<StorageFiles/>{/if}
    <button class="btn" onclick={()=>app.openTask("files")}>Open Files &amp; drives <Icon name="next" size={16}/></button>
  {:else if page==="devices" && status}
    <StorageDevices {status} {localVolumes} {save} {saving} {editable}/>
  {:else if page==="policy" && policy && dist}
    <div class="box padded">
      <h3>Copy target</h3>
      <p>{dist.online} of {dist.devices} contributing devices online. Each copy needs a different device. Check individual files for confirmed copies.</p>
      {#if warning}<p class="warning" role="status">{warning}</p>{/if}
      <label>Copies
        <select aria-label="Copies" value={copies} disabled={saving || !editable} onchange={e=>updatePolicy({replicas:Number(e.currentTarget.value)})}>
          {#each [1,2,3,4,5,6,7,8] as count}<option value={count}>{count}</option>{/each}
        </select>
      </label>
      <label>Free-space reserve
        <select aria-label="Free-space reserve" value={policy.reservePercent} disabled={saving || !editable} onchange={e=>updatePolicy({reservePercent:Number(e.currentTarget.value)})}>
          {#each Array.from(new Set([5,10,15,20,30,40,50,policy.reservePercent])).sort((a,b)=>a-b) as percent}<option value={percent}>{percent}%</option>{/each}
        </select>
      </label>
      <SettingsSwitch title="Pause maintenance on metered networks" checked={policy.pauseOnMetered}
        disabled={saving || !editable} change={pauseOnMetered=>updatePolicy({pauseOnMetered})} />
      <p>Version history · {policy.versionRetentionDays} days</p>
      <p>Background copies outside the local network · {policy.rebalanceGibPerDay ? policy.rebalanceGibPerDay+" GiB per day" : "Paused"}</p>
      {#if !editable}<p>Ask a fleet owner or manager to change distribution.</p>{/if}
      <p>{size(dist.allocated)} allocated · {size(usage?.capacity)} protected capacity</p>
    </div>
    <section class="box padded">
      <h3>Fleetfiles activity</h3>
      {#if activity}
        <p>{activity.active.length} transferring · {activity.queued} queued</p>
        {#if activity.scanning}<p>Scanning local files…</p>{/if}
        {#if activity.issues.length}
          <details>
            <summary class="warning">Recent issues ({activity.issues.length})</summary>
            {#each activity.issues as issue}<p><b>{issue.path}</b> · {issue.detail}</p>{/each}
          </details>
        {/if}
        {#if activity.waiting?.length}
          <details>
            <summary>Waiting for a copy</summary>
            {#each activity.waiting as item}<p><b>{item.path}</b> · {item.detail}</p>{/each}
          </details>
        {/if}
      {:else}
        <p>{loading ? "Checking transfers…" : "Transfer activity unavailable."}</p>
      {/if}
    </section>
    <div class="box">{@render row("devices","device","#357bd5","Change contributions and availability roles")}</div>
  {/if}
</section>
<style>
  .storage {display:grid;gap:.8rem;container-type:inline-size;min-width:0}
  header,.numbers,.entry,label,.legend,.legend span {display:flex;align-items:center;gap:.7rem}
  header,.numbers,label {justify-content:space-between}
  h2,h3,p {margin:0}
  h2 {font-size:1.22em;outline:none}
  h3 {font-size:.96em;margin-top:.55em}
  .box {border:1px solid var(--line);background:var(--surface);border-radius:1.05rem;overflow:hidden;min-width:0}
  .hero,.padded {padding:1.2rem;display:grid;gap:.9rem}
  .hero {background:linear-gradient(120deg,color-mix(in srgb,var(--link,#428fff) 9%,var(--surface)),var(--surface) 76%)}
  .numbers,.legend {flex-wrap:wrap;font-variant-numeric:tabular-nums}
  .numbers {color:var(--ink-soft);font-size:.92em}
  strong {font-size:1.65em;letter-spacing:-.04em;color:var(--ink)}
  .numbers b {font-size:.94em;color:var(--good,#65dfb2)}
  .bar,.legend i {background:var(--line-strong,var(--line))}
  .bar {display:flex;overflow:hidden;height:1.25rem;border-radius:7px}
  .legend {gap:.5em 1.4em;color:var(--ink-soft);font-size:.85em}
  .legend span {gap:.5em}
  .legend i {width:.78em;height:.78em;border-radius:50%}
  .bar .files,.legend .files {background:#428fff}
  .bar .chat,.legend .chat {background:#33cbb8}
  p,small {color:var(--ink-soft);font-size:.88em;line-height:1.45;overflow-wrap:anywhere}
  .entry {font:inherit;text-align:left;border:0;background:transparent;color:var(--ink);width:100%;padding:1em 1.1em;cursor:pointer}
  .entry+.entry,label {border-top:1px solid var(--line)}
  .entry:hover,.entry:focus-visible {background:var(--surface-2)}
  .entry:focus-visible {outline-offset:-3px}
  .entry :global(svg) {flex:none}
  .symbol {display:grid;flex:none;place-items:center;width:2.28em;height:2.28em;border-radius:.74em;color:white}
  .copy {display:grid;gap:.18rem;flex:1;min-width:0;overflow-wrap:anywhere}
  .value {font-size:.94em;font-variant-numeric:tabular-nums;color:var(--ink-soft)}
  .entry>:global(svg) {color:var(--ink-faint)}
  .storage .warning {color:var(--warn,#ffbf53)}
  select {font:inherit;background:var(--surface-2);color:var(--ink);border-radius:.6em;padding:.4em .7em;border:1px solid var(--line)}
  label {padding-top:.75rem}
  summary {cursor:pointer}
  details p {margin-top:.6em}
  @container (max-width: 28rem) {
    .entry {padding:.85em .75em;gap:.6em;font-size:.94em}
    .hero,.padded {padding:.9rem}
    .value {font-size:.85em}
    .symbol {width:2em;height:2em}
  }
</style>

