<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { onAmsRefresh } from "../../window-refresh";
  import { appOptions, controlOffset, controlScope, type ControlOffsets, type ControlSide } from "../../app-options.svelte";
  import Icon from "./Icon.svelte";
  import { appIcon, appKey, appLink, invitedGameRoom, mayShare, type Installation } from "../../fleet-apps";
  import GameChat from "./GameChat.svelte";
  import type { GameSocial } from "../../game-social";
  import PlayFriends from "./PlayFriends.svelte";
  import { playerTag } from "../../room-players";
  import { checkedFriend, friend, listenForPlayer, playerCheck, refusal, sendGame, takePlay, type Check, type Guest, type Seat } from "../../play-together";
  import { canEmbedWebApp } from "../../user-app-launch";
  import type { AppSurface } from "../../app-host";
  import InviteCode from "./InviteCode.svelte";
  import RoomOptions from "./RoomOptions.svelte";
  import { gameSession, type connectRoom, type RoomState, type RoomRoute } from "../../app-room";
  import { pageDocument, roomAction, registerRoom, registerInlinePage, type RoomRequest } from "../../page-app";
  import { hash, type SaveChoice, type RoomReturn } from "../../page-saves";
  import { coEditors, concurrentLaunch } from "../../co-edit";
  import { gameHandoff, type Offer } from "../../game-handoff";
  import { validSeat, type RoomSeat } from "../../app-rendezvous";
  import type { Action } from "../../app-room";
  import { isTauri, closeThisWindow } from "../../tauri";
  import { dataName } from "../../app-data";
  import AppIcon from "./AppIcon.svelte";
  import { app } from "../../store.svelte";
  import { deviceLock } from "../../device-lock.svelte";
  import { inbox } from "../../chat.svelte";
  import { TurnSession, playTurns, opponents } from "../../turn-session.svelte";
  import AppSessionAccess from "./AppSessionAccess.svelte";
  import AppExport from "./AppExport.svelte";
  let exporter:ReturnType<typeof AppExport>;
  import { validTurnId } from "../../game-turns";
  import { canonicalNodeId } from "../../device-presence";
  import { meshCardText, shareableMesh } from "../../mesh-card";
  import { PUBLIC_VENUE_ID } from "../../venues";

  import type { AppLibrary } from "../../app-library.svelte";
  import { watchWidget, excludeWidgetFrame, widgetPublisher, snapshotEnabled } from "../../widget-snapshot";
  import { feedReader, feedScope, permission as feedPermission, type FeedPrompt } from "../../app-feeds";
  import { agentScope, mediaScope, documentScope } from "../../app-media";
  import { sourceOf } from "../../domain-library";
  import AppMedia from "./AppMedia.svelte";
  let media:AppMedia;
  import { appPermissions } from "../../app-permissions.svelte";
  let feedPrompt=$state.raw<FeedPrompt>();
  $effect(()=>{
    const r=feedPrompt;
    if (!r) return;
    const changed=()=>{
      if (r===feedPrompt && feedPermission(r.scope,r.id)!=="ask") finishFeed("ask");
    };
    window.addEventListener("storage",changed);
    window.addEventListener("ams-feed-permission",changed);
    const close=appPermissions.offer(record.app.name,{kind:"feed",feed:r.id},choice=>{
      if (r===feedPrompt) finishFeed(choice==="allow"?"allow":"off");
    });
    return ()=>{
      close();
      window.removeEventListener("storage",changed);
      window.removeEventListener("ams-feed-permission",changed);
    };
  });
  function finishFeed(choice:"allow"|"off"|"ask"){
    feedPrompt?.answer(choice);
    feedPrompt=undefined;
  }
  function showFeed(node:HTMLDialogElement){
    node.showModal();
    const timer=setTimeout(()=>finishFeed("ask"),60000);
    return {destroy:()=>{clearTimeout(timer);node.close();}};
  }
  $effect(()=>{if(deviceLock.locked)finishFeed("ask");});
  import snapshot from "../../page-snapshot.js?raw";
  let { library, record, surface, back, link }: {
    library: AppLibrary;
    record: Installation; surface: Extract<AppSurface,{kind:"page"}>; back?: () => void; link?:string
  } = $props();
  import {openBundle} from "../../bundle-cache";
  import {bytesLabel} from "../../app-bundle";
  import loader from "../../bundle-loader.js?raw";
  let received = $state<number>(), retry = $state(0);
  const contents = $derived.by(() => {
    void retry;
    return page.bundle && canEmbedWebApp() ? openBundle(page.bundle, n => received=n) : undefined;
  });
  const page = $derived(record.app.page!);
  let appSession = $state<ReturnType<typeof AppSessionAccess>>();
  const agentKey = $derived(agentScope(record,app.fleetNetworkId,app.localId,sourceOf(library,record)?.pin));
  $effect(()=>{
    if (closed || error || !library.installed.includes(record)) appSession?.reset();
    else if (deviceLock.locked || moving) appSession?.cancel();
  });
  const controlKey = $derived(controlScope(record, app.localId, app.fleetNetworkId));
  let suggestions = $state.raw<ControlOffsets>({});
  function tabOffset(side: ControlSide) {
    const px = appOptions.offset(controlKey, side) ?? suggestions[side];
    return px === undefined ? null : px + "px";
  }
  // TasksWorkspace keys AppSession by device, fleet, installation and app.
  // Pin the local checkpoint to this frame until the user closes it.
  const storage = untrack(() => library.progress(record, app.fleetNetworkId, app.localId));
  const volume = untrack(() => library.data(record,app.fleetNetworkId,app.localId));
  let conflicts=$state.raw<Awaited<ReturnType<typeof volume.pin>>>([]);
  let filesReady=false;
  async function resolveFile(use?:string){
    if(saving||blocked)return;
    saving=true;error="";
    try{
      await volume.sync(!!use,use);
      conflicts=await volume.pin();
    }catch(e){error=String(e);conflicts=await volume.pin().catch(()=>conflicts);}
    finally{saving=false;}
  }
  let volumeTimer:ReturnType<typeof setTimeout>|undefined;
  let requests=0,closed=false;
  function flushFiles(){
    clearTimeout(volumeTimer);
    volumeTimer=undefined;
    void volume.flush().catch(()=>error="Files saved locally. Reopen this app to retry sync.");
  }
  let checkpoint = "";
  let initial = $state("[]");
  let choices = $state.raw<SaveChoice[]>();
  let saving = $state(false);
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let pending = Promise.resolve();
  let remember=false, lastRoom:RoomReturn|null=null;
  let previousRoom=$state.raw<RoomReturn>(), rejoin=$state.raw<RoomReturn>();
  let returnTimer:ReturnType<typeof setTimeout>|undefined;
  function rememberSession(){
    if(!remember || closed || blocked || turns)return;
    try{
      const seat=session?.seat();
      if(seat && !seat.matching && seat.members.length>1){
        if(lastRoom?.session!==seat.session)flushTimer??=setTimeout(flush,1200);
        lastRoom={code:seat.code,session:seat.session,mode:record.mode,version:record.app.version};
      }else if(seat)lastRoom=null;
    }catch{ /* Keep the last established room while its links repair. */ }
  }
  function recentFlight(){
    if(!target && !destination && !turns && !blocked && page.dropIn)
      previousRoom=storage.returnRoom();
  }
  function flush(bookmark:RoomReturn|null|undefined=remember?lastRoom:undefined) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    pending = pending.then(() => storage.flush(bookmark)).catch(() => {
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
      if(use)recentFlight();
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
  // A fresh one-shot Chat ticket can arrive while the game is already open.
  const target=$derived.by(()=>{
    const ticket=link;
    return untrack(()=>takePlay(record,ticket));
  });
  const limit=$derived(page.players ?? 8);
  let seats=$state.raw<Seat[]>([]);
  let guest=$state.raw<Guest>(), guestName=$state("");
  let picking=$state(false), sending=$state(false);
  let launchedPlay:typeof target, frameReady=$state(false);
  const participants=$derived(room?.peers?.map((p,i)=>({...p,
    name:seats.find(s=>s.id===p.id)?.title || (!i && !room?.session?.epoch && guestName) || playerTag(p.id).name})) ?? []);
  // Use the same wire memberships as Devices, never the editable device
  // names or a shared internet address. Private workflow rooms don't count.
  const pairs = $derived.by(() => {
    const me = canonicalNodeId(app.localId);
    const active = new Set(app.discoveryMeshes.filter(m => m.on && !m.local && shareableMesh(m.key)).map(m=>m.key));
    const keys = new Set<string>();
    for (const node of app.catalog.nodes) {
      const id = canonicalNodeId(node.id);
      if (me === id || node.kind === "this") continue;
      for (const key of node.networkIds ?? []) {
        if (active.has(key)) keys.add(JSON.stringify([key,...[me,id].sort()]));
      }
    }
    return [...keys].sort();
  });
  $effect(() => {
    if (blocked || room?.lobby) return;
    for (const p of participants) if (p.connected) p.mesh?.compare(pairs);
  });
  const suggest = $derived(participants.some(p => p.connected && p.mesh?.offer && !p.mesh.interested));
  const meshBlock = $derived(!app.backendConnected ? "Reconnect to AMS first." :
    !app.isVenueActive(PUBLIC_VENUE_ID) ? "Turn on the public venue in Networking first." : "");
  async function joinMesh(name: string) {
    if (blocked) throw Error("Unlock AMS to join.");
    if (meshBlock) throw Error(meshBlock);
    await app.acceptMeshCard(meshCardText(name));
    if (!app.discoveryMeshes.some(m => m.key === name && m.on))
      throw Error("Couldn’t confirm the mesh. Check Networking.");
  }
  const waiting=$derived(seats.filter(s=>!s.id));
  $effect(()=>{
    if (!active || !waiting.length) return;
    const expires=Math.min(...waiting.map(s=>s.expires));
    const timer=setTimeout(()=>{
      seats=seats.filter(s=>s.id || s.expires>Date.now());
    },Math.max(1,expires-Date.now()));
    return ()=>clearTimeout(timer);
  });
  let prompt=$state("");
  const verifying=$derived(!!review && !!room?.binding && (!!guest || !!waiting.length) && prompt!==review);
  $effect(()=>{
    const request=review;
    prompt="";
    if (!request) return;
    const timer=setTimeout(()=>prompt=request,2400);
    return ()=>clearTimeout(timer);
  });
  let session: ReturnType<typeof connectRoom> | undefined;
  let social=$state.raw<GameSocial>();
  let socialPanel=$state<GameChat>();
  let port:MessagePort | undefined;
  let frameVersion = $state(0);
  // Bound to this one sandbox, never stored in the game's synced save.
  let handoffLaunch = $state(false);
  let currentFrame = $state<HTMLIFrameElement>();
  let attached: HTMLIFrameElement | undefined;
  const blocked = $derived(deviceLock.locked);
  // A user can pin the app or change layouts while this popout stays open.
  const widgetSlot=$derived(library.widgets?.find(w=>w.pin.key===appKey(record.app.id))?.id);
  $effect(()=>{
    if(!widgetSlot || !snapshotEnabled(record) || blocked || turns || !currentFrame)return;
    void library.activeLayout;
    const refresh=()=>{if(!document.hidden)port?.postMessage({widgetRequest:true});};
    refresh();
    document.addEventListener("visibilitychange",refresh);
    return ()=>document.removeEventListener("visibilitychange",refresh);
  });
  function post(event:string,value:unknown) { port?.postMessage({event,value}); }
  let supportsTurns = $state(false);
  let live = $state(true);
  const turns = untrack(()=>page.multiplayer && link?.startsWith("turn-")
    ? new TurnSession(record,link,post,()=>library.ready && library.installed.includes(record)) : undefined);
  const simultaneous = untrack(()=>!turns && concurrentLaunch(record.app));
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
    post("state",{connected:room?.lobby ? 0 : room?.connected ?? 0, members:room?.ended || room?.lobby ? 0 : room?.members ?? 0});
    if (page.dropIn && !turns) post("session",gameSession(room));
    if (page.multiplayer && !turns) post("social",active && social ? social.publicState() : null);
  }
  // Replace only the sandbox. The app session owns the room, turn handoff,
  // files and pending save sync, all of which must survive a page reload.
  onAmsRefresh(async () => {
    if (blocked || moving || app.settingsOpen || saving || !choices || choices.length || conflicts.length) return;
    if (!currentFrame) {
      if (page.bundle) { received = undefined; retry++; }
      return;
    }
    social?.mute();
    social?.setScene(null);
    finishFeed("ask");
    media.reset();
    port?.close();
    port = undefined;
    endEditing();
    frameReady = supportsTurns = false;
    live = true;
    if (!turns) initial = checkpoint = storage.read();
    handoffLaunch = false;
    frameVersion++;
    await tick();
    await turns?.refresh();
  });
  function attach(frame: HTMLIFrameElement, files?: Awaited<ReturnType<typeof openBundle>>) {
    // Bind only to the original srcdoc, never to a later navigation.
    if (frame !== currentFrame || closed) return;
    if (attached === frame) { media.reset(); port?.close(); session?.leave(); error="Reopen this app to restart its page."; return; }
    attached = frame;
    appSession?.reset();
    suggestions = {};
    const channel = new MessageChannel();
    port = channel.port1;
    const scope=feedScope(record,app.fleetNetworkId,app.localId);
    const accessKey=agentKey;
    const fileKey=()=>documentScope(record,app.fleetNetworkId,app.localId,sourceOf(library,record)?.pin);
    const permissionKey=fileKey();
    const documentId=documentScope(record,app.fleetNetworkId,"",sourceOf(library,record)?.pin);
    const valid=()=>!closed && !deviceLock.locked && !turns && !moving && !blocked &&
      port===channel.port1 && frame===currentFrame && !document.hidden && library.installed.includes(record) &&
      scope===feedScope(record,app.fleetNetworkId,app.localId);
    const readFeed=feedReader(scope,valid,prompt=>feedPrompt=prompt);
    const publishCard=widgetPublisher(frame,{record,library},channel.port1,
      ()=>valid() && !error && !app.settingsOpen && !saving && !feedPrompt);
    port.onmessage = ({data}) => {
      if (port !== channel.port1 || !library.installed.includes(record) || deviceLock.locked) return;
      if (data?.widget) {
        publishCard(data.widget);
        return;
      }
      if (data?.unlock || data?.agentActions || data?.agentResult) {
        appSession?.receive(data,channel.port1,scope,accessKey,()=>valid() && accessKey===agentKey &&
          !error && !app.settingsOpen && !saving && !feedPrompt);
        return;
      }
      if (data?.controls) {
        // Only a drag in the host can write a preference. Never accept CSS
        // from the page or send the user's placement back to the frame.
        const left = controlOffset(data.controls.left), right = controlOffset(data.controls.right);
        if (left !== suggestions.left || right !== suggestions.right) suggestions = {left, right};
        return;
      }
      if(data?.checkpoint && data.checkpoint===barrier?.id){
        barrier!.finish(!data.failed && data.save===checkpoint && checkpoint===storage.read());
        return;
      }
      if(data?.hideFromWidgets===true && Number.isSafeInteger(data.id)) {
        excludeWidgetFrame(frame);
        channel.port1.postMessage({reply:data.id,value:true});
        return;
      }
      if(data?.media!==undefined) {
        if(data.media==="live" || data.media==="capture") excludeWidgetFrame(frame);
        media.message(data,channel.port1,valid);
        return;
      }
      if(data?.feed!==undefined && Number.isSafeInteger(data.id)){
        const reply=data.id;
        if(requests>=64 || media.busy()){channel.port1.postMessage({reply,error:"Feed busy."});return;}
        requests++;
        void readFeed(data.feed,data.input,data.interactive===true).then(value=>{
          if(valid())channel.port1.postMessage({reply,value});
          else channel.port1.postMessage({reply,error:"Feed unavailable."});
        },e=>channel.port1.postMessage({reply,error:e.message})).finally(()=>requests--);
        return;
      }
      if(data?.file && Number.isSafeInteger(data.id)){
        const reply=data.id;
        if(turns || !filesReady || requests>=64){
          port?.postMessage({reply,error:turns?"Private storage is unavailable in a Chat turn.":
              !filesReady?"App storage unavailable. Reopen to retry.":"Too many file requests."});
          return;
        }
        requests++;
        const exporting=data.file.action==="saveAs";
        const available=()=>valid() && !error && !app.settingsOpen && !saving && !feedPrompt;
        const operation=["importFile","readFile","forgetFile","showInFiles","chooseFile"].includes(data.file.action)
          ? exporter.source(record.app.name,permissionKey,documentId,data.file,library.originals(record,app.fleetNetworkId),
              ()=>available() && permissionKey===fileKey())
          : data.file.action==="saveDocument" || data.file.action==="saveFiles"
          ? exporter.publish(record.app.name,permissionKey,documentId,data.file,()=>available() && permissionKey===fileKey())
          : exporting
          ? (typeof data.file.path==="string" && data.file.path.length<=1024 && data.file.data instanceof Blob && available()
            ? exporter.save(record.app.name,data.file.path,data.file.data,available)
            : Promise.reject(Error("Save unavailable.")))
          : volume.request(data.file);
        void operation.then(value=>{
          if(data.file.action==="write" || data.file.action==="remove"){
            if(closed)flushFiles();
            else volumeTimer??=setTimeout(flushFiles,800);
          }
          if(!deviceLock.locked && library.installed.includes(record))channel.port1.postMessage({reply,value});
        }).catch(e=>channel.port1.postMessage({reply,error:exporting?"Save unavailable.":String(e)})).finally(()=>requests--);
        return;
      }
      if (data?.coedit !== undefined) {
        if (turns || !page.dropIn || !page.multiplayer || !page.bundle || moving || blocked) {
          if (data.coedit === true) post("coedit",{enabled:false});
          return;
        }
        if (data.coedit === true) {
          coEditing = true;
          let view: unknown;
          try { view=JSON.parse(localStorage.getItem("ams.coedit.view/"+writerId) ?? "null"); } catch { /* optional */ }
          post("coedit",{enabled:!!(home && fileSync && offHandoff && eligibleEditor()),writer:writerId,view});
          if (!probe && fileSync && offHandoff) {
            editors.probe();
            probe=setInterval(editors.probe,10000);
          }
        } else if (coEditing && data.coedit==="view" && typeof data.json==="string" && data.json.length<=4096) {
          try { localStorage.setItem("ams.coedit.view/"+writerId,data.json); }
          catch { post("error","Couldn’t remember your view on this device."); }
        } else if (coEditing) editors.publish(data.coedit);
        return;
      }
      if (data?.rememberRoom===true && page.dropIn && !turns && !record.app.signal){
        remember=true;
        rememberSession();
      }
      if (data?.ready===true) {
        frameReady=true;
        if (files) sync();
      }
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
          flushTimer ??= setTimeout(flush, document.hidden?0:1200);
        }
        catch { error = "Couldn’t save progress on this device. Check available storage."; }
        return;
      }
      if (blocked || moving || !active) return;
      if (data?.social && social) {
        try {
          if (data.social==="chat") social.send(data.text,data.to,true);
          if (data.social==="scene") social.setScene(data.scene);
        } catch (err) { post("error",String(err)); }
        return;
      }
      const directed=page.dropIn && typeof data?.player==="string";
      const wire=directed ? data.wire : data;
      if (typeof wire !== "string" || wire.length>4096) return;
      try {
        if (!session?.broadcast(JSON.parse(wire),directed ? data.player : undefined)) post("error","No connected peer or room is busy.");
      } catch { post("error","Could not send that message."); }
    };
    frame.contentWindow?.postMessage("ams.page/v1","*",[channel.port2]);
    if(files) frame.contentWindow?.postMessage({kind:"ams.assets/v1",...files},"*");
    else sync();
  }
  function openRoom(action:Action,number:string,nearby:RoomRoute,lobby:boolean,returning?:RoomSeat,expectedRoom?:string){
    clearTimeout(returnTimer);
    lastRoom=null;
    session = surface.start(action, number, state=>{
      room=state;
      if(state.connected || state.ended)clearTimeout(returnTimer);
      if(state.connected)rememberSession();
      // A device lock also tears down links. Keep its last successful
      // checkpoint available to the next device, as on ordinary close.
      if(!closed && !blocked && !moving && lastRoom &&
         (state.ended || (state.members===1 && !state.reconnecting))){
        lastRoom=null;
        flush();
      }
      if (state.ended) social=undefined;
      if (state.hosting) guest=undefined;
      if (!state.search) sync();
    },
      (from,data)=>post("message",{from,data}),nearby,lobby,returning,expectedRoom);
    social=session.social;
    const current=social;
    current?.observe(line=>{
      if (closed || blocked || social!==current) return;
      if (!line) post("social",current.publicState());
      else if (line.game) post("chat",line);
    });
  }
  function recentRoom(action:"rejoin"|"solo"){
    if(action==="rejoin"){
      rejoin=storage.returnRoom();
      if(!rejoin){previousRoom=undefined;error="The recent room has expired.";return false;}
    }else{lastRoom=null;flush(null);}
    previousRoom=undefined;
    return true;
  }
  function control(req: RoomRequest, preview = false, nearby: RoomRoute = false) {
    if((moving || offers.length || retryMove) && req.action!=="status")throw Error("Finish moving the game first.");
    const decision = moving || offers.length || retryMove ? "takeover" : conflicts.length ? "file-conflict"
      : choices?.length ? "save" : previousRoom && !target && !destination && !blocked ? "recent-room" : undefined;
    if(req.action==="rejoin" || req.action==="solo"){
      if(decision!=="recent-room" || saving || turns)throw Error("No recent room decision is waiting.");
      if(!preview && !recentRoom(req.action))throw Error("The recent room has expired.");
      return {action:req.action,requested:!preview};
    }
    if(req.action==="show"){
      if(!controls || turns || blocked || decision)throw Error("Play together is not available yet.");
      if(!preview && !controls.matches(":popover-open"))controls.showPopover();
      return {action:req.action,visible:controls.matches(":popover-open")};
    }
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
        throw Error("Open a turn-based game outside a live room and choose a fleet or group.");
      return {action:req.action,thread:friend.key,game:preview ? req.request : playTurns(record,friend.key,req.request)};
    }
    if (req.action && ["messages","voice","chat","game-chat","player","scene"].includes(req.action)) {
      if (blocked || !active || !social) throw Error("Join a live game first.");
      const {action,request,mode,data}=req;
      if (action==="messages") return {action,messages:social.messages()};
      if (!preview && !req.yes) throw Error("Preview the room action and confirm with --yes.");
      if (action==="voice") {
        if (!preview && document.hidden && (mode==="unmute" || mode==="talk")) throw Error("Bring the game to the foreground first.");
        const target=social;
        return target.voiceAction(mode??"",preview,data).then(()=>({action,mode,preview,seconds:mode==="talk"?data:undefined,social:target.snapshot()}));
      }
      if (action==="player") social.player(request??"",mode??"",preview);
      else if (action==="scene") social.setScene(data,preview);
      else return {action,preview,recipients:social.send(data,request,action==="game-chat",preview)};
      return {action,mode,preview,social:social.snapshot()};
    }
    if (req.action==="invite") return sendInvite(req.fleet??"",preview,req.yes);
    if (req.action==="choose") {
      const peer=room?.search?.players.find(p=>p.id===req.request);
      if(!peer || blocked)throw Error("Choose a current player from room status.");
      if(!preview)session?.choose(peer.id);
      return {action:"choose",player:playerTag(peer.id).name};
    }
    if (req.action==="start") {
      if(blocked || !room?.lobby || !room.hosting || !connected || review || connected!==room.members-1)
        throw Error("Wait for your players to connect.");
      if(!preview)session?.start();
      return {action:"start",players:room.members};
    }
    if (req.action==="scan") {
      if(!session || !room?.qr?.scan || blocked || typeof req.data!=="string")throw Error("No scan expected.");
      if(!preview)return session.scan(req.data).then(()=>({action:"scan",status:room?.status}));
      return {action:"scan"};
    }
    const route=req.action==="browse" || req.action==="nearby" ? req.action : req.action==="local" ? true :
      req.action==="offline-host" ? "qr-host" : req.action==="offline-join" ? "qr-join" : undefined;
    if(route)nearby=route;
    const action = roomAction(route ? {action:"match"} : req,room);
    if (!live && action!=="status" && action!=="leave") throw Error("Use Play by turns for this game.");
    if (blocked && action!=="status" && action!=="leave") throw Error("Room connections are off.");
    if (!preview) {
      if (action==="host" || action==="match" || action==="join") {
        copied=false;
        picking=false;
        seats=[]; guestName="";
        guest=action==="join" ? req.guest : undefined;
        openRoom(action,req.code??"",nearby,!!req.lobby);
      } else if (action==="leave") session?.leave();
      else if (action==="accept" || action==="decline") session?.answer(action==="accept");
      else if (action==="send" && !session?.broadcast(req.data)) throw Error("Room busy. Try again.");
    }
    return {action, status:room?.status ?? "Offline", connected:room?.lobby ? 0 : room?.connected ?? 0,
      ...(page.dropIn ? {dropIn:true,session:gameSession(room)} : {}),
      ready:frameReady, decision, blocked, panelOpen:!!controls?.matches(":popover-open"),
      supportsTurns, live, members:room?.members ?? 0, lobby:!!room?.lobby,
      social:social?.snapshot(),
      players:participants.map(p=>({id:p.id,name:p.name,connected:p.connected})),
      waiting:active ? waiting.map(s=>s.title) : [], qr:room?.qr,
      available:room?.search?.players.map(p=>({...p,name:playerTag(p.id).name})),
      request:room?.review, code:active ? room?.code : undefined,
      link:active && room?.code ? appLink(record.app,"join",room.code) : undefined};
  }
  function run(req:RoomRequest, nearby: RoomRoute = false) {
    error="";
    try { control(req, false, nearby); } catch(e) { error=String(e); }
  }

  function invite(key:string) {
    void sendInvite(key,false,true).catch(e=>error=e instanceof Error ? e.message : String(e));
  }
  async function sendInvite(key:string,preview:boolean,yes?:boolean) {
    const row=friend(record,key);
    if (blocked || !live || sending || (active && !room?.hosting) || (active && (room?.members??0)>=limit))
      throw Error("This game isn’t available for another live invitation.");
    if(active && seats.some(s=>s.thread===key && s.id && room?.peers?.some(p=>p.id===s.id)))
      throw Error("Already playing together.");
    const plan={action:"invite",id:record.app.id,thread:key,recipient:row.title,createsRoom:!active,
      included:true,grants:[],sent:false};
    if(preview) return plan;
    if(!yes) throw Error("Confirm the invitation with --yes.");
    error="";
    sending=true;
    const created=!active;
    let hosting=session;
    try {
      if (created) {
        control({action:"host",lobby:true});
        hosting=session;
      }
      const current=()=>!!hosting && session===hosting && !blocked && active && library.installed.includes(record);
      const until=Date.now()+15_000;
      while(current() && !room?.code && Date.now()<until) await new Promise(resolve=>setTimeout(resolve,80));
      const number=room?.code;
      if(!current() || !number)throw Error("Couldn’t open the game. Try again.");
      const valid=()=>!!current() && room?.code===number && room.members<limit && friend(record,key).title===row.title;
      if(!valid())throw Error("Review the invitation again.");
      const sent=await sendGame(record,key,number,valid);
      if (current()) {
        seats=[...seats.filter(s=>s.thread!==key),{...sent,expires:Date.now()+10*60_000}];
        picking=false;
        if (page.dropIn && !review) controls?.hidePopover();
        else controls?.showPopover();
      }
      return {...plan,sent:true,packageBytes:sent.packageBytes};
    } catch (e) {
      if (created && hosting===session && !connected)hosting?.leave();
      throw e;
    } finally {sending=false;}
  }

  // Consent belongs to the inviting conversation and this exact pair of
  // ephemeral venue keys. Ordinary numbers and non-Chat links stay manual.
  function checkPlayer(msg:Check) {
    const pair=room?.binding;
    const number=room?.code || guest?.code;
    if (!active || !number || !session || !msg?.data) return;
    const peer=checkedFriend(msg);
    if (!peer) return;
    if (room?.hosting && msg.data===refusal(record.app.id,number)) {
      const seat=waiting.find(s=>s.thread===msg.thread);
      if (seat) {
        seats=seats.filter(s=>s!==seat);
        app.toast("warn",seat.title+" declined the invitation.");
      }
      return;
    }
    if (!pair || !review) return;
    if (guest) {
      if (msg.thread!==guest.thread || msg.device!==guest.author || review!==pair.host ||
          msg.data!==playerCheck(record,number,pair,true)) return;
      guestName=peer.title;
    } else {
      const seat=seats.find(s=>s.thread===msg.thread && !s.id && s.expires>Date.now());
      if (!room?.hosting || !seat || review!==pair.guest || msg.data!==playerCheck(record,number,pair,false))return;
      const answer=playerCheck(record,number,pair,true);
      seats=seats.map(s=>s===seat ? {...s,id:pair.guest,device:msg.device} : s);
      void inbox.play(msg.thread,msg.device,answer).catch(()=>{});
    }
    session.answer(true);
  }

  $effect(()=>{
    const pair=room?.binding;
    if(!review || !pair || blocked || !guest || review!==pair.host)return;
    const {thread,author,code}=guest;
    const message=playerCheck(record,code,pair,false);
    if(!message || !checkedFriend({thread,device:author,data:message}))return;
    const send=()=>{void inbox.play(thread,author,message).catch(()=>{});};
    send();
    const retry=setTimeout(send,1200);
    return ()=>clearTimeout(retry);
  });
  $effect(()=>{
    if(moving || !frameReady || !controls || !target || blocked || launchedPlay===target)return;
    launchedPlay=target;
    controls.showPopover();
    untrack(()=>{
      if(!target)return;
      if(target.code && target.author && live)run({action:"join",code:target.code,
        guest:{code:target.code,thread:target.thread,author:target.author}});
      else if(target.thread.startsWith("group:")){
        if(supportsTurns)startTurns(target.thread);
        else error="Choose a game that supports turns in group Chat.";
      }
      else if(!target.code && supportsTurns && !live)startTurns(target.thread);
      else if(!target.code && !supportsTurns && live)invite(target.thread);
    });
  });
  // Closing releases the old seat. Request ordinary admission to the
  // same session, even if another player has since become host.
  $effect(()=>{
    if(!rejoin || !frameReady || !controls || blocked || moving)return;
    const request=rejoin;
    rejoin=undefined;
    untrack(()=>{
      if(!remember || target || destination || active || !live || !storage.status().enabled)return;
      try{
        controls?.showPopover();
        openRoom("join",request.code,false,false,undefined,request.session);
        const joining=session;
        returnTimer=setTimeout(()=>{
          if(!closed && session===joining && active && !connected){
            joining?.leave();
            error="The room is unavailable. You can keep playing solo.";
          }
        },45000);
      }catch(e){error=String(e);}
    });
  });
  // Keep the whole side together. Only commit the visible, clamped position
  // on release, relative to the same safe area the app sees.
  function movable(tab: HTMLElement, side: ControlSide) {
    let startY = 0, top = 0, moved = false, pointer: number | undefined;
    tab.onpointerdown = e => {
      const button = (e.target as Element).closest("button.float, .tools button.tab");
      if (!button || !e.isPrimary || e.button !== 0 || pointer !== undefined) return;
      button.setPointerCapture(e.pointerId);
      pointer = e.pointerId;
      startY = e.clientY;
      top = tab.offsetTop;
      moved = false;
    };
    tab.onpointermove = e => {
      if (pointer !== e.pointerId) return;
      const delta = e.clientY - startY;
      if (!moved && Math.abs(delta) < 7) return;
      moved = true;
      tab.style.setProperty("--drag-top", (top + delta) + "px");
    };
    tab.onpointerup = e => {
      if (pointer !== e.pointerId) return;
      pointer = undefined;
      if (!moved) return;
      const inset = parseFloat(getComputedStyle(tab.parentElement!).paddingTop);
      appOptions.setOffset(controlKey, side, Math.max(0, tab.offsetTop - inset));
      tab.style.removeProperty("--drag-top");
      if (appOptions.error) app.toast("warn", appOptions.error);
    };
    tab.onpointercancel = tab.onlostpointercapture = e => {
      if (pointer !== e.pointerId) return;
      pointer = undefined;
      tab.style.removeProperty("--drag-top");
    };
    tab.addEventListener("click", e => {
      if (!moved || !e.detail || !(e.target as Element).closest("button.float, .tools button.tab")) return;
      moved = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
  }

  $effect(()=>{
    if(blocked){
      if(lastRoom && !moving)flush();
      session?.leave();
      lastRoom=null;
    }
  });
  $effect(()=>{ code=destination || ""; });
  // A join link or consent prompt needs attention even when the player is in the game.
  $effect(() => {
    if (review || destination) controls?.showPopover();
  });
  $effect(() => {
    if (connected && !review && !room?.lobby && !sending) controls?.hidePopover();
  });
  $effect(()=>{
    return page.multiplayer && canEmbedWebApp() ? registerRoom(record,control) : undefined;
  });
  const home=untrack(()=>app.fleetNetworkId);
  const device=untrack(()=>app.localId);
  let coEditing = $state(false), probe:ReturnType<typeof setInterval>|undefined;
  const writerId = untrack(()=>hash(JSON.stringify([device,home,record.instance,record.app.id])));
  const editorScope = untrack(()=>hash(JSON.stringify(["co1",home,record.instance,record.app.id,record.app.version,page.bundle?.sha256])));
  // A fleet room is automatic. A Limited device may still be invited to a
  // separate room explicitly. Recheck the roster on every send and receive.
  function eligibleEditor() {
    const role=app.fleetRoleOf(device);
    return !!role && role!=="limited";
  }
  const editors=coEditors({
    scope:editorScope,
    peers:()=>!coEditing || !fileSync || !home || blocked || closed || moving || turns || deviceLock.locked ||
        app.localId!==device || app.fleetNetworkId!==home || !eligibleEditor() || !library.ready || !library.installed.includes(record) ? [] :
        (app.ownedFleet?.members??[]).filter(m=>m.role!=="limited").map(m=>canonicalNodeId(m.device)).filter(id=>!!id && !app.isMe(id)),
    send:(id,data)=>inbox.handoff(id,data),
    deliver:data=>post("coedit",{data}),
  });
  function endEditing(){
    coEditing=false;
    editors.reset();
    clearInterval(probe);
    probe=undefined;
  }
  const transfer=gameHandoff({
    scope:untrack(()=>hash(JSON.stringify([home,record.app.id,record.instance,record.app.version,record.mode]))),
    peers:()=>!home || blocked || app.localId!==device || app.fleetNetworkId!==home ||
      !library.ready || !library.installed.includes(record) ? [] :
      (app.ownedFleet?.members??[]).map(m=>canonicalNodeId(m.device)).filter(id=>!!id && !app.isMe(id)),
    send:(id,data)=>inbox.handoff(id,data),
    available:()=>!!(!simultaneous && !coEditing && frameReady && port && !closed && !moving && !saving && !turns &&
      (storage.status().enabled || fileSync)),
    multiplayer:()=>!!active,
    status:(text,committing)=>{moving=text;committed=!!committing;error="";controls?.hidePopover();},
    async save(signal){
      const original=active ? session?.seat() : undefined;
      if(active && !original)throw Error("Wait for the room to reconnect.");
      social?.mute();
      const id=crypto.randomUUID();
      await checkpointFrame(id,signal);
      while(requests){signal.throwIfAborted();await delay(40);}
      signal.throwIfAborted();
      clearTimeout(flushTimer);clearTimeout(volumeTimer);
      flushTimer=volumeTimer=undefined;
      await pending;
      await storage.flush(remember?lastRoom:undefined);
      await volume.flush();
      signal.throwIfAborted();
      const status=storage.status();
      const save=status.enabled ? hash(storage.read()) : undefined;
      const files=await volume.checkpoint();
      if(status.enabled && (status.pending || status.conflict || storage.read()!==checkpoint))
        throw Error("Resolve saved progress on the other device first.");
      if(!files && (!save || storage.read()==="[]"))throw Error("No progress to move yet. Save the game on the other device first.");
      const seat=active ? session?.seat() : undefined;
      if(JSON.stringify(original)!==JSON.stringify(seat))throw Error("The room changed. Try again.");
      return {save,files,seat};
    },
    async stage(snapshot,signal){
      const {save,seat}=snapshot;
      // Older clients sent a digest even for an empty file index. Empty files
      // and deletions have real entries and must still be checked and moved.
      const files=snapshot.files===hash("[]") ? undefined : snapshot.files;
      // Fetch and verify the package before asking the other game to close.
      await contents;
      signal.throwIfAborted();
      if(files && !(await volume.status()).enabled){
        needsSync="file";
        throw Error("This game uses files. File sync is off on the receiving device.");
      }
      if(save && storage.optedOut()){
        needsSync="progress";
        throw Error("Progress sync is off on the receiving device.");
      }
      if(seat){
        if(!page.multiplayer || !page.dropIn || record.app.signal || !validSeat(seat,limit))
          throw Error("This game can’t resume the live room.");
        openRoom(seat.matching?"match":seat.members[0]===seat.me?"host":"join",seat.code,seat.local,false,seat);
      }
      const until=Date.now()+25000;
      for(;;){
        signal.throwIfAborted();
        if(blocked || closed)throw Error("Game unavailable.");
        if(files)await volume.sync();
        const synced=!files || await volume.checkpoint()===files;
        if(synced && (!save || storage.matches(save)) && (!seat || session?.standbyKey()))break;
        if(Date.now()>until)throw Error("Waiting for matching saves or room access timed out. Check for conflicts.");
        await delay(300);
      }
      signal.throwIfAborted();
      if(files){
        await volume.cache(undefined,signal);
        if(await volume.checkpoint()!==files)throw Error("App files changed. Try again.");
      }
      if((await volume.pin()).length)throw Error("Resolve conflicting files first.");
      signal.throwIfAborted();
      if(save){
        if(!storage.matches(save))throw Error("The save changed. Try again.");
        undoStage=storage.prepareMove(save);
        if(hash(storage.read())!==save || storage.status().conflict)throw Error("The save changed. Try again.");
      }
      staged=storage.read();
      return seat ? session!.standbyKey() : undefined;
    },
    async authorize(key,snapshot){
      if(!!snapshot.seat!==!!active)throw Error("Room changed. Try again.");
      if(snapshot.seat){
        if(!session || !key)throw Error("Room unavailable.");
        await session.authorize(key,snapshot.seat);
      }
      if(await volume.checkpoint()!==snapshot.files || blocked || closed ||
          (snapshot.save && (!storage.status().enabled || !storage.matches(snapshot.save) || hash(storage.read())!==snapshot.save)))throw Error("Game changed. Try again.");
    },
    release(){
      // Detach the sandbox before the peer can start playing. Don't send a
      // departure or elect a replacement host when moving a live seat.
      media.reset();
      port?.close(); port=undefined; frameReady=false;
      session?.yieldSeat(); session=undefined;
      committed=true;choices=undefined;moving="Game moved";
    },
    activate(){
      if(blocked || closed || staged!==storage.read())throw Error("Save changed. Reopen the game.");
      session?.takeSeat();
      undoStage=undefined;
      launchedPlay=target;
      initial=checkpoint=staged;
      handoffLaunch=true;
      offers=[];moving="";choices=[];
    },
    finish:exitGame,
    rollback(outgoing,why){
      moving="";
      error=why;
      if(outgoing)post("resume-play",null);
      else {
        session?.leave();session=undefined;room=undefined;social=undefined;
        undoStage?.();undoStage=undefined;
        offers=[];retryMove=true;
      }
    }
  });
  const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
  let barrier:{id:string;finish:(ok:boolean)=>void}|undefined;
  function checkpointFrame(id:string,signal?:AbortSignal){
    return new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>finish(false),6500);
      const finish=(ok:boolean)=>{
        clearTimeout(timeout);barrier=undefined;
        ok ? resolve() : reject(Error(coEditing ? "The app couldn’t finish saving. Try again." : "The game couldn’t finish saving. Try again."));
      };
      barrier={id,finish};
      signal?.addEventListener("abort",()=>{if(barrier?.id===id)finish(false);},{once:true});
      post("checkpoint",id);
    });
  }
  let closeFailed=$state(false);
  $effect(()=>back ? registerInlinePage(record,async()=>{
    if(closed || moving || barrier || saving)throw Error("Wait for the current save or move to finish.");
    await saveAndClose();
    if(closeFailed)throw Error("The app could not save. Review it before closing.");
  }) : undefined);
  async function saveAndClose(){
    if(!back || closed || moving || barrier || saving)return;
    if((!remember && !coEditing) || !port || !frameReady || blocked || turns)return back();
    saving=true;closeFailed=false;error="";
    try{
      await checkpointFrame(crypto.randomUUID());
      if(closed)return;
      flush();
      await Promise.race([pending,delay(1800)]);
      if(!closed)back();
    }catch(e){
      post("resume-play",null);
      closeFailed=true;
      error=String(e);
    }finally{saving=false;}
  }
  let offers=$state.raw<Offer[]>([]),moving=$state(""),retryMove=$state(false),checking=$state(false);
  let needsSync=$state<"file"|"progress">();
  let canSkipCheck=$state(false);
  let offHandoff:ReturnType<typeof listenForPlayer>|undefined;
  let undoStage:(()=>void)|undefined;
  let staged="",committed=$state(false),fileSync=false;
  function exitGame(){
    if(closed)return;
    if(back)back();
    else if(isTauri())void closeThisWindow();
    else window.close();
  }
  function sourceLabel(id:string){
    return app.machineByAnyId(id)?.label ||
      app.ownedFleet?.members.find(m=>canonicalNodeId(m.device)===id)?.label || "another device";
  }
  async function enableAndCheck(){
    if(!needsSync || saving || closed || blocked)return;
    saving=true;
    try{
      if(needsSync==="file"){
        await volume.sync(true);
        conflicts=await volume.pin();
        filesReady=true;
      }else await storage.configure(true);
      await discover();
    }catch(e){error=e instanceof Error ? e.message : String(e);}
    finally{saving=false;}
  }
  async function discover(){
    if(checking || closed)return;
    checking=!simultaneous;retryMove=false;needsSync=undefined;error="";
    let slow:ReturnType<typeof setTimeout>|undefined;
    try{
      const data=filesReady ? await volume.status() : undefined;
      fileSync=!!data?.enabled;
      const progress=storage.status();
      if(!closed && home && record.instance && progress.available){
        offHandoff??=listenForPlayer(msg=>{
          if (msg?.thread!=="own" || blocked || typeof msg.data!=="string") return;
          if (msg.data.startsWith("co1/")) editors.receive(msg.device,msg.data);
          else if(!simultaneous)void transfer.handle(msg.device,msg.data);
        },"allmystuff://game-handoff");
        if(!await offHandoff.ready){
          offHandoff();offHandoff=undefined;
          if(!simultaneous)throw Error("Couldn’t listen for running games. Try again.");
          error="Editing locally. Reopen to reconnect live edits.";
        }
        if(closed)return;
        if(!simultaneous && (!storage.optedOut() || fileSync)){
          // Keep the short check for ordinary pages without a synced save.
          const extended=!!page.multiplayer || !!(data?.enabled && data.files.length) ||
            (progress.enabled && progress.choices.length>0);
          if(extended)slow=setTimeout(()=>canSkipCheck=true,650);
          offers=await transfer.find(extended);
          if(blocked){retryMove=true;return;}
        }
      }
      if(!closed && !offers.length){
        const options=await storage.open();
        initial=checkpoint=storage.read();
        if(!simultaneous && !options.length)recentFlight();
        choices=options;
      }
    }catch(e){
      error=String(e);retryMove=true;
    }finally{clearTimeout(slow);canSkipCheck=false;checking=false;}
  }
  $effect(()=>{if(blocked){transfer.stopFinding();transfer.cancel();}});
  onMount(()=>{
    const stopListening=page.multiplayer ? listenForPlayer(checkPlayer) : undefined;
    const stopWatching=page.dropIn && !turns ? volume.onSyncOff(()=>{
      if(!fileSync)return;
      fileSync=false;
      if(coEditing){
        clearInterval(probe);
        probe=undefined;
        editors.reset();
        post("coedit",{enabled:false});
      }
    }) : undefined;
    // Chat games start in an isolated frame with only their shared position.
    if (turns) choices=[];
    else if (canEmbedWebApp()) void (async()=>{
      // Prepare the immutable package during discovery. Only the gated frame
      // below can run it, after the save and takeover decisions are settled.
      // The await block (or takeover) still owns reporting any failure.
      void contents?.catch(()=>{});
      try {await volume.sync();} catch(e){error="Couldn’t sync app files. "+String(e);}
      try {conflicts=await volume.pin();filesReady=true;} catch(e){error="Storage unavailable. "+String(e);}
      if(!closed)await discover();
    })();
    const finish = () => { social?.mute(); if (flushTimer) flush(); if(volumeTimer)flushFiles(); };
    const hidden = () => { if (document.hidden) {finish();} else if (!blocked) void turns?.refresh(); };
    document.addEventListener("visibilitychange",hidden);
    window.addEventListener("pagehide",finish);
    return ()=>{
      document.removeEventListener("visibilitychange",hidden);
      window.removeEventListener("pagehide",finish);
      closed=true;
      finishFeed("ask");
      media?.reset();
      clearTimeout(returnTimer);
      barrier?.finish(false);
      endEditing();offHandoff?.();transfer.close();
      stopWatching?.();
      port?.close();
      stopListening?.();
      turns?.close();
      finish();
      session?.leave();
    };
  });
</script>

<section class="page-app">
  <AppMedia bind:this={media} name={record.app.name} frame={currentFrame}
    available={!!currentFrame && !blocked && !moving && !saving && !turns && !app.settingsOpen && !feedPrompt}
    scope={mediaScope(record,app.fleetNetworkId,app.localId,sourceOf(library,record)?.pin)}/>
  {#if feedPrompt}
    <dialog class="feed" use:showFeed aria-labelledby="feed-title" oncancel={()=>finishFeed("ask")}>
      <small>AllMyStuff · Data feed</small>
      <h3 id="feed-title">Allow {record.app.name} to refresh {feedPrompt.label.toLowerCase()} data?</h3>
      <p>{feedPrompt.disclosure}</p>
      <p>AMS remembers your choice on this device. Change it in App settings.</p>
      <div>
        <button class="btn" onclick={()=>finishFeed("off")}>Keep off</button>
        <button class="btn primary" onclick={()=>finishFeed("allow")}>Allow feed</button>
      </div>
    </dialog>
  {/if}
  <AppSessionAccess bind:this={appSession} name={record.app.name}/>
  <AppExport bind:this={exporter}/>
  {#if back}
    <div class="edge" use:movable={"left"} style:--tab-offset={tabOffset("left")}>
      <button class="float back" aria-label="Back" title="Back" disabled={saving} onclick={saveAndClose}>
        <span><Icon name="back" size={21} /></span>
      </button>
      <button class="float reload" aria-label="Refresh" title="Refresh this app and connections"
        disabled={app.refreshing} aria-busy={app.refreshing} onclick={() => void app.restartNetwork()}>
        <span><Icon name="refresh" size={16}/></span>
      </button>
    </div>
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
    <div class="room-tray" use:movable={"right"} style:--tab-offset={tabOffset("right")}>
      <button class="float room" class:active aria-label={coEditing ? "Co-Editing" : "Play together"} title={coEditing ? "Co-Editing" : "Play together"} popovertarget="game-room">
        {#if room?.reconnecting}<b class="mesh-hint" role="status">Reconnecting…</b>
        {:else if suggest}<b class="mesh-hint">Stay connected?</b>{/if}
        <span><Icon name="users" size={19} /></span>
      </button>
      {#if social && connected && !blocked}
        {#key social}
          <GameChat bind:this={socialPanel} {social} {participants}/>
        {/key}
      {/if}
    </div>
    <div id="game-room" popover="auto" bind:this={controls}>
      <div class="row">
        <strong>{coEditing ? "Co-Editing" : "Play together"}</strong>
        <button class="btn small" aria-label={coEditing ? "Close Co-Editing" : "Close game room"} popovertarget="game-room" popovertargetaction="hide"><Icon name="close" size={16}/></button>
      </div>
      <div class="play">
        {#if blocked}
          <span>Room connections are off</span>
        {:else if !active || room?.search}
          <RoomOptions {record} {room} {coEditing} invitation={destination} bind:code host={()=>run({action:"host",lobby:true})}
            {live} turns={supportsTurns ? startTurns : undefined} initial={target?.thread} busy={sending}
            join={value=>{if (room?.search) session?.leave();run({action:"join",code:value});}}
            match={route=>run({action:"match"}, route)} choose={id=>session?.choose(id)}
            invite={live && mayShare(record) ? invite : undefined} stop={()=>run({action:"leave"})}/>
        {:else if room}
          {#if room.code && picking}
            <button class="btn small" onclick={()=>picking=false}><Icon name="back"/>{coEditing ? "Back to room" : "Back to game"}</button>
            <PlayFriends {record} {invite} busy={sending} excluded={seats.filter(s=>participants.some(p=>p.id===s.id)).map(s=>s.thread)}/>
          {:else}
            {#if sending}<p role="status">Preparing invitation…</p>
            {:else if room.search===undefined && !connected && !waiting.length && !review}
              <p role="status">{room.status}</p>
            {/if}
            {#if room.members>0}
              <div class="count">{record.app.name}<small>{room.members} of {limit} {coEditing ? "people" : "players"}</small></div>
              {#if socialPanel && connected}
                <button class="btn" onclick={()=>socialPanel?.open()}><Icon name="rooms"/>{coEditing ? "Chat & voice" : "Game chat & voice"}</button>
              {/if}
              <div class="seat"><Icon name={coEditing ? "users" : "game"}/>You<small>{room.hosting ? "Host" : coEditing ? "Editing" : "Playing"}</small></div>
              {#each participants as p (p.id)}
                <div class="seat"><span class="presence" class:online={p.connected}></span>{p.name}
                  <small>{p.connected ? room.lobby ? "Ready" : p.id===room.session?.host ? "Host" : "Connected" : room.reconnecting ? "Reconnecting…" : "Connecting…"}</small>
                </div>
                {#if p.connected && p.mesh && !room.lobby}
                  {@const mesh = p.mesh}
                  {#if mesh.offer}
                    <section class="mesh-offer" aria-label={"Stay connected with "+p.name}>
                      <strong><Icon name="mesh" size={18}/>Stay connected?</strong>
                      <small>{coEditing ? "You can join a new mesh to find each other in Devices after this session." : "Both players can join a new mesh to find each other in Devices after this game."} No fleet access is granted.</small>
                      {#if meshBlock || mesh.error}<small role="alert">{meshBlock || mesh.error}</small>{/if}
                      <div class="row">
                        {#if mesh.busy}<small role="status">Joining…</small>
                        {:else}
                          {#if mesh.interested && !mesh.error}
                            <small role="status">Waiting for {p.name}…</small>
                          {:else}
                            <button class="btn primary" disabled={!!meshBlock} onclick={()=>mesh.agree(joinMesh)}>
                              {mesh.error ? "Retry" : mesh.invited ? "Join together" : "Join mesh"}
                            </button>
                          {/if}
                          <button class="btn" onclick={()=>mesh.skip()}>{mesh.interested ? "Cancel" : "Not now"}</button>
                        {/if}
                      </div>
                    </section>
                  {:else if mesh.joined || mesh.shared}
                    <small class="mesh-connected"><Icon name="mesh" size={15}/>Shared mesh{mesh.joined ? " · "+mesh.proposal : ""}</small>
                  {:else if mesh.waiting}
                    <small role="status">{coEditing
                      ? (mesh.peerFailed ? "You joined. They couldn’t connect." : "You joined. Waiting for them…")
                      : (mesh.peerFailed ? "You joined. The other player couldn’t connect." : "You joined. Waiting for the other player…")}</small>
                  {/if}
                {/if}
              {/each}
            {/if}
            {#each waiting as s (s.thread)}
              <div class="seat" role="status"><span class="presence"></span>Waiting for {s.title}…</div>
            {/each}
            {#if room.lobby && room.hosting && !review}
              <button class="btn primary" disabled={!connected || connected!==room.members-1 || sending}
                onclick={()=>run({action:"start"})}><Icon name={coEditing ? "users" : "game"}/>{coEditing ? "Start co-editing" : "Start game"}</button>
            {:else if room.lobby && !room.hosting}<small>Waiting for the host to start</small>{/if}
            {#if room.code}
              {@const number = room.code}
              {#if mayShare(record) && room.members<limit && !review}
                <button class="btn" disabled={sending} onclick={()=>picking=true}>
                  <Icon name="add" size={17}/>{waiting.length || connected ? coEditing ? "Invite someone else" : "Invite another player" : "Invite"}
                </button>
              {/if}
              <details open={!seats.length && !sending && !connected}>
                <summary>More ways to connect</summary>
                <InviteCode value={appLink(record.app,"join",number)}/>
                <button class="btn" onclick={async()=>{
                  try { await navigator.clipboard.writeText(appLink(record.app,"join",number)); copied=true; }
                  catch { error="Share the number with your guest."; }
                }}>{copied ? "Copied" : "Copy link"} · {number}</button>
              </details>
            {/if}
            {#if room.qr}
              <InviteCode expanded value={room.qr.show} scan={room.qr.scan} accept={text=>session?.scan(text)}/>
            {/if}
            {#if !review}
              <button class="btn small" onclick={()=>run({action:"leave"})}>{!connected && (waiting.length || sending) ? "Cancel" : "Leave"}</button>
            {/if}
          {/if}
        {/if}
        {#if verifying}
          <div role="status">Checking invitation…</div>
        {:else if review}
          {@const request=review}
          <div class="row status" role="status">
            <span>{room?.status}{room?.binding ? coEditing ? " · Unverified guest" : " · Unverified player" : ""}</span>
            <button class="btn primary" onclick={()=>run({action:"accept",request})}>Accept</button>
            <button class="btn" onclick={()=>run({action:"decline",request})}>Decline</button>
          </div>
        {:else if room?.ended && room.status!=="Left room"}<small role="status">{room.status}</small>{/if}
        {#if error}<small class="error">{error}</small>{/if}
      </div>
    </div>
  {/if}
  {#if error && !retryMove}
    <p role="alert">{error}
      {#if closeFailed && back}<button class="btn small" onclick={back}>Close with last save</button>{/if}
    </p>
  {/if}
  {#if moving}
    <section class="moving resume" role="status">
      <AppIcon id={appIcon(record.app)} size={50} />
      <h3>{moving}</h3>
      {#if !committed}<button class="btn" onclick={()=>transfer.cancel("Transfer cancelled.")}>Cancel</button>{/if}
    </section>
  {/if}
  {#if checking}
    <section class="resume">
      <AppIcon id={appIcon(record.app)} size={50} />
      <p role="status">Checking your devices…</p>
      {#if canSkipCheck}<button class="btn" onclick={transfer.stopFinding}>Open here without waiting</button>{/if}
    </section>
  {:else if retryMove}
    <section class="resume takeover" aria-label="Resume game">
      <AppIcon id={appIcon(record.app)} size={50} />
      <h3>{needsSync ? "Sync to continue" : "Couldn’t resume " + record.app.name}</h3>
      {#if error}<p role="alert">{error}</p>{/if}
      {#if needsSync}
        <p>{needsSync==="file" ? "This app’s files and databases" : "This app’s saved progress"} will sync with your fleet.</p>
        <button class="btn primary" disabled={saving} onclick={enableAndCheck}>Turn on {needsSync} sync</button>
      {/if}
      <button class="btn" class:primary={!needsSync} disabled={saving} onclick={discover}>Check again</button>
      <button class="btn" disabled={saving} onclick={exitGame}>Back</button>
    </section>
  {:else if offers.length}
    <section class="resume takeover" aria-label="Move game" inert={!!moving}>
      <AppIcon id={appIcon(record.app)} size={50} />
      <h3>{offers.length===1 ? "Take control from "+sourceLabel(offers[0].device)+"?" : "Where are you playing?"}</h3>
      <p>Save and close {record.app.name} there, then resume here.{offers.length===1 && offers[0].multiplayer ? " AMS will reconnect you to the same room." : ""}</p>
      {#each offers as offer}
        <button class="btn primary" disabled={!!moving} onclick={()=>transfer.take(offer)}>
          <Icon name="monitorPhone" size={18}/>{offers.length===1 ? "Take control" : sourceLabel(offer.device)}
        </button>
      {/each}
      <button class="btn" disabled={!!moving} onclick={exitGame}>Cancel</button>
    </section>
  {:else if conflicts.length}
    <section class="resume" aria-label="Conflicting app files">
      <AppIcon id={appIcon(record.app)} size={50}/>
      <h3>Which version do you want to keep?</h3>
      <p>{dataName(conflicts[0][0].path)} · This choice replaces other versions in your fleet.</p>
      {#each conflicts[0] as choice}
        {@const name=app.isMe(choice.device) ? "This device" : app.machineByAnyId(choice.device)?.label || choice.device.slice(0,10)}
        <button class="btn choice" disabled={saving} onclick={()=>resolveFile(choice.id)}>
          <Icon name="monitorPhone" size={22}/>
          <span>{name}<small>{choice.removed ? "Deleted" : bytesLabel(choice.bytes)} · {new Date(choice.at).toLocaleString()}</small></span>
          <Icon name="next" size={17}/>
        </button>
      {/each}
      <button class="btn" disabled={saving} onclick={()=>resolveFile()}>Turn off file sync here</button>
    </section>
  {:else if choices?.length}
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
  {:else if previousRoom && !target && !destination && !blocked}
    <section class="resume" aria-label="Recent game room">
      <AppIcon id={appIcon(record.app)} size={50}/>
      <h3>Return to your game?</h3>
      <p>{record.app.name} · Request to join your last room if it’s still open.</p>
      <button class="btn primary" onclick={()=>recentRoom("rejoin")}>Rejoin room</button>
      <button class="btn" onclick={()=>recentRoom("solo")}>Play solo</button>
    </section>
  {:else if canEmbedWebApp() && choices}
    {#await contents}
      <p role="status">
        {#if received === undefined || !page.bundle}Opening {record.app.name}…
        {:else if received === 0}Looking for a copy of {record.app.name}…
        {:else if received === page.bundle.bytes}Verifying {record.app.name}…
        {:else}Downloading {record.app.name}… {bytesLabel(received)} of {bytesLabel(page.bundle.bytes)}{/if}
      </p>
    {:then files}
      {#key frameVersion}
        <iframe bind:this={currentFrame} use:watchWidget={{record,library}} title={record.app.name} sandbox="allow-scripts" referrerpolicy="no-referrer"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'"
          srcdoc={pageDocument(page.html, initial,files ? loader : "", snapshot, handoffLaunch)} onload={e=>attach(e.currentTarget as HTMLIFrameElement, files)}></iframe>
      {/key}
    {:catch reason}
      <p role="alert">{String(reason)}</p>
      <button class="btn" onclick={()=>{received=undefined;retry++;}}>Retry</button>
    {/await}
  {:else if !canEmbedWebApp()}
    <p>Open this app in the AMS web app on this device.</p>
  {/if}
</section>
<style>
  .feed {width:min(26rem,92vw);padding:1.35rem;border-radius:1.25rem;border:1px solid var(--line);background:var(--surface);color:var(--ink);overflow-wrap:anywhere}
  .feed::backdrop{background:#04041099}
  .feed small{color:var(--accent);font-weight:650}
  .feed h3{font-size:1.25rem;line-height:1.24;margin:.7rem 0}
  .feed p{color:var(--ink-soft);margin:.75rem 0}
  .feed div{display:flex;gap:.5rem;justify-content:flex-end;flex-wrap:wrap;margin-top:1.25rem}
  .takeover {background:color-mix(in srgb,var(--surface) 90%,transparent);border:1px solid var(--line);border-radius:1.6rem;width:calc(100% - 2rem);padding:2rem 1.5rem;box-shadow:0 12px 40px #0003;}
  .takeover h3 {font-size:1.28rem;margin:.2rem 0;overflow-wrap:anywhere;}
  .takeover .btn {width:100%;justify-content:center;min-height:44px;}
  .takeover .primary {margin-top:.35rem;}
  .moving {position:absolute;inset:0;z-index:15;background:var(--surface);align-content:center;min-width:100%;border-radius:0;}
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
    --game-tab-size:44px;
    --game-tab-default:calc(38px + var(--game-tab-size));
    --game-tab-top:calc(var(--safe-top) + var(--game-tab-default));
    position:relative; isolation:isolate; height:100%; min-height:0; overflow:auto;
    display:flex; flex-direction:column; flex:1;
    padding:var(--safe-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
  .edge, .room-tray {
    position:absolute; z-index:1;
    top:clamp(var(--safe-top), var(--drag-top, calc(var(--safe-top) + var(--tab-offset, var(--game-tab-default)))),
      100% - var(--tab-height,var(--game-tab-size)) - env(safe-area-inset-bottom));
  }
  .edge {left:env(safe-area-inset-left); --tab-height:calc(2 * var(--game-tab-size))}
  .float {
    display:grid; place-items:center; width:var(--game-tab-size); height:var(--game-tab-size);
    background:transparent; border:0; padding:0; touch-action:none; user-select:none;
  }
  .edge .float {justify-items:start}
  .room-tray {right:env(safe-area-inset-right);display:grid;justify-items:end;}
  .room-tray :global(.tools .tab) {touch-action:none;user-select:none}
  .room-tray:has(:global(.tools)) {--tab-height:calc(2 * var(--game-tab-size))}
  .room-tray:has(:global(.tools .tab + .tab)) {--tab-height:calc(3 * var(--game-tab-size) + 1px)}
  .room {position:relative;justify-items:end;}
  .float span {
    display:grid; place-items:center; height:36px;
    color:rgb(255 255 255 / .82); background:rgb(10 9 20 / .24);
    border:1px solid rgb(255 255 255 / .22); box-shadow:0 1px 4px #0002;
  }
  .edge span {width:22px; border-radius:0 18px 18px 0; border-left:0;}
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
  .mesh-hint {
    position:absolute; right:31px; padding:.55rem .7rem; white-space:nowrap; font-size:.82rem;
    border-radius:1rem; background:#172035ef; color:#a6eaff; animation:hint 8s forwards;
  }
  .page-app:has(#game-room:popover-open) .mesh-hint {display:none}
  @keyframes hint {0%,85% {opacity:1} 100% {opacity:0;visibility:hidden}}
  .mesh-offer {display:grid; gap:.55rem; padding:.8rem; border-radius:.9rem; background:#4acbff12; border:1px solid #4acbff45}
  .mesh-offer strong,.mesh-connected {display:flex;gap:.4rem;align-items:center;color:#92dcff}
  .mesh-offer small {line-height:1.4}
  .mesh-offer button {flex:1;justify-content:center}
  .mesh-offer small[role=alert] {color:var(--warn)}
  #game-room {
    --room-top:calc(var(--title-inset,0px) + var(--game-tab-top) + var(--game-tab-size));
    margin:0; inset:var(--room-top) calc(env(safe-area-inset-right) + 8px) auto auto;
    width:min(24rem,calc(100vw - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)));
    max-height:calc(100dvh - var(--room-top) - 10px - env(safe-area-inset-bottom));
    overflow:auto; padding:1rem; background:var(--surface); color:var(--ink);
    border:1px solid var(--line); border-radius:1rem; box-shadow:0 .6rem 2rem #0006;
  }
  .row {display:flex;align-items:center;flex-wrap:wrap;gap:.5rem;}
  .play {display:grid;grid-template-columns:minmax(0,1fr);gap:.65rem;margin-top:.85rem;overflow-wrap:anywhere}
  .play p {margin:.3rem 0;color:var(--ink-soft)}
  .play summary {cursor:pointer;padding:.5rem 0;color:var(--ink-soft);font-size:.88rem}
  .count,.seat {display:flex;align-items:center;gap:.6rem;font-weight:650}
  .seat {background:var(--surface-2);border-radius:.8rem;padding:.7rem}
  .play small {color:var(--ink-soft);font-weight:400}
  .seat small,.count small {margin-left:auto;flex-shrink:0}
  .presence {width:.55rem;height:.55rem;border-radius:50%;background:#a6a2b6;flex-shrink:0}
  .presence.online {background:#5ce5b0}
  .play .error {color:var(--warn,#ffd47e)}
  strong {margin-right:auto;font-size:1.08rem;}
  .page-app > p {margin:1rem 3.25rem;overflow-wrap:anywhere;}
  .status {font-size:.85rem;color:var(--ink-soft);overflow-wrap:anywhere;}
  .status:has(button) span {flex-basis:100%;color:var(--ink);font-size:1rem;font-weight:600;}
  .status button {flex:1;justify-content:center;}
  iframe {display:block;flex:1;width:100%;min-height:0;border:0;background:white;}
</style>
