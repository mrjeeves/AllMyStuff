<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { appLink, readLink, mayShare, sharePackage, type Installation } from "../../fleet-apps";
  import SendApp from "./SendApp.svelte";
  import { canEmbedWebApp } from "../../user-app-launch";
  import type { AppSurface } from "../../app-host";
  import type { connectRoom, RoomState } from "../../app-room";
  import { pageDocument, pageStorage, roomAction, registerRoom, type RoomRequest } from "../../page-app";
  import { app } from "../../store.svelte";
  import { deviceLock } from "../../device-lock.svelte";

  let { record, surface, settings, link }: {
    record: Installation; surface: Extract<AppSurface,{kind:"page"}>; settings: Snippet; link?:string
  } = $props();
  import {openBundle} from "../../bundle-cache";
  import {bytesLabel} from "../../app-bundle";
  import loader from "../../bundle-loader.js?raw";
  let received = $state(0), retry = $state(0);
  const contents = $derived.by(() => {
    void retry;
    return page.bundle && canEmbedWebApp() ? openBundle(page.bundle, n => received=n) : undefined;
  });
  const page = $derived(record.app.page!);
  const storage = $derived(pageStorage(app.fleetNetworkId, app.localId, record));
  const destination = $derived(link && readLink(link,record.app)?.path.split("/")[1]);
  let code = $state(""), error = $state(""), copied = $state(false);
  let room = $state.raw<RoomState>();
  let picker = $state<HTMLDialogElement>();
  let inviting = $state(false);
  let session: ReturnType<typeof connectRoom> | undefined;
  let port:MessagePort | undefined;
  let loaded = false;
  const blocked = $derived(deviceLock.locked);
  const active = $derived(room && !room.ended);
  function post(event:string,value:unknown) { port?.postMessage({event,value}); }
  function sync() {
    post("state",{connected:room?.connected ?? 0, members:room?.ended ? 0 : room?.members ?? 0});
  }
  function attach(frame: HTMLIFrameElement, files?: Awaited<ReturnType<typeof openBundle>>) {
    // Bind only to the original srcdoc, never to a later navigation.
    if (loaded) { port?.close(); session?.leave(); error="Reopen this app to restart its page."; return; }
    loaded = true;
    const channel = new MessageChannel();
    const owner = storage;
    port = channel.port1;
    port.onmessage = ({data}) => {
      if (owner !== storage || deviceLock.locked) return;
      if (typeof data?.save === "string") {
        try { owner.write(data.save); }
        catch { error = "Couldn’t save progress on this device. Check available storage."; }
        return;
      }
      if (typeof data !== "string" || data.length>4096 || blocked || !active) return;
      try {
        if (!session?.broadcast(JSON.parse(data))) post("error","No connected peer or room is busy.");
      } catch { post("error","Could not send that message."); }
    };
    frame.contentWindow?.postMessage("ams.page/v1","*",[channel.port2]);
    if(files) frame.contentWindow?.postMessage({kind:"ams.assets/v1",...files},"*");
    sync();
  }
  function control(req: RoomRequest, preview = false) {
    const action = roomAction(req,room);
    if (blocked && action!=="status" && action!=="leave") throw Error("Room connections are blocked on this device.");
    if (!preview) {
      if (action==="host" || action==="match" || action==="join") {
        copied=false;
        session = surface.start(action, req.code ?? "", state=>{room=state; sync();},
          (from,data)=>post("message",{from,data}));
      } else if (action==="leave") session?.leave();
      else if (action==="accept" || action==="decline") session?.answer(action==="accept");
      else if (action==="send" && !session?.broadcast(req.data)) throw Error("Room busy. Try again.");
    }
    return {action, status:room?.status ?? "Offline", connected:room?.connected ?? 0,
      request:room?.review, code:active ? room?.code : undefined,
      link:active && room?.code ? appLink(record.app,"join",room.code) : undefined};
  }
  function run(req:RoomRequest) {
    error="";
    try { control(req); } catch(e) { error=String(e); }
  }
  $effect(()=>{ if (blocked) session?.leave(); });
  $effect(()=>{ code=destination || ""; });
  $effect(()=>{
    return page.multiplayer && canEmbedWebApp() ? registerRoom(record,control) : undefined;
  });
  onMount(()=>{
    return ()=>{port?.close(); session?.leave();};
  });
</script>

<section class="page-app">
  <header>
    <strong>{record.app.name}</strong>
    {#if page.multiplayer && canEmbedWebApp()}
      {#if active}
        {#if room?.code}
          {@const number = room.code}
          {#if mayShare(record) && room.members < (page.players ?? 8)}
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
          <button class="btn" onclick={async()=>{
            try { await navigator.clipboard.writeText(appLink(record.app,"join",number)); copied=true; }
            catch { error="Share the number with your guest."; }
          }}>{copied ? "Copied" : "Copy link"} · {number}</button>
        {/if}
        <button class="btn" onclick={()=>run({action:"leave"})}>Leave</button>
      {:else if blocked}
        <span>Room connections are off</span>
      {:else}
        <button class="btn" onclick={()=>run({action:"host"})}>Host</button>
        <button class="btn" onclick={()=>run({action:"match"})}>Find a match</button>
        <form onsubmit={e=>{e.preventDefault();run({action:"join",code});}}>
          <input aria-label="Room number" placeholder="Room number" maxlength="9" inputmode="numeric" bind:value={code} />
          <button class="btn" disabled={!/^\d{9}$/.test(code)} type="submit">Join</button>
        </form>
      {/if}
    {/if}
    {@render settings()}
  </header>
  {#if room || error || record.app.signal}
    <div class="status" role="status">
      {error || (room?.connected ? room.connected+" connected" : room?.status) || ""} {record.app.signal ?? ""}
      {#if active && room?.review}
        {@const request=room.review}
        <button class="btn" onclick={()=>run({action:"accept",request})}>Accept</button>
        <button class="btn" onclick={()=>run({action:"decline",request})}>Decline</button>
      {/if}
    </div>
  {/if}
  {#if canEmbedWebApp()}
    {#await contents}
      <p>Opening package… {received ? bytesLabel(received) : ""}</p>
    {:then files}
    <iframe title={record.app.name} sandbox="allow-scripts" referrerpolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
      srcdoc={pageDocument(page.html, storage.read(),files ? loader : "")} onload={e=>attach(e.currentTarget as HTMLIFrameElement, files)}></iframe>
    {:catch reason}
      <p role="alert">{String(reason)}</p>
      <button class="btn" onclick={()=>{received=0;retry++;}}>Retry download</button>
    {/await}
  {:else}
    <p>Open this app in the AMS web app on this device.</p>
  {/if}
</section>
<style>
  .page-app {height:100%;min-height:0;display:flex;flex-direction:column;flex:1;overflow:auto;}
  header, form, .status {display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;}
  header,.status {padding:.65rem .85rem;}
  header {border-bottom:1px solid var(--line);}
  strong {margin-right:auto;overflow-wrap:anywhere;}
  input {width:8.6em;border:1px solid var(--line);border-radius:.7em;background:#10101c;color:inherit;padding:.55em;}
  .status {font-size:.85rem;color:var(--ink-soft);overflow-wrap:anywhere;}
  iframe {flex:1;width:100%;min-height:20rem;border:0;background:white;}
  dialog {background:var(--surface);color:var(--ink);margin:auto;max-width:min(27rem,90vw);border:1px solid var(--line);border-radius:1rem;padding:1.2rem;}
  dialog::backdrop {background:#07061699;backdrop-filter:blur(6px);}
  h3 {margin:0;overflow-wrap:anywhere;}
</style>
