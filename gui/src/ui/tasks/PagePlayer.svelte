<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { appLink, phoneLink, readLink, type Installation } from "../../fleet-apps";
  import type { AppSurface } from "../../app-host";
  import type { connectRoom, RoomState } from "../../app-room";
  import { pageDocument, roomAction, registerRoom, type RoomRequest } from "../../page-app";

  let { record, surface, settings, link, invite, blocked = false, embedded = true, standalone = false }: {
    record: Installation;
    surface: Extract<AppSurface, {kind:"page"}>;
    settings: Snippet;
    link?: string;
    invite?: Snippet<[string]>;
    blocked?: boolean;
    embedded?: boolean;
    standalone?: boolean;
  } = $props();
  const page = $derived(record.app.page!);
  const destination = $derived(link && readLink(link,record.app)?.path.split("/")[1]);
  let code = $state(""), error = $state(""), copied = $state(false);
  let room = $state.raw<RoomState>();
  let session: ReturnType<typeof connectRoom> | undefined;
  let port:MessagePort | undefined;
  let loaded = false;
  const active = $derived(room && !room.ended);
  function post(event:string,value:unknown) { port?.postMessage({event,value}); }
  function sync() {
    post("state",{connected:room?.connected ?? 0, members:room?.ended ? 0 : room?.members ?? 0});
  }
  function attach(frame: HTMLIFrameElement) {
    // Bind only to the original srcdoc, never to a later navigation.
    if (loaded) { port?.close(); session?.leave(); error="Reopen this app to restart its page."; return; }
    loaded = true;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = ({data}) => {
      if (typeof data !== "string" || data.length>4096 || blocked || !active) return;
      try {
        if (!session?.broadcast(JSON.parse(data))) post("error","No connected peer or room is busy.");
      } catch { post("error","Could not send that message."); }
    };
    frame.contentWindow?.postMessage("ams.page/v1","*",[channel.port2]);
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
      link:active && room?.code ? appLink(record.app,"join",room.code) : undefined,
      phoneLink:phoneLink(record.app, active ? room?.code : undefined)};
  }
  function run(req:RoomRequest) {
    error="";
    try { control(req); } catch(e) { error=String(e); }
  }
  $effect(()=>{ if (blocked) session?.leave(); });
  $effect(()=>{ code=destination || ""; });
  $effect(()=>{
    return !standalone && page.multiplayer && embedded ? registerRoom(record,control) : undefined;
  });
  onMount(()=>{
    const leave = () => session?.leave();
    if (standalone) window.addEventListener("pagehide",leave);
    return ()=>{window.removeEventListener("pagehide",leave); port?.close(); leave();};
  });
</script>

<section class="page-app">
  <header class:phone={standalone}>
    {#if standalone}<img src="./icon.png" alt="" width="34" height="34" />{/if}
    <strong>{record.app.name}</strong>
    {#if standalone}{@render settings()}{/if}
    {#if standalone && page.multiplayer}<div class="break"></div>{/if}
    {#if page.multiplayer && embedded}
      {#if active}
        {#if room?.code}
          {@const number = room.code}
          {#if invite && room.members < (page.players ?? 8)}
            {@render invite(number)}
          {/if}
          <button class="btn" onclick={async()=>{
            try { await navigator.clipboard.writeText(standalone ? new URL("./#join/"+number, location.href).href : appLink(record.app,"join",number)); copied=true; }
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
    {#if !standalone}{@render settings()}{/if}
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
  {#if embedded}
    <iframe title={record.app.name} sandbox="allow-scripts" referrerpolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
      srcdoc={pageDocument(page.html)} onload={e=>attach(e.currentTarget as HTMLIFrameElement)}></iframe>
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
  .phone {gap:.4rem;justify-content:center;}
  .phone img {border-radius:.5rem;}
  .phone input {font-size:16px;padding:.54em;width:8.4em;background:#113640;}
  .phone form {flex:1;min-width:11em;gap:.32rem;}
  .phone form input {min-width:0;flex:1;}
  .phone .break {height:0;flex-basis:100%;}
  @media(max-width:380px) { .phone form {flex-basis:100%;} }
</style>
