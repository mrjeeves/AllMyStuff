<script lang="ts">
  import type {AppLibrary} from "../../app-library.svelte";
  import type {Installation} from "../../fleet-apps";
  import {feedScope,permission,recipes,setPermission} from "../../app-feeds";
  import {app} from "../../store.svelte";
  import {bytesLabel} from "../../app-bundle";
  import {dataName as label} from "../../app-data";
  let {library,record}:{library:AppLibrary;record:Installation}=$props();
  const volume=$derived(library.data(record,app.fleetNetworkId,app.localId));
  const scope=$derived(feedScope(record,app.fleetNetworkId,app.localId));
  let revision=$state(0);
  const feeds=$derived.by(()=>{
    void revision;
    return [...recipes].map(([id,provider])=>({id,provider,state:permission(scope,id)})).filter(row=>row.state!=="ask");
  });
  $effect(()=>{
    const refresh=()=>revision++;
    window.addEventListener("storage",refresh);
    window.addEventListener("focus",refresh);
    return ()=>{window.removeEventListener("storage",refresh);window.removeEventListener("focus",refresh);};
  });
  type Summary=Awaited<ReturnType<typeof volume.status>>;
  let info=$state.raw<Summary>(),limit=$state(""),busy=$state(false),error=$state(""),version=$state(0);
  const size=(n:number)=>n ? bytesLabel(n) : "0 bytes";
  let removing=$state("");
  const name=(device:string)=>app.isMe(device) ? "This device" : app.machineByAnyId(device)?.label || device.slice(0,10);
  $effect(()=>{
    void version;
    let closed=false;
    let seq=0;
    const get=()=>{
      const id=++seq;
      void volume.status().then(async value=>{
        if(closed || id!==seq)return;
        info=value;limit=value.limitMiB?.toString()??"";
        if(value.enabled && !value.pending){
          const checked=await volume.status(true);
          if(!closed && id===seq)info=checked;
        }
      }).catch(e=>{if(!closed && id===seq)error=String(e);});
    };
    get();
    window.addEventListener("focus",get);
    return ()=>{closed=true;window.removeEventListener("focus",get);};
  });
  async function change(run:()=>Promise<void>){
    if(busy)return;
    busy=true;
    error="";
    try{await run();}
    catch(e){error=e instanceof Error?e.message:String(e);}
    finally{busy=false;version++;}
  }
</script>

{#if feeds.length}
  <div class="box">
    {#each feeds as feed}
      <label>
        <span>{feed.provider.label} feed on this device<small>{feed.provider.disclosure}</small></span>
        <input type="checkbox" role="switch" aria-label={feed.provider.label+" feed"} checked={feed.state==="allow"}
          onchange={e=>{setPermission(scope,feed.id,e.currentTarget.checked?"allow":"off");revision++;}}/>
      </label>
    {/each}
  </div>
{/if}
{#if info}
  <div class="box">
    <label>
      <span>Sync files and databases
        <small>{!info.available ? "Join a fleet to sync files." : info.enabled ?
          "Download as needed. Turning off leaves copies in your fleet." :
          "Off on this device. Turn on to sync this app’s files with your fleet."}</small>
      </span>
      <input type="checkbox" role="switch" aria-label="Sync files and databases" checked={info.enabled}
        disabled={busy || !info.available} onchange={e=>{const on=e.currentTarget.checked;void change(()=>volume.sync(on));}}/>
    </label>
    {#if info.pending}
      <small role="status">Saved on this device. Sync pending.</small>
    {:else if info.fleetCopies}
      {@const copies=info.fleetCopies}
      <div class="controls">
        <small role="status">{copies.confirmed===copies.total ? "Online Fleetfiles hosts confirmed all file blocks." :
          copies.checked<copies.total ? "Large save · checked part of the backup." :
          "Fleet copy unconfirmed. Keep this device online until another computer confirms."}</small>
        <button class="btn small" onclick={()=>version++}>Check again</button>
      </div>
    {/if}
    {#if info.enabled && info.conflicts.length}
      {#each info.conflicts as options}
        <div class="conflict">
          <b>Keep which version of {label(options[0].path)}?</b>
          <small>Close the app first. This choice replaces the other versions.</small>
          {#each options as option}
            <button class="btn small" disabled={busy} onclick={()=>change(()=>volume.sync(true,option.id))}>
              {name(option.device)} · {option.removed ? "Deleted" : size(option.bytes)} · {new Date(option.at).toLocaleString()}
            </button>
          {/each}
        </div>
      {/each}
    {/if}
    <details>
      <summary>App data <span>{size(info.cached)} on this device</span></summary>
      <div class="controls">
        <small>{info.files.length} {info.files.length===1 ? "file" : "files"} · {size(info.used)} total</small>
        {#if info.enabled}
          <button class="btn small" disabled={busy} onclick={()=>change(async()=>{await volume.sync();await volume.cache();})}>
            {info.cached<info.used ? "Download for offline use" : info.pending ? "Retry sync" : "Sync and keep offline"}
          </button>
        {/if}
        <form onsubmit={e=>{e.preventDefault();void change(()=>volume.quota(limit ? Number(limit) : null));}}>
          <label for="data-quota">Limit in MiB</label>
          <input id="data-quota" inputmode="numeric" pattern="[0-9]*" placeholder="Automatic" bind:value={limit}/>
          <button class="btn small" disabled={busy}>Save</button>
        </form>
        <small>Leave blank to use available storage. Device and browser limits still apply.</small>
        {#each info.files as file}
          <div class="file">
            <span>{label(file.path)}<small>{size(file.cached)} of {size(file.bytes)} available offline</small></span>
            <button class="btn small" disabled={busy} onclick={()=>removing=file.revision}>Delete</button>
          </div>
          {#if removing===file.revision}
            <small>Close the app first. {info.enabled ? "This deletes the file across synced devices." : "This deletes the local file. If you enable sync later, deletion can sync too."}</small>
            <div class="file">
              <button class="btn small" disabled={busy} onclick={()=>removing=""}>Cancel</button>
              <button class="btn small" disabled={busy} onclick={()=>change(async()=>{
                await volume.request({action:"remove",path:file.path,expected:file.revision});
                removing="";
                await volume.flush();
              })}>Confirm deletion</button>
            </div>
          {/if}
        {/each}
      </div>
    </details>
    {#if busy}<small role="status">Updating files…</small>{/if}
  </div>
{/if}
{#if error}<p role="alert">{error}</p>{/if}
<style>
  .box,details,.conflict {border-top:1px solid var(--line)}
  label,.file,form {display:flex;align-items:center;gap:.8em;justify-content:space-between}
  .box>label,summary,.controls,.conflict,p {padding:.8em 1em}
  span,p,b {overflow-wrap:anywhere;min-width:0}
  input[type=checkbox] {flex:none;appearance:none;background:var(--ink-soft);border:0;font:inherit;border-radius:1em;width:2.8em;height:1.65em;cursor:pointer;padding:.18em}
  input:checked {background:var(--accent)}
  input[type=checkbox]::before {content:"";display:block;border-radius:50%;background:white;height:100%;aspect-ratio:1}
  input:checked::before {margin-left:auto}
  input:not([type]) {min-width:0;flex:1;background:var(--surface);border:1px solid var(--line);padding:.5em;color:inherit;border-radius:.6em;font-size:1rem}
  .controls,.conflict {display:grid;gap:.6rem}
  small,summary span {color:var(--ink-soft);font-size:.84em}
  small {display:block}
  summary span {margin-left:.5em}
  summary {cursor:pointer}
  .controls {padding-top:0}
  .file {border-top:1px solid var(--line);padding:.4rem 0}
  .file small {flex:none}
  @media(max-width:480px){form{flex-wrap:wrap}form label{flex-basis:100%}}
  p {color:var(--warn)}
</style>
