<script lang="ts">
  import { onMount } from "svelte";
  import { appLink, type Installation } from "../../fleet-apps";
  import { connectRoom } from "../../app-room";
  import type { AppSurface } from "../../app-host";
  import PagePlayer from "./PagePlayer.svelte";

  let { record, install }: { record: Installation; install?: Event } = $props();
  const display = matchMedia("(display-mode: standalone)");
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  let installed = $state(display.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone);
  let prompt = $state.raw<Event>();
  let help: HTMLDialogElement;
  let copied = $state(false);
  let error = $state("");
  let link = $state("");
  const surface: Extract<AppSurface, {kind:"page"}> = {
    kind:"page",
    start: (action,code,changed,received) => connectRoom(record,action,code,changed,received),
  };
  function followRoom() {
    const number = /^#join\/(\d{9})$/.exec(location.hash)?.[1];
    link = number ? appLink(record.app,"join",number) : "";
    // Keep the installed start page independent of an expiring invitation.
    if (location.hash) history.replaceState(null,"",location.pathname);
  }
  onMount(()=>{
    followRoom();
    prompt = install;
    const ready = (event:Event) => {event.preventDefault();prompt=event;};
    const done = () => {installed=true;prompt=undefined;};
    window.addEventListener("hashchange",followRoom);
    window.addEventListener("beforeinstallprompt",ready);
    window.addEventListener("appinstalled",done);
    return ()=>{
      window.removeEventListener("hashchange",followRoom);
      window.removeEventListener("beforeinstallprompt",ready);
      window.removeEventListener("appinstalled",done);
    };
  });
  async function add() {
    const event = prompt as (Event & {prompt?:()=>Promise<void>}) | undefined;
    prompt = undefined;
    if (event?.prompt) {
      try {await event.prompt(); return;} catch { /* fall back to the browser menu */ }
    }
    help.showModal();
  }
  async function share(number?:string) {
    const url = new URL(number ? "./#join/"+number : "./",location.href).href;
    error="";
    try {
      if (navigator.share) await navigator.share({title:record.app.name,url});
      else {await navigator.clipboard.writeText(url);copied=true;}
    } catch(e) {
      if (!(e instanceof DOMException && e.name==="AbortError"))
        error="Use your browser’s Share button or give your friend the room number.";
    }
  }
</script>

<PagePlayer {record} {surface} {link} standalone>
  {#snippet settings()}
    {#if !installed}<button class="btn primary" onclick={add}>Add to Home Screen</button>{/if}
    <button class="btn" onclick={()=>share()}>{copied ? "Copied" : "Share"}</button>
  {/snippet}
  {#snippet invite(number:string)}
    {#if typeof navigator.share === "function"}<button class="btn primary" onclick={()=>share(number)}>Invite</button>{/if}
  {/snippet}
</PagePlayer>
{#if error}<p role="alert">{error}</p>{/if}
<dialog bind:this={help} aria-labelledby="install-title">
  <img alt="" width="66" height="66" src="./icon.png">
  <h2 id="install-title">Add {record.app.name} to your Home Screen</h2>
  {#if apple}
    <ol>
      <li>Open this page in Safari and tap <strong>Share</strong>.</li>
      <li>Choose <strong>Add to Home Screen</strong>.</li>
      <li>Keep <strong>Open as Web App</strong> on and tap <strong>Add</strong>.</li>
    </ol>
  {:else}
    <p>Open this page in your browser. Choose <strong>Install app</strong> or <strong>Add to Home screen</strong> from the browser menu.</p>
  {/if}
  <p>Open the new {record.app.name} icon to play. No account or device setup needed.</p>
  <button class="btn primary" onclick={()=>help.close()}>Got it</button>
</dialog>
