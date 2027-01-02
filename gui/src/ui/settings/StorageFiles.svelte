<script lang="ts">
  import { onMount } from "svelte";
  import { humanBytes } from "../../types";
  import { fleetfilesActivity, fleetfilesLogicalList, fleetfilesStorageAction, type FleetfilesLogicalEntry } from "../../tauri";
  import { availabilityLabel, syncLabel, type FleetfilesActivity, type StorageAction } from "../../files-availability";
  import Icon from "../tasks/Icon.svelte";

  let {attachments=false}: {attachments?:boolean} = $props();
  const base = $derived(attachments ? "Desktop/Attachments" : "Desktop");
  let path = $state(""), cursor = $state<string>();
  let entries = $state.raw<FleetfilesLogicalEntry[]>([]);
  let activity = $state.raw<FleetfilesActivity>();
  let busy = $state(false), error = $state(""), confirm = $state("");
  let alive=true;
  async function load(parent:string, after?:string){
    if(busy)return;
    busy=true;
    error=confirm="";
    try {
      const result = await fleetfilesLogicalList(parent,after,50);
      if(!alive)return;
      const rows = result.entries.filter(e=>e.path!=="Desktop/Attachments");
      const report = await fleetfilesActivity(rows.map(e=>e.path));
      path=parent;
      entries=after?[...entries,...rows]:rows;
      cursor=result.nextCursor;
      activity=after ? {...report,items:{...activity?.items,...report.items}} : report;
    } catch(e) {error=String(e);}
    finally {busy=false;}
  }
  onMount(()=>{void load(base);return ()=>{alive=false;};});
  async function change(target:string,action:StorageAction){
    if(busy)return;
    busy=true;
    error=confirm="";
    try{
      const result=await fleetfilesStorageAction([target],action);
      if(result.failed?.length)error=result.failed[0]!;
      if(!alive)return;
      const report=await fleetfilesActivity([target]);
      activity={...report,items:{...activity?.items,...report.items}};
    }catch(e){error=String(e);}
    finally{busy=false;}
  }
</script>

<div class="list">
  <div class="top">
    {#if path && path!==base}
      <button class="btn small" disabled={busy} onclick={()=>load(path.slice(0,path.lastIndexOf("/")))}><Icon name="back" size={16}/>Up</button>
    {/if}
    <strong>{path && path!==base ? path.slice(base.length+1) : attachments?"Sent attachments":"Fleetfiles"}</strong>
    <button class="btn small" aria-label="Refresh list" disabled={busy} onclick={()=>load(path||base)}><Icon name="refresh" size={16}/></button>
  </div>
  {#if activity}
    <p>{activity.active.length} transferring · {activity.queued} queued · {activity.issues.length} recent issues across Fleetfiles</p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#each entries as item (item.path)}
    {@const info=activity?.items[item.path]}
    {#if item.kind==="directory"}
      <button class="folder" disabled={busy} onclick={()=>load(item.path)}>
        <Icon name="files"/><b>{item.name}</b><small>{syncLabel(info,activity?.goal ?? 1)}</small><Icon name="next" size={16}/>
      </button>
    {:else}
      <details>
        <summary>{item.name} <small>{humanBytes(item.size)} · {syncLabel(info,activity?.goal ?? 1)}</small></summary>
        {#if info}
          <p>{info.copies ?? 0} confirmed of {activity?.goal} requested · {availabilityLabel(info)}</p>
          <div class="actions">
            <button class="btn small" disabled={busy} onclick={()=>change(item.path,info.pinned?"unpin":"pin")}>{info.pinned?"Stop keeping offline":"Keep offline"}</button>
            {#if info.issue}<small>{info.issue}</small>{/if}
            {#if info.blocked && info.state==="local"}<small>{info.blocked}</small>
            {:else if info.state==="local" && !info.pinned}
              {#if confirm===item.path}
                <p>Remove this device’s local copy? You’ll need an online copy to download it again.</p>
                <button class="btn small" onclick={()=>confirm=""}>Cancel</button>
                <button class="btn small" disabled={busy} onclick={()=>change(item.path,"free")}>Remove local copy</button>
              {:else}
                <button class="btn small" disabled={busy} onclick={()=>confirm=item.path}>Free up space</button>
              {/if}
            {/if}
          </div>
        {/if}
      </details>
    {/if}
  {/each}
  {#if busy}<p role="status">Checking files…</p>
  {:else if cursor}<button class="btn small" onclick={()=>load(path,cursor)}>Show more</button>
  {:else if !entries.length && !error}<p>{attachments?"No sent attachments here.":"No files in this folder."}</p>{/if}
</div>
<style>
  .list {background:var(--surface);padding:1rem;border:1px solid var(--line);border-radius:1em;overflow-wrap:anywhere;min-width:0}
  .top,.folder,.actions {display:flex;align-items:center;gap:.55rem}
  .actions {flex-wrap:wrap;padding-bottom:.8em}
  b,strong {flex:1;min-width:0}
  small,p {font-size:.88em;color:var(--ink-soft)}
  [role=alert] {color:var(--warn)}
  details,.folder {border:0;border-top:1px solid var(--line)}
  summary,.folder {padding:.9em 0;cursor:pointer;background:none;color:var(--ink);width:100%;text-align:left}
  summary small {display:block;margin:.35em 0 0 1.2em}
  .folder :global(svg:first-child) {color:var(--link)}
</style>
