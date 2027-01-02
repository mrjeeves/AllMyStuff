<script lang="ts">
  import { fleetfilesLogicalList, fleetfilesLogicalSearch, type FleetfilesLogicalEntry } from "../../tauri";
  import type {webFleetFiles} from "../../browser/browser-fleetfiles";
  import {bytesLabel} from "../../app-bundle";
  import {validSource} from "../../app-export";
  import Icon from "./Icon.svelte";
  let {web, appName, choose}:{
    web?:ReturnType<typeof webFleetFiles>;
    appName:string;
    choose:(entry?:FleetfilesLogicalEntry)=>void;
  }=$props();
  let folder=$state("Desktop"),query=$state(""),rows=$state.raw<FleetfilesLogicalEntry[]>([]);
  let more=$state<string>(),busy=$state(false),failure=$state(""),generation=0;
  async function list(parent:string,term:string,cursor?:string){
    const seq=++generation;
    busy=true;failure="";
    if(!cursor){rows=[];more=undefined}
    try{
      const page=term?await (web?.search??fleetfilesLogicalSearch)(term,cursor)
        :await (web?.list??fleetfilesLogicalList)(parent,cursor);
      if(generation!==seq)return;
      rows=[...(cursor?rows:[]),...page.entries.filter(e=>validSource(e.path))];
      more=page.nextCursor;
    }catch{if(seq===generation)failure="Couldn’t list this folder. Check your connection."}
    finally{if(seq===generation)busy=false}
  }
  $effect(()=>{
    const parent=folder,term=query.trim();
    const timer=setTimeout(()=>void list(parent,term),term?160:0);
    return ()=>{clearTimeout(timer);generation++};
  });
  function show(d:HTMLDialogElement){d.showModal();return {destroy:()=>d.close()}}
</script>

<dialog use:show aria-label="Open from Fleetfiles" oncancel={e=>{e.preventDefault();choose()}}>
  <header><strong>Open in {appName}</strong><button class="btn" onclick={()=>choose()}>Cancel</button></header>
  <input type="search" bind:value={query} placeholder="Search Fleetfiles" aria-label="Search Fleetfiles"/>
  <header>
    {#if folder!=="Desktop" && !query}<button class="btn" onclick={()=>folder=folder.slice(0,folder.lastIndexOf("/"))}>Back</button>{/if}
    {query?"Search results":folder.replace(/^Desktop/,"Fleetfiles")}
  </header>
  <section>
    {#each rows as item}
      <button class="file" onclick={()=>{
        if(item.kind==="directory"){folder=item.path;query=""}else choose(item);
      }}>
        <Icon name={item.kind==="directory"?"files":"download"} size={20}/>
        <span>{item.name}{#if query}<small>{item.path.slice(0,-item.name.length).replace(/^Desktop/,"Fleetfiles")}</small>{/if}</span>
        {item.kind==="directory"?"›":bytesLabel(item.size)}
      </button>
    {/each}
    {#if failure}<p role="alert">{failure}</p>
    {:else if busy}<p>Looking for files…</p>
    {:else if more}<button class="btn" onclick={()=>list(folder,query.trim(),more)}>Show more</button>
    {:else if !rows.length}<p>{query?"No matching files.":"This folder is empty."}</p>{/if}
  </section>
</dialog>
<style>
  dialog{width:min(94vw,32rem);height:min(80dvh,37rem);border:1px solid var(--line);border-radius:1.25rem;padding:1rem;background:var(--surface);color:var(--ink)}
  dialog[open]{display:flex;flex-direction:column;gap:.7rem}
  dialog::backdrop{background:#08081899;backdrop-filter:blur(5px)}
  header,.file{display:flex;align-items:center;gap:.75rem;font-size:.94rem;overflow-wrap:anywhere}
  strong,.file span{flex:1;text-align:left;font-size:1rem}
  small{display:block;color:var(--ink-soft)}
  input{padding:.75rem;font-size:1rem;border:1px solid var(--line);border-radius:.7rem;background:var(--bg);color:inherit}
  section{flex:1;overflow:auto}
  .file{width:100%;color:inherit;background:transparent;border:0;border-bottom:1px solid var(--line);padding:.88rem .35rem;cursor:pointer}
  .file:hover,.file:focus-visible{background:var(--bg)}
</style>
