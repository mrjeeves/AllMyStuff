<script lang="ts">
  import { type Snippet } from "svelte";
  import { appLink, mayShare, sharePackage, type Installation } from "../../fleet-apps";
  import SendApp from "./SendApp.svelte";
  import PagePlayer from "./PagePlayer.svelte";
  import { canEmbedWebApp } from "../../user-app-launch";
  import type { AppSurface } from "../../app-host";
  import { permissions } from "../../app-permissions.svelte";
  import { deviceLock } from "../../device-lock.svelte";

  let { record, surface, settings, link }: {
    record: Installation; surface: Extract<AppSurface,{kind:"page"}>; settings: Snippet; link?:string
  } = $props();
  let picker = $state<HTMLDialogElement>();
  let inviting = $state(false);
</script>

<PagePlayer {record} {surface} {settings} {link} embedded={canEmbedWebApp()}
  blocked={permissions.preferences.mode==="block" || deviceLock.locked}>
  {#snippet invite(number:string)}
    {#if mayShare(record)}
      <button class="btn primary" onclick={()=>{inviting=true;picker?.showModal();}}>Invite</button>
      <dialog bind:this={picker} aria-label="Invite a player" onclose={()=>inviting=false}>
        {#if inviting}
          {@const invitation = {...sharePackage(record,"copy"),link:appLink(record.app,"join",number)}}
          <h3>Join me in {record.app.name}</h3>
          <p>They’ll get the app and room {number}. Both players confirm before connecting.</p>
          <SendApp message={JSON.stringify(invitation)} {record} {invitation}
            sent={()=>picker?.close()} cancel={()=>picker?.close()} />
        {/if}
      </dialog>
    {/if}
  {/snippet}
</PagePlayer>

<style>
  dialog {background:var(--surface);color:var(--ink);margin:auto;max-width:min(27rem,90vw);border:1px solid var(--line);border-radius:1rem;padding:1.2rem;}
  dialog::backdrop {background:#07061699;backdrop-filter:blur(6px);}
  h3 {margin:0;overflow-wrap:anywhere;}
</style>
