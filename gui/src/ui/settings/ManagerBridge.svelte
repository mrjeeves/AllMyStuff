<script lang="ts">
  import type { Link } from "../../claim-destinations";
  import Icon from "../tasks/Icon.svelte";
  let {link, busy, change, targets=[], move}: {
    targets?: {id:string;label:string;role:string|null|undefined;online:boolean}[];
    move?:(to:string)=>void;
    link:Link; busy:boolean;
    change:(edit:Record<string,unknown>)=>void;
  }=$props();
  let confirm=$state(false);
  let choosing=$state(false);
  let destination=$state("");
  let number=$state("");
  const mode=$derived(link.bridge ?? "on");
  function apply(state:"on"|"off"|"deleted") {
    change({op:"bridge",id:link.id,state,number:number||null});
    number="";
    confirm=false;
  }
</script>

<div class="bridge">
  <div class="tools">
    <span class="grow"><strong>Private bridge</strong>
      <small>{mode==="on"?"Pausing keeps access on other routes.":mode==="off"?"Paused · Connect Number fallback":"Removed from this device"}</small>
    </span>
    {#if mode!=="deleted"}
      <button class="toggle" role="switch" aria-label={"Manager bridge for "+link.contact.name} aria-checked={mode==="on"}
        disabled={busy} onclick={()=>apply(mode==="on"?"off":"on")}>{mode==="on"?"On":"Off"} <i></i></button>
      {#if mode==="on" && move}
        <button class="move" disabled={busy} onclick={()=>{choosing=!choosing;confirm=false;destination="";}} aria-expanded={choosing}><Icon name="transfer" size={15}/>Move bridge</button>
      {/if}
      <button disabled={busy} onclick={()=>{confirm=!confirm;choosing=false;}} aria-expanded={confirm}>Delete mesh</button>
    {/if}
  </div>
  {#if mode==="deleted"}
    <div class="tools">
      <input class="grow" type="text" inputmode="numeric" placeholder="Their Connect Number" aria-label="Linked device Connect Number" bind:value={number} maxlength={15}/>
      <button disabled={busy || number.replace(/\D/g,"").length!==9} onclick={()=>apply("on")}>Restore bridge</button>
    </div>
  {:else if choosing && move && mode==="on"}
    <div class="choose">
      <strong>Move this bridge to</strong>
      {#each targets as target (target.id)}
        <button class="option" disabled={busy || !target.online} aria-pressed={destination===target.id}
          onclick={()=>destination=target.id}>
          <Icon name="remote" size={16}/>
          <span class="grow">{target.label}</span>
          <span>{target.role==="manager"?"Manager":"Owner"}{target.online?"":" · Offline"}</span>
        </button>
      {:else}
        <p>No other eligible hosts. Choose another owner or enable managers on the grant.</p>
      {/each}
      <small>Keep both hosts and the other fleet online. Permissions stay the same. Reconnect open sessions afterward.</small>
      {#if targets.some(t=>t.role==="manager")}
        <small>Manager hosts need “Include their managers” enabled on the granting fleet.</small>
      {/if}
      <div class="tools end">
        <button disabled={busy} onclick={()=>choosing=false}>Cancel</button>
        <button class="move" disabled={busy || !targets.some(t=>t.online && t.id===destination)}
          onclick={()=>move?.(destination)}>Confirm move</button>
      </div>
    </div>
  {:else if confirm}
    <div role="alert">Delete this bridge from this device? Without another shared mesh, you’ll need the linked device’s Connect Number to reach the managed fleet again. This keeps the manager grant.</div>
    <div class="tools"><button disabled={busy} onclick={()=>confirm=false}>Cancel</button>
      <button class="danger" disabled={busy} onclick={()=>apply("deleted")}>Delete bridge</button></div>
  {/if}
</div>
<style>
  .bridge{display:grid;gap:9px;margin:4px 0;min-width:0}
  .tools{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
  .grow{min-width:0;flex:1 1 145px}
  strong,small{display:block}
  small{color:var(--ink-dim,#c6bed6);font-size:.92em;line-height:1.45}
  button,input{font:inherit;border:1px solid var(--line-strong);border-radius:9px;padding:6px 10px;background:var(--surface-2);color:inherit}
  button{cursor:pointer;font-weight:600;display:inline-flex;align-items:center;gap:6px}
  .choose{display:grid;gap:8px;background:var(--surface);border-radius:12px;padding:12px}
  .move,.option[aria-pressed=true]{border-color:#984077;color:var(--accent-ink);background:var(--accent-soft)}
  .option{text-align:left;flex-wrap:wrap;gap:9px;min-width:0;overflow-wrap:anywhere}
  .option span:last-child{font-weight:500;color:var(--ink-soft);font-size:.94em}
  .end{justify-content:flex-end}
  button:hover{border-color:var(--accent)}
  button:disabled{opacity:.6}
  .toggle{display:flex;align-items:center;gap:7px;background:none;border-color:transparent}
  i{display:flex;align-items:center;width:30px;height:17px;padding:2px;border-radius:10px;background:#464755}
  i::after{content:"";height:13px;width:13px;border-radius:50%;background:currentColor}
  [aria-checked=true]{color:#51e6ad}
  [aria-checked=true] i{justify-content:flex-end;background:#22534c}
  [role=alert],.danger{color:#ffb599;line-height:1.4}
</style>
