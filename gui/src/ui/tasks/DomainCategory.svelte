<script lang="ts">
  import {onMount} from "svelte";
  import {readListing} from "../../app-catalog";
  import type {Category,Verified} from "../../domain-format";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";

  let {card,parent,disabled,load,open}:{
    card:Category;parent:Verified;disabled:boolean;
    load:(parent:Verified,card:Category)=>Promise<Verified>;open:(choice?:string|Category)=>void;
  }=$props();
  let container:HTMLElement;
  let listing=$state.raw<Verified>(), nested=$state.raw<Verified>(), failed=$state(false);
  const apps=$derived(listing?.body.apps??[]);
  const folders=$derived(listing?.body.categories??[]);
  const count=$derived(apps.length+folders.length);
  const appCount=$derived.by(()=>{
    if(!folders.length)return apps.length;
    if(!nested || nested.body.categories?.length)return undefined;
    return new Set([...apps,...nested.body.apps??[]].map(item=>item.id)).size;
  });
  // Keep at least one route into nested collections even for a long app list.
  const shown=$derived(Math.min(apps.length,folders.length?7:8));

  onMount(()=>{
    let active=true;
    async function preview(){
      try{
        const page=await load(parent,card);
        if(!active)return;
        listing=page;
        // One extra level for a single subfolder. Never crawl a whole tree.
        if(page.body.categories?.length===1){
          const child=await load(page,page.body.categories[0]);
          if(active)nested=child;
        }
      }catch{if(active && !listing)failed=true;}
    }
    if(typeof IntersectionObserver==="undefined"){
      preview();
      return ()=>{active=false;};
    }
    const observer=new IntersectionObserver(entries=>{
      if(active && entries.some(entry=>entry.isIntersecting)){
        observer.disconnect();
        preview();
      }
    },{rootMargin:"140px"});
    observer.observe(container);
    return ()=>{active=false;observer.disconnect();};
  });
</script>

<section bind:this={container} class="category" data-accent={card.accent} aria-label={card.title}>
  <button class="heading" {disabled} onclick={()=>open()} aria-label={card.title}>
    <strong>{card.title}</strong>
    {#if listing && count}
      <span class="count">
        {#if appCount===undefined}{count} {count===1?"item":"items"}{:else}{appCount} {appCount===1?"app":"apps"}{/if}
      </span>
    {/if}
    <Icon name="next" size={19}/>
  </button>
  {#if listing}
    <div class="contents">
      {#each apps.slice(0,shown) as item (item.id)}
        <button {disabled} onclick={()=>open(item.id)}>
          <AppIcon id={readListing(item).icon??"code:lagoon"} size={34}/>
          <span>{item.name}</span>
        </button>
      {/each}
      {#each folders.slice(0,8-shown) as folder (folder.id)}
        <button class="folder" class:wide={folders.length===1} {disabled} onclick={()=>open(folder)} aria-label={"Browse "+folder.title}>
          <span class="glyph"><Icon name="files" size={21}/></span>
          <span>{folder.title}</span>
          {#if folders.length===1}
            <span class="inside" aria-hidden="true">
              {#each nested?.body.apps?.slice(0,5)??[] as app}
                <span title={app.name}><AppIcon id={readListing(app).icon??"code:lagoon"} size={24}/></span>
              {/each}
            </span>
            <Icon name="next" size={15}/>
          {/if}
        </button>
      {/each}
    </div>
    {#if count>8}
      <button class="more" {disabled} onclick={()=>open()}>+{count-8} more <Icon name="next" size={14}/></button>
    {:else if !count}
      <span class="note">Nothing listed yet</span>
    {/if}
  {:else if failed}
    <button class="note" {disabled} onclick={()=>open()}>Preview unavailable · Open category</button>
  {:else}
    <div class="contents" aria-label="Loading apps" aria-busy="true">
      {#each [1,2,3,4] as i (i)}
        <span class="placeholder" aria-hidden="true"></span>
      {/each}
    </div>
  {/if}
</section>

<style>
  .category{--accent:#bfabff;--tint:#8164ff21;container-type:inline-size;min-width:0;position:relative;
    border-radius:1.1rem;padding:.65rem;border:1px solid #ffffff20;
    background:linear-gradient(140deg,var(--tint),transparent 90%),#11111f;color:var(--ink)}
  .category[data-accent=lagoon]{--accent:#88dfff;--tint:#279dcb21}
  .category[data-accent=rose]{--accent:#ffadd1;--tint:#ed498822}
  .category:has(.heading:is(:hover,:focus-visible)){border-color:var(--accent)}
  button{display:flex;align-items:center;gap:.6rem;background:transparent;border:none;
    font:inherit;text-align:left;color:inherit;border-radius:.7rem;padding:.38rem;min-width:0}
  button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
  .heading{width:100%;min-height:2.6rem;color:var(--accent);padding:.35rem .4rem .65rem}
  .heading::after{content:"";position:absolute;inset:0;border-radius:1.1rem}
  strong{font-size:1.16rem;line-height:1.25;color:var(--ink);margin-right:auto}
  .count{font-size:.77rem;color:var(--ink-soft);white-space:nowrap}
  .contents{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.12rem .2rem;
    border-top:1px solid #ffffff13;padding-top:.45rem}
  .contents button,.more,.note{position:relative;font-size:.87rem;line-height:1.2;font-weight:550;min-height:46px}
  .contents span, strong{overflow-wrap:anywhere}
  .contents button:hover,.more:hover,button.note:hover{background:#ffffff10}
  .folder,.more{color:var(--accent)}
  .wide{grid-column:1/-1;background:var(--tint);margin-top:.18rem}
  .inside{margin-left:auto;display:flex;padding-left:.38rem}
  .inside span{border-radius:28%;margin-left:-.38rem;box-shadow:0 0 0 2px #191c2c}
  .glyph,.placeholder:before{width:34px;height:34px;flex:none;border-radius:24%;background:var(--tint);
    display:grid;place-items:center}
  .more{margin:.15rem auto 0;color:var(--accent)}
  .note{display:flex;align-items:center;color:var(--ink-soft);padding:.4rem}
  .placeholder{display:flex;align-items:center;gap:.6rem;padding:.38rem;min-height:46px}
  .placeholder:before,.placeholder:after{content:"";background:#ffffff0c}
  .placeholder:after{height:.7rem;width:45%;border-radius:.3em}
  @container (max-width:17rem){.inside span{display:none}.count{display:none}}
  @container (max-width:15rem){.contents{grid-template-columns:1fr}}
</style>
