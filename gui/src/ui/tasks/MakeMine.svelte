<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { appIcon, myAppName, newAppVisibility, type Installation, type Visibility } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import AppIconPicker from "./AppIconPicker.svelte";
  import Icon from "./Icon.svelte";

  let {library,source,close}:{
    library:AppLibrary;source:Installation;close:(saved?:Installation)=>void;
  }=$props();
  const base=untrack(()=>source.app);
  let dialog:HTMLDialogElement;
  let name=$state(myAppName(base.name)),publisher=$state(""),tags=$state(base.tags?.join(", ")??"");
  let icon=$state(base.icon),visibility=$state<Visibility>(newAppVisibility);
  let useMainWindow=$state(false);
  let working=$state(false),error=$state("");
  onMount(()=>dialog.showModal());
  async function create() {
    if (working) return;
    working=true;
    error="";
    try {
      const saved=await library.createMine(source,{name,publisher,tags,icon:icon??"",visibility,
        desktop:useMainWindow ? "main-if-open" : "window"});
      close(saved);
    } catch (e) {
      error=e instanceof Error ? e.message : String(e);
    } finally {working=false;}
  }
</script>

<dialog bind:this={dialog} aria-labelledby="make-mine-title" oncancel={e=>{if (working) e.preventDefault();}}
  onclose={()=>close()}>
  <form onsubmit={e=>{e.preventDefault();void create();}}>
    <header>
      <h2 id="make-mine-title">Make my own</h2>
      <button type="button" class="btn small" aria-label="Close" disabled={working} onclick={()=>dialog.close()}>
        <Icon name="close" size={17}/>
      </button>
    </header>
    <p>Keep both apps. Yours starts at v1.0.0 with separate saves, connections and updates.</p>
    <fieldset disabled={working}>
      <div class="identity">
        <AppIconPicker bind:icon fallback={appIcon({...base,icon:undefined})}/>
        <label>App name<input required maxlength="48" bind:value={name}/></label>
      </div>
      <label>Created by<input maxlength="80" placeholder="Optional public name" bind:value={publisher}/></label>
      <label>Tags<input maxlength="406" placeholder="Games, Flying" bind:value={tags}/></label>
      <div class="modes" role="group" aria-label="App Library visibility">
        {#each ["private","requestable","public"] as mode}
          <label class:chosen={visibility===mode}>
            <input type="radio" name="visibility" value={mode} bind:group={visibility}/>
            {mode==="private"?"Private":mode==="requestable"?"Requestable":"Public"}
          </label>
        {/each}
      </div>
      <small>{visibility==="private"?"Share by card only.":visibility==="public"?
        "Connected fleets can download and share your app.":"Connected fleets can ask you for a copy."}</small>
      <label class="placement">
        <input type="checkbox" bind:checked={useMainWindow}/>Use the main window when open on desktop
      </label>
    </fieldset>
    <div class="credit">
      <Icon name="copy" size={17}/>
      <span>Based on <strong>{base.name}</strong> v{source.customizedFrom??base.version}{base.publisher?" by "+base.publisher:""}
        <small>This credit travels with your app.</small>
      </span>
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
    <button class="btn primary" disabled={working || !name.trim()}>{working?"Creating…":"Create my app"}</button>
  </form>
</dialog>

<style>
  dialog {--link:#76baff;--fill:color-mix(in srgb,var(--ink) 8%,var(--surface));
    margin:auto;width:min(26rem,94vw);max-height:92dvh;padding:1.2rem;box-sizing:border-box;
    color:var(--ink);background:var(--surface);border:1px solid var(--line-strong);border-radius:1.35rem}
  dialog::backdrop {background:#060514ac;backdrop-filter:blur(7px)}
  header,.credit {display:flex;align-items:center;gap:.7rem}
  header {justify-content:space-between}
  h2,p {margin:0}
  h2 {font-size:1.4rem;letter-spacing:-.035em}
  p,small {color:var(--ink-soft);line-height:1.38}
  p {font-size:.93rem}
  small {display:block;font-size:.83rem}
  form,fieldset,label,.identity {min-width:0;display:grid;gap:.8rem}
  fieldset {padding:0;margin:0;border:0}
  .identity {grid-template-columns:auto minmax(0,1fr);align-items:center;gap:1rem}
  .identity label {grid-column:2;grid-row:1}
  label {gap:.32rem;font-weight:660;font-size:.88rem}
  .placement {display:flex;align-items:center;gap:.55rem;cursor:pointer}
  .placement input {margin:0;accent-color:var(--link)}
  input:not([type]) {background:var(--fill);border:1px solid var(--line);border-radius:.65rem;
    min-width:0;font-size:max(1rem,16px);font-weight:400;color:inherit;padding:.67rem}
  .modes {display:flex;align-items:stretch;padding:.22rem;background:var(--fill);border-radius:.9rem}
  .modes label {position:relative;flex:1 1 auto;display:grid;place-items:center;cursor:pointer;
    min-height:2.45rem;padding:0 .18rem;font-size:.82rem;border-radius:.7rem}
  .modes input {position:absolute;opacity:0;inset:0;cursor:pointer}
  .modes label:has(:focus-visible) {outline:2px solid var(--ink);outline-offset:1px}
  .chosen {color:#0a1731;background:var(--link)}
  .credit {overflow-wrap:anywhere;padding:.78rem;background:color-mix(in srgb,var(--link) 9%,transparent);
    border-radius:.85rem;font-size:.9rem}
  .credit span {flex:1;min-width:0}
  .primary {min-height:2.8rem}
  [role=alert] {color:#ff9cae}
</style>
