<script lang="ts">
  import {onMount} from "svelte";
  import {app} from "../../store.svelte";
  import {fleetManagement} from "../../tauri";
  import {fleetLabel,type Link} from "../../claim-destinations";
  import ManagerBridge from "./ManagerBridge.svelte";

  let busy=$state(false);
  let links=$state<{grants:Link[];destinations:Link[]}>({grants:[],destinations:[]});
  let error=$state("");
  async function refresh(edit?:Record<string,unknown>) {
    if(busy)return;
    busy=true;
    error="";
    try {
      if(edit)await fleetManagement({kind:"settings",gateway:app.localId,edit});
      links=await fleetManagement<typeof links>({kind:"bridges"});
      if(edit)void app.refreshNetworks();
    } catch(e) {error=String(e);}
    finally {busy=false;}
  }
  onMount(()=>{void refresh();});
</script>
{#if links.grants.length || links.destinations.length || error}
  <section aria-label="Fleet manager bridges">
    <h2>Fleet manager bridges</h2>
    <p>Off pauses only this mesh. A shared mesh or Connect Number still works. To end access, remove the grant in <button onclick={()=>app.openSettings("fleet")}>Fleet settings</button>.</p>
    {#each [...links.grants,...links.destinations] as link (link.id)}
      <article>
        <strong>{fleetLabel(link.contact.name)}</strong>
        <span> · {links.grants.includes(link)?"Manages us":"We manage"} · {link.contact.fleet.slice(0,8)}</span>
        {#if link.moving}
          <p>Move pending. An owner can finish the move in <button onclick={()=>app.openSettings("fleet")}>Fleet settings</button>.</p>
        {:else}
          <ManagerBridge {link} {busy} change={refresh}/>
        {/if}
      </article>
    {/each}
    {#if error}<p role="alert">{error}</p>{/if}
  </section>
{/if}
<style>
  section{background:var(--surface);border-radius:16px;padding:16px;border:1px solid var(--line);min-width:0}
  h2{font-size:1.12em;margin:0}
  p,span{color:#c4bfd4;line-height:1.5}
  button{background:none;border:none;font:inherit;color:var(--accent-ink);cursor:pointer;padding:0;text-decoration:underline}
  article{border-top:1px solid var(--line);padding:12px 0 4px}
  [role=alert]{color:#ffb599}
</style>
