<script lang="ts">
  import { appOptions, builtInKey } from "../../app-options.svelte";
  import { chatColorStyle } from "../../chat-colors";
  import EmojiPicker from "../EmojiPicker.svelte";
  import { continuation, fileCaption, fileGroups, updatePrefix } from "../../chat-followups";
  import ChatMenu from "./ChatMenu.svelte";
  import { callInvite, callPreview, invitedRoom } from "../../chat-call";
  import AppIcon from "./AppIcon.svelte";
  import MeshInvitation from "./MeshInvitation.svelte";
  import WallpaperEditor from "./WallpaperEditor.svelte";
  import AppWallpaper from "./AppWallpaper.svelte";
  import {intent as libraryIntent,host as libraryHost} from "../../domain-library";
  function libraryCard(text:string) {
    if(!text.startsWith("https://allmystuff.works/app/#library?") && !text.startsWith("https://allmystuff.works/library/"))return;
    try{return libraryIntent(text);}catch{return;}
  }
  import { describe, feedTitle, readWallpaperCard, wallpaperPreview } from "../../wallpaper-feed";
  let wallpaper:ReturnType<typeof WallpaperEditor>;
  function shareWallpaper(to: Conversation) {
    wallpaper.open(library.activeLayout, undefined, {
      title:to.title, send:async text=>{
        if (current?.key !== to.key) throw Error("This conversation changed. Open Share again.");
        await inbox.send(address(current),text);
      },
    });
  }
  import { readMeshCard } from "../../mesh-card";
  import AppInvitation from "./AppInvitation.svelte";
  import GameInvitation from "./GameInvitation.svelte";
  import TurnCard from "./TurnCard.svelte";
  import { gamesInChat, turnPreview } from "../../game-turns";
  import {readShortcut, shortcutPreview, shortcutTitle, type AppShortcut} from "../../task-navigation";
  function openShortcut(target: AppShortcut) {
    if (target.page !== "settings") return app.openTask(target.page);
    if (target.settingsFor) return app.openAppSettings(builtInKey(target.settingsFor));
    if ((target.panel === "always_on" && (isMobile() || app.browserWorkspace)) ||
        (target.panel === "files" && isMobile() && !app.browserWorkspace)) {
      app.toast("warn", "That settings panel is available on desktop. Opening Settings.");
      return app.openSettings();
    }
    app.openSettings(target.panel);
  }
  import {readChatInvitation,appCardPreview,readParcel,sameInvitation,audienceMatches,compareVersions,appIcon,invitedGameRoom} from "../../fleet-apps";
  import {reviewParcel} from "../../app-sharing";
  import {cacheReviewedBundle} from "../../bundle-cache";
  import {declineGame,declined,openInvitation} from "../../play-together";
  import type {AppLibrary} from "../../app-library.svelte";
  let {library,chatApp,openChatApp}:{library:AppLibrary;openChatApp:(id:string,link?:string)=>void;chatApp:(filter:string,selected:string,author?:string,thread?:string)=>void}=$props();
  import ChatText from "../ChatText.svelte";
  import { tick, untrack, onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import { address, reactionCounts, type ChatHit, type ChatLine, type Conversation, type PendingAttachment } from "../../chat";
  import { isMobile, isTauri, localFilePreview, onNativeFileDrag, pickFilesToShare } from "../../tauri";
  import ChatDetails from "./ChatDetails.svelte";
  import ChatOffer from "./ChatOffer.svelte";
  import ChatResource from "./ChatResource.svelte";
  import ChatGallery from "./ChatGallery.svelte";
  import { ChatMedia, setChatMedia } from "../../chat-media.svelte";
  import ChatAttachment from "./ChatAttachment.svelte";
  import HomeActions from "./HomeActions.svelte";
  import ChatPhotoPicker from "./ChatPhotoPicker.svelte";
  import { preparePhotos } from "../../browser/chat-photos";
  import { humanBytes } from "../../types";
  import { FEATURE_CHAT } from "../../types";
  import Icon from "./Icon.svelte";

  import ConnectFleet from "./ConnectFleet.svelte";
  import { chatChoices } from "../../fleet-finder";

  const media = setChatMedia(new ChatMedia());
  let connecting = $state<"find" | "number" | null>(null);
  let query = $state("");
  let openDevices = $state("");
  let group = $state(false);
  let name = $state("");
  let chosen = $state<string[]>([]);
  let expanded = $state(false);
  let menu = $state(false);
  let busy = $state(false);
  let error = $state("");
  let fetchingApp = $state("");
  async function downloadApp(line: ChatLine) {
    if (fetchingApp) return;
    fetchingApp = line.id;
    error = "";
    try {
      const {entry, body} = await reviewParcel(line);
      if (current?.key !== line.thread) return;
      const installed = library.installed.find(r=>r.app.id===entry.app.id);
      if (library.ready && installed && sameInvitation(installed,entry)) {
        await cacheReviewedBundle(installed);
        if (current?.key !== line.thread || !library.ready) return;
        const ready = library.installed.find(r => r.app.id === entry.app.id);
        if (!ready || !sameInvitation(ready,entry)) throw Error("The app changed. Review the package again.");
        if (!openInvitation(ready,line,entry.link)) openChatApp(entry.app.id,entry.link);
      } else chatApp("package",body,line.author,line.thread);
    } catch (e) { error = e instanceof Error ? e.message : String(e); }
    finally { fetchingApp = ""; }
  }
  let input = $state<HTMLTextAreaElement>();
  let composer = $state<HTMLElement>();
  let log = $state<HTMLDivElement>();
  let layoutWidth = $state(0);
  let logHeight = $state(0);
  let follow = true;
  let lastKey = "";
  const current = $derived(inbox.active);
  const key = $derived(group ? "new" : current?.key ?? "");
  const latest = $derived(new Map(inbox.latest.map(m => [m.thread,m])));
  const fleets = $derived(inbox.threads.filter(t=>t.kind==="fleet"));
  const clock = new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit"});
  const date = new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric"});
  const stamp = (at:number) => new Date(at).toDateString() === new Date().toDateString() ? clock.format(at) : date.format(at);
  const initials = (s:string) => s.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase();
  const label = (t:Conversation) => t.kind==="group" ? "Group" : t.key==="own" ? "Your fleet" : "Fleet";
  const last = (t:Conversation) => latest.get(t.key);
  const newMeshChat = (t:Conversation) => !last(t) && (t.key.startsWith("fleet:mesh:") || t.unavailable==="upgrade");
  let filter=$state<"All"|"Unread"|"Saved"|"Archived">("All");
  let searchBox=$state<HTMLInputElement>();
  let within=$state("");
  let hits=$state.raw<ChatHit[]>([]);
  let moreHits=$state(false);
  let searching=$state(false);
  let searchSeq=0;
  let popup=$state<{message?:ChatLine;anchor:DOMRect;thread:string}>();
  let replying=$state<ChatLine>();
  let updating=$state(false);
  let editing=$state<ChatLine>();
  let editText=$state("");
  const draft = $derived(editing?editText:inbox.drafts[key] ?? "");
  let fetching=$state(false);
  let showLatest=$state(false);
  let highlighted=$state("");
  let firstUnread=$state("");
  let holding:ReturnType<typeof setTimeout>|undefined;
  const full=$derived(inbox.supportsChanges && !!current && current.unavailable!=="upgrade" && !group);
  const prefs=$derived(inbox.prefs[key]??{});
  const unreadFor=(t:Conversation)=>inbox.unread[t.key];
  const pin=(t:Conversation)=>Number(inbox.prefs[t.key]?.pin)||0;
  const rows = $derived.by(()=>{
    const term=query.trim().toLowerCase();
    if(filter==="Saved"||within)return [];
    return inbox.threads.filter(t=>{
      const archived=inbox.prefs[t.key]?.archive==="1";
      if(!term && (filter==="Archived")!==archived)return false;
      if(filter==="Unread"&&!unreadFor(t))return false;
      return [t.title,t.hint,label(t),!inbox.supportsChanges?last(t)?.text:"",...t.peers.map(p=>p.label)].join(" ").toLowerCase().includes(term);
    }).sort((a,b)=>pin(b)-pin(a)||(last(b)?.at??0)-(last(a)?.at??0)||Number(newMeshChat(a))-Number(newMeshChat(b)));
  });
  const mark=(t:Conversation)=>pin(t)?"Pinned":newMeshChat(t)?"On your meshes":last(t)?"Messages":"Available";
  const showResults=$derived(inbox.supportsChanges && (!!query.trim() || filter==="Saved"));

  async function search(text:string,saved:boolean,thread:string,n:number,before?:number){
    try{
      const result=await inbox.search(text,saved,thread||undefined,before);
      if(n!==searchSeq)return;
      hits=before?[...hits,...result]:result;moreHits=result.length===40;
    }catch(e){if(n===searchSeq)error=String(e);}
    finally{if(n===searchSeq)searching=false;}
  }
  $effect(()=>{
    const text=query.trim(), saved=filter==="Saved", thread=within;
    // Changes to the archive (including unsaving a hit) invalidate the results.
    void inbox.latest;
    const n=++searchSeq;hits=[];moreHits=false;searching=showResults;
    if(!showResults)return;
    const timer=setTimeout(()=>void search(text,saved,thread,n),180);
    return ()=>clearTimeout(timer);
  });
  function findHere(){
    within=key;filter="All";query="";expanded=false;
    void tick().then(()=>searchBox?.focus());
  }
  function options(el:EventTarget|null,message?:ChatLine){
    if(!full || !(el instanceof Element) || message?.deleted)return;
    popup={anchor:el.getBoundingClientRect(),message,thread:key};
  }
  function resetComposer(){
    editing=replying=undefined;editText="";updating=false;
  }
  function compose(mode:"reply"|"edit"|"update",m:ChatLine){
    resetComposer();
    if(mode==="edit"){editing=m;editText=m.text;}
    else { replying=m; updating=mode==="update"; }
    detailsOpen=false;
    void tick().then(()=>input?.focus({preventScroll:true}));
  }
  function write(value:string){
    if(editing)editText=value;
    else inbox.draft(key,value);
  }
  async function jump(id="",thread=key){
    const t=inbox.threads.find(t=>t.key===thread);
    if(!t)return;
    detailsOpen=false;
    if(key!==thread || !expanded)await choose(t);
    if(inbox.selected!==thread)return;
    follow=!id;highlighted=id;
    if(!id||!lines.some(m=>m.id===id))await inbox.jump(id);
    if (id) highlighted=id=games.hidden.get(id) ?? id;
    await tick();
    if(!id && log){log.scrollTop=log.scrollHeight;showLatest=false;}
    else {
      const el=log?.querySelector<HTMLElement>('[data-id="'+id+'"]');
      el?.scrollIntoView({block:"center"});
    }
  }
  function scrolled(){
    if(!log || fetching)return;
    follow=!shown.length || log.scrollHeight-log.scrollTop-log.clientHeight<64;
    showLatest=!follow;
    if(log.scrollTop<80 && !follow && inbox.hasOlder && !detailsOpen)void older();
  }
  $effect(()=>{
    void key;
    media.close();media.last="";
    resetComposer();popup=undefined;highlighted="";showLatest=false;offering=detailsOpen=false;
  });
  const lines = $derived(inbox.messages);
  const isMine=(m:ChatLine)=>app.isMe(m.author) || (current?.key!=="own" && inbox.ownDevices.has(m.author));
  const selectedGroup = $derived(latest.get(key)?.group);
  const canConnectByNumber = $derived(current?.unavailable!=="upgrade" ||
    current.peers.some(p => app.machineByAnyId(p.id)?.features?.includes(FEATURE_CHAT)));
  const needsUpdate = $derived(current?.kind === "fleet" && (isTauri() || app.browserWorkspace)
    ? current.peers.filter(p => {
        const features = app.machineByAnyId(p.id)?.features;
        return p.online && ((features?.length && !features.includes(FEATURE_CHAT)) || (inbox.encryptedChat && !inbox.securePeers.includes(p.id)));
      })
    : []);
  const destination=$derived(app.taskLocation.page==="rooms" ? app.taskLocation.selected : undefined);
  const recipient=$derived(destination && inbox.readyForNavigation ? inbox.threads.find(t=>t.key===destination) : undefined);
  const waitingForChat=$derived(!!destination && !recipient);
  export function back() {
    if (waitingForChat) {
      app.taskLocation.selected=undefined;
      expanded=false;
      return true;
    }
    if (detailsOpen) { detailsOpen = false; return true; }
    if (!expanded) return false;
    expanded = false;
    menu = false;
    return true;
  }
  const call = $derived(app.calls.find(c => c.thread === key));

  $effect(()=>{
    if(!destination && !group && !current && rows.length && !query && !within && filter==="All") {
      const first=rows[0];
      untrack(()=>void inbox.select(first));
    }
  });
  $effect(()=>{
    const t=current;
    void expanded;
    void logHeight;
    if (!t || t.unavailable==="upgrade" || destination || group || detailsOpen || inbox.around || showLatest || connecting || offering || !inbox.attentive() || app.settingsOpen || !layoutWidth || !log?.clientWidth) return;
    inbox.reading=t.key;
    if(lines.length && !fetching && !inbox.loading && inbox.historyReady) untrack(()=>inbox.read(t.key));
    return ()=>{inbox.reading="";};
  });
  $effect(()=>{
    // A second window can receive the destination before its Chat update.
    // Only the destination and account readiness should trigger this refresh.
    if(destination && inbox.readyForNavigation)untrack(()=>{
      if(!recipient)void inbox.refresh();
    });
  });
  $effect(()=>{
    const row=recipient;
    if(!row)return;
    untrack(()=>{
      query=within="";
      filter=inbox.prefs[row.key]?.archive==="1" ? "Archived" : "All";
      connecting=null;
      popup=undefined;
      void choose(row,true);
    });
  });
  $effect(()=>{
    const box=log;
    const id=key;
    void lines.length;
    void logHeight;
    void layoutWidth;
    void expanded;
    if(id!==lastKey){follow=true;lastKey=id;}
    if(box && follow) void tick().then(()=>{box.scrollTop=box.scrollHeight;});
  });
  function findFleet() {
    menu = false;
    connecting = "find";
  }
  function openFleetChat(id: string) {
    const thread = fleets.find(t => t.key === id);
    if (!thread) return;
    query = within = "";
    filter = "All";
    connecting = null;
    void choose(thread);
  }
  async function choose(t:Conversation, targeted=false){
    app.taskLocation.selected=undefined;
    firstUnread=inbox.unread[t.key]?String(inbox.unread[t.key]):"";
    if(inbox.prefs[t.key]?.unread==="1")void inbox.change(t.key,"unread","0").catch(e=>error=String(e));
    showLatest=false;offering=detailsOpen=menu=group=false; expanded=true;error="";follow=true;
    if(t.key===inbox.selected && inbox.around)await inbox.jump();
    else if(t.key===inbox.selected && targeted)await inbox.load();
    else await inbox.select(t);
    if(inbox.selected!==t.key)return;
    if(targeted){
      await tick();
      conversations?.querySelector(".row.active")?.scrollIntoView({block:"nearest"});
      if(log)log.scrollTop=log.scrollHeight;
    }
    input?.focus({preventScroll:true});
  }
  let conversations = $state<HTMLElement>();
  let pane = $state<HTMLElement>();
  let dragging = $state(false);
  let detailsOpen = $state(false);
  let offering = $state(false);
  let startPlaying = $state(false);
  let copying = $state("");
  let preparing = $state("");
  let photoPicker = $state<ChatPhotoPicker>();
  let fileInput = $state<HTMLInputElement>();
  let selection: {thread:string; drafts:typeof inbox.attachments} | undefined;
  const drafts = $derived(inbox.attachments);
  let pendingImage = $state.raw<PendingAttachment>();
  const pending = $derived(drafts[key] ?? []);
  const canAttach = $derived((group || !current?.inactive) && !editing && (app.browserWorkspace || isTauri()) && !!key && (group || !current?.unavailable || current.viaFleet));
  const space = $derived(error.match(/attachment-space:(\d+):(\d+)/));
  const games = $derived(gamesInChat(lines,inbox.ownDevices));
  const fileSets = $derived(fileGroups(lines.filter(m=>!m.card && !readParcel(m.text))));
  const shown = $derived(lines.filter(m=>!m.withdrawn && !games.hidden.has(m.id) && !fileSets.hidden.has(m.id)));
  function previewCard(text:string,thread=false,mine=false,roster?:ChatLine['group']) {
    return wallpaperPreview(text) ?? turnPreview(text,mine,roster,inbox.ownDevices) ?? appCardPreview(text,thread);
  }


  function queue(items:PendingAttachment[],conversation=key) {
    if(!canAttach || busy || key!==conversation || !items.length)return;
    detailsOpen=false;error="";
    drafts[key]=[...pending,...items];
    input?.focus({preventScroll:true});
  }
  function paths(files:string[],conversation=key){
    queue(files.map(path=>({path,name:path.split(/[\\/]/).pop()||"File"})),conversation);
  }
  async function pick(){
    const conversation=key;
    if(app.browserWorkspace || isMobile()){
      selection={thread:conversation,drafts};
      if(photoPicker)photoPicker.open();
      else if(fileInput) {fileInput.value="";fileInput.click();}
      return;
    }
    paths(await pickFilesToShare("Attach files to Chat"),conversation);
  }
  async function selectedFiles(files: File[], photos: boolean) {
    const target=selection;
    selection=undefined;
    if(!target || !files.length || target.drafts!==drafts)return;
    if(!isMobile()) {
      queue(files.map(blob=>({name:blob.name,blob})),target.thread);
      return;
    }
    error="";
    try {
      const {items,failed}=await preparePhotos(files,photos,preview,(n,total)=>{
        preparing=total===1?"Preparing attachment…":"Preparing "+n+" of "+total+"…";
      });
      // A phone picker can outlive a reconnect. Never attach to a different
      // conversation or account just because it became active in the meantime.
      if(target.drafts!==drafts)return;
      if(items.length)drafts[target.thread]=[...(drafts[target.thread]??[]),...items];
      if(failed.length)error="Couldn’t read "+failed.join(", ")+". Try choosing those files again.";
    } catch {
      error="Couldn’t add the selection. Try choosing the files again.";
    } finally {preparing="";}
  }
  function paste(event:ClipboardEvent){
    if(!canAttach||busy)return;
    const file=Array.from(event.clipboardData?.files ?? []).find(f=>f.type==="image/png");
    if(!file)return;
    event.preventDefault();
    const conversation=key;
    if(app.browserWorkspace || isMobile()){queue([{name:"Screenshot.png",blob:file}],conversation);return;}
    const reader=new FileReader();
    reader.onload=()=>queue([{name:"Screenshot.png",png:String(reader.result).split(",")[1]}],conversation);
    reader.onerror=()=>error="Couldn’t read the screenshot. Try pasting again.";
    reader.readAsDataURL(file);
  }
  onMount(()=>{
    if(app.browserWorkspace){
      const over=(e:DragEvent)=>{
        if(!canAttach || !pane?.contains(e.target as Node) || !e.dataTransfer?.types.includes("Files"))return;
        e.preventDefault();dragging=true;
      };
      const leave=()=>{dragging=false;};
      const drop=(e:DragEvent)=>{
        leave();
        if(!pane?.contains(e.target as Node) || !e.dataTransfer?.files.length)return;
        e.preventDefault();
        queue(Array.from(e.dataTransfer.files,blob=>({name:blob.name,blob})));
      };
      window.addEventListener("dragover",over);window.addEventListener("dragleave",leave);window.addEventListener("drop",drop);
      return ()=>{window.removeEventListener("dragover",over);window.removeEventListener("dragleave",leave);window.removeEventListener("drop",drop);clearTimeout(holding);inbox.flushDrafts();};
    }
    if(!isTauri() || isMobile())return ()=>{clearTimeout(holding);inbox.flushDrafts();};
    const off=onNativeFileDrag(event=>{
      dragging=false;
      if(event.type==="leave" || !pane || !canAttach || busy)return;
      if(!pane.contains(document.elementFromPoint(event.x,event.y)))return;
      if(event.type==="drop")paths(event.paths);
      else dragging=true;
    });
    return ()=>{clearTimeout(holding);inbox.flushDrafts();void off.then(stop=>stop());};
  });
  async function preview(file:PendingAttachment){
    if(file.preview || (!file.photo && !/\.(png|jpe?g|webp|gif)$/i.test(file.name))) return;
    try{
      const image=new Image();
      const blob=file.photo ? new Blob([file.photo.bytes],{type:file.photo.type}) : file.blob;
      if(blob){
        const url=URL.createObjectURL(blob);
        try{image.src=url;await image.decode();}finally{URL.revokeObjectURL(url);}
      }else if(file.png) image.src="data:image/png;base64,"+file.png;
      else if(file.path){
        const result=await localFilePreview(file.path);
        if(result.kind!=="image")return;
        image.src="data:"+result.mime+";base64,"+result.data;
      }else return;
      if(!blob)await image.decode();
      const ratio=Math.min(1,200/image.width,140/image.height);
      const canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(image.width*ratio));
      canvas.height=Math.max(1,Math.round(image.height*ratio));
      canvas.getContext("2d")?.drawImage(image,0,0,canvas.width,canvas.height);
      for(const quality of [.75,.48,.28]){
        const jpeg=canvas.toDataURL("image/jpeg",quality).split(",")[1];
        if(jpeg?.length<=8192){file.preview=jpeg; break;}
      }
    }catch{/* File cards also work without a thumbnail. */}
  }
  async function send(){
    if(isTauri() && !inbox.encryptedChat){error="Update the Always On node to enable encrypted Chat.";return;}
    const text=draft.trim();
    if((!text && (!pending.length||editing))||busy||preparing)return;
    if(editing){
      busy=true;
      try{await inbox.change(key,"edit",text,editing.id);resetComposer();await inbox.refresh();}
      catch(e){error=String(e);}finally{busy=false;}
      return;
    }
    busy=true;error="";
    const sending=key;
    const session=app.fleetNetworkId;
    const files=canAttach?[...pending]:[];
    const creating=group;
    try {
      if(creating && (!name.trim() || !chosen.length))throw Error("Give your group a name and choose a fleet.");
      if(!creating && !current)return;
      const destination=creating ? {title:name.trim(),fleets:[...chosen]} : address(current!);
      let created:string|undefined;
      let root:string|undefined;
      const target=replying?.id, isUpdate=updating && !!target;
      for(let i=0; i<Math.max(files.length,1); i++){
        const file=files[i];
        if(file){copying=file.name;await preview(file);}
        if(session!==app.fleetNetworkId)throw Error("Your fleet changed. Select a conversation again.");
        const plain=(i===0 && text) || (file ? "📎 "+file.name : "");
        const caption=i && root && file ? fileCaption(i+1,files.length,file.name)
          : !i && isUpdate ? updatePrefix+plain : plain;
        const id=await inbox.send({...(created ? {thread:created}:destination),reply:i ? root : target},
          caption,file,!i && files.length>1 ? value=>root=value : undefined);
        if(session!==app.fleetNetworkId)return;
        if(creating)created=id;
        if(file) drafts[created??sending]=files.slice(i+1);
        if(i===0){
          if(inbox.drafts[sending]?.trim()===text)inbox.draft(sending,"",true);
          if(key===sending){replying=undefined;updating=false;}
          if(created){
            drafts[sending]=[];
            const thread=inbox.threads.find(t=>t.key===created);
            if(thread && key===sending) await choose(thread);
            chosen=[];name="";
          }
        }
      }
      if(inbox.around && sending===key)await inbox.jump();
      detailsOpen=false;follow=true;
      await tick();
      if(log)log.scrollTop=log.scrollHeight;
    }catch(e){error=String(e);}
    finally {busy=false;copying="";input?.focus({preventScroll:true});}
  }
  async function older(){
    if(!log||fetching)return;
    fetching=true;
    const target=log,before=log.scrollHeight, previous=key;follow=false;
    try{await inbox.load(true);await tick();if(log===target && key===previous)log.scrollTop+=log.scrollHeight-before;}
    finally{fetching=false;}
  }
  let inviting = $state(false);
  const callLabel = $derived(call ? "Open Call" : "Start Call");

  async function startCall() {
    const thread = current;
    if (!thread || inviting || thread.inactive || thread.unavailable || prefs.block === "1") return;
    if (call) {
      app.joinRoom(call.id);
      return;
    }
    inviting = true;
    const id = app.createCall(thread.key, inbox.prefs[thread.key]?.alias ? thread.hint ?? "Call" : thread.title,
      thread.peers.map(p => p.id));
    try {
      await inbox.send(address(thread), callInvite(id));
      app.joinRoom(id);
    } catch {
      app.forgetCall(id);
      app.toast("warn", "Couldn’t send the call invitation. Try again when connected.");
    } finally {
      inviting = false;
    }
  }
</script>

{#snippet avatar(t:Conversation)}
  <span class="avatar" class:group={t.kind==="group"}>
    {#if t.kind==="group"}<Icon name="sharing"/>{:else}{initials(t.title)}{/if}
    {#if (t.key==="own" && app.backendConnected) || t.peers.some(p=>p.online)}<i></i>{/if}
  </span>
{/snippet}

<svelte:window onpagehide={()=>inbox.flushDrafts()}
  onkeydown={e=>{ if(e.key==="Escape"&&!popup&&!connecting&&!document.querySelector("dialog[open]")){menu=false;resetComposer();} }}/>
<HomeActions bind:this={media.menu}/>
{#if popup && current && popup.thread===key}
  <ChatMenu conversation={current} message={popup.message} anchor={popup.anchor} close={()=>popup=undefined} {compose} find={findHere}/>
{/if}
{#if connecting}
  <ConnectFleet caption="Open chat" close={()=>connecting=null} proceed={id=>openFleetChat("fleet:"+id)}
    finder={connecting==="find" ? {destination:"Chat", fleets:chatChoices(fleets), open:openFleetChat} : undefined}/>
{/if}
{#if app.browserWorkspace || isTauri()}
  {#if isMobile()}
    <ChatPhotoPicker bind:this={photoPicker} selected={selectedFiles} shareApp={current && !group ? ()=>chatApp("share",key) : undefined}/>
  {:else}
    <input hidden type="file" multiple bind:this={fileInput} onchange={event=>selectedFiles(Array.from(event.currentTarget.files??[]),false)}/>
  {/if}
{/if}
{#snippet chatSearch()}
    <label class="find"><Icon name="search" size={16}/><input type="search" bind:this={searchBox} aria-label="Search chats" placeholder={within?"Search this chat":"Search chats"} bind:value={query} oninput={()=>{if(filter==="Saved")filter="All";}}/></label>
{/snippet}
<WallpaperEditor bind:this={wallpaper} {library} fleet={!!app.fleetNetworkId}/>
<div class="chat" class:expanded={expanded || waitingForChat} bind:clientWidth={layoutWidth}>
  <aside>
    <div class="tools">
      {#if app.appWindow}<h1>Chat</h1>{:else}{@render chatSearch()}{/if}
      <button class="icon" title="New group" aria-label="New group" onclick={()=>{app.taskLocation.selected=undefined;group=true;expanded=true;menu=false;error="";}}><Icon name="edit"/></button>
      <button class="icon more" title="Chat options" aria-label="Chat options" aria-expanded={menu} onclick={()=>menu=!menu}>•••</button>
      {#if menu}
        <div class="options">
          {#if inbox.supportsChanges}<button onclick={()=>{filter="Archived";menu=false;query=within="";expanded=false;}}>Archived chats</button>{/if}
          <button onclick={findFleet}>Connect a fleet</button>
          <button onclick={() => { menu = false; app.openAppSettings(builtInKey("rooms")); }}>Chat settings</button>
        </div>
      {/if}
    </div>
    {#if app.direct.requests.length}
      <button class="btn small" onclick={()=>connecting="number"}>{app.direct.requests.some(r=>r.inbound) ? "Review connection request" : "View pending connection"}</button>
    {/if}
    {#if app.appWindow}{@render chatSearch()}{/if}
    {#if inbox.supportsChanges}
      <div class="filters">
        {#if within}<button class="within" onclick={()=>{within=query="";expanded=true;}}>‹ {current?.title} ×</button>
        {:else}
          {#each ["All","Unread","Saved"] as tab}
            <button aria-pressed={filter===tab} onclick={()=>{filter=tab as typeof filter;query="";}}>{tab}</button>
          {/each}
          {#if filter==="Archived"}<button aria-pressed="true" onclick={()=>filter="All"}>Archived ×</button>{/if}
        {/if}
      </div>
    {/if}
    <nav aria-label="Conversations" bind:this={conversations}>
      {#each rows as t,j (t.key)}
        {@const line=last(t)}
        {@const album=line && continuation(line)}
        {#if !query && (!j||mark(rows[j-1])!==mark(t))}<h3 class="visible">{mark(t)}</h3>{/if}
        {@const unread=inbox.unread[t.key]}
        <div class="row" class:active={key===t.key}>
          <button class="person" aria-pressed={key===t.key} onclick={()=>choose(t)}>
            {@render avatar(t)}
            <span class="name">
              <span class="line"><strong>{t.title}</strong>{#if inbox.quiet(t.key)}<small>{inbox.prefs[t.key]?.block==="1"?"Blocked":"Muted"}</small>{/if}{#if line}<time>{stamp(line.at)}</time>{/if}</span>
              <small>{t.hint||label(t)} · {#if t.unavailable==="upgrade"}Update needed{:else if t.viaFleet}Via your fleet{:else if t.unavailable==="offline"}Offline{:else}{t.peers.length+ (t.kind==="fleet" && t.key!=="own" ? 0 : 1)} {t.peers.length+(t.kind==="fleet" && t.key!=="own" ? 0 : 1)===1?"device":"devices"}{/if}</small>
              {#if inbox.drafts[t.key]}<span class="preview"><em>Draft</em> {inbox.drafts[t.key]}</span>{:else if line}<span class="preview">{album ? album.total+" files" : previewCard(line.text,true,inbox.ownDevices.has(line.author),line.group) ?? shortcutPreview(line.text) ?? callPreview(line.text)}</span>{/if}
            </span>
            {#if unread}<b aria-label={unread+" unread"} class="badge">{unread>99?"99+":unread}</b>{/if}
          </button>
          {#if !t.unavailable && t.kind==="fleet" && t.peers.length}
            <button class="disclose" aria-label={"Devices in "+t.title} aria-expanded={openDevices===t.key}
              onclick={()=>openDevices=openDevices===t.key?"":t.key}><Icon name="next" size={15}/></button>
          {/if}
        </div>
        {#if !t.unavailable && t.kind==="fleet" && (openDevices===t.key || query && t.peers.some(p=>p.label.toLowerCase().includes(query.toLowerCase())))}
          <div class="tree">
            {#each t.peers as p (p.id)}
              <div class="member" title={p.label+" · "+(p.online?"Online":"Offline")}>
                <Icon name="device" size={15}/><span>{p.label}</span><i class:live={p.online} role="img" aria-label={p.online?"Online":"Offline"}></i>
              </div>
            {/each}
          </div>
        {/if}
      {:else}
        {#if !showResults}<p class="hint">{within?"Type to search this conversation":filter!=="All"?"No "+filter.toLowerCase()+" conversations":query?"No matching conversations":"Fleets on your meshes appear here automatically."}</p>{/if}
      {/each}
      {#if showResults}
        <h3 class="visible">{filter==="Saved"?"Pinned messages":"Messages"}</h3>
        {#each hits as hit (hit.id)}
          <button class="hit" onclick={()=>jump(hit.id,hit.thread)}>
            <strong>{inbox.threads.find(t=>t.key===hit.thread)?.title??hit.name}</strong>
            <small>{stamp(hit.at)}</small><span>{previewCard(hit.text,false,inbox.ownDevices.has(hit.author)) ?? shortcutPreview(hit.text) ?? hit.text}</span>
          </button>
        {:else}<p class="hint">{searching?"Searching…":filter==="Saved"?"Pin messages to find them here.":"No matching messages"}</p>{/each}
        {#if moreHits}<button class="btn small" disabled={searching} onclick={()=>search(query.trim(),filter==="Saved",within,searchSeq,hits.at(-1)?.seq)}>More results</button>{/if}
      {/if}
    </nav>
    <div class="fallback"><button aria-haspopup="dialog" onclick={findFleet}>Can’t see a fleet?</button></div>
    {#if inbox.error && !current}<p class="error hint" role="alert">{inbox.error}</p>{/if}
  </aside>

  <section bind:this={pane}>
    {#if dragging}<div class="drop">Drop to attach to {group?"new group":current?.title}</div>{/if}
    {#if waitingForChat}
      <div class="empty">
        <p role="status">{inbox.error || "Opening conversation…"}</p>
        <button class="btn small" onclick={back}>Back to conversations</button>
      </div>
    {:else if group || current}
      <header>
        <button class="icon back" aria-label="Back to conversations" onclick={()=>{expanded=false;menu=false;}}><Icon name="back"/></button>
        {#if group}<h2>New group</h2>
        {:else if current}
          {@render avatar(current)}
          <div class="name"><h2>{current.title}{#if current.hint && key!=="own"} · {current.hint}{/if}</h2>
            <small><span>{key==="own" ? current.hint : label(current)}</span> · {#if current.viaFleet}Via your fleet{:else}{[current.peers.filter(p=>p.online).length + Number(key==="own" && app.backendConnected), ...(key==="own" ? ["of", current.peers.length+1] : []), "online"].join(" ")}{/if}</small>
          </div>
          {#if current.unavailable!=="upgrade" && (isTauri() || app.browserWorkspace) && inbox.encryptedChat}
            <button class="btn small" aria-expanded={detailsOpen} title="People, shared media, files and saved messages" onclick={()=>detailsOpen=!detailsOpen}>Details</button>
          {/if}
          {#if full}<button class="icon more" title="Conversation options" aria-label="Conversation options" onclick={e=>options(e.currentTarget)}>•••</button>{/if}
          {#if !current.inactive && !current.unavailable && prefs.block!=="1"}
          {#if key!=="own" && !editing && !detailsOpen && layoutWidth > 660}
            <button class="btn small" title="Invite to a game" aria-label="Play a game" disabled={busy}
              onclick={()=>{ startPlaying=true; offering=true; }}><Icon name="game" size={17}/>Play</button>
          {/if}
          <button class="btn small" title="Start or return to a call. Your microphone and camera start off." disabled={inviting} onclick={startCall}>
            <Icon name="call" size={16}/>{callLabel}
          </button>
          {/if}
        {/if}
      </header>
      {#if group}
        <div class="new">
          <label>Group name<input placeholder="Design team" bind:value={name} maxlength="80"/></label>
          <h3>Invite fleets</h3>
          <p>Everyone in your fleet is included. Choose the other fleets to invite. Members can chat while you’re offline. You manage who belongs to the group.</p>
          {#each fleets.filter(f=>f.key!=="own" && !f.unavailable) as f}
            <label class="pick"><input type="checkbox" value={f.key} bind:group={chosen}/>{@render avatar(f)} {f.title} {f.hint??""} <small>{f.peers.length} devices</small></label>
          {:else}
            <button class="btn" onclick={findFleet}>Connect a fleet</button>
          {/each}
        </div>
      {:else if current}
        <div class="log" style={chatColorStyle(appOptions.chatColors)}
          bind:this={log} bind:clientHeight={logHeight} role="log" aria-label="Messages" onscroll={scrolled}>
          {#if inbox.hasOlder}<button class="btn small" disabled={fetching} onclick={older}>{fetching?"Loading…":"Load earlier messages"}</button>{/if}
          {#each shown as m,i (m.id)}
            {@const prev=shown[i-1]}
            {@const mine=isMine(m)}
            {@const files=fileSets.groups.get(m.id)}
            {@const game=games.cards.get(m.id)}
            {@const invite = invitedRoom(m)}
            {@const parcel = !m.deleted && m.attachment ? readParcel(m.text) : undefined}
            {@const entry = !m.deleted && !m.attachment ? readChatInvitation(m.text) : undefined}
            {@const card = parcel ?? entry}
            {@const gameRoom = parcel ? parcel.room : entry ? invitedGameRoom(entry.app,entry.link) : undefined}
            {@const meshCard = !m.deleted && !m.attachment && !m.card && readMeshCard(m.text)}
            {@const domainCard = !m.deleted && !m.attachment && !m.card && libraryCard(m.text)}
            {@const wallpaperCard = !m.deleted && !m.attachment && !m.card && readWallpaperCard(m.text)}
            {@const shortcut = !m.deleted && !m.attachment && readShortcut(m.text)}
            {@const first=!prev || prev.name!==m.name || prev.device!==m.device || isMine(prev)!==mine || m.at-prev.at>300000}
            {#if !prev || new Date(prev.at).toDateString()!==new Date(m.at).toDateString()}
              <div class="day">{new Date(m.at).toLocaleDateString(undefined,{weekday:"long",month:"short",day:"numeric"})}</div>
            {/if}
            {#if firstUnread && i===Math.max(0,shown.length-Number(firstUnread)) && !detailsOpen && !inbox.around}
              <div class="divider">New messages</div>
            {/if}
            <div class="msg" data-id={m.id} class:mine class:first class:highlighted={highlighted===m.id}
              role="group" aria-label={m.name}
              oncontextmenu={e=>{if((e.target as Element).closest("dialog,video"))return;if(full&&!current?.inactive&&!m.deleted&&!window.getSelection()?.toString()){e.preventDefault();options(e.currentTarget,m);}}}
              onpointerdown={e=>{if(e.pointerType==="touch" && !(e.target as Element).closest("video")){const el=e.currentTarget;holding=setTimeout(()=>options(el,m),550);}}}
              onpointerup={()=>clearTimeout(holding)} onpointercancel={()=>clearTimeout(holding)} onpointermove={()=>clearTimeout(holding)}>
              {#if first}<div class="by">{mine?"You":m.name}{m.device?" · "+m.device:""}</div>{/if}
              <div class="cluster">
                <div class="bubble" class:deleted={m.deleted}>
                  {#if !m.deleted && !m.removed && (m.outdated || m.updateId)}
                    <div class="follow-up">
                      {#if m.outdated}<strong>Outdated</strong>{/if}
                      {#if m.updateId}<button onclick={()=>jump(m.updateId)}>See update ↓</button>{/if}
                    </div>
                  {/if}
                  {#if m.reply && !m.deleted}
                    <button class="quote" disabled={!m.quote} onclick={()=>jump(m.reply)}>
                      <strong>{m.quote ? app.isMe(m.quote.author)?"You":m.quote.name:"Original unavailable"}</strong>
                      <span>{previewCard(m.quote?.text??"",false,inbox.ownDevices.has(m.quote?.author??"")) ?? shortcutPreview(m.quote?.text??"") ?? m.quote?.text??""}</span>
                    </button>
                  {/if}
                  {#if game}
                    <TurnCard {game} {library}/>
                  {:else if invite}
                    {@const known = app.calls.some(c => c.id === invite)}
                    {@const waiting = !!app.pendingCalls[invite]}
                    {@const ended = !known && app.isMe(m.author)}
                    <div class="invitation">
                      <Icon name="remote" size={20}/>
                      <div>
                        <strong>{ended ? "Call ended" : "Call invitation"}</strong>
                        {#if !ended}<small>Join with your microphone and camera off.</small>{/if}
                      </div>
                      {#if !ended && !current.inactive && prefs.block !== "1"}
                        <button class="btn small" disabled={waiting} onclick={() => app.joinChatCall(invite, key)}>
                          {waiting ? "Joining…" : known ? "Open" : "Join"}
                        </button>
                      {/if}
                    </div>
                  {:else if m.card && !m.deleted}
                    <ChatResource card={m.card}/>
                  {:else if domainCard}
                    <div class="invitation wallpaper" role="group" aria-label="Domain library">
                      <Icon name="sites" size={24}/>
                      <div><strong>{libraryHost(domainCard.url)}</strong>
                        <small>{domainCard.id||"Domain library"}</small></div>
                      <button class="btn small" onclick={()=>app.openTask("library","domain:"+m.text)}>
                        {domainCard.id?"View app":library.domains.sites.some(p=>p.url===domainCard.url)?"Open library":"Add library"}
                      </button>
                    </div>
                  {:else if wallpaperCard}
                    <div class="invitation wallpaper" role="group" aria-label="Wallpaper feed">
                      {#if "items" in wallpaperCard}
                        <span class="swatches" aria-hidden="true">
                          {#each wallpaperCard.items.slice(0,4) as frame}
                            <span>
                              {#if "preset" in frame}<AppWallpaper value={{preset:frame.preset}} miniature/>
                              {:else if "movie" in frame}<Icon name="film" size={20}/>
                              {:else}<Icon name="picture" size={20}/>{/if}
                            </span>
                          {/each}
                        </span>
                      {:else}
                        <Icon name="picture" size={24}/>
                      {/if}
                      <div>
                        <strong><bdi>{feedTitle(wallpaperCard)}</bdi></strong>
                        <small>Wallpaper feed · {describe(wallpaperCard)}</small>
                      </div>
                      <button class="btn small" disabled={!library.ready}
                        onclick={()=>wallpaper.open(library.activeLayout,wallpaperCard)}>Preview</button>
                    </div>
                  {:else if meshCard}
                    <MeshInvitation card={meshCard} text={m.text}/>
                  {:else if shortcut}
                    <button class="shortcut" aria-label={"Open "+shortcutTitle(shortcut)} onclick={()=>openShortcut(shortcut)}>
                      {#if shortcut.page==="home" || shortcut.page==="networking"}
                        <Icon name={shortcut.page==="home"?"apps":"mesh"} size={36}/>
                      {:else}
                        <AppIcon id={shortcut.settingsFor ?? shortcut.page} size={42}/>
                      {/if}
                      <span><strong>{shortcutTitle(shortcut)}</strong><small>Open on this device</small></span>
                      <Icon name="next" size={18}/>
                    </button>
                  {:else if gameRoom && card}
                    {@const installed = library.installed.find(r=>r.app.id===card.app.id)}
                    {@const matches = entry && library.ready && installed && sameInvitation(installed,entry)}
                    {@const newer = installed && card.app.version && installed.source==="copy" &&
                      (!installed.receivedFrom || installed.receivedFrom===m.author) &&
                      compareVersions(card.app.version,installed.customizedFrom ?? installed.app.version)>0}
                    <GameInvitation name={card.app.name} room={gameRoom} sender={m.name} outgoing={mine}
                      decline={!mine && current.kind==="fleet" && current.key!=="own" ?
                        ()=>void declineGame(m,card.app.id,gameRoom).catch(e=>error=String(e)) : undefined}
                      icon={entry ? appIcon(entry.app) : undefined}
                      notice={m.removed || m.withdrawn ? "This invitation is no longer available." :
                        declined(m) ? "Declined on this device" :
                        !audienceMatches(card,m.author,inbox.ownDevices,current.kind==="group")
                          ? "Ask the creator to invite your fleet directly." : undefined}
                      review={mine || matches ? undefined : newer ? "update" : installed ? "check" : "install"}
                      disabled={current.inactive || !!fetchingApp} checking={fetchingApp===m.id}
                      join={()=>{
                        if (parcel) void downloadApp(m);
                        else if (entry && matches && installed && library.installed.includes(installed)) {
                          if(!openInvitation(installed,m,entry.link))openChatApp(entry.app.id,entry.link);
                        } else chatApp("install",m.text,m.author,m.thread);
                      }}/>
                  {:else if parcel}
                    {@const installed=library.installed.find(r=>r.app.id===parcel.app.id)}
                    {@const newer=installed && parcel.app.version && installed.source==="copy" &&
                      (!installed.receivedFrom || installed.receivedFrom===m.author) &&
                      compareVersions(parcel.app.version,installed.customizedFrom ?? installed.app.version)>0}
                    <div class="invitation">
                      <Icon name="apps" size={36}/>
                      <div><strong>{parcel.app.name}</strong>
                        <small>{newer && installed ? "Update · v"+installed.app.version+" → " : "Self-contained app · "}{parcel.app.version ? "v"+parcel.app.version+" · " : ""}{Math.ceil(parcel.size / 1024)} KiB</small>
                        {#if m.removed || m.withdrawn}<small>Package unavailable</small>
                        {:else if !audienceMatches(parcel,m.author,inbox.ownDevices,current.kind==="group")}
                          <small>Ask the creator to invite your fleet directly.</small>
                        {:else}
                          <button class="btn small" disabled={!!fetchingApp || current.inactive} onclick={()=>downloadApp(m)}>
                            {fetchingApp===m.id ? "Checking package…" : newer ? "Review update" : "Download & review"}
                          </button>
                        {/if}
                      </div>
                    </div>
                  {:else if entry}
                    {@const currentApp=library.installed.find(r=>r.app.id===entry.app.id)}
                    {@const matches=library.ready && currentApp && sameInvitation(currentApp,entry)}
                    {@const newer=currentApp && currentApp.source===entry.source &&
                      (!currentApp.receivedFrom || currentApp.receivedFrom===m.author) &&
                      compareVersions(entry.app.version,currentApp.customizedFrom ?? currentApp.app.version)>0}
                    <AppInvitation {entry} type={entry.source === "own" ? "copy" : entry.source} installed={!!matches} outgoing={mine}>
                      {#if !audienceMatches(entry,m.author,inbox.ownDevices,current.kind==="group")}
                        <small>Ask the creator to invite your fleet directly.</small>
                      {:else}
                        {#if newer && currentApp}<small>Update · v{currentApp.app.version} → v{entry.app.version}</small>{/if}
                        <button class="btn small" onclick={()=>{
                        if(matches && currentApp && library.installed.includes(currentApp)) {
                          openChatApp(entry.app.id,entry.link);
                        } else chatApp("install",m.text,m.author);
                      }}>{matches ? (entry.link?"Open destination":"Open app"):newer ? "Review update" : "Review app"}</button>{/if}
                    </AppInvitation>
                  {:else if !m.attachment || m.text!=="📎 "+m.attachment.name}<ChatText {library} {openChatApp} getApp={link=>chatApp("install-link",link)} text={m.text}/>{/if}
                  {#if files}
                    <div class="file-set" role="group" aria-label="Attachments">
                      {#each files as part (part.id)}
                        <div data-id={part.id} class:highlighted={part.id===highlighted}>
                          <ChatAttachment line={part} conversation={current} tile
                            messageOptions={full && !current.inactive ? el=>options(el,m) : undefined}/>
                        </div>
                      {/each}
                    </div>
                    <small>{files.length===fileSets.counts.get(m.id) ? files.length : files.length+" of "+fileSets.counts.get(m.id)} files</small>
                  {:else if m.attachment && !parcel}<ChatAttachment line={m} conversation={current}
                    messageOptions={full && !current.inactive ? el => options(el, m) : undefined}/>{/if}
                </div>
                {#if full && !current.inactive && !m.deleted && !m.removed}
                  <button class="actions" aria-label="Message options" title="Reply, react and more" onclick={e=>options(e.currentTarget,m)}>•••</button>
                {/if}
              </div>
              {#if m.reactions?.length && !m.deleted}
                <div class="reactions">
                  {#each reactionCounts(m,inbox.me) as r (r.emoji)}
                    <button aria-pressed={r.mine} onclick={()=>inbox.change(key,"react",r.mine?"off":r.emoji,m.id).catch(e=>error=String(e))}>{r.emoji} {r.count}</button>
                  {/each}
                </div>
              {/if}
              <time>{m.bookmarked?"★ · ":""}{clock.format(m.at)}{m.edited?" · Edited":""}{#if app.isMe(m.author) && (isTauri() || app.browserWorkspace)}{" · "}{(files ? files.length===fileSets.counts.get(m.id) && files.every(f=>f.saved) : m.saved) ? (m.group ? "Reached a member" : "Delivered") : key==="own" && !current.peers.length ? "Saved" : m.replicated?"Queued on fleet":"Queued"}
              {/if}</time>
            </div>
          {:else}
            <div class="empty">{@render avatar(current)}
              <h2>{current.title}</h2>
              {#if current.unavailable==="upgrade"}
                <p>To chat on this mesh, update AllMyStuff on one of these devices.</p>
                <p>{current.peers.map(p=>p.label).join(" · ")}</p>
                {#if canConnectByNumber}<p>You can also connect by number with a device that supports Chat.</p>{/if}
              {:else}
                <p>Start the conversation. Messages sync across your fleet.</p>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
      {#if (showLatest || inbox.around) && !detailsOpen}
        <button class="latest btn small" onclick={()=>jump()}>↓ Latest{inbox.unread[key]?" · "+inbox.unread[key]+" new":""}</button>
      {/if}
      <footer bind:this={composer}>
        {#if replying || editing}
          <div class="context"><strong>{editing?"Editing message":(updating?"Updating a message from ":"Replying to ")+(app.isMe(replying!.author)?"yourself":replying?.name)}</strong>
            <button aria-label="Cancel message action" onclick={resetComposer}>×</button><span>{previewCard((editing??replying)?.text??"",false,inbox.ownDevices.has((editing??replying)?.author??"")) ?? shortcutPreview((editing??replying)?.text??"") ?? (editing??replying)?.text}</span></div>
        {/if}
        {#if space}
          <div class="space" role="alert">
            <strong>Needs {humanBytes(+space[1])} · {humanBytes(+space[2])} available</strong>
            <p>{app.browserWorkspace?"Check the Chat attachment limit or free up browser storage.":"Chat keeps a copy in your fleet’s Attachments folder. Check the attachment limit and storage allocations, or free up space in Fleetfiles."}</p>
            <button class="btn small" onclick={()=>app.openSettings("files")}>Storage settings</button>
            <button class="btn small" onclick={()=>app.openTask("files")}>Files &amp; Drives</button>
          </div>
        {:else if error || inbox.error}<div class="error" role="alert">{error || inbox.error}</div>{/if}
        {#if full && prefs.block==="1"}
          <button class="btn" onclick={()=>inbox.change(key,"block","0").catch(e=>error=String(e))}>Unblock this chat</button>
        {:else if !group && current?.inactive}
          <small>You’re no longer in this group. Your history is still available.</small>
        {:else if !group && current?.unavailable && !current.viaFleet}
          {#if current.unavailable==="offline"}<small>Rejoin a shared mesh to continue this conversation.</small>{/if}
          {#if canConnectByNumber}<button class="btn" onclick={()=>connecting="number"}>Connect by number</button>{/if}
        {:else}
        {#if isTauri() && !inbox.encryptedChat}
          <small class="update">Update the Always On node to enable encrypted Chat.</small>
        {/if}
        {#if !group && current?.viaFleet}
          <small>Replies queue until one of your devices can reach this fleet.{#if pending.length} Originals need a connection to this device.{/if}</small>
        {/if}
        {#if !group && needsUpdate.length}
          <small class="update">{needsUpdate.map(p=>p.label).join(", ")} · Waiting for a secure connection. Update AMS on both devices if this continues.</small>
        {/if}
        {#if selectedGroup}<small>{app.isMe(selectedGroup.host)?"Group owner":"Group chat"} · {selectedGroup.members.length} devices</small>{/if}
        {#if preparing}<small role="status">{preparing}</small>{/if}
        {#if canAttach && pending.length}
          {#if pendingImage && pending.includes(pendingImage)}
            <ChatGallery close={() => pendingImage = undefined} draft={{name:pendingImage.name,
              src:pendingImage.preview ? "data:image/jpeg;base64,"+pendingImage.preview : "data:image/png;base64,"+pendingImage.png}}/>
          {/if}
          <div class="pending">
            {#each pending as item,i}
              <div>
                {#if item.preview || item.png}
                  <button title={"Preview " + item.name} aria-label={"Preview " + item.name} onclick={() => pendingImage = item}>
                    <img src={item.preview ? "data:image/jpeg;base64,"+item.preview : "data:image/png;base64,"+item.png} alt=""/>
                  </button>
                {:else}
                  <span>{item.name}</span>
                {/if}
                <button disabled={busy} aria-label={"Remove "+item.name} title={"Remove "+item.name} onclick={()=>{drafts[key]=pending.filter((_,n)=>i!==n);error="";}}>×</button>
              </div>
            {/each}
          </div>
          <small aria-live="polite">{pending.length>1?pending.length+" attachments · ":""}{copying?"Saving "+copying+"…":app.browserWorkspace?"A copy stays in this browser. Keep the app open for downloads.":"A copy stays in Fleetfiles until you remove it."}</small>
        {/if}
        <div class="compose">
          {#if full && current && !current.viaFleet && inbox.encryptedChat && !editing}
            <button class="icon attach resource" aria-label="Send an AllMyStuff resource" title="Play a game or share something" disabled={busy} onclick={()=>{startPlaying=false;offering=true;}}><Icon name="sharing" size={19}/></button>
          {/if}
          {#if current && !editing && !(full && !current.viaFleet && inbox.encryptedChat)}
            <button class="icon attach resource" aria-label="Share app in Chat" title="Share an app" disabled={busy} onclick={()=>chatApp("share",key)}><Icon name="apps" size={19}/></button>
            <button class="icon attach resource" aria-label="Send an AllMyStuff resource" title="Play a game or share something" disabled={busy} onclick={()=>{startPlaying=false;offering=true;}}><Icon name="sharing" size={19}/></button>
          {/if}
          {#if canAttach}
            <button class="icon attach" aria-label="Attach files" title="Attach files from this device" disabled={busy||!!preparing} onclick={pick}>
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M20 11.5 12 20a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.2-8.2"/></svg>
            </button>
          {/if}
          <textarea enterkeyhint="send" onpaste={paste} rows="1" bind:this={input} aria-label="Message" placeholder={group?"First message":"Message"} value={draft}
            oninput={e=>write(e.currentTarget.value)}
            onkeydown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.isComposing){e.preventDefault();void send();}}}></textarea>
          {#key key}<EmojiPicker {input} avoid={isMobile() ? composer : undefined} disabled={busy}/>{/key}
          <button class="send" onpointerdown={e=>{if(isMobile() && document.activeElement===input)e.preventDefault();}} aria-label={editing?"Save edit":"Send message"} disabled={busy||(isTauri()&&!inbox.encryptedChat)||(!draft.trim()&&(!pending.length||!!editing))} onclick={send}><Icon name="up" size={20}/></button>
        </div>
        {/if}
      </footer>
      {#if current && !group}
        {#key current.key}
          {#if media.current?.thread === current.key}
            <ChatGallery conversation={current} close={() => media.close()}/>
          {/if}
          {#if detailsOpen}
            <ChatDetails conversation={current} group={selectedGroup} close={()=>detailsOpen=false}
              {jump} {startCall} {callLabel} {inviting}/>
          {:else if offering}
            <ChatOffer {startPlaying} {library} {shareWallpaper} simple={!(full && !current.viaFleet && inbox.encryptedChat)} shareApp={()=>chatApp("share",key)} conversation={current} close={()=>offering=false} />
          {/if}
        {/key}
      {/if}
    {:else}
      <div class="empty"><Icon name="rooms" size={42}/><h2>Start a conversation</h2>
        <p>Choose a fleet on your mesh to start chatting. If you don’t share a mesh, ask for their Connect Number.</p>
        <button class="btn primary" onclick={findFleet}>Connect a fleet</button>
      </div>
    {/if}
  </section>
</div>
<style>
  .follow-up { display:flex; gap:.65em; align-items:center; margin-bottom:.25em; font-size:.84em; }
  .follow-up button { color:inherit; background:none; border:none; text-decoration:underline; font:inherit; cursor:pointer; padding:.2em; }
  .file-set { display:grid; width:min(30em,100%); grid-template-columns:repeat(2,minmax(0,1fr)); gap:.45em; margin:.35em 0; }
  .file-set > div { border-radius:.6em; min-width:0; background:#0002; padding:.3em; }
  .file-set > div.highlighted { outline:2px solid #70e8dc; }
  .file-set > div:has(:global(.card:not(.tile))) { grid-column:1/-1; }
  .bubble:has(.file-set) { width:min(32em,100%); }
  .cluster:has(.file-set) { width:100%; }
  .invitation { display:flex; align-items:center; flex-wrap:wrap; gap:.75em; padding:.3em; white-space:normal; max-width:22em; }
  .invitation div { flex:1 1 8em; }
  .wallpaper div { min-width:0; overflow-wrap:anywhere; }
  .swatches { display:flex; flex:1 0 100%; overflow:hidden; border-radius:.8em; gap:2px; }
  .swatches > span { position:relative; display:grid; place-items:center; height:3.8em; background:var(--surface-2); flex:1; }
  .invitation small { display:block; margin-top:.25em; line-height:1.35; color:inherit; }
  .shortcut {display:flex;align-items:center;text-align:left;gap:.7em;max-width:100%;padding:.5em;
    background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:1em;font:inherit;cursor:pointer}
  .shortcut:hover {border-color:var(--accent)}
  .shortcut > span {min-width:0;overflow-wrap:anywhere;white-space:normal}
  .shortcut small {display:block;color:var(--ink-soft);margin-top:.18em}

  .invitation button { color:var(--ink); background:var(--surface-2); min-width:4.6em; }

  section{position:relative}
  .drop{pointer-events:none;position:absolute;inset:.65em;background:#121022ef;border:2px dashed var(--accent-ink);border-radius:1em;z-index:4;display:grid;place-content:center;font-size:1.2em;font-weight:650}
  .pending{display:flex;gap:.5em;overflow:auto}
  .pending>div{display:flex;align-items:center;border-radius:.8em;background:var(--surface-2);flex:none}
  .pending button{padding:.4em .65em;font-size:1em}
  .pending span{padding-left:.75em}
  .pending span{max-width:16em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pending img{width:3.2em;height:2.6em;object-fit:cover;border-radius:.4em}
  .space{border:1px solid #f4be544f;border-radius:1em;padding:.85em 1em;background:#f4be540a}
  .space strong{color:#f4be54}
  .space p{margin:.3em 0 .7em;font-size:.93em}
  header{flex-wrap:wrap}
  .compose .resource{color:var(--accent-ink);background:color-mix(in srgb,var(--accent-ink) 12%,transparent);border-radius:50%}
  .compose .attach{align-self:center;color:var(--accent-ink);flex:none}
  .bubble{min-width:0;max-width:100%;box-sizing:border-box}
  .chat{display:grid;grid-template-columns:clamp(18em,29%,25em) minmax(0,1fr);height:100%;min-height:0;color:var(--ink);font-size:1.04em}
  aside,section{display:flex;flex-direction:column;min-width:0;min-height:0}
  aside{border-right:1px solid var(--line);background:color-mix(in srgb,var(--surface) 69%,transparent);position:relative}
  button,textarea,input{font:inherit;color:inherit}
  button:not(.btn){background:none;border:0;cursor:pointer}
  button:not(.btn):hover{color:var(--accent-ink);background:var(--surface-2)}
  button:disabled{opacity:.55;cursor:default}
  h1,h2,h3,p{margin:0}
  h1{font-size:1.95em;letter-spacing:-.045em;margin-right:auto}
  h2{font-size:1.22em;letter-spacing:-.02em;overflow-wrap:anywhere}
  .tools,.line,.row,.person,.tree .member,header,.compose,.find,.pick{display:flex;align-items:center;gap:.65em}
  .tools{padding:1.2em 1.1em .9em}
  .icon,.avatar,.send,.disclose{display:grid;place-items:center;flex:none;padding:0;border-radius:50%}
  button.icon{color:var(--accent-ink);background:var(--surface-2);height:2.3em;width:2.3em}
  button.icon:hover{background:var(--accent-soft);color:var(--accent-ink)}
  .more{font-size:.98em}
  .options{display:grid;position:absolute;z-index:5;top:4.4em;right:1em;padding:.4em;background:var(--surface-2);border:1px solid var(--line-strong);border-radius:1em;box-shadow:0 1em 3em #0008}
  .options button{padding:.8em 1em;text-align:left}
  .find,.new label:not(.pick) input,.compose{background:var(--bg);border:1px solid var(--line-strong);border-radius:.84em}
  .find{margin:0 1.1em .8em;color:var(--ink-soft);padding:0 .75em}
  .tools .find{min-width:0;flex:1;margin:0}
  .find input,textarea{width:100%;min-width:0;padding:.72em 0;border:0;background:none;outline:none;color:var(--ink)}
  .find:focus-within,.compose:focus-within{border-color:var(--accent)}
  nav,.log,.new{min-height:0;overflow:auto;flex:1;scrollbar-gutter:stable}
  nav{padding:0 .4em 1em .65em}
  .visible{font-size:.88em;color:var(--ink-soft);margin:1em .9em .55em}
  .fallback{border-top:1px solid var(--line);padding:1em .6em;text-align:center;font-size:.9em}
  .fallback button{color:var(--accent-ink);padding:.3em;font-weight:650;border-radius:.5em}
  .row{gap:0;border-radius:1em;margin-bottom:.28em}
  .row:hover{background:var(--surface-2)}
  .row.active{background:linear-gradient(115deg,var(--accent-soft),#b66bff18);box-shadow:inset 0 0 0 1px #fc65bf50}
  button.person,button.person:hover{color:inherit;background:none;text-align:left;flex:1;min-width:0;padding:.86em .6em;border-radius:1em}
  .avatar{width:2.85em;height:2.85em;font-weight:750;background:linear-gradient(125deg,#64c4ff36,#9c7af52b);color:#95ccff;position:relative}
  .active .avatar,.group{background:linear-gradient(125deg,#fd4eab4d,#a563d833);color:#ff94d0}
  .avatar i,i{border-radius:50%;width:.58em;height:.58em;background:var(--line-strong);flex:none}
  .avatar i{position:absolute;bottom:0;right:0;border:2px solid var(--surface);box-sizing:content-box}
  i.live,.avatar i{background:var(--good,#5ce999)}
  .name{min-width:0;flex:1;display:grid;gap:.23em}
  strong,.preview,.tree span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  strong{letter-spacing:-.01em}
  .filters,.cluster,.reactions{display:flex;align-items:center;gap:.32em;max-width:100%}
  .cluster,.bubble{min-width:0}
  .filters{margin:0 1.1em .4em;flex-wrap:wrap}
  .filters button,.reactions button{padding:.36em .78em;border-radius:1.5em;background:var(--surface-2);font-size:.88em;font-weight:600}
  .filters button[aria-pressed=true],.reactions button[aria-pressed=true]{color:var(--accent-ink);background:var(--accent-soft);box-shadow:inset 0 0 0 1px #f553a74a}
  .within{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .badge{border-radius:2em;background:var(--accent);color:white;min-width:1.6em;font-size:.82em;text-align:center;padding:.18em .4em;font-variant-numeric:tabular-nums}
  .preview em{color:var(--accent-ink);font-style:normal;font-weight:650}
  .mine .cluster{flex-direction:row-reverse}
  button.actions{opacity:0;color:var(--ink-soft);border-radius:1em;flex:none;padding:.4em .55em;font-size:.85em;transition:opacity .14s}
  .msg:hover .actions,.msg:focus-within .actions{opacity:1}
  @media(hover:none){button.actions{opacity:.8}}
  .reactions{margin:0 .2em;flex-wrap:wrap}
  .reactions button{padding:.23em .55em}
  .divider{display:flex;align-items:center;width:100%;gap:1em;margin:1em 0 .35em;font-size:.85em;font-weight:650;color:var(--accent-ink)}
  .divider::before,.divider::after{content:"";height:1px;background:var(--line-strong);flex:1}
  .hit,.context{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:.25em .5em;width:100%;text-align:left;padding:.7em .8em;border-radius:.8em}
  .hit span,.context span,.quote span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block;grid-column:1/-1}
  .hit span,.context span{font-size:.92em;color:var(--ink-soft)}
  .context,button.quote{background:var(--surface-2);border-left:3px solid var(--accent);border-radius:.4em}
  .context button{font-size:1.3em;padding:0 .4em}
  button.quote{display:grid;grid-template-columns:minmax(0,1fr);width:100%;text-align:left;background:#0003;padding:.52em .8em;margin:.15em 0 .45em;font-size:.88em;white-space:normal;border-left-color:currentColor}
  button.quote:hover{background:#0005;color:inherit}
  .quote strong{display:block}
  .highlighted .bubble{box-shadow:0 0 0 2px #70e8dc}
  .msg .bubble.deleted{color:var(--ink-soft);background:var(--surface-2);font-style:italic}
  button.latest{position:relative;margin:-2.8em auto .4em;box-shadow:0 5px 24px #0006}
  @container tasks (max-width: 36rem){button.actions{opacity:.85}header .btn{font-size:.84em}}

  .disclose{margin-right:.3em;width:1.9em;height:1.9em;color:var(--ink-soft)}
  .disclose[aria-expanded=true]{transform:rotate(90deg)}
  .tree{border-left:1px solid var(--line-strong);margin:.1em .6em .65em 2em;padding-left:.7em}
  .tree .member{padding:.52em;font-size:.91em;color:var(--ink-soft)}
  .tree i,.line time,.pick small{margin-left:auto}
  small,.by,time,.preview,p{color:var(--ink-soft);line-height:1.4}
  small,.by,time{font-size:.84em}
  time{white-space:nowrap;font-variant-numeric:tabular-nums}
  .preview{font-size:.94em}
  .hint{padding:1em}
  header{border-bottom:1px solid var(--line);padding:1em 1.45em;gap:.9em;background:#16142761}
  header .btn{display:flex;align-items:center;gap:.5em}
  .empty{margin:auto;text-align:center;max-width:25em;display:grid;gap:.8em;justify-items:center;padding:2em}
  .empty .avatar{font-size:1.55em;margin-bottom:.25em}
  .log{display:flex;flex-direction:column;align-items:center;padding:1em 1.65em;overflow-anchor:none;background:var(--chat-background,transparent)}
  .log .day,.log .by,.log time,.log .empty p,.log button.actions:not(:hover){color:var(--chat-caption)}
  .log .empty h2{color:var(--chat-on-background,var(--ink))}
  .log .divider{color:var(--chat-on-background,var(--accent-ink))}
  .log>*{flex:none}
  .day{margin:.5em auto .3em;color:var(--ink-soft);font-weight:600;font-size:.88em}
  .msg{align-self:flex-start;max-width:min(78%,43em);display:flex;flex-direction:column;align-items:flex-start;gap:.22em;margin-top:.35em}
  .msg.mine{align-self:flex-end;align-items:flex-end}
  /* The bubble normally shrink-wraps its contents. Give the expanded
     card a definite width even when all it has is a tiny thumbnail. */
  .msg:has(:global(.card.expanded)){width:min(100%,36em);max-width:100%}
  .msg:has(:global(.card.expanded)) .cluster{width:100%;align-items:flex-start}
  .msg:has(:global(.card.expanded)) .bubble{padding-inline:.6em;flex:1}
  .msg.first{margin-top:.65em}
  .msg time{margin:.08em .55em;font-size:.78em}
  .by{font-weight:650;margin:0 .55em .1em}
  .bubble{font-size:1.05em;line-height:1.45;padding:.52em .95em;white-space:normal;overflow-wrap:anywhere;border-radius:1.3em 1.3em 1.3em .38em;background:var(--chat-received);color:var(--chat-received-ink)}
  .mine .bubble{background:var(--chat-sent);border-radius:1.3em 1.3em .38em 1.3em;color:var(--chat-sent-ink)}
  .msg .bubble:has(> :global(.emoji-only):only-child){background:none;padding:0 .22em}
  .msg .bubble:has(> :global(.game-invite):only-child),.msg .bubble:has(> :global(.turn-card):only-child){background:none;padding:0}
  footer{display:grid;grid-template-columns:minmax(0,1fr);gap:.65em;padding:1em 1.45em 1.35em}
  .compose{padding:.38em .45em .38em 1em;align-items:flex-end;border-radius:1.65em}
  textarea{field-sizing:content;resize:none;line-height:1.4;padding:.47em .1em;max-height:9em}
  button.send{background:var(--accent);width:2.35em;height:2.35em;color:white}
  button.send:disabled{background:var(--surface-2);color:var(--ink-soft)}
  button.send:not(:disabled):hover{color:white;background:#fa50ad}
  .new{padding:1.6em;display:flex;flex-direction:column;gap:.8em}
  .new label:not(.pick){display:grid;gap:.6em;margin-bottom:1em;font-weight:650}
  .new label:not(.pick) input{padding:.85em}
  .pick{overflow-wrap:anywhere;padding:.85em;border:1px solid var(--line);border-radius:.9em;cursor:pointer}
  .pick:has(:checked){background:var(--accent-soft);border-color:var(--accent)}
  .update{color:#ffca7e}
  .error{color:#ffb2aa}
  button.back{display:none}
  @container tasks (max-width: 48rem){
    .chat{display:flex}
    aside,section{flex:1}
    .expanded aside,.chat:not(.expanded) section{display:none}
    button.back{display:grid}
    header,.log,footer{padding:.8em}
    .msg{max-width:90%}
    header .btn{flex:none}
  }
  @container tasks (max-width:32rem){
    header:has(.name){
      display:grid;grid-template-columns:auto minmax(0,1fr) minmax(0,1fr) auto;
      gap:.5em;padding:.65em .75em;
    }
    header .avatar{display:none}
    header .name{grid-column:2/-1;grid-row:1;gap:.1em}
    header:has(.more) .name{grid-column-end:-2}
    header .more{grid-column:4;grid-row:1}
    header .back{grid-column:1;grid-row:1}
    header .btn{grid-row:2;grid-column:span 2;justify-content:center;min-width:0;white-space:normal;padding:.5em}
    header:not(:has(.btn ~ .btn)) .btn{grid-column:1/-1}
    header .name small{display:flex;gap:.3em;white-space:nowrap;min-width:0;overflow:hidden}
    header .name h2,header .name small span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    header button{min-height:2.4rem}
    header button.icon{min-width:2.4rem}
  }
  /* Keep the draft and attachments above the keyboard. Let longer status
     messages and history scroll independently. */
  :global(.mobile-chat) .chat{grid-template-rows:minmax(0,1fr)}
  :global(.mobile-chat) footer{display:flex;flex-direction:column;min-height:0;gap:.45em;padding:.5em .65em}
  :global(.mobile-chat) footer > :not(.pending,.compose,dialog){min-height:0;overflow:auto;overscroll-behavior:contain}
  :global(.mobile-chat) .pending,:global(.mobile-chat) .compose{flex:none}
  :global(.mobile-chat) .compose{padding:.26em .35em .26em .55em;gap:.35em}
  :global(.mobile-chat) textarea{font-size:max(1em,16px);max-height:min(7em, max(2.4em, var(--chat-height) * .19))}
  :global(.mobile-chat) .log{overscroll-behavior:contain}
  :global(.short-chat) header{padding:.2em .55em;max-height:3.5em;overflow:auto;flex:none}
  :global(.short-chat) header .avatar{display:none}
  :global(.short-chat) .new,:global(.short-chat) .log{padding-block:0}
  :global(.short-chat) footer{padding-block:.2em;gap:.15em}
  :global(.short-chat) .pending button{padding:.1em .5em}
  :global(.short-chat) .pending img{display:block;height:2em}
  :global(.short-chat) section:has(.pending) header{max-height:min(3.5em, max(0px, var(--chat-height) - 6.4em))}
  @container tasks (max-width:24rem){
    h2{font-size:1.07em}
    header{gap:.4em}
  }
</style>
