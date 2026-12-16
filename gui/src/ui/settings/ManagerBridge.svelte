<script lang="ts">
  import type { Link } from "../../claim-destinations";
  let {link, busy, change}: {
    link:Link; busy:boolean;
    change:(edit:Record<string,unknown>)=>void;
  }=$props();
  let confirm=$state(false);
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
    <span class="grow"><strong>Manager bridge</strong>
      <small>{mode==="on"?"Private mesh for these two fleets":mode==="off"?"Paused · Connect Number fallback":"Removed from this device"}</small>
    </span>
    {#if mode!=="deleted"}
      <button class="toggle" role="switch" aria-label={"Manager bridge for "+link.contact.name} aria-checked={mode==="on"}
        disabled={busy} onclick={()=>apply(mode==="on"?"off":"on")}>{mode==="on"?"On":"Off"} <i></i></button>
      <button disabled={busy} onclick={()=>confirm=!confirm} aria-expanded={confirm}>Delete mesh</button>
    {/if}
  </div>
  {#if mode==="deleted"}
    <div class="tools">
      <input class="grow" type="text" inputmode="numeric" placeholder="Their Connect Number" aria-label="Linked device Connect Number" bind:value={number} maxlength={15}/>
      <button disabled={busy || number.replace(/\D/g,"").length!==9} onclick={()=>apply("on")}>Restore bridge</button>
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
  button{cursor:pointer;font-weight:600}
  button:hover{border-color:var(--accent)}
  button:disabled{opacity:.6}
  .toggle{display:flex;align-items:center;gap:7px;background:none;border-color:transparent}
  i{display:flex;align-items:center;width:30px;height:17px;padding:2px;border-radius:10px;background:#464755}
  i::after{content:"";height:13px;width:13px;border-radius:50%;background:currentColor}
  [aria-checked=true]{color:#51e6ad}
  [aria-checked=true] i{justify-content:flex-end;background:#22534c}
  [role=alert],.danger{color:#ffb599;line-height:1.4}
</style>
