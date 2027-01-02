<script lang="ts">
  import type { AppLibrary } from "../../app-library.svelte";
  import { appIcon, type Installation } from "../../fleet-apps";
  import { humanBytes } from "../../types";
  import { app } from "../../store.svelte";
  import AppIcon from "../tasks/AppIcon.svelte";
  import AppData from "./AppData.svelte";
  let {library,apps,replicas}: {library:AppLibrary;apps:Installation[];replicas?:number}=$props();
  let selected=$state(""),filter=$state("");
  type Size={used:number;cached:number};
  let sizes=$state.raw(new Map<Installation,Size|null>());
  function updateSize(record:Installation,size:Size){
    const prior=sizes.get(record);
    if(prior?.used!==size.used || prior.cached!==size.cached)sizes=new Map(sizes).set(record,size);
  }
  $effect(()=>{
    const fleet=app.fleetNetworkId,device=app.localId,records=apps;
    let closed=false,seq=0;
    const refresh=async()=>{
      const turn=++seq;
      const next=new Map<Installation,Size|null>();
      await Promise.all(records.map(async record=>{
        try{next.set(record,await library.data(record,fleet,device).usage())}
        catch{next.set(record,null)}
      }));
      if(!closed && seq===turn)sizes=next;
    };
    void refresh();
    window.addEventListener("focus",refresh);
    return ()=>{closed=true;window.removeEventListener("focus",refresh)};
  });
  const shown=$derived(apps.filter(r=>r.app.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a,b)=>(sizes.get(b)?.used??-1)-(sizes.get(a)?.used??-1) || a.app.name.localeCompare(b.app.name)));
</script>
<p>Choose an app to review its files, check backups, set a limit or keep a copy offline.</p>
{#if replicas!=null}
  <p><b>{humanBytes(replicas)}</b> of verified Fleetfiles copies here, including app packages and synced data. Hosting a copy doesn’t install the app.</p>
{/if}
{#if apps.length}
  <input type="search" placeholder="Find an app" aria-label="Find an app" bind:value={filter}/>
{/if}
<div class="list">
  {#each shown as record (record.app.id)}
    {@const id=record.app.id}
    {@const size=sizes.get(record)}
    <button class="app" aria-expanded={selected===id} onclick={()=>selected=selected===id?"":id}>
      <AppIcon id={appIcon(record.app)} size={34}/><b>{record.app.name}</b>
      <span class="size">
        {#if size}
          {humanBytes(size.used)}
          {#if size.cached!==size.used}<small>{humanBytes(size.cached)} here</small>{/if}
        {:else}
          {size===null?"Unavailable":"…"}
        {/if}
      </span>
      <span aria-hidden="true">{selected===id?"−":"+"}</span>
    </button>
    {#if selected===id}
      <AppData {library} {record} onusage={size=>updateSize(record,size)}/>
    {/if}
  {:else}
    <p>{apps.length?"No matching apps.":"No installed apps with file storage."}</p>
  {/each}
</div>
<style>
  p {color:var(--ink-soft);font-size:.92em;margin:0;line-height:1.45}
  input {background:var(--surface);border-radius:.7em;padding:.8em;color:var(--ink);border:1px solid var(--line);width:100%}
  .list {background:var(--surface);border:1px solid var(--line);border-radius:1em;padding:.5em 1em;min-width:0}
  .app {display:flex;gap:.7rem;align-items:center;padding:.8rem 0;border:none;background:none;color:var(--ink);width:100%;cursor:pointer;text-align:left}
  .app:not(:first-child){border-top:1px solid var(--line)}
  b{flex:1;min-width:0;overflow-wrap:anywhere}
  .size{font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap;color:var(--ink-soft)}
  .size small{display:block;font-size:.8em}
  span[aria-hidden]{font-size:1.4em;color:var(--link);width:.8em;text-align:center}
  @media(max-width:480px){.app{gap:.5rem}.size{font-size:.9em}.list{padding:.35em .75em}}
</style>
