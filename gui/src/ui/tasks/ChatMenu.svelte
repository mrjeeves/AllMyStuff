<script lang="ts">
  import {markOld,markCurrent} from "../../chat-followups";
  import {privateCard} from "../../fleet-apps";
  import {readMove} from "../../game-turns";
  import { watchChatViewport } from "../../chat-viewport";
  import { clipboardWrite } from "../../tauri";
  import { inbox } from "../../chat.svelte";
  import { app } from "../../store.svelte";
  import type { ChatLine, Conversation } from "../../chat";
  let {conversation, message, anchor, close, compose, find}:{
    conversation:Conversation;message?:ChatLine;anchor:DOMRect;
    close:()=>void;compose:(mode:"reply"|"edit"|"update",m:ChatLine)=>void;find:()=>void;
  }=$props();
  let panel:HTMLDialogElement;
  let mode=$state<"root"|"status"|"delete"|"alias"|"mute"|"block"|"forward">("root");
  let busy=$state(false);
  let error=$state("");
  const key=$derived(conversation.key);
  const prefs=$derived(inbox.prefs[key]??{});
  let alias=$state("");
  const muted=$derived(Number(prefs.mute)>Date.now());
  const reaction=$derived(message?.reactions?.find(r=>r.author===inbox.me)?.emoji);
  $effect(()=>{
    void mode;void error;
    if(!panel.open)panel.showModal();
    panel.querySelector<HTMLInputElement>("input")?.focus({preventScroll:true});
    return watchChatViewport((height, top) => {
      const w=panel.offsetWidth,h=panel.offsetHeight;
      const bottom=top+height;
      const y=anchor.bottom+5+h>bottom ? anchor.top-h-5 : anchor.bottom+5;
      panel.style.left=Math.max(8,Math.min(innerWidth-w-8,anchor.right-w))+"px";
      panel.style.top=Math.max(top+8,Math.min(bottom-h-8,y))+"px";
    });
  });
  async function run(fn:()=>Promise<unknown>){
    if(busy)return;
    busy=true;error="";
    try{await fn();close();}
    catch(e){error=String(e);}
    finally{busy=false;}
  }
  function set(kind:string,value:string,id?:string){void run(()=>inbox.change(key,kind,value,id));}
  function forward(m:ChatLine,destination:Conversation){
    if(privateCard(m.text))return;
    void run(async()=>{
      const delivered=await inbox.send({thread:destination.key},m.text);
      app.openTask("rooms",undefined,delivered || destination.key);
    });
  }
</script>

<dialog aria-label={message?"Message options":"Conversation options"} bind:this={panel}
  onclose={close} onclick={e=>{if(e.target===panel)close();}}>
  <div class="sheet" aria-busy={busy}>
    {#if mode==="status" && message}
      <strong>{message.outdated ? "Mark as current?" : "Mark as outdated?"}</strong>
      <p>This posts a status reply for everyone. The original stays in Chat.</p>
      <button onclick={()=>run(()=>inbox.send({thread:key,reply:message!.id},message!.outdated?markCurrent:markOld))}>Post status</button>
    {:else if mode==="delete" && message}
      <strong>Delete this message?</strong>
      <p>Updated devices will remove the text when they sync. Copies already saved elsewhere may remain.</p>
      <button class="danger" onclick={()=>set("delete","1",message?.id)}>Delete for everyone</button>
    {:else if mode==="block"}
      <strong>Block this conversation?</strong>
      <p>Your fleet will ignore new messages here. This keeps the existing history and access grants.</p>
      <button class="danger" onclick={()=>set("block","1")}>Block messages</button>
    {:else if mode==="forward" && message && !privateCard(message.text)}
      <strong>Forward text to</strong>
      {#each inbox.threads.filter(t=>t.key!==key && !t.inactive && !t.unavailable && inbox.prefs[t.key]?.block!=="1") as t (t.key)}
        <button onclick={()=>message && forward(message,t)}>{t.title}{t.hint?" · "+t.hint:""}</button>
      {:else}<p>No other conversations available.</p>{/each}
    {:else if mode==="alias"}
      <strong>Name for your fleet</strong>
      <input aria-label="Conversation nickname" maxlength="40" placeholder="Original name" bind:value={alias}
        onkeydown={e=>{if(e.key==="Enter")set("alias",alias.trim());}}/>
      <button onclick={()=>set("alias",alias.trim())}>Save name</button>
      {#if prefs.alias}<button onclick={()=>set("alias","")}>Use original name</button>{/if}
    {:else if mode==="mute"}
      <strong>Mute notifications for</strong>
      {#each [[1,"1 hour"],[8,"8 hours"],[24,"1 day"],[168,"1 week"],[0,"Until I turn them on"]] as choice}
        <button onclick={()=>set("mute",String(choice[0]?Date.now()+Number(choice[0])*3600000:Number.MAX_SAFE_INTEGER))}>{choice[1]}</button>
      {/each}
    {:else if message}
      <div class="react">
        {#each ["👍","❤️","😂","😮","😢","🎉"] as emoji}
          <button aria-label={"React "+emoji} aria-pressed={reaction===emoji}
            onclick={()=>set("react",emoji===reaction?"off":emoji,message?.id)}>{emoji}</button>
        {/each}
      </div>
      <button onclick={()=>{if(message)compose("reply",message);close();}}>Reply</button>
      {#if !readMove(message.text) && !message.removed}
        <button onclick={()=>{if(message)compose("update",message);close();}}>Reply with update</button>
        {#if message.author===inbox.me}
          <button onclick={()=>mode="status"}>{message.outdated ? "Mark as current" : "Mark as outdated"}</button>
        {/if}
      {/if}
      {#if readMove(message.text)}<small>Game moves stay in this chat.</small>
      {:else if privateCard(message.text)}<small>Private app · Only the creator can share it.</small>
      {:else}<button onclick={()=>run(()=>clipboardWrite(message!.text))}>Copy text</button>
      {#if !message.attachment && !message.card}<button onclick={()=>mode="forward"}>Forward</button>{/if}{/if}
      <button onclick={()=>set("bookmark",message?.bookmarked?"0":"1",message?.id)}>{message.bookmarked?"Unpin from Saved":"Pin to Saved"}</button>
      {#if message.author===inbox.me && !message.attachment && !readMove(message.text)}
        <hr/>
        {#if !message.card && !privateCard(message.text)}<button onclick={()=>{if(message)compose("edit",message);close();}}>Edit</button>{/if}
        <button class="danger" onclick={()=>mode="delete"}>Delete…</button>
      {/if}
    {:else}
      <strong>{conversation.title}</strong>
      <button onclick={()=>{find();close();}}>Search this conversation</button>
      <button onclick={()=>set("pin",Number(prefs.pin)?"0":String(Date.now()))}>{Number(prefs.pin)?"Unpin":"Pin conversation"}</button>
      {#if Number(prefs.pin)}<button onclick={()=>set("pin",String(Date.now()))}>Move to top</button>{/if}
      <button onclick={()=>set("unread",prefs.unread==="1"?"0":"1")}>{prefs.unread==="1"?"Mark read":"Mark unread"}</button>
      <button onclick={()=>muted?set("mute","0"):mode="mute"}>{muted?"Unmute":"Mute notifications…"}</button>
      <hr/>
      <button onclick={()=>{alias=prefs.alias??"";mode="alias";}}>Set nickname…</button>
      <button onclick={()=>set("archive",prefs.archive==="1"?"0":"1")}>{prefs.archive==="1"?"Unarchive":"Archive"}</button>
      {#if key!=="own"}<button class="danger" onclick={()=>prefs.block==="1"?set("block","0"):mode="block"}>{prefs.block==="1"?"Unblock":"Block…"}</button>{/if}
    {/if}
    {#if error}<p class="danger" role="alert">{error}</p>{/if}
    {#if mode!=="root"}<button onclick={close}>Cancel</button>{/if}
  </div>
</dialog>

<style>
  dialog{position:fixed;inset:auto;margin:0;padding:0;width:min(18em,calc(100vw - 16px));max-height:calc(var(--chat-height,100vh) - 16px);border:1px solid var(--line-strong);border-radius:1em;background:var(--surface);color:var(--ink);font-size:inherit;box-shadow:0 1em 3em #0008;overflow:auto}
  dialog::backdrop{background:#05061426}
  .sheet{padding:.45em;display:grid;grid-template-columns:minmax(0,1fr)}
  button,input{border:0;font:inherit;color:inherit;border-radius:.65em;padding:.62em .8em;background:none;text-align:left;cursor:pointer;overflow-wrap:anywhere}
  strong,p{margin:.45em .75em;overflow-wrap:anywhere}
  p{font-size:.92em;color:var(--ink-soft);line-height:1.48}
  input{background:var(--bg);border:1px solid var(--line);margin:.4em;min-width:0;cursor:text}
  button:hover,button:focus-visible,button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent-ink)}
  .sheet[aria-busy=true]{opacity:.72;pointer-events:none}
  .danger{color:#ff959a}
  .react{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:.06em;padding:.2em .1em .5em;margin-bottom:.2em;border-bottom:1px solid var(--line)}
  .react button{font-size:1.26em;text-align:center;padding:.27em 0}
  hr{height:1px;border:0;background:var(--line);width:100%;margin:.3em 0}
</style>
