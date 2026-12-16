<script lang="ts">
  import { browserCommand } from "../../browser/browser-backend";
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import type { ChatLine, Conversation } from "../../chat";
  import { humanBytes } from "../../types";
  import { fleetfilesMaterialize, localFileOpen } from "../../tauri";
  let { line, conversation }: {line:ChatLine;conversation:Conversation} = $props();
  const token = $derived("chat:" + line.id);
  const download = $derived(app.sharedDownloads[token]);
  const sender = $derived(app.isMe(line.author));
  const home = $derived(sender || inbox.ownDevices.has(line.author));
  const host = $derived.by(()=>{
    const author=app.machineByAnyId(line.author);
    if (author?.online) return author.id;
    // Only a known sibling of the sender can serve a replica. Never send
    // the token to another member of a multi-fleet group as a fallback.
    if(conversation.kind==="fleet" && conversation.key!=="own") {
      const sibling=conversation.peers.find(p=>p.online && p.id!==line.author);
      if(sibling)return app.machineByAnyId(sibling.id)?.id ?? sibling.id;
    }
    return author?.id ?? line.author;
  });
  let controller=$state.raw<AbortController>();
  let done=$state(0);
  let confirming = $state(false);
  let busy = $state(false);
  let error = $state("");

  async function open(){
    const file=line.attachment;
    if(!file || busy || line.removed)return;
    busy=true;error="";
    try{
      if(app.browserWorkspace){
        const download=browserCommand("chat_attachment");
        if(!download)throw Error("Chat is starting.");
        controller=new AbortController();done=0;
        await download({id:line.id,peer:host,signal:controller.signal,progress:(n:number)=>done=n});
      }else if(home){
        const result=await fleetfilesMaterialize("Desktop/Attachments/"+line.id+"--"+file.name);
        if(!result.path) throw Error("This attachment isn’t available in Fleetfiles yet.");
        await localFileOpen(result.path);
      }else if(download?.state==="done") await localFileOpen(download.note,true);
      else await app.downloadSharedFile(host,{token,name:file.name,size:file.size});
    }catch(e){error=String(e);}
    finally{busy=false;controller=undefined;}
  }

  async function remove(){
    busy=true;error="";
    try{await inbox.removeAttachment(line.id);}
    catch(e){error=String(e);}
    finally{busy=confirming=false;}
  }
</script>
{#if line.attachment}
  {@const file=line.attachment}
  {#if line.removed}
    <small>Attachment removed · {file.name}</small>
  {:else}
    <div class="card">
      {#if file.preview}<img src={"data:image/jpeg;base64,"+file.preview} alt={file.name} />{/if}
      <div class="title">
        <svg width="22" height="26" viewBox="0 0 22 26" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 2h10l6 6v16H3z M13 2v6h6 M7 13h8 M7 17h6"/></svg>
        <div><strong>{file.name}</strong><small>{humanBytes(file.size)}{app.browserWorkspace?(sender?" · In browser":""):home?" · Fleetfiles":""}</small></div>
      </div>
      {#if confirming}
        <small>{app.browserWorkspace?"Stop sharing and remove the copy stored in this browser?":"Stop sharing and move the Fleetfiles copy to the Recycle Bin or Trash?"} Existing downloads will stay on other devices.</small>
        <div><button disabled={busy} onclick={remove}>Remove attachment</button>
        <button disabled={busy} onclick={()=>confirming=false}>Cancel</button></div>
      {:else if controller}
        <progress max={file.size||1} value={done}></progress>
        <div>{humanBytes(done)} <button onclick={()=>controller?.abort()}>Cancel</button></div>
      {:else if download?.state==="fetching"}
        <progress max={file.size || 1} value={download.done}></progress>
        <div>{humanBytes(download.done)} <button onclick={()=>app.cancelSharedDownload(token)}>Cancel</button></div>
      {:else}
        <div>
          <button disabled={busy} onclick={open}>{busy?"Opening…":app.browserWorkspace?(error?"Retry":"Download"):home?"Open":download?.state==="done"?"Show in Downloads":download?.state==="error"?"Retry":"Download"}</button>
          {#if sender}<button disabled={busy} onclick={()=>confirming=true}>Remove</button>{/if}
        </div>
      {/if}
      {#if error || download?.state==="error"}<small role="alert">{error||download?.note}</small>{/if}
    </div>
  {/if}
{/if}

<style>
  .card{display:grid;gap:.62em;width:min(17em,100%);min-width:min(12em,100%);font-size:.94em;white-space:normal;padding:.25em 0}
  .card>div{display:flex;gap:.55em;align-items:center;flex-wrap:wrap}
  .card .title{flex-wrap:nowrap;gap:.75em}
  .title svg{flex:none;opacity:.9}
  small{font-size:.85em;display:block;opacity:.9}
  img{width:100%;max-height:11em;object-fit:contain;border-radius:.6em;background:#0002}
  button{cursor:pointer;color:inherit;font:inherit;font-weight:600;font-size:.9em;background:#ffffff14;border:1px solid #ffffff38;border-radius:1em;padding:.32em .85em}
  button:hover{background:#ffffff30}
  progress{width:100%;accent-color:#62e1c2;height:.5em}
</style>
