<script lang="ts">
  import { untrack } from "svelte";
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import type { ChatLine, Conversation } from "../../chat";
  import ChatAttachment from "./ChatAttachment.svelte";
  import ChatResource from "./ChatResource.svelte";
  import ChatText from "../ChatText.svelte";
  import Icon from "./Icon.svelte";

  let { conversation, group, close, jump, highlight, startCall }:{
    conversation:Conversation; group:ChatLine["group"]; close:()=>void;
    jump:(id:string)=>void; highlight:(id:string)=>void; startCall:()=>void;
  }=$props();
  const tabs=["People","Media","Files","Links","Resources","Saved"];
  const active=$derived(!conversation.inactive&&!conversation.unavailable);
  const muted=$derived(Number(inbox.prefs[conversation.key]?.mute)>Date.now());
  let comparing=$state("");
  let code=$state("");
  async function compare(id:string){
    if(comparing===id){comparing="";return;}
    comparing=id;code="";error="";
    try{
      const value=await inbox.compareKeys(id);
      if(comparing===id)code=value;
    }catch(e){if(comparing===id){comparing="";error=String(e);}}
  }
  const owner=$derived(group?.host===inbox.me && active);
  const own=$derived(conversation.key==="own");
  const fleets=$derived(inbox.threads.filter(t=>t.kind==="fleet"&&!t.unavailable&&t.peers.length));
  const members=$derived(group?.members??conversation.peers.map(p=>p.id));
  const candidates=$derived(fleets.filter(t=>t.peers.some(p=>!members.includes(p.id))));
  const participants=$derived(fleets.filter(t=>t.key!=="own"&&t.peers.some(p=>members.includes(p.id))));
  const ids=$derived([...new Set([...(own?[inbox.me]:[]),...members])]);
  const label=(id:string)=>id===inbox.me?"This device":conversation.peers.find(p=>p.id===id)?.label??app.machineByAnyId(id)?.label??id.slice(0,10);
  const display=new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"});
  let tab=$state("People");
  let busy=$state(false);
  let error=$state("");
  let loading=$state(false);
  let more=$state(false);
  let rows=$state.raw<ChatLine[]>([]);
  let selected=$state(-1);
  let editTitle=$state("");
  let operation=$state("");
  let device=$state("");
  let fleet=$state("");
  let generation=0;
  const previewable=$derived(rows.filter(m=>m.attachment?.preview));
  const preview=$derived(previewable[selected]);
  const actionName:Record<string,string>={invite:"Invite fleet",remove:"Remove device",remove_fleet:"Remove fleet",transfer:"Transfer ownership",leave:"Leave group",rename:"Rename group"};
  function stage(action:string,id="",fleetKey=""){
    operation=action; device=id; fleet=fleetKey; error=""; editTitle=group?.title??"";
  }
  async function confirm(){
    if(busy)return;
    busy=true;
    try{
      await inbox.groupAction(conversation.key,operation,device,fleet,editTitle.trim());
      stage("");
    }catch(e){error=String(e);}
    finally{busy=false;}
  }
  async function load(reset=false){
    const version=++generation;
    if(reset){rows=[]; selected=-1;more=false;error="";}
    if(tab==="People"){loading=false;return;}
    loading=true;
    try{
      const page=await inbox.library(conversation.key,tab,rows.at(-1)?.seq);
      if(version!==generation)return;
      rows=[...rows,...page];
      more=page.length===36;
    }catch(e){if(version===generation)error=String(e);}
    finally{if(version===generation)loading=false;}
  }
  $effect(()=>{
    void tab;
    untrack(()=>void load(true));
  });
  function escape(){
    if(preview)selected=-1;
    else if(operation)stage("");
    else close();
  }
</script>
<svelte:window onkeydown={e=>{if(e.key==="Escape")escape();}} />
<aside aria-label="Conversation details">
  <header>
    <div><small>Conversation details</small><h3>{conversation.title}</h3></div>
    <button class="btn small" onclick={close}>Done</button>
  </header>
  <nav aria-label="Collections">
    {#each tabs as title}
      <button aria-pressed={title===tab} onclick={()=>{stage("");tab=title;}}>{title}</button>
    {/each}
  </nav>
  <div class="body">
    {#if error}<p role="alert">{error}</p>{/if}
    {#if tab==="People"}
      {#if active}
        <div class="tools">
          <button class="btn small" onclick={startCall}><Icon name="remote" size={15}/> Start call</button>
          <button class="btn small" onclick={()=>inbox.change(conversation.key,"mute",muted?"0":String(Number.MAX_SAFE_INTEGER)).catch(e=>error=String(e))}>{muted?"Unmute":"Mute"}</button>
          {#if owner}<button class="btn small" onclick={()=>stage("rename")}>Rename</button>{/if}
        </div>
      {/if}
      {#if operation}
        <div class="confirm">
          <strong>{actionName[operation]}{device?" · "+label(device):fleet?" · "+fleets.find(t=>t.key===fleet)?.title:""}</strong>
          {#if operation==="rename"}<input aria-label="Group name" maxlength="80" bind:value={editTitle}/>
          {:else if operation==="invite"}<p>New devices receive future messages. Earlier history stays with existing members.</p>
          {:else if operation==="transfer"}<p>This device will control who can join the group. You’ll remain a member.</p>
          {:else}<p>Earlier messages stay on devices that received them. The change takes effect as other members reconnect.</p>{/if}
          <div class="tools"><button class="btn small" onclick={()=>stage("")} disabled={busy}>Cancel</button><button class="btn small primary" onclick={confirm} disabled={busy}>{actionName[operation]}</button></div>
        </div>
      {/if}
      <h4>{own?"My devices":group?"Group members":"Fleet devices"} · {ids.length}</h4>
      {#if own}<p>Send notes and files to all your devices. Highlight one to draw attention there.</p>{/if}
      {#each ids as id (id)}
        {@const me=id===inbox.me}
        {@const online=me||conversation.peers.some(p=>p.id===id&&p.online)}
        {@const verified=me||inbox.securePeers.includes(id)}
        <div class="member">
          <span class:online><Icon name="remote" size={16}/></span>
          <div><strong>{label(id)}</strong>
            <small>{group?.host===id?"Owner · ":""}{online?"Online":"Offline"}{verified?"":" · Key pending"}</small>
          </div>
          {#if !me && verified && active}
            <button class="btn small" aria-expanded={comparing===id} onclick={()=>compare(id)}>Compare keys</button>
          {/if}
          {#if !me && active && !group}
            <button class="btn small" onclick={()=>highlight(id)}>Highlight</button>
          {:else if owner && !me}
            <details>
              <summary>Manage</summary>
              <button class="btn small" onclick={()=>stage("remove",id)}>Remove</button>
              <button class="btn small" disabled={!verified} onclick={()=>stage("transfer",id)}>Make owner</button>
            </details>
          {/if}
        </div>
        {#if comparing===id}
          <div class="security">
            <strong>Check with {label(id)}</strong>
            <p>Have them choose your device in Details. Compare all 16 groups in person or by phone. If they differ, stop and verify the device before sending anything sensitive.</p>
            <code>{code||"Reading keys…"}</code>
          </div>
        {/if}
      {/each}
      {#if owner}
        {#if candidates.length || participants.length}<h4>Fleets</h4>{/if}
        {#each candidates as t}
          <div class="member"><div>{t.title}</div><button class="btn small" onclick={()=>stage("invite","",t.key)}>Invite</button></div>
        {/each}
        {#each participants as t}
          <div class="member"><div>{t.title}</div><button class="btn small" onclick={()=>stage("remove_fleet","",t.key)}>Remove fleet</button></div>
        {/each}
      {:else if group && active && group.policy}
        <button class="btn small" onclick={()=>stage("leave")}>Leave group</button>
      {/if}
      <div class="security">
        <strong>Hybrid encryption</strong>
        <p>New messages use ML-KEM and X25519. Devices sign messages with ML-DSA. Delivery waits for each device’s key.</p>
        {#if group}<small>{group.policy?"Signed membership · Revision "+group.policy.rev:"Waiting for the owner to update this group"}</small>{/if}
      </div>
    {:else}
      {#if preview?.attachment}
        <div class="viewer">
          <img src={"data:image/jpeg;base64,"+preview.attachment.preview} alt={preview.attachment.name}/>
          <div class="tools">
            <button class="btn small" disabled={!selected} onclick={()=>selected--}>←</button>
            <small>{selected+1} / {previewable.length}</small>
            <button class="btn small" disabled={selected===previewable.length-1} onclick={()=>selected++}>→</button>
            <button class="btn small" onclick={()=>selected=-1}>Close</button>
          </div>
          <ChatAttachment line={preview} {conversation}/>
        </div>
      {/if}
      <div class:media={tab==="Media"}>
        {#each rows as row (row.id)}
          <article>
            {#if row.attachment?.preview && tab==="Media"}
              <button class="thumb" onclick={()=>selected=previewable.indexOf(row)}><img loading="lazy" alt={row.attachment.name} src={"data:image/jpeg;base64,"+row.attachment.preview}/></button>
            {:else if row.attachment}
              <ChatAttachment line={row} {conversation}/>
            {:else if row.card}<ChatResource card={row.card}/>
            {:else}<ChatText text={row.text}/>{/if}
            <button class="jump" onclick={()=>jump(row.id)} title="Jump to message">{display.format(row.at)} ↗</button>
          </article>
        {/each}
      </div>
      {#if loading}<p>Loading…</p>
      {:else if more}<button class="btn small" onclick={()=>load()}>Load earlier</button>
      {:else if !rows.length && !error}<div class="empty"><Icon name="rooms" size={30}/><strong>No {tab==="Saved"?"saved messages":tab.toLowerCase()} yet</strong><p>From the full history of this conversation</p></div>{/if}
    {/if}
  </div>
</aside>
<style>
  aside{box-sizing:border-box;position:absolute;inset:0 0 0 auto;width:min(26em,100%);display:grid;grid-template-rows:auto auto 1fr;min-height:0;background:var(--surface);border-left:1px solid var(--line-strong);box-shadow:-1em 0 4em #0005;z-index:4;overflow:hidden}
  header,nav,.member,.tools{display:flex;align-items:center;gap:.55em}
  header{padding:1.2em 1.15em .8em;justify-content:space-between;overflow-wrap:anywhere}
  nav,.tools{flex-wrap:wrap}
  nav{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
  code{font-size:.92em;line-height:1.7;letter-spacing:.06em;color:var(--ink)}
  nav{padding:0 1em .8em;border-bottom:1px solid var(--line);gap:.28em}
  nav button,.thumb,.jump{border:0;color:inherit;background:none;font:inherit;padding:0;cursor:pointer}
  nav button{border-radius:.6em;padding:.52em .68em;color:var(--muted);font-size:.92em;font-weight:600}
  nav button:hover,.jump:hover,summary:hover{color:var(--accent-ink)}
  nav button[aria-pressed=true]{color:var(--accent-ink);background:#ff279720}
  .body{min-height:0;overflow:auto;padding:1em 1.1em 2em;overscroll-behavior:contain}
  h3{font-size:1.35em;margin:.15em 0 0}
  h4{margin:1.4em 0 .55em}
  .member{padding:.8em 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
  .member div{min-width:7em;overflow-wrap:anywhere;flex:1}
  .member span{display:grid;place-items:center;height:2.4em;width:2.4em;background:var(--surface-2);border-radius:.8em;color:var(--muted)}
  .member .online,.security strong{color:#5cdcbc}
  small,p,.jump{display:block;color:var(--muted);line-height:1.45;font-size:.89em}
  p{margin:.4em 0 .65em}
  summary{cursor:pointer;font-size:.9em}
  details[open]{width:100%}
  .security,.confirm{margin-top:1.3em;background:#36e2c109;border:1px solid #42dcb32b;border-radius:1em;padding:1em}
  .confirm{position:sticky;top:0;z-index:2;background:var(--surface-2);border-color:var(--line-strong)}
  .confirm input{margin:.55em 0;width:100%;box-sizing:border-box}
  .media{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(10em,100%),1fr));gap:.65em}
  .viewer{position:sticky;top:0;background:var(--surface);padding:.6em 0;z-index:1}
  .viewer img{width:100%;max-height:35vh;object-fit:contain}
  .thumb,.thumb img{width:100%;display:block;border-radius:.85em;aspect-ratio:1;object-fit:cover}
  article{min-width:0;padding:.8em 0;overflow-wrap:anywhere;border-bottom:1px solid var(--line)}
  .jump{margin-top:.65em;text-align:left;font-size:.82em}
  .empty{text-align:center;color:var(--muted);padding:20% 0}
  .empty strong{display:block;color:var(--ink);margin-top:1em}
</style>