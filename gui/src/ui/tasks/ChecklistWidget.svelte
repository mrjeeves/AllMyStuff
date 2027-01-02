<script lang="ts">
  import { app } from "../../store.svelte";
  import { deviceLock } from "../../device-lock.svelte";
  import { appSurface } from "../../app-host";
  import { appIcon, type Installation } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import AppIcon from "./AppIcon.svelte";

  let { record,library,open,large }:{
    record:Installation;library:AppLibrary;open:()=>void;large:boolean;
  }=$props();
  const surface=$derived(appSurface(library,record,()=>[]));
  const entries=$derived(surface.kind==="checklist"?surface.rows:[]);
  const all=$derived(library.lists.get(record.app.id)??[]);
  const done=$derived(all.filter(row=>row.done).length);
  let height=$state(0), page=$state(0), busy=$state(false);
  const count=$derived(Math.max(1,Math.min(5,Math.floor((height-63)/35))));
  const last=$derived(Math.max(0,Math.ceil(entries.length/count)-1));
  const current=$derived(Math.min(last,page));
  async function toggle(id:string, text:string, checked:boolean){
    if(busy || deviceLock.locked || surface.kind!=="checklist")return;
    const entry=surface.rows.find(row=>row.id===id);
    if(!entry || entry.text!==text || entry.done!==checked)return;
    busy=true;
    try{await surface.edit(id,{text,done:!checked});}
    catch(e){app.toast("warn",String(e));}
    finally{busy=false;}
  }
</script>
<div class="checklist" bind:clientHeight={height}>
  <button class="head" onclick={open}>
    <AppIcon id={appIcon(record.app)} size={24}/>
    <span><strong>{record.app.name}</strong>
      <small>{!all.length?"Add an item":done===all.length?"All done":done+" of "+all.length+" done"}</small>
    </span>
  </button>
  <progress aria-label="Completed items" max={all.length||1} value={done}></progress>
  {#if large && !deviceLock.locked && entries.length}
    <div class="rows">
      {#each entries.slice(current*count,(current+1)*count) as row (row.id)}
        <button class="entry" role="checkbox" aria-checked={row.done} disabled={busy}
          onclick={()=>toggle(row.id,row.text,row.done)} title={row.text}>
          <span class="box" aria-hidden="true">{row.done?"✓":""}</span>
          <span>{row.text}</span>
        </button>
      {/each}
    </div>
    {#if last}
      <button class="more" onclick={()=>page=current===last?0:current+1}>More · {current+1}/{last+1} ›</button>
    {/if}
  {:else if large}
    <button class="empty" onclick={open}>{all.length?"View list":"+ Add an item"}</button>
  {/if}
</div>
<style>
  .checklist { display:flex; flex:1; min-height:0; flex-direction:column; justify-content:center; padding:clamp(6px,4cqw,13px);
    gap:clamp(3px,2cqh,8px); background:linear-gradient(145deg,#46e1a518,transparent); }
  button { font:inherit; text-align:left; color:inherit; border:0; border-radius:8px; background:none;
    display:flex; align-items:center; gap:.5em; min-width:0; padding:0; cursor:pointer; }
  button:hover { background:#ffffff12; }
  span,strong { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .head { margin-right:2rem; font-size:.9em; flex:none; }
  small { color:var(--ink-soft); }
  progress { appearance:none; width:100%; border:0; background:var(--line); border-radius:1em; height:5px; flex:none; overflow:hidden; }
  progress::-webkit-progress-bar { background:var(--line); }
  progress::-webkit-progress-value { background:#60e8bb; }
  progress::-moz-progress-bar { background:#60e8bb; }
  .rows { flex:1; min-height:0; display:flex; flex-direction:column; }
  .entry { flex:1; min-height:0; max-height:48px; font-size:.87em; }
  .entry[aria-checked=true] { color:var(--ink-soft); }
  .entry[aria-checked=true] span:last-child { text-decoration:line-through; }
  .box { flex:none; display:grid; place-items:center; border-radius:50%; border:1px solid var(--ink-soft); width:1.27em; height:1.27em; }
  [aria-checked=true] .box { color:#052c23; background:#60e8bb; border-color:#60e8bb; }
  .more,.empty { justify-content:center; font-size:.8em; color:#60e8bb; min-height:26px; font-weight:700; }
  @container widget (max-height:145px) {
    .checklist { display:grid; grid-template-columns:1fr 1fr; align-items:center; padding-right:2.4em; }
    .head { margin:0; }
    progress { grid-area:2/1; }
    .rows { height:100%; }
  }
  @container widget (max-width:290px) and (max-height:145px) {
    .checklist { display:flex; padding-right:2.4em; align-items:stretch; }
    .rows,.more,.empty { display:none; }
  }
</style>
