<script lang="ts">
  import {onDestroy} from "svelte";
  import {app} from "../../store.svelte";
  import {deviceLock} from "../../device-lock.svelte";
  import {isTauri} from "../../tauri";
  import {bytesLabel} from "../../app-bundle";
  import {exportLeaf,saveOnDesktop,saveToFleet} from "../../app-export";
  import {browserSavePicker,saveBrowserFile} from "../../browser/browser-file-save";
  import {webFleetFiles} from "../../browser/browser-fleetfiles";

  const desktop=isTauri();
  const hosts=()=>app.webFleetPeers.filter(id=>{
    const node=app.machineByAnyId(id);
    return node?.online && !app.isKvm(node);
  });
  let fleet=$derived(!desktop && !!app.browserWorkspace && !!app.webLedger && !!app.fleetNetworkId);
  let online=$derived(fleet && hosts().length>0);
  type Job={folder:string;blob:Blob;valid:()=>boolean;answer:(ok:boolean)=>void;controller:AbortController};
  let job=$state.raw<Job>(),name=$state(""),writing=$state(false),failure=$state("");
  function finish(saved=false){
    if(!job)return;
    job.controller.abort();
    job.answer(saved);
    job=undefined;
    writing=false;
  }
  onDestroy(()=>finish());
  $effect(()=>{if(job && deviceLock.locked)finish()});
  function show(d:HTMLDialogElement){
    d.showModal();
    return {destroy:()=>d.close()};
  }
  export async function save(appName:string,suggestion:string,blob:Blob,available:()=>boolean){
    if(job || !available() || deviceLock.locked)throw Error("Save unavailable.");
    const controller=new AbortController();
    const valid=()=>!controller.signal.aborted && !deviceLock.locked && available();
    const folder=exportLeaf(appName,"Apps");
    name=exportLeaf(suggestion);
    failure="";
    return new Promise<boolean>(answer=>{
      job={folder,blob,answer,valid,controller};
      // A long conversion may outlive browser activation. Require a fresh
      // click in trusted AMS UI before launching a native dialog in that case.
      if(desktop && navigator.userActivation?.isActive)void write(false);
    });
  }
  async function write(toFleet:boolean){
    const j=job;
    if(!j || writing)return;
    const {folder,blob,valid,controller:{signal}}=j;
    if(!valid()){finish();return}
    if(!name.trim() || exportLeaf(name)!==name){failure="Choose a filename without special characters.";return}
    writing=true;
    failure="";
    try{
      let message="";
      if(desktop){
        const path=await saveOnDesktop(folder,name,blob,valid);
        if(!path){if(job===j)finish();return}
        message="Saved to "+path;
      }else if(toFleet){
        if(!online || !app.webLedger || !app.fleetNetworkId)throw Error("Bring a fleet computer online to save here.");
        const web=webFleetFiles(app.webLedger,app.localId,app.fleetNetworkId,hosts,()=>{},()=>{},()=>{});
        signal.addEventListener("abort",web.close,{once:true});
        try{
          await saveToFleet(web,folder,name,blob,valid);
          message="Saved to Fleetfiles/"+folder+"/"+name;
        }finally{
          signal.removeEventListener("abort",web.close);
          web.close();
        }
      }else{
        const picker=browserSavePicker();
        await saveBrowserFile(name,blob.size,signal,async(offset,length)=>({
          bytes:new Uint8Array(await blob.slice(offset,offset+length).arrayBuffer()),total:blob.size
        }),()=>{});
        message=picker?"Saved "+name:"Download started · "+name;
      }
      if(job===j){app.toast("info",message);finish(true)}
    }catch(e){
      if(job!==j)return;
      if(e instanceof DOMException && e.name==="AbortError"){finish();return}
      writing=false;
      failure=e instanceof Error?e.message:String(e);
    }
  }
</script>

{#if job}
  <dialog use:show aria-label="Save As" oncancel={e=>{e.preventDefault();if(!writing)finish()}}>
    <small>{job.folder} · {bytesLabel(job.blob.size)}</small>
    <h3>Save As</h3>
    <form onsubmit={e=>{e.preventDefault();if(!fleet || online)void write(fleet)}}>
      <label>File name<input bind:value={name} disabled={writing} maxlength="240" required/></label>
      {#if fleet}
        <p>Fleetfiles / {job.folder}</p>
        {#if !online}<small>Bring a fleet computer online to save here, or save on this device.</small>{/if}
      {/if}
      {#if failure}<p role="alert">{failure}</p>{/if}
      <div>
        <button class="btn" type="button" disabled={writing} onclick={()=>finish()}>Cancel</button>
        {#if fleet}
          <button class="btn" type="button" disabled={writing} onclick={()=>write(false)}>This device</button>
        {/if}
        <button class="btn primary" disabled={writing || (fleet && !online)}>{writing?"Saving…":desktop?"Choose location…":fleet?"Save to Fleetfiles":browserSavePicker()?"Save to device":"Download"}</button>
      </div>
    </form>
  </dialog>
{/if}

<style>
  dialog{width:min(92vw,28rem);padding:1.3rem;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:1.3rem;overflow-wrap:anywhere}
  dialog::backdrop{background:#08081899;backdrop-filter:blur(5px)}
  h3{margin:.35rem 0 1rem;font-size:1.4rem}
  label{display:grid;gap:.35rem;font-size:.9rem;font-weight:600}
  input{width:100%;min-width:0;border:1px solid var(--line);border-radius:.75rem;padding:.75rem;background:var(--bg);color:inherit;font-size:1rem}
  small,p{color:var(--ink-soft)}
  p{margin:.55rem 0;font-size:.9rem}
  p[role=alert]{color:var(--warn)}
  div{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end;margin-top:1.1rem}
</style>
