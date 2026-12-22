<script lang="ts">
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import { address, resourceKinds, type ResourceKind, type Conversation } from "../../chat";
  import { useSupportNumber } from "../../support-number.svelte";
  import Icon from "./Icon.svelte";
  let { conversation, close, shareApp }:{conversation:Conversation;shareApp:()=>void;close:()=>void}=$props();
  let kind=$state<ResourceKind>("device");
  let item=$state("");
  let recipient=$state("");
  let error=$state("");
  let busy=$state(false);
  const spec=$derived(resourceKinds[kind]);
  const support=useSupportNumber(()=>kind==="support");
  const peers=$derived(conversation.peers.filter(p=>!inbox.ownDevices.has(p.id)));
  const target=$derived(peers.find(p=>p.id===recipient)?.id??peers[0]?.id??null);
  const folders=$derived(app.existingShareFolders(app.localId,target));
  const options=$derived(kind==="site"?app.myExposedSites.map(s=>({id:s.id,label:s.name})):
    kind==="drive"||kind==="folder"?folders:[]);
  const selection=$derived(options.find(o=>o.id===item)??options[0]);
  const local=$derived(app.node(app.localId)?.label??"This device");
  const title=$derived(kind==="support"?support.formatted:selection?.label??local);
  const ready=$derived(kind==="support"?!!support.raw:kind==="site"||kind==="folder"?!!selection:true);
  async function send(){
    if(!ready || busy)return;
    busy=true;
    try{
      const card={kind,device:inbox.me,item:kind==="support"?support.raw:selection?.id??"",title};
      await inbox.send({...address(conversation),card},spec.title+" · "+title);
      close();
    }catch(e){error=String(e);}
    finally{busy=false;}
  }
</script>
<div class="offer" role="dialog" aria-label="Send an AllMyStuff resource">
  <div class="row"><strong>Send to {conversation.title}</strong><button class="btn small" onclick={close}>Cancel</button></div>
  <p>From {local}</p>
  <div class="choices">
    <button onclick={()=>{close();shareApp();}}><Icon name="apps"/>App</button>
    {#each Object.entries(resourceKinds).filter(([id])=>!app.browserWorkspace || ["device","screen","support"].includes(id)) as [id,entry]}
      <button aria-pressed={id===kind} onclick={()=>{kind=id as ResourceKind;item=error="";}}><Icon name={entry.icon}/>{entry.title}</button>
    {/each}
  </div>
  {#if peers.length>1 && spec.cap}
    <label>Review access for
      <select value={target} onchange={e=>{recipient=e.currentTarget.value;item="";}}>
        {#each peers as peer}<option value={peer.id}>{peer.label}</option>{/each}
      </select>
    </label>
  {/if}
  {#if options.length}
    <select aria-label={spec.title} value={selection?.id} onchange={e=>item=e.currentTarget.value}>
      {#each options as entry}<option value={entry.id}>{entry.label}</option>{/each}
    </select>
  {:else if kind==="site"}<button class="btn" onclick={()=>app.openTask("sites")}>Expose a Site first ↗</button>
  {:else if kind==="folder"}<p>Share a folder with this fleet first.</p>
  {:else if kind==="drive"}<p>Opens this device’s files for anyone with file access.</p>
  {:else if kind==="support"}<strong>{support.formatted || support.error || "Getting your Connect Number…"}</strong>
  {/if}
  <p>{kind==="support"?"Everyone in this chat will see your Connect Number. You still approve each session.":"Everyone in this chat will see the card. Sending it leaves access permissions unchanged."}</p>
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="row">
    {#if target && spec.cap}
      <button class="btn small" onclick={()=>target && app.reviewShare({peer:target,source:app.localId,direction:"out",
        choice:selection ? (kind==="site"?"site:":"folder:")+selection.id : spec.cap ?? undefined})}>Review sharing</button>
    {/if}
    <button class="btn primary" disabled={!ready||busy} onclick={send}>Send card ↑</button>
  </div>
</div>
<style>
  .offer{position:absolute;z-index:5;bottom:.8em;left:.8em;box-sizing:border-box;width:min(26em,100% - 1.6em);max-height:calc(100% - 1.6em);overflow:auto;padding:1.1em;border:1px solid var(--line-strong);border-radius:1.3em;background:var(--surface);box-shadow:0 1em 4em #0008}
  .row{display:flex;align-items:center;justify-content:space-between;gap:.7em;flex-wrap:wrap}
  .choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.4em;margin-bottom:1em}
  .choices button{display:flex;align-items:center;gap:.55em;padding:.85em .65em;font:inherit;color:var(--ink);background:var(--surface-2);border:1px solid transparent;border-radius:.8em;text-align:left;cursor:pointer}
  .choices button:hover,.choices button[aria-pressed=true]{border-color:var(--accent-ink);color:var(--accent-ink);background:#fc41a219}
  select{width:100%;margin:.4em 0;padding:.6em}
  p,label{font-size:.92em;line-height:1.5;color:var(--muted)}
  p[role=alert]{color:var(--accent-ink)}
</style>
