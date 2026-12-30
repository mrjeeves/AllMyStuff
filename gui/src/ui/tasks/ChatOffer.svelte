<script lang="ts">
  import { onMount } from "svelte";
  import MeshCardSummary from "./MeshCardSummary.svelte";
  import { meshCardText } from "../../mesh-card";
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import { address, resourceKinds, type ResourceKind, type Conversation } from "../../chat";
  import { useSupportNumber } from "../../support-number.svelte";
  import Icon from "./Icon.svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import { appIcon } from "../../fleet-apps";
  import { openPlay } from "../../play-together";
  import AppIcon from "./AppIcon.svelte";
  let { library, conversation, close, shareApp, shareWallpaper, startPlaying=false, simple=false }:{library:AppLibrary;conversation:Conversation;shareApp:()=>void;shareWallpaper:(to:Conversation)=>void;close:()=>void;startPlaying?:boolean;simple?:boolean}=$props();
  let playing=$state(false);
  onMount(() => { playing = startPlaying; });
  const games=$derived(library.installed.filter(r=>r.app.page?.multiplayer));
  import {releaseLinks} from "../../domain-publisher";
  let site=$state("");
  let mesh = $state(false), includeVenues = $state(false), includeLogin = $state(false);
  const adminKinds = ["control","drive","site","terminal"] as const;
  const standard = $derived(app.browserWorkspace ? ["screen","support"] as const : ["folder","screen","support"] as const);
  let admin = $state(false), chosen = $state(false);
  let adminButton = $state<HTMLButtonElement>(), adminBack = $state<HTMLButtonElement>();
  function reset() {
    site="";
    mesh = chosen = includeVenues = includeLogin = false;
    item = recipient = error = "";
  }
  function toggleAdmin(open:boolean) {
    reset();
    admin = open;
    queueMicrotask(()=> (open ? adminBack : adminButton)?.focus());
  }
  function choose(next: ResourceKind) {
    reset();
    admin = adminKinds.some(k=>k===next);
    kind = next;
    chosen = true;
  }
  const meshes = $derived(app.shareableMeshes);
  const selected = $derived(meshes.find(v=>v.key===item) ?? meshes[0]);
  const venues = $derived(mesh && selected ? app.meshCardVenues(selected) : []);
  const included = $derived(includeVenues ? venues : []);
  const custom = $derived(included.filter(v=>!v.builtin));
  let kind=$state<ResourceKind>("screen");
  let item=$state("");
  let recipient=$state("");
  let error=$state("");
  let busy=$state(false);
  const spec=$derived(resourceKinds[kind]);
  const support=useSupportNumber(()=>chosen && kind==="support");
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
    if(site && !busy){
      const saved=library.domains.sites.find(p=>p.url===site);
      if(!saved)return;
      busy=true;
      try{await inbox.send(address(conversation),releaseLinks(saved.url).web);close();}
      catch(e){error=String(e);}finally{busy=false;}
      return;
    }
    if((!mesh && (simple || (admin && app.browserWorkspace))) || (mesh ? !selected || !venues.length : !chosen || !ready) || busy)return;
    busy=true;
    try{
      if (mesh) {
        await inbox.send(address(conversation),meshCardText(selected.key,included,includeLogin));
        close();
        return;
      }
      const card={kind,device:inbox.me,item:kind==="support"?support.raw:selection?.id??"",title};
      await inbox.send({...address(conversation),card},spec.title+" · "+title);
      close();
    }catch(e){error=String(e);}
    finally{busy=false;}
  }
</script>
<div class="offer" class:admin role="dialog" tabindex="-1" aria-label="Send an AllMyStuff resource"
  onkeydown={event=>{
    if(event.key==="Escape" && admin) { event.stopPropagation(); toggleAdmin(false); }
  }}>
  <div class="row"><strong>Send to {conversation.title}</strong><button class="btn small" onclick={close}>Cancel</button></div>
  {#if playing}
    <button class="btn small" onclick={()=>playing=false}><Icon name="back"/>Play a game</button>
    <p>{conversation.kind==="group" ? "Play by turns with the group." : "Choose a game to invite "+conversation.title+"."}</p>
    <div class="choices">
      {#each games as game (game.app.id)}
        <button disabled={!library.ready} onclick={()=>{
          try { openPlay(game,{thread:conversation.key}); close(); }
          catch(e){error=String(e);}
        }}><AppIcon id={appIcon(game.app)} size={36}/>{game.app.name}</button>
      {:else}
        <p>Install a multiplayer game to play together.</p>
        <button onclick={()=>{close(); app.openTask("library");}}><Icon name="apps"/>Browse App Library</button>
      {/each}
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
  {:else}
  <div class="panels">
  <div class="choices main-choices">
    <button onclick={()=>{close();shareApp();}}><Icon name="apps"/>App</button>
    <button disabled={!library.ready} onclick={()=>{shareWallpaper(conversation);close();}}><Icon name="picture"/>Wallpaper</button>
    {#if conversation.key!=="own" && !conversation.inactive}
      <button onclick={()=>{reset();admin=false;playing=true;}}><Icon name="game"/>Play a game</button>
    {/if}
    {#if library.domains.sites.length}
      <button aria-pressed={!!site} onclick={()=>{reset();admin=false;site=library.domains.sites[0].url;}}><Icon name="sites"/>Library</button>
    {/if}
    <button aria-pressed={mesh} onclick={()=>{reset();admin=false;mesh=true;}}><Icon name="mesh"/>Mesh</button>
    {#if !simple}
      {#each standard as id}
        <button aria-pressed={chosen && id===kind} onclick={()=>choose(id)}><Icon name={resourceKinds[id].icon}/>{resourceKinds[id].title}</button>
      {/each}
      {#if !app.browserWorkspace}
        <button bind:this={adminButton} aria-expanded={admin} onclick={()=>toggleAdmin(!admin)}>
          <Icon name="shield"/>Admin<Icon name="next" size={15}/>
        </button>
      {/if}
    {/if}
  </div>
  {#if admin}
    <div class="choices side" role="group" aria-label="Admin">
      <button bind:this={adminBack} class="all" onclick={()=>toggleAdmin(false)}><Icon name="back" size={15}/>All cards</button>
      {#each adminKinds as id}
        <button aria-pressed={chosen && id===kind} onclick={()=>choose(id)}>
          <Icon name={resourceKinds[id].icon}/>{resourceKinds[id].title}
        </button>
      {/each}
    </div>
  {/if}
  </div>
  {#if site}
    <label>Share library<select bind:value={site}>{#each library.domains.sites as p}
      <option value={p.url}>{p.title} · {new URL(p.url).hostname}</option>
    {/each}</select></label>
  {:else if !mesh && !chosen}
    <p class="hint">Choose a card to preview. You confirm before sending.</p>
  {:else}
  <p>From {local}</p>
  {#if mesh}
    {#if selected}
      <label class="mesh-picker">
        <MeshCardSummary mesh={selected.key} venues={included.map(v=>v.builtin ? "public" as const : v)}/>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m4 7 5 5 5-5"/></svg>
        <select aria-label="Mesh to share" value={selected.key} onchange={e=>{item=e.currentTarget.value;includeVenues=includeLogin=false;error="";}}>
          {#each meshes as row}<option value={row.key}>{row.label}{row.label !== row.key ? " · "+row.key : ""}</option>{/each}
        </select>
      </label>
      <label><input type="checkbox" bind:checked={includeVenues} onchange={()=>includeLogin=false}/> Include venue settings</label>
      {#if custom.length}
        <p class="warning" role="alert">Everyone in this chat will get the custom server addresses for {custom.map(v=>v.label).join(", ")}.</p>
        {#if custom.some(v=>v.turn.some(t=>t.username || t.credential))}
          <label><input type="checkbox" bind:checked={includeLogin}/> Include private TURN logins for everyone in this chat</label>
        {/if}
      {/if}
    {:else}
      <p>Join a discovery mesh in Networking first. Private fleet and device links stay private.</p>
    {/if}
  {:else}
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
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <div class="row">
    {#if !mesh && target && spec.cap}
      <button class="btn small" onclick={()=>target && app.reviewShare({peer:target,source:app.localId,direction:"out",
        choice:selection ? (kind==="site"?"site:":"folder:")+selection.id : spec.cap ?? undefined})}>Review sharing</button>
    {/if}
    <p class="reminder">Preview only until you send.</p>
    <button class="btn primary" disabled={busy || (!site && (mesh ? !selected || !venues.length : !ready))} onclick={send}>Send card ↑</button>
  </div>
  {/if}
  {/if}
</div>
<style>
  .offer{position:absolute;z-index:5;bottom:.8em;left:.8em;box-sizing:border-box;width:min(26em,100% - 1.6em);max-height:calc(100% - 1.6em);overflow:auto;padding:1.1em;border:1px solid var(--line-strong);border-radius:1.3em;background:var(--surface);box-shadow:0 1em 4em #0008}
  .row{display:flex;align-items:center;justify-content:space-between;gap:.7em;flex-wrap:wrap}
  .choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.4em;margin-bottom:1em}
  .choices button{display:flex;align-items:center;gap:.55em;padding:.85em .65em;font:inherit;color:var(--ink);background:var(--surface-2);border:1px solid transparent;border-radius:.8em;text-align:left;cursor:pointer}
  .choices button:hover,.choices button[aria-pressed=true],.choices button[aria-expanded=true]{border-color:var(--accent-ink);color:var(--accent-ink);background:#fc41a219}
  .offer {container-type:inline-size}
  .offer.admin {width:min(40em,100% - 1.6em)}
  .hint {margin:.9em 0 0; text-wrap:pretty}
  .reminder {flex:1 1 9em;margin:0;font-size:.86em;text-wrap:balance}
  .panels {margin-top:.85em}
  .panels .choices {margin-bottom:0}
  .admin .panels {display:grid;grid-template-columns:2fr 1.1fr;align-items:start;gap:.85em}
  .choices.side {grid-template-columns:minmax(0,1fr);border-left:1px solid var(--line-strong);padding-left:.8em}
  .side .all {font-size:.9em;padding:.35em .55em;color:var(--accent-ink);background:transparent}
  @container (max-width:34em) {
    .admin .panels {display:block}
    .admin .main-choices {display:none}
    .choices.side {border:0;padding:0;grid-template-columns:repeat(2,minmax(0,1fr))}
    .side .all {grid-column:1/-1}
  }
  select{width:100%;margin:.4em 0;padding:.6em}
  .mesh-picker {display:grid;position:relative;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:.55em;
    background:var(--surface-2);border:1px solid var(--line-strong);border-radius:1em;padding:.9em;font-size:1em}
  .mesh-picker:focus-within,.mesh-picker:hover {border-color:var(--accent-ink)}
  .mesh-picker select {position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;font-size:1rem}
  .mesh-picker ~ label {display:flex;align-items:center;gap:.45em;margin:.65em 0 1em}
  p,label{font-size:.92em;line-height:1.5;color:var(--muted)}
  p[role=alert]{color:var(--accent-ink)}
  p.warning{color:var(--warn, #ffc35e)}
</style>
