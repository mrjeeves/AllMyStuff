<script lang="ts">
  import { messageParts } from "../chat";
  import { openExternal, isTauri } from "../tauri";
  import { chatLines } from "../chat-emoji";

  import { invitedGameRoom, readLink } from "../fleet-apps";
  import type { AppLibrary } from "../app-library.svelte";
  import { app } from "../store.svelte";
  let { text, library, getApp, openChatApp }: { text: string; openChatApp?:(id:string,link:string)=>void; library?:AppLibrary; getApp?:(link:string)=>void } = $props();
  function target(value:string) {
    const link=readLink(value);
    const record=library?.installed.find(r=>r.app.id===link?.id);
    return record && readLink(value,record.app)?record.app:undefined;
  }
  function follow(value:string){
    const def=target(value);
    if(!def){if(getApp)getApp(value);else app.openTask("apps","install-link",value);return;}
    openChatApp?.(def.id,value);
  }
  const lines = $derived(chatLines(text));
  const standalone = $derived(lines.every(({ count }) => count > 0));
</script>

<span class:emoji-only={standalone}>{#each lines as part,i}{#if i}{"\n"}{/if}{#if part.count}<span class="large" class:single={part.count===1} class:short={part.count===2 || part.count===3}>{part.line}</span>{:else}{#each messageParts(part.line) as piece}{#if piece.href}<a href={piece.href} rel="noopener noreferrer" target="_blank" onclick={e=>{if(isTauri()){e.preventDefault();void openExternal(piece.href);}}}>{piece.value}</a>{:else if piece.format==="app" && library && readLink(piece.value)}
  {@const def=target(piece.value)}
  <button class="app-link" title={piece.value} onclick={()=>follow(piece.value)}>{def && invitedGameRoom(def,piece.value) ? "Join game · "+def.name : def?def.name+" · "+readLink(piece.value)?.path+" ↗":piece.value+" · Get app"}</button>{:else if piece.format==="code"}<code>{piece.value}</code>{:else if piece.format==="bold"}<strong>{piece.value}</strong>{:else}{piece.value}{/if}{/each}{/if}{/each}</span>

<style>
  .app-link {text-align:left;color:inherit;font:inherit;font-weight:600;background:transparent;border:0;padding:0;text-decoration:underline;cursor:pointer;overflow-wrap:anywhere}
  code {padding:.1em .32em;border-radius:.32em;background:#0003;font-size:.94em}
  a {color:inherit;text-decoration:underline;text-underline-offset:.16em;overflow-wrap:anywhere}
  span { white-space: pre-wrap; overflow-wrap: anywhere; }
  .large {
    font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
    font-size: 2.15em;
    line-height: 1.22;
    font-weight: 400;
    font-variant-emoji: emoji;
    letter-spacing: normal;
  }
  .short { font-size: 2.65em; }
  .single { font-size: 3.25em; }
</style>
