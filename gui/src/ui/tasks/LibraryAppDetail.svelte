<script lang="ts">
  import {onMount, type Snippet} from "svelte";
  import {bytesLabel} from "../../app-bundle";
  import {listingScreens} from "../../domain-library";
  import type {Pin,ObjectRef} from "../../domain-format";
  import AppIcon from "./AppIcon.svelte";

  let {item,icon,source,pin,file,children}:{
    item:{name:string;version:string;description?:string;tags?:string[];visibility?:string};
    icon:string;source:string;pin?:Pin;file?:ObjectRef;children:Snippet;
  }=$props();
  let heading:HTMLHeadingElement, viewer=$state<HTMLDialogElement>();
  let shots=$state.raw<string[]>([]), index=$state(0);
  function discard(url:string){
    shots=shots.filter(s=>s!==url);
    if(index>=shots.length)index=0;
  }
  onMount(()=>{
    heading.focus({preventScroll:true});
    heading.closest(".library")?.scrollIntoView({block:"start"});
  });
  $effect(()=>{
    const abort=new AbortController();
    const urls:string[]=[];
    shots=[];index=0;
    if(pin && file)void listingScreens(pin,file,abort.signal).then(images=>{
      if(abort.signal.aborted)return;
      for(const image of images)urls.push(URL.createObjectURL(image));
      shots=urls;
    }).catch(()=>{/* Galleries are optional and never block the app. */});
    return ()=>{abort.abort();urls.forEach(url=>URL.revokeObjectURL(url));};
  });
  function step(delta:number){index=(index+delta+shots.length)%shots.length;}
</script>

<section class="listing" data-app-detail aria-label="App details">
  <div class="hero">
    <AppIcon id={icon} size={88}/>
    <div class="name">
      <h2 tabindex="-1" bind:this={heading}>{item.name}</h2>
      <span>{source}</span>
    </div>
    <div class="controls">{@render children()}</div>
  </div>
  <dl>
    <div><dt>Version</dt><dd>{item.version}</dd></div>
    {#if file}<div><dt>Download</dt><dd>{bytesLabel(file.bytes)}</dd></div>{/if}
    {#if item.visibility}<div><dt>Access</dt><dd>{item.visibility==="requestable"?"By request":item.visibility==="public"?"Public":"Private"}</dd></div>{/if}
    {#if item.tags?.includes("Co-Editing")}<div><dt>Co-Editing</dt><dd>Supported</dd></div>{/if}
  </dl>
  {#if shots.length}
    <h3>Screenshots</h3>
    <div class="strip">
      {#each shots as url,i (url)}
        <button class="shot" onclick={()=>{index=i;viewer?.showModal();}}>
          <img src={url} alt={item.name+" screenshot "+(i+1)} onerror={()=>discard(url)}/>
        </button>
      {/each}
    </div>
    <dialog bind:this={viewer} aria-label={item.name+" screenshots"}
      onkeydown={e=>{if(e.key==="ArrowLeft")step(-1);if(e.key==="ArrowRight")step(1);}}>
      <img src={shots[index]} alt={item.name+" screenshot "+(index+1)}/>
      <div class="bar">
        {#if shots.length>1}
          <button aria-label="Previous screenshot" onclick={()=>step(-1)}>‹</button>
          <span aria-live="polite">{index+1} / {shots.length}</span>
          <button aria-label="Next screenshot" onclick={()=>step(1)}>›</button>
        {/if}
        <button onclick={()=>viewer?.close()}>Done</button>
      </div>
    </dialog>
  {/if}
  {#if item.description || item.tags?.length}
    <h3>About {item.name}</h3>
    {#if item.description}<p>{item.description}</p>{/if}
    {#if item.tags?.length}<div class="tags">{#each item.tags as tag}<span>{tag}</span>{/each}</div>{/if}
  {/if}
</section>

<style>
  .listing{container-type:inline-size;min-width:0;overflow-wrap:anywhere;color:var(--ink)}
  .hero,.controls,.tags,.bar{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}
  .hero{padding:.8rem 0 1.35rem}
  .name{min-width:8rem;flex:1}
  h2,h3,p,dl,dd{margin:0}
  h2{font-size:clamp(1.45rem,4cqw,2rem);letter-spacing:-.035em;line-height:1.12;outline:none}
  .name span{display:block;margin-top:.34rem;color:var(--ink-soft)}
  .controls{gap:.8rem;max-width:100%}
  .controls :global(button.pill:first-child){padding:.55rem 1.5rem;min-height:42px;background:var(--link);color:#0a1731;border-radius:2rem;font-size:1rem;font-weight:700}
  .controls :global(button.pill:first-child:hover){filter:brightness(1.12)}
  dl{display:flex;padding:1rem 0;border-block:1px solid var(--line)}
  dl div{padding:0 1.6rem;text-align:center;border-left:1px solid var(--line)}
  dl div:first-child{border:0;padding-left:0}
  dt{color:var(--ink-soft);font-size:.8rem}
  dd{margin-top:.22rem;font-size:.98rem;font-weight:700}
  h3{font-size:1.2rem;margin:1.5rem 0 .65rem;letter-spacing:-.02em}
  p{max-width:68ch;line-height:1.55;white-space:pre-line}
  .tags{gap:.45rem;margin:.85rem 0}
  .tags span,.bar button{border-radius:2rem;padding:.38rem .85rem;background:var(--fill);font-size:.88rem}
  button{font:inherit;border:0;cursor:pointer;color:inherit}
  .strip{display:flex;gap:.85rem;overflow-x:auto;scroll-snap-type:x proximity;padding:.15rem 0 .55rem}
  .shot{padding:0;flex:none;max-width:94%;scroll-snap-align:start;border-radius:1rem;background:var(--fill);overflow:hidden;cursor:zoom-in}
  .shot:is(:hover,:focus-visible){outline:2px solid var(--link);outline-offset:-2px}
  img{display:block;margin:auto}
  .shot img{height:clamp(12rem,46cqw,22rem);max-width:100%;object-fit:contain}
  dialog{background:var(--surface);color:var(--ink);border:1px solid var(--line);padding:.6rem;border-radius:1rem;max-width:95vw}
  dialog::backdrop{background:#060615de}
  dialog img{max-height:76dvh;max-width:90vw;border-radius:.6rem}
  .bar{gap:.5rem;justify-content:center;padding-top:.6rem}
  .bar button{min-width:44px;min-height:44px;font-weight:700;color:var(--link);font-size:1rem}
  @container(max-width:30rem){
    .controls{width:100%}
    dl div{flex:1;padding:0 .4rem}
    dd{font-size:.87rem}
  }
  @container(max-width:22rem){
    dl:has(div:nth-child(4)){display:grid;grid-template-columns:1fr 1fr;row-gap:.8rem}
    dl div:nth-child(3){border:0}
  }
</style>
