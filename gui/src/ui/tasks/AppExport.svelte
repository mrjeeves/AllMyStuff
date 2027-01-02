<script lang="ts">
  import {onDestroy} from "svelte";
  import {app} from "../../store.svelte";
  import {deviceLock} from "../../device-lock.svelte";
  import {isTauri,openFilesWorkspaceWindow,fleetfilesLogicalSearch,type FleetfilesLogicalEntry} from "../../tauri";
  import {bytesLabel} from "../../app-bundle";
  import {exportLeaf,saveOnDesktop,saveToFleet,documentFile,batchFiles,publishFile,
    importOriginal,openOriginal,original,locate,type Receipt} from "../../app-export";
  import {appPermissions} from "../../app-permissions.svelte";
  import {changed,documentAccess,setDocumentAccess} from "../../app-media";
  import {browserSavePicker,saveBrowserFile} from "../../browser/browser-file-save";
  import {webFleetFiles} from "../../browser/browser-fleetfiles";

  import AppFilePicker from "./AppFilePicker.svelte";
  import FilesWorkspace from "../FilesWorkspace.svelte";
  const desktop=isTauri();
  type Sources=ReturnType<import("../../app-library.svelte").AppLibrary["originals"]>;
  type Selection={folder:string;web?:ReturnType<typeof webFleetFiles>;resolve:(entry?:FleetfilesLogicalEntry)=>void};
  let picker=$state.raw<Selection>(),location=$state("");
  // If several copies have the same contents, remember the exact item the
  // user picked for the following import. This never holds its bytes.
  let picked:import("../../app-export").Original|undefined;
  function choose(entry?:FleetfilesLogicalEntry){picker?.resolve(entry);picker=undefined}
  // Serialize large reads within a window. The desktop reader holds at most
  // one file at a time, even when a playlist preloads several entries.
  let queue=Promise.resolve();
  export function source(appName:string,scope:string,id:string,
    request:{action:string;path:string;data:Blob;ref?:string;document?:Receipt & {key:string}},refs:Sources,available:()=>boolean){
    const task=queue.then(async()=>{
      const folder=exportLeaf(appName,"Apps");
      const ready=()=>!disposed && !deviceLock.locked && available() && refs.current();
      const valid=()=>ready() && documentAccess(scope)==="allow";
      const {ref,action}=request;
      if(!ready() || job || review || location)throw Error("File access paused. Check your fleet and reopen the app.");
      if(action==="forgetFile" && ref){
        if(refs.get(ref))await refs.set(ref,null);
        return true;
      }
      const linked=ref?original(refs.get(ref),id):undefined;
      if(documentAccess(scope)==="ask"){
        const paths=[linked?.path.split("/").at(-1)??(action==="importFile"?exportLeaf(request.path):folder)];
        await new Promise<boolean>(resolve=>review={folder,paths,scope,resolve,ready});
      }
      if(!valid())throw Error("Fleetfiles blocked in App Settings.");
      let web:ReturnType<typeof webFleetFiles>|undefined;
      try{
        if(!desktop){
          if(!app.webLedger || !app.fleetNetworkId || !hosts().length)throw Error("Waiting for a fleet computer.");
          web=webFleetFiles(app.webLedger,app.localId,app.fleetNetworkId,hosts,()=>{},()=>{},()=>{});
          await web.refresh();
        }
        if(!valid())throw Error("File access paused.");
        const lookup=web?.search??fleetfilesLogicalSearch;
        if(action==="importFile"){
          const selected=picked;
          picked=undefined;
          const file=await importOriginal(web,lookup,folder,id,request.path,request.data,valid,selected);
          if(!valid())throw Error("File access paused.");
          const key="ff1-"+crypto.randomUUID().replaceAll("-","");
          await refs.set(key,file);
          return key;
        }
        if(action==="showInFiles"){
          let path="Desktop/"+folder;
          const doc=request.document;
          if(linked)path=await locate(linked,lookup,valid)??linked.path;
          else if(doc){
            // Reuse the same namespace and filename checks as autosave.
            const out=await documentFile(folder,id,doc.key,doc.name,new Blob(),doc);
            path+="/"+out.name;
          }
          if(!valid())throw Error("File access paused.");
          const target="workspace:"+JSON.stringify({kind:"fleet-file",path,folder:!linked && !doc});
          if(desktop)await openFilesWorkspaceWindow(target,"Files · "+folder);
          else location=target;
          return true;
        }
        if(action==="chooseFile"){
          picked=undefined;
          const entry=await new Promise<FleetfilesLogicalEntry|undefined>(resolve=>picker={folder,web,resolve});
          if(!entry || !valid())return null;
          if(entry.kind!=="file" || !entry.sha256 || entry.size>(web?64:256)*1024*1024)
            throw Error("Choose a smaller file that has finished syncing.");
          const file=original({...entry,owner:id,type:""},id);
          const {blob,path}=await openOriginal(web,lookup,file,valid);
          if(!valid())throw Error("File access paused.");
          picked={...file,path};
          return new File([blob],entry.name);
        }
        if(action!=="readFile" || !linked || !ref)throw Error("Invalid file reference.");
        const {blob,path}=await openOriginal(web,lookup,linked,valid);
        if(!valid())throw Error("File access paused.");
        if(path!==linked.path)await refs.set(ref,{...linked,path});
        if(!valid())throw Error("File access paused.");
        return blob;
      }finally{web?.close()}
    });
    queue=task.then(()=>{},()=>{});
    return task;
  }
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
  type Request={action:"saveDocument"|"saveFiles";path:string;key:string;data:Blob;previous?:Receipt;files:{path:string;data:Blob}[]};
  type Review={folder:string;paths:string[];scope?:string;ready:()=>boolean;resolve:(v:boolean)=>void};
  let review=$state.raw<Review>(),publishing=false,disposed=false;
  let notice=$state("");
  let currentWeb:ReturnType<typeof webFleetFiles>|undefined;
  $effect(()=>{
    const r=review;
    if (!r?.scope) return;
    const scope=r.scope;
    const sync=()=>{
      const state=documentAccess(scope);
      if (review===r && state!=="ask" && !savingChoice) decide(state==="allow",false);
    };
    window.addEventListener("storage",sync);
    window.addEventListener(changed,sync);
    const close=appPermissions.offer(r.folder,{kind:"documents"},choice=>{
      if (review!==r) return;
      if (!r.ready()) return decide(false,false);
      if (documentAccess(scope)!=="ask") return sync();
      decide(choice==="allow");
    },Date.now()+600_000);
    return ()=>{
      close();
      window.removeEventListener("storage",sync);
      window.removeEventListener(changed,sync);
    };
  });
  let savingChoice=false;
  function decide(accept:boolean,remember=true){
    if(!review)return;
    notice="";
    if(review.scope && remember){
      savingChoice=true;
      try{setDocumentAccess(review.scope,accept?"allow":"block")}
      catch{notice="Couldn’t save this choice on this device.";return}
      finally{savingChoice=false}
    }
    review.resolve(accept);
    review=undefined;
  }
  onDestroy(()=>{disposed=true;choose();finish();decide(false,false);currentWeb?.close()});
  $effect(()=>{if(deviceLock.locked){if(review)decide(false,false);if(picker)choose();location=""}});
  export async function publish(appName:string,scope:string,id:string,r:Request,available:()=>boolean){
    const automatic=r.action==="saveDocument";
    const folder=exportLeaf(appName,"Apps");
    const ready=()=>!disposed && !deviceLock.locked && available();
    if(!ready() || publishing || job || picker || review || location)throw Error("Save paused.");
    publishing=true;
    let count=0;
    try{
      if(automatic && documentAccess(scope)==="block")throw Error("Fleetfiles blocked in App Settings.");
      const outputs=automatic?[await documentFile(folder,id,r.key,r.path,r.data,r.previous)]:batchFiles(folder,r.path,r.files);
      if(!desktop && outputs.some(out=>out.blob.size>64*1024*1024))
        throw Error("Use a desktop for files over 64 MiB.");
      const paths=outputs.map(f=>[...f.folders.slice(1),f.name].join("/"));
      if(!ready() || job)throw Error("Save paused.");
      if(!automatic || documentAccess(scope)==="ask"){
        const accepted=await new Promise<boolean>(resolve=>review={folder,paths,scope:automatic?scope:undefined,resolve,ready});
        if(!accepted){
          if(automatic)throw Error("Fleetfiles blocked in App Settings.");
          return false;
        }
      }
      const valid=()=>ready() && (!automatic || documentAccess(scope)==="allow");
      if(!valid())throw Error("Save paused.");
      if(!desktop){
        if(!online || !app.webLedger || !app.fleetNetworkId)throw Error("Waiting for a fleet computer.");
        currentWeb=webFleetFiles(app.webLedger,app.localId,app.fleetNetworkId,hosts,()=>{},()=>{},()=>{});
        await currentWeb.refresh();
      }
      for(const output of outputs){
        const saved=await publishFile(currentWeb,output,valid);
        if(automatic)return saved;
        count++;
      }
      app.toast("info",count+" files saved to Fleetfiles/"+folder+"/"+outputs[0].folders[1]);
      return true;
    }catch(e){
      if(count)throw Error(count+" files saved in Fleetfiles/"+folder+"/"+exportLeaf(r.path)+". "+String(e));
      throw e;
    }finally{
      currentWeb?.close();
      currentWeb=undefined;
      publishing=false;
    }
  }
  $effect(()=>{if(job && deviceLock.locked)finish()});
  function show(d:HTMLDialogElement){
    d.showModal();
    return {destroy:()=>d.close()};
  }
  export async function save(appName:string,suggestion:string,blob:Blob,available:()=>boolean){
    if(job || review || picker || location || !available() || deviceLock.locked)throw Error("Save unavailable.");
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

{#if picker}
  <AppFilePicker appName={picker.folder} web={picker.web} {choose}/>
{/if}
{#if location}
  <dialog class="workspace" use:show aria-label="Fleetfiles" oncancel={()=>location=""}>
    <button class="btn" onclick={()=>location=""}>Back to app</button>
    <FilesWorkspace initialLocation={location}/>
  </dialog>
{/if}
{#if review}
  <dialog use:show aria-label="Save to Fleetfiles" oncancel={e=>{e.preventDefault();decide(false,false)}}>
    <small>Fleetfiles / {review.folder}</small>
    <h3>{review.scope?"Use Fleetfiles for this app?":"Save "+review.paths.length+" files?"}</h3>
    {#if review.scope}
      <p>Allow {review.folder} to save its work and read originals added to the app. Files stay in Fleetfiles when removed from the app.</p>
      <small>Change this anytime in App Settings.</small>
    {:else}
      <p>Review the files before saving. Only open files from sources you trust.</p>
    {/if}
    <ul>{#each review.paths as path}<li>{path}</li>{/each}</ul>
    {#if notice}<p role="alert">{notice}</p>{/if}
    <div>
      <button class="btn" onclick={()=>decide(false)}>{review.scope?"Block":"Cancel"}</button>
      <button class="btn primary" onclick={()=>decide(true)}>{review.scope?"Allow":"Save to Fleetfiles"}</button>
    </div>
  </dialog>
{/if}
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
  dialog.workspace[open]{width:96vw;height:95dvh;display:grid;grid-template-rows:auto minmax(0,1fr);padding:.6rem;gap:.5rem;overflow:hidden}
  .workspace>.btn{justify-self:start}
  dialog::backdrop{background:#08081899;backdrop-filter:blur(5px)}
  ul{padding:.8rem 1.6rem;background:var(--bg);border-radius:.7rem;max-height:28dvh;overflow:auto;font-size:.9rem}
  h3{margin:.35rem 0 1rem;font-size:1.4rem}
  label{display:grid;gap:.35rem;font-size:.9rem;font-weight:600}
  input{width:100%;min-width:0;border:1px solid var(--line);border-radius:.75rem;padding:.75rem;background:var(--bg);color:inherit;font-size:1rem}
  small,p{color:var(--ink-soft)}
  p{margin:.55rem 0;font-size:.9rem}
  p[role=alert]{color:var(--warn)}
  div{display:flex;flex-wrap:wrap;gap:.5rem;justify-content:flex-end;margin-top:1.1rem}
</style>
