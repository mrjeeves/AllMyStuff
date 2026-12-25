<script lang="ts">
  import { onMount, untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import { appIcon, appLink, invitedGameRoom, mayShare, sharePackage, type Installation } from "../../fleet-apps";
  import SendApp from "./SendApp.svelte";
  import { canEmbedWebApp } from "../../user-app-launch";
  import type { AppSurface } from "../../app-host";
  import InviteCode from "./InviteCode.svelte";
  import RoomOptions from "./RoomOptions.svelte";
  import type { connectRoom, RoomState, RoomRoute } from "../../app-room";
  import { pageDocument, roomAction, registerRoom, type RoomRequest } from "../../page-app";
  import type { SaveChoice } from "../../page-saves";
  import AppIcon from "./AppIcon.svelte";
  import { app } from "../../store.svelte";
  import { deviceLock } from "../../device-lock.svelte";
  import { inbox } from "../../chat.svelte";
  import { TurnSession, playTurns, opponents } from "../../turn-session.svelte";
  import { validTurnId } from "../../game-turns";

  import type { AppLibrary } from "../../app-library.svelte";
  import { watchWidget } from "../../widget-snapshot";
  import snapshot from "../../page-snapshot.js?raw";
  let { library, record, surface, back, link }: {
    library: AppLibrary;
    record: Installation; surface: Extract<AppSurface,{kind:"page"}>; back?: () => void; link?:string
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
  // TasksWorkspace keys AppSession by device, fleet, installation and app.
  // Pin the local checkpoint to this frame until the user closes it.
  const storage = untrack(() => library.progress(record, app.fleetNetworkId, app.localId));
  let checkpoint = "";
  let initial = $state("[]");
  let choices = $state.raw<SaveChoice[]>();
  let saving = $state(false);
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let pending = Promise.resolve();
  function flush() {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    pending = pending.then(() => storage.flush()).catch(() => {
      error = "Saved on this device. Reopen the app to retry fleet sync.";
    });
  }
  async function resume(use?: string) {
    if (saving || deviceLock.locked) return;
    saving = true;
    error = "";
    try {
      await storage.configure(!!use,use);
      initial = checkpoint = storage.read();
      choices = [];
    } catch (e) {
      error = String(e);
      choices = storage.status().choices;
    } finally { saving = false; }
  }
  const destination = $derived(invitedGameRoom(record.app,link));
  let code = $state(""), error = $state(""), copied = $state(false);
  let room = $state.raw<RoomState>();
  let controls = $state<HTMLDivElement>();
  const active = $derived(room && !room.ended);
  const review = $derived(active && room?.review);
  const connected = $derived(room?.connected ?? 0);
  let picker = $state<HTMLDialogElement>();
  let inviting = $state(false);
  let thread = $state("");
  let prepareInvite = $state(false);
  let session: ReturnType<typeof connectRoom> | undefined;
  let port:MessagePort | undefined;
  let loaded = false;
  const blocked = $derived(deviceLock.locked);
  function post(event:string,value:unknown) { port?.postMessage({event,value}); }
  let supportsTurns = $state(false);
  let live = $state(true);
  const turns = untrack(()=>page.multiplayer && link?.startsWith("turn-")
    ? new TurnSession(record,link,post,()=>library.ready && library.installed.includes(record)) : undefined);
  function startTurns(key:string) {
    try { playTurns(record,key); } catch (e) { error=String(e); }
  }
  async function sendMove(request:string) {
    error="";
    try { await turns?.send(request); }
    catch (e) { error=String(e); }
  }
  const lastMessage = $derived(turns && inbox.latest.find(m=>m.thread===turns.target?.thread)?.seq);
  const available = $derived(!!turns?.friend);
  $effect(()=>{
    if (!turns || blocked || !turns.target || !available) return;
    void lastMessage;
    void inbox.supportsChanges;
    untrack(()=>void turns.refresh());
  });
  function sync() {
    post("state",{connected:room?.connected ?? 0, members:room?.ended ? 0 : room?.members ?? 0});
  }
  function attach(frame: HTMLIFrameElement, files?: Awaited<ReturnType<typeof openBundle>>) {
    // Bind only to the original srcdoc, never to a later navigation.
    if (loaded) { port?.close(); session?.leave(); error="Reopen this app to restart its page."; return; }
    loaded = true;
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = ({data}) => {
      if (!library.installed.includes(record) || deviceLock.locked) return;
      if (page.multiplayer && data?.turns===true) {
        supportsTurns=true;
        live=data.live===true;
        turns?.subscribe();
        return;
      }
      if (turns) {
        if (typeof data?.turn==="string") {
          try { turns.stage(data.turn,data.finished); }
          catch (e) { post("error",String(e)); }
        }
        return;
      }
      if (typeof data?.save === "string") {
        if (storage.read() !== checkpoint) {
          error = "Progress changed in another window. Reopen this app before saving.";
          return;
        }
        try {
          storage.write(data.save);
          checkpoint = data.save;
          // Coalesce bursts, but checkpoint even during continuous play.
          flushTimer ??= setTimeout(flush, 1200);
        }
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
  function control(req: RoomRequest, preview = false, nearby: RoomRoute = false) {
    if (turns) {
      const action=req.action ?? "status";
      const status=()=>({action,status:turns.status,connected:0,...turns.info});
      if (action==="status") return status();
      if (action==="leave") {
        if (!preview) app.openTask("rooms",undefined,turns.target?.thread);
        return status();
      }
      if (action!=="move" || !req.request || !turns.draft || turns.request!==req.request)
        throw Error("Review the proposed move with room status.");
      if (preview) return status();
      if (!req.yes) throw Error("Confirm this move with --yes.");
      return turns.send(req.request).then(status);
    }
    if (req.action==="turns") {
      const friend=opponents().find(t=>t.key===req.fleet);
      if (blocked || !supportsTurns || active || !friend || (req.request!==undefined && !validTurnId(req.request)))
        throw Error("Open a turn-based game outside a live room and choose a fleet.");
      return {action:req.action,thread:friend.key,game:preview ? req.request : playTurns(record,friend.key,req.request)};
    }
    const action = roomAction(req,room);
    if (!live && action!=="status" && action!=="leave") throw Error("Use Play by turns for this game.");
    if (blocked && action!=="status" && action!=="leave") throw Error("Room connections are blocked on this device.");
    if (!preview) {
      if (action==="host" || action==="match" || action==="join") {
        copied=false;
        session = surface.start(action, req.code ?? "", state=>{room=state; if (!state.search) sync();},
          (from,data)=>post("message",{from,data}),nearby);
      } else if (action==="leave") session?.leave();
      else if (action==="accept" || action==="decline") session?.answer(action==="accept");
      else if (action==="send" && !session?.broadcast(req.data)) throw Error("Room busy. Try again.");
    }
    return {action, status:room?.status ?? "Offline", connected:room?.connected ?? 0, supportsTurns,
      request:room?.review, code:active ? room?.code : undefined,
      link:active && room?.code ? appLink(record.app,"join",room.code) : undefined};
  }
  function run(req:RoomRequest, nearby: RoomRoute = false) {
    error="";
    try { control(req, false, nearby); } catch(e) { error=String(e); }
  }
  function invite(key: string) {
    thread = key;
    if (room?.search) {
      session?.leave();
      run({action:"host"});
      prepareInvite = !error;
    } else {
      inviting = true;
      picker?.showModal();
    }
  }
  $effect(() => {
    if (!prepareInvite) return;
    if (room?.ended) prepareInvite = false;
    else if (room?.code && picker) {
      prepareInvite = false;
      inviting = true;
      picker.showModal();
    }
  });
  // A page can put a control anywhere. Let players slide either tab out of the way.
  function movable(button: HTMLButtonElement) {
    let startY = 0, top = 0, moved = false;
    button.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      button.setPointerCapture(e.pointerId);
      startY = e.clientY;
      top = button.offsetTop;
      moved = false;
    };
    button.onpointermove = e => {
      if (!button.hasPointerCapture(e.pointerId)) return;
      const delta = e.clientY - startY;
      if (!moved && Math.abs(delta) < 7) return;
      moved = true;
      button.style.setProperty("--tab-top", (top + delta) + "px");
    };
    button.addEventListener("click", e => {
      if (!moved || !e.detail) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
  }

  $effect(()=>{ if (blocked) session?.leave(); });
  $effect(()=>{ code=destination || ""; });
  // A join link or consent prompt needs attention even when the player is in the game.
  $effect(() => {
    if (review || destination) controls?.showPopover();
  });
  $effect(() => {
    if (connected && !review) controls?.hidePopover();
  });
  $effect(()=>{
    return page.multiplayer && canEmbedWebApp() ? registerRoom(record,control) : undefined;
  });
  onMount(()=>{
    // Chat games start in an isolated frame with only their shared position.
    if (turns) choices=[];
    else if (canEmbedWebApp()) void storage.open().then(options => {
      initial = checkpoint = storage.read();
      choices = options;
    }).catch(() => {
      error = "Couldn’t sync. Using the save on this device.";
      initial = checkpoint = storage.read();
      choices = [];
    });
    const finish = () => { if (flushTimer) flush(); };
    const hidden = () => { if (document.hidden) finish(); else if (!blocked) void turns?.refresh(); };
    document.addEventListener("visibilitychange",hidden);
    window.addEventListener("pagehide",finish);
    return ()=>{
      document.removeEventListener("visibilitychange",hidden);
      window.removeEventListener("pagehide",finish);
      port?.close();
      turns?.close();
      session?.leave();
      finish();
    };
  });
</script>

<section class="page-app">
  {#if back}
    <button use:movable class="float back" aria-label="Back" title="Back" onclick={back}>
      <span><Icon name="back" size={21} /></span>
    </button>
  {/if}
  {#if turns && !blocked}
    <div class="turn-bar">
      <div role="status"><strong>{turns.friend?.title ?? "Game in Chat"}</strong>
        <small>{!available && turns.target ? "Reconnect this chat to play." : turns.status}</small></div>
      {#if turns.draft && turns.mine && available}
        {@const request=turns.request}
        <button class="btn primary" disabled={turns.busy} onclick={()=>sendMove(request)}>
          {turns.draft.done ? "Send final move" : "Send move"}<Icon name="next" size={15}/>
        </button>
      {:else}
        <button class="btn small" onclick={()=>app.openTask("rooms",undefined,turns.target?.thread)}><Icon name="rooms"/>Chat</button>
      {/if}
    </div>
  {:else if !turns && page.multiplayer && canEmbedWebApp() && choices?.length === 0}
    <button use:movable class="float room" class:active aria-label="Game room" title="Game room" popovertarget="game-room">
      <span><Icon name="users" size={19} /></span>
    </button>
    <div id="game-room" popover="auto" bind:this={controls}>
      <div class="row">
        <strong>Game room</strong>
        <button class="btn small" aria-label="Close game room" popovertarget="game-room" popovertargetaction="hide"><Icon name="close" size={16}/></button>
      </div>
      <div class="row">
        {#if blocked}
          <span>Room connections are off</span>
        {:else if !active || room?.search}
          <RoomOptions {record} {room} invitation={destination} bind:code host={()=>run({action:"host"})}
            {live} turns={supportsTurns ? startTurns : undefined}
            join={value=>{if (room?.search) session?.leave();run({action:"join",code:value});}}
            match={route=>run({action:"match"}, route)} choose={id=>session?.choose(id)}
            invite={mayShare(record) ? invite : undefined} stop={()=>run({action:"leave"})}/>
        {:else}
          {#if room?.code}
            {@const number = room.code}
            <InviteCode value={appLink(record.app,"join",number)}/>
            {#if mayShare(record) && room.members < (page.players ?? 8)}
              <button class="btn primary" onclick={()=>invite("")}>Invite</button>
              <dialog bind:this={picker} aria-label="Invite a player" onclose={()=>inviting=false}>
                {#if inviting}
                  {@const invitation = {...sharePackage(record,"copy"),link:appLink(record.app,"join",number)}}
                  <h3>Join me in {record.app.name}</h3>
                  <p>Invite them to room {number}. They can install the game if needed.</p>
                  <SendApp {thread} message={JSON.stringify(invitation)} {record} {invitation}
                    sent={()=>picker?.close()} cancel={()=>picker?.close()} />
                {/if}
              </dialog>
            {/if}
            <button class="btn" onclick={async()=>{
              try { await navigator.clipboard.writeText(appLink(record.app,"join",number)); copied=true; }
              catch { error="Share the number with your guest."; }
            }}>{copied ? "Copied" : "Copy link"} · {number}</button>
          {/if}
          {#if room?.qr}
            <InviteCode expanded value={room.qr.show} scan={room.qr.scan} accept={text=>session?.scan(text)}/>
          {/if}
          {#if !review}<button class="btn" onclick={()=>run({action:"leave"})}>Leave</button>{/if}
        {/if}
      </div>
      {#if (room && !room.search && room.status !== "Left room") || record.app.signal}
        <div class="row status" role="status">
          <span>{connected ? connected+" connected" : room?.status ?? ""}</span> {record.app.signal ?? ""}
          {#if review}
            {@const request = review}
            <button class="btn primary" onclick={()=>run({action:"accept",request})}>Accept</button>
            <button class="btn" onclick={()=>run({action:"decline",request})}>Decline</button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if choices?.length}
    <section class="resume" aria-label="Saved progress">
      <AppIcon id={appIcon(record.app)} size={50} />
      <h3>{choices.length > 1 ? "Which save do you want to keep?" : "Continue on this device?"}</h3>
      <p>{record.app.name} · {choices.length > 1 ? "Your choice replaces the other progress." : "Resume where you left off."}
        Future saves sync with your fleet.</p>
      {#each choices as choice}
        {@const name = choice.local || app.isMe(choice.device) ? "This device" : app.machineByAnyId(choice.device)?.label || "Another device"}
        <button class="btn choice" disabled={saving} onclick={()=>resume(choice.id)}>
          <Icon name="monitorPhone" size={22}/>
          <span>{name}<small>{choice.cleared ? "Cleared save" : choice.at ? new Date(choice.at).toLocaleString() : "Local progress"}</small></span>
          <Icon name="next" size={17}/>
        </button>
      {/each}
      <button class="btn" disabled={saving} onclick={()=>resume()}>Play without sync</button>
    </section>
  {:else if canEmbedWebApp() && choices}
    {#await contents}
      <p>Opening package… {received ? bytesLabel(received) : ""}</p>
    {:then files}
    <iframe use:watchWidget={{record,library}} title={record.app.name} sandbox="allow-scripts" referrerpolicy="no-referrer"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
      srcdoc={pageDocument(page.html, initial,files ? loader : "", snapshot)} onload={e=>attach(e.currentTarget as HTMLIFrameElement, files)}></iframe>
    {:catch reason}
      <p role="alert">{String(reason)}</p>
      <button class="btn" onclick={()=>{received=0;retry++;}}>Retry download</button>
    {/await}
  {:else if !canEmbedWebApp()}
    <p>Open this app in the AMS web app on this device.</p>
  {/if}
</section>
<style>
  .resume {display:grid; justify-items:center; gap:.8rem; margin:auto; padding:2.7rem 1.25rem; max-width:26rem; text-align:center;}
  .turn-bar {order:2;display:flex;align-items:center;justify-content:space-between;gap:.6rem;padding:.65rem 1rem;background:var(--surface);border-top:1px solid var(--line)}
  .turn-bar div {min-width:0;overflow-wrap:anywhere}
  .turn-bar small {display:block;color:var(--ink-soft)}
  .turn-bar button {flex-shrink:0;gap:.4rem;min-height:42px}
  .resume p,.choice small {margin:0; color:var(--ink-soft); font-weight:400;}
  .choice {width:100%; text-align:left; gap:.85rem; border-radius:1rem; padding:.85rem 1rem;}
  .choice span {flex:1; min-width:0; overflow-wrap:anywhere;}
  .choice small {display:block; margin-top:.15rem;}
  .page-app {
    position:relative; isolation:isolate; height:100%; min-height:0; overflow:auto;
    display:flex; flex-direction:column; flex:1;
    padding:var(--safe-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
  .float {
    position:absolute; z-index:1;
    top:clamp(var(--safe-top), var(--tab-top, calc(var(--safe-top) + 38px)), 100% - 44px - env(safe-area-inset-bottom));
    display:grid; place-items:center; width:44px; height:44px;
    background:transparent; border:0; padding:0; touch-action:none; user-select:none;
  }
  .back {left:env(safe-area-inset-left); justify-items:start;}
  .room {right:env(safe-area-inset-right); justify-items:end;}
  .float span {
    display:grid; place-items:center; height:36px;
    color:rgb(255 255 255 / .82); background:rgb(10 9 20 / .24);
    border:1px solid rgb(255 255 255 / .22); box-shadow:0 1px 4px #0002;
  }
  .back span {width:22px; border-radius:0 18px 18px 0; border-left:0;}
  .room span {width:31px; border-radius:18px 0 0 18px; border-right:0;}
  .float :global(svg) {filter:drop-shadow(0 1px 2px #000b);}
  .float:is(:active,:focus-visible) span {background:#191728; color:white;}
  @media (hover:hover) { .float:hover span {background:#191728cd; color:white;} }
  @media (prefers-reduced-transparency:reduce) {
    .float span {background:#191728; color:white;}
  }
  .room.active::after {
    content:""; position:absolute; top:5px; right:3px; border-radius:50%;
    width:9px; height:9px; background:#55e6ad; border:1px solid #191728;
  }
  #game-room {
    margin:0; inset:calc(var(--safe-top) + var(--title-inset,0px) + 82px) calc(env(safe-area-inset-right) + 8px) auto auto;
    width:min(24rem,calc(100vw - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)));
    max-height:calc(100dvh - var(--safe-top) - var(--title-inset,0px) - 92px - env(safe-area-inset-bottom));
    overflow:auto; padding:1rem; background:var(--surface); color:var(--ink);
    border:1px solid var(--line); border-radius:1rem; box-shadow:0 .6rem 2rem #0006;
  }
  .row {display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;}
  .row + .row {margin-top:.75rem;}
  strong {margin-right:auto;font-size:1.08rem;}
  .page-app > p {margin:1rem 3.25rem;overflow-wrap:anywhere;}
  .status {font-size:.85rem;color:var(--ink-soft);overflow-wrap:anywhere;}
  .status:has(button) span {flex-basis:100%;color:var(--ink);font-size:1rem;font-weight:600;}
  .status button {flex:1;justify-content:center;}
  iframe {display:block;flex:1;width:100%;min-height:0;border:0;background:white;}
  dialog {background:var(--surface);color:var(--ink);margin:auto;max-width:min(27rem,90vw);border:1px solid var(--line);border-radius:1rem;padding:1.2rem;}
  dialog::backdrop {background:#07061699;backdrop-filter:blur(6px);}
  h3 {margin:0;overflow-wrap:anywhere;}
</style>
