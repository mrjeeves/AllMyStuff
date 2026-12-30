<script lang="ts">
  import type {AppLibrary} from "../../app-library.svelte";
  import {getBundle} from "../../bundle-cache";
  import {envelope,bytesLabel} from "../../app-bundle";
  import {sharePackage} from "../../fleet-apps";
  import {publish,newPublisher,releaseLinks,type Recipe} from "../../domain-publisher";
  import {libraryURL} from "../../domain-format";
  import AppIconPicker from "./AppIconPicker.svelte";
  import LibraryArtwork from "./LibraryArtwork.svelte";
  let {library}:{library:AppLibrary}=$props();
  const eligible=$derived(library.installed.filter(r=>r.source==="own" && r.app.visibility==="public" && !r.app.setup?.apps?.length));
  let chosen=$state<string[]>([]),title=$state(""),url=$state(""),id=$state("featured");
  let icon=$state<string>(),preparing=$state(false);
  const artwork=$derived(chosen.slice(0,4).map(id=>eligible.find(r=>r.app.id===id)?.app.icon??"code:lagoon"));
  let revision=$state(1),category=$state(""),accent=$state<"lagoon"|"violet"|"rose">("lagoon");
  let cover=$state<File>(),key=$state<File>(),status=$state(""),busy=$state(false);
  let output=$state.raw<Awaited<ReturnType<typeof publish>>>();
  $effect(()=>{void icon;output=undefined;});
  function download(name:string,body:Blob){
    const a=document.createElement("a");a.href=URL.createObjectURL(body);a.download=name;a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }
  async function build(){
    if(preparing || busy)return;
    busy=true;status="";output=undefined;
    try{
      const address=libraryURL(url), host=new URL(address).hostname;
      const recipe:Recipe={title:title.trim()||(host.length<=64?host:"Apps"),icon,url:address,id,revision,expires:new Date(Date.now()+90*86400000).toISOString()};
      const files=new Map<string,Blob>();
      for(const item of chosen){
        const record=eligible.find(r=>r.app.id===item);
        if(!record)throw Error("Review the selected originals again.");
        const def=sharePackage(record,"copy").app,body=JSON.stringify(def);
        files.set(item,def.page?.bundle?envelope(body,(await getBundle(def.page.bundle)).archive):new Blob([body]));
        if(!library.installed.includes(record))throw Error("App changed. Start again.");
      }
      if(category.trim()){
        const art=cover && "cover."+cover.name.split(".").pop();
        if(art&&cover)files.set(art,cover);
        recipe.categories=[{title:category.trim(),id:"collection",apps:chosen,accent,cover:art}];
      }else recipe.apps=chosen;
      if(!key && revision!==1)throw Error("Choose the original signing key to publish an update.");
      if(key&&key.size>2048)throw Error("Choose a small Ed25519 JWK file.");
      const jwk=key?JSON.parse(await key.text()):await newPublisher();
      const result=await publish(recipe,jwk,async name=>files.get(name)!);
      if(!key){
        download(id+".private.jwk",new Blob([JSON.stringify(jwk)]));
        status="Keep the .private.jwk safe and offline. Select it above to confirm you saved it, then build again.";
      }else output=result;
    }catch(e){status=String(e);}
    finally{busy=false;}
  }
</script>
<details class="publisher">
  <summary>Publish a library</summary>
  <p>Choose Public originals for your website. This exports files without uploading them. Local connections stay private.</p>
  <form oninput={()=>{output=undefined;status="";}} onsubmit={e=>{e.preventDefault();void build()}}>
    <fieldset disabled={busy}>
      {#each eligible as record}
        <label class="choice"><input type="checkbox" bind:group={chosen} value={record.app.id}/>{record.app.name} · v{record.app.version}</label>
      {:else}
        <p>Choose Public on an original app first. Publish companion apps separately.</p>
      {/each}
      <div class="identity">
        <AppIconPicker label="Library icon" fallback="library" bind:icon bind:busy={preparing}>
          <LibraryArtwork icons={artwork}/>
        </AppIconPicker>
        <label>Library title<input placeholder="Use the website domain" bind:value={title} maxlength="64"/></label>
      </div>
      <small>{icon?"Custom icons require updated AMS readers. Reset to use app icons.":"Uses up to four app icons. Select the icon to customize it."}</small>
      <label>Published URL<input required type="url" placeholder="https://example.org/featured.amslib" bind:value={url}/></label>
      <div><label>Stable library ID<input required bind:value={id} maxlength="48"/></label>
        <label>Revision<input type="number" min="1" step="1" bind:value={revision}/></label></div>
      <label>Category (optional)<input placeholder="Use app tags automatically" bind:value={category}/></label>
      {#if category.trim()}
        <label>Cover<input type="file" accept=".jpg,.png,.webp" onchange={e=>cover=e.currentTarget.files?.[0]}/></label>
        <label>Color<select bind:value={accent}><option value="lagoon">Lagoon</option><option value="violet">Violet</option><option value="rose">Rose</option></select></label>
      {/if}
      <label>Private signing key<input type="file" accept=".jwk" onchange={e=>key=e.currentTarget.files?.[0]}/></label>
      <small>Reuse the same key and increase the revision for each release. Never upload your private key.</small>
      <button class="btn primary" disabled={busy||preparing||!chosen.length}>{busy?"Building…":!key?"Create and save private key":"Build library"}</button>
    </fieldset>
  </form>
  {#if status}<p role="status">{status}</p>{/if}
  {#if output}
    <h3>{output.preview.pin.title} · revision {output.preview.pin.revision}</h3>
    <p>Upload these files together. Publish the root last. Renew within 90 days.</p>
    {#each [...output.files] as [name,file]}
      <button class="btn small" onclick={()=>download(name,file)}>↓ {name} · {bytesLabel(file.size)}</button>
    {/each}
    <label>Website link<input readonly value={releaseLinks(output.preview.pin.url).web}/></label>
    <label>Desktop link<input readonly value={releaseLinks(output.preview.pin.url).desktop}/></label>
  {/if}
</details>
<style>
  details{padding:1em 0}summary{font-weight:700;cursor:pointer;color:var(--accent-ink)}
  label,fieldset{display:grid;gap:.45em;min-width:0}fieldset{border:0;gap:.9em;padding:0}
  input,select{width:100%;min-width:0;box-sizing:border-box}div{display:grid;grid-template-columns:2fr 1fr;gap:1em}
  input:not([type="checkbox"]),select{background:var(--field);color:var(--ink);border:1px solid var(--line);
    font:inherit;border-radius:.75rem;padding:.62em .76em}
  input:focus-visible,select:focus-visible{outline:2px solid var(--link);outline-offset:2px}
  small{color:var(--ink-soft)}
  .identity{grid-template-columns:auto minmax(0,1fr);align-items:center}
  .identity label{grid-row:1;grid-column:2}
  .choice{display:flex;align-items:center}.choice input{width:auto}button{margin:.25em 0;max-width:100%;overflow-wrap:anywhere;white-space:normal;height:auto}
</style>
