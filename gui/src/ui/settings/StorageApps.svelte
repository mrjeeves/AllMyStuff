<script lang="ts">
  import type { AppLibrary } from "../../app-library.svelte";
  import { appIcon, type Installation } from "../../fleet-apps";
  import { humanBytes } from "../../types";
  import AppIcon from "../tasks/AppIcon.svelte";
  import AppData from "./AppData.svelte";
  let {library,apps,replicas}: {library:AppLibrary;apps:Installation[];replicas?:number}=$props();
  let selected=$state(""),filter=$state("");
  const shown=$derived(apps.filter(r=>r.app.name.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a,b)=>a.app.name.localeCompare(b.app.name)));
</script>
<p>Choose an app to review its files, check backups, set a limit or keep a copy offline.</p>
{#if replicas!=null}
  <p><b>{humanBytes(replicas)}</b> of verified Fleetfiles copies here, including app packages and synced data. Hosting a copy doesn’t install the app.</p>
{/if}
{#if apps.length}
  <input type="search" placeholder="Find an app" aria-label="Find an app" bind:value={filter}/>
{/if}
<div class="list">
  {#each shown as record (record.app.id)}
    {@const id=record.app.id}
    <button class="app" aria-expanded={selected===id} onclick={()=>selected=selected===id?"":id}>
      <AppIcon id={appIcon(record.app)} size={34}/><b>{record.app.name}</b><span>{selected===id?"−":"+"}</span>
    </button>
    {#if selected===id}
      <AppData {library} {record}/>
    {/if}
  {:else}
    <p>{apps.length?"No matching apps.":"No installed apps with file storage."}</p>
  {/each}
</div>
<style>
  p {color:var(--ink-soft);font-size:.92em;margin:0;line-height:1.45}
  input {background:var(--surface);border-radius:.7em;padding:.8em;color:var(--ink);border:1px solid var(--line);width:100%}
  .list {background:var(--surface);border:1px solid var(--line);border-radius:1em;padding:.5em 1em;min-width:0}
  .app {display:flex;gap:.7rem;align-items:center;padding:.8rem 0;border:none;background:none;color:var(--ink);width:100%;cursor:pointer;text-align:left}
  .app:not(:first-child){border-top:1px solid var(--line)}
  b{flex:1;overflow-wrap:anywhere}
  span{font-size:1.4em;color:var(--link)}
</style>
