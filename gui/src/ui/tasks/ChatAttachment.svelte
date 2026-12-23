<script lang="ts">
  import { browserCommand } from "../../browser/browser-backend";
  import { browserSavePicker } from "../../browser/browser-file-save";
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import type { ChatLine, Conversation } from "../../chat";
  import { chatDestination, downloadFolder } from "../../chat-previews";
  import { humanBytes } from "../../types";
  import ChatVideo from "./ChatVideo.svelte";
  import { videoMime } from "../../chat-video";
  import ChatImageStage from "./ChatImageStage.svelte";
  import { copyPhoto, getChatMedia, imageType, maxPhoto, waitForPhoto, type Photo } from "../../chat-media.svelte";
  import type { HomeAction } from "./HomeActions.svelte";
  import { onMount, untrack } from "svelte";
  import { cachedChatPhoto, chatDownloadExists, chatImage, fleetfilesMaterialize, isMobile, isTauri, localFileOpen, saveChatImage } from "../../tauri";
  let { line, conversation, tile = false, gallery, messageOptions }: {
    line:ChatLine; conversation:Conversation; tile?:boolean; gallery?:(step:number)=>void;
    messageOptions?:(el:HTMLElement)=>void;
  } = $props();
  const media = getChatMedia();
  const token = $derived("chat:" + line.id);
  const saved = $derived(app.sharedDownloads[token]);
  const preview = $derived(app.sharedDownloads["chat:preview:" + line.id]);
  const download = $derived(preview?.state === "fetching" ? preview : saved ?? preview);
  const source = $derived(preview?.state === "done" ? preview : download);
  const sender = $derived(app.isMe(line.author));
  const home = $derived(sender || inbox.ownDevices.has(line.author));
  const host = $derived.by(()=>{
    const author=app.machineByAnyId(line.author);
    if (author?.online) return author.id;
    // Legacy host hint. Current backends also know which fleet device
    // delivered the message and resolve the source after checking the cache.
    if(conversation.kind==="fleet" && conversation.key!=="own") {
      const sibling=conversation.peers.find(p=>p.online && p.id!==line.author);
      if(sibling)return app.machineByAnyId(sibling.id)?.id ?? sibling.id;
    }
    return author?.id ?? line.author;
  });
  let controller=$state.raw<AbortController>();
  let done=$state(0);
  let confirming = $state(false);
  let busy = $state(false);
  let error = $state("");

  const video = $derived(videoMime(line.attachment?.name ?? ""));
  const removed = $derived(!!line.removed || !!line.deleted);
  let watching = $state(false);
  let videoBody = $state.raw<Blob>();
  let videoUrl = $state("");
  const playing = $derived(!!video && watching &&
    (app.browserWorkspace ? !!videoUrl : home || saved?.state === "done"));
  $effect(() => {
    // A history refresh can replace the line object during playback.
    // Only a new file, withdrawal or closing the player retires its URL.
    if (!videoBody || removed) return;
    const url = URL.createObjectURL(videoBody.slice(0, videoBody.size, video));
    videoUrl = url;
    return () => {
      URL.revokeObjectURL(url);
      videoUrl = "";
    };
  });
  function closeVideo() {
    watching = false;
    videoBody = undefined;
  }
  let expanded = $state(false);
  let photo = $state.raw<Photo>();
  const size = $derived(line.attachment?.size ?? 0);
  const picture = $derived(!video && !!(line.attachment?.preview || imageType(line.attachment?.name ?? "")));
  const requested = $derived(picture && !removed && (!!gallery || expanded || media.last === line.id));
  const phase = $derived(photo?.phase ?? (requested && source?.state === "fetching" ? "download" : null));
  const bytes = $derived(app.browserWorkspace ? photo?.received ?? 0 : source?.done ?? 0);
  const percent = $derived(size && bytes ? Math.min(99, Math.floor(100 * bytes / size)) : 0);
  const finishing = $derived(phase === "decode" || (size > 0 && bytes >= size));
  const image = $derived(photo?.original || (line.attachment?.preview ? "data:image/jpeg;base64," + line.attachment.preview : ""));
  const previewStatus = $derived(photo?.status || (source?.state === "error" ? "Download failed" :
    image ? "Thumbnail only · Open the file to see the original" : "Download the file to see the original"));

  function enlarge() {
    if (expanded) showGallery();
    else {
      media.last = line.id;
      expanded = true;
    }
  }
  function showGallery() {
    media.show(line,videoBody);
    expanded = false;
    if (video) closeVideo();
  }

  const cacheable = $derived(!!line.attachment?.preview && !!imageType(line.attachment.name) && size <= maxPhoto);

  async function localOriginal() {
    if (saved?.state === "done" && saved.note) return saved.note;
    if (home) {
      const name = line.attachment!.name;
      if (/[\\/]/.test(line.id + name)) throw Error("Invalid photo name.");
      const result = await fleetfilesMaterialize("Desktop/Attachments/" + line.id + "--" + name);
      if (!result.path) throw Error("This attachment isn’t available in Fleetfiles yet.");
      return result.path;
    }
    if (saved?.state === "fetching") {
      await waitForPhoto(token);
      return app.sharedDownloads[token].note;
    }
    if (preview?.state === "done" && (await cachedChatPhoto(line.id, false))?.cached) return undefined;
    await app.downloadSharedFile(host, {token, name:line.attachment!.name, size}, "preview");
    await waitForPhoto("chat:preview:" + line.id);
    return undefined; // The desktop node holds the verified original.
  }

  async function originalBlob() {
    const file = line.attachment!;
    if (app.browserWorkspace) {
      controller = new AbortController();
      done = 0;
      const body = await browserCommand("chat_attachment")?.({id:line.id, peer:host, preview:true,
        signal:controller.signal, progress:(n:number) => done = n});
      if (body instanceof Blob && !removed) return body;
      throw Error("This image isn’t available.");
    }
    const path = await localOriginal();
    return chatImage(path ?? "", size, file.sha256, path ? undefined : line.id);
  }

  async function savePicture(saveAs: boolean) {
    const file = line.attachment!;
    if (app.browserWorkspace) {
      const picker = browserSavePicker();
      if (!picker) return;
      const handle = await picker({ suggestedName: file.name });
      const blob = await originalBlob();
      const writer = await handle.createWritable();
      try {
        await writer.write(blob);
        await writer.close();
      } catch (e) {
        await writer.abort().catch(() => {});
        throw e;
      }
    } else {
      const folder = saveAs ? downloadFolder() || undefined : await chatDestination();
      if (folder === null || removed) return;
      const path = await localOriginal();
      if (removed) return;
      const result = await saveChatImage(line.id, file, path, saveAs, folder);
      if (!result) return;
      app.sharedDownloads[token] = { token, name:file.name, state:"done", done:size, total:size,
        note:result, customFolder:saveAs || !!folder };
    }
    app.toast("ok", "Image saved");
  }

  async function photoAction(action:()=>Promise<void>) {
    if (busy || removed) return;
    busy = true;
    error = "";
    try { await action(); }
    catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        error = e instanceof Error ? e.message : String(e);
        app.toast("warn", error);
      }
    } finally { busy = false; controller = undefined; }
  }

  async function pictureOptions(event:MouseEvent) {
    const file = line.attachment;
    const desktop = isTauri() && !isMobile() && !app.browserWorkspace;
    if (!file || removed || (!desktop && !app.browserWorkspace)) return;
    event.preventDefault();
    event.stopPropagation();
    const el = event.currentTarget as HTMLElement;
    const point = event.clientX || event.clientY ? {x:event.clientX, y:event.clientY} : undefined;
    const existing = desktop && saved?.state === "done" ? saved.note : "";
    if (existing && !(await chatDownloadExists(existing, size).catch(() => false)) && saved?.note === existing)
      delete app.sharedDownloads[token];
    if (!el.isConnected || removed) return;
    const path = desktop && saved?.state === "done" ? saved.note : "";
    const available = !!app.browserWorkspace || home || !!path || cacheable;
    const items: HomeAction[] = [];
    if (!gallery) items.push({label:"View image", icon:"eye", run:showGallery});
    if (available && size <= maxPhoto && typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
      items.push({label:"Copy image", icon:"copy", disabled:busy, run:() => photoAction(async () => {
        await copyPhoto(originalBlob);
        app.toast("ok", "Image copied");
      })});
    }
    if (path) {
      const label = /^Mac/.test(navigator.platform) ? "Show in Finder" :
        /^Win/.test(navigator.platform) ? "Show in File Explorer" : "Show in folder";
      items.push({label, icon:"files", divider:items.length > 0, run:() => photoAction(() => localFileOpen(path, true))});
    } else {
      items.push({label:"Download", icon:"download", divider:items.length > 0,
        disabled:busy || saved?.state === "fetching" || (!!phase && !!app.browserWorkspace),
        run:() => desktop && home ? photoAction(() => savePicture(false)) : open()});
    }
    if (available && (desktop || browserSavePicker())) {
      items.push({label:"Save as…", icon:"edit", disabled:busy, run:() => photoAction(() => savePicture(true))});
    }
    if (messageOptions) items.push({label:"Message options…", icon:"offer", divider:true, run:() => messageOptions?.(el)});
    await media.menu?.show(el, file.name, "rooms", items, point);
  }

  // Start remote photo transfers once. Saving a copy and downloading a
  // preview use separate tokens, but both surfaces follow the same source.
  $effect(() => {
    if (!requested || app.browserWorkspace || home) return;
    untrack(() => {
      const file = line.attachment;
      if (!file?.preview || !imageType(file.name) || file.size > maxPhoto ||
        (saved && saved.state !== "error") || preview?.state === "fetching" || preview?.state === "done") return;
      void app.downloadSharedFile(host, {token, name:file.name, size:file.size}, "preview");
    });
  });

  $effect(() => {
    if (!requested) return;
    const file = line.attachment;
    const mime = file && imageType(file.name);
    if (!file || !mime || file.size > maxPhoto) return;
    const browser = !!app.browserWorkspace;
    const remote = !browser && !home;
    if (remote && source?.state !== "done") return;
    const cached = !!(remote && source?.preview);
    const path = remote ? source?.note : undefined;
    const lease = untrack(() => media.acquire(line.id, file, mime, browser ? host : null, cached, path));
    photo = lease.photo;
    return () => { lease.release(); photo = undefined; };
  });

  onMount(() => {
    if (gallery && video) {
      if (media.video) { videoBody = media.video; watching = true; }
      else if (app.browserWorkspace) void open(true,true);
      else if (home || saved?.state === "done" || saved?.state === "fetching") watching = true;
    }
    return () => controller?.abort();
  });

  async function open(watch = false, cachedOnly = false){
    const file=line.attachment;
    if(!file || busy || line.removed)return;
    busy=true;error="";
    try{
      if(app.browserWorkspace){
        const download=browserCommand("chat_attachment");
        if(!download)throw Error("Chat is starting.");
        controller=new AbortController();done=0;
        const body=await download({id:line.id,peer:host,signal:controller.signal,cachedOnly,preview:watch,progress:(n:number)=>done=n});
        if(video && body instanceof Blob && !line.removed){
          videoBody=body;
          watching=true;
        }
      }else if(watch && video && (home || saved?.state==="done")){
        watching=true;
      }else if(home){
        const result=await fleetfilesMaterialize("Desktop/Attachments/"+line.id+"--"+file.name);
        if(!result.path) throw Error("This attachment isn’t available in Fleetfiles yet.");
        await localFileOpen(result.path);
      }else if(saved?.state==="done") await localFileOpen(saved.note,true);
      else {
        const folder = await chatDestination();
        if (folder === null || line.removed) return;
        if(video) watching=true;
        await app.downloadSharedFile(host,{token,name:file.name,size:file.size},
          cacheable ? "save" : undefined, folder);
      }
    }catch(e){error=String(e);}
    finally{busy=false;controller=undefined;}
  }

  const action = $derived.by(() => {
    if (busy) return "Opening…";
    if (app.browserWorkspace) return error ? "Retry" : "Download";
    if (home) return "Open";
    if (saved?.state === "done") return saved.customFolder ? "Show in folder" : "Show in Downloads";
    return saved?.state === "error" ? "Retry" : "Download";
  });

  async function remove(){
    busy=true;error="";
    try{await inbox.removeAttachment(line.id);}
    catch(e){error=String(e);}
    finally{busy=confirming=false;}
  }
</script>
{#snippet loading()}
  {#if phase}
    <span class="image-progress" role="status">
      <svg aria-hidden="true" class:spin={finishing || !percent} width="16" height="16" viewBox="0 0 20 20" fill="none" stroke-width="2.5">
        <circle cx="10" cy="10" r="8" stroke="#ffffff36"/>
        <circle cx="10" cy="10" r="8" stroke="currentColor" stroke-linecap="round" pathLength="100"
          stroke-dasharray={(finishing || !percent ? 27 : percent) + " 100"} />
      </svg>
      {finishing ? "Loading original…" : percent ? "Downloading " + percent + "%" : "Downloading…"}
    </span>
  {/if}
{/snippet}
{#if line.attachment}
  {@const file=line.attachment}
  {#if removed}
    <small>Attachment removed · {file.name}</small>
  {:else if gallery && picture && (image || photo || phase)}
    <ChatImageStage src={image} name={file.name} status={phase ? "" : previewStatus}
      {loading} moveBy={gallery} close={() => media.close()} oncontextmenu={pictureOptions}/>
  {:else}
    <div class="card" class:tile={tile && !expanded && !playing && !!image}
      class:expanded={expanded || playing} class:playing class:gallery={!!gallery}>
      {#if playing}
        <ChatVideo large={!!gallery} id={line.id} {file} path={saved?.state==="done" ? saved.note : undefined} source={videoUrl} body={videoBody}/>
      {:else if picture && (image || !gallery)}
        <button class="thumbnail" aria-label={expanded ? "Enlarge image" : "Expand image preview"}
          aria-expanded={expanded} onclick={enlarge} oncontextmenu={pictureOptions}>
          {#if image}<img src={image} alt={file.name} loading={tile && !expanded ? "lazy" : "eager"} />{:else}<span>{file.name}</span>{/if}
          {@render loading()}
        </button>
        {#if expanded}
          <div>
            <button onclick={showGallery}>Enlarge ↗</button>
            {#if !photo?.original}<small class:sr-only={!!phase} role="status">{previewStatus}</small>{/if}
            <button onclick={() => expanded = false}>Collapse</button>
          </div>
        {/if}
      {/if}
      {#if !tile || !image || expanded}
        <div class="title">
          <svg width="22" height="26" viewBox="0 0 22 26" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 2h10l6 6v16H3z M13 2v6h6 M7 13h8 M7 17h6"/></svg>
          <div><strong>{file.name}</strong><small>{humanBytes(file.size)}{app.browserWorkspace?(sender?" · In browser":""):home?" · Fleetfiles":""}</small></div>
        </div>
        {#if confirming}
          <small>{app.browserWorkspace?"Stop sharing and remove the copy stored in this browser?":"Stop sharing and move the Fleetfiles copy to the Recycle Bin or Trash?"} Existing downloads will stay on other devices.</small>
          <div><button disabled={busy} onclick={remove}>Remove attachment</button>
          <button disabled={busy} onclick={()=>confirming=false}>Cancel</button></div>
        {:else if controller}
          <progress max={file.size||1} value={done}></progress>
          <div>{humanBytes(done)} <button onclick={()=>controller?.abort()}>Cancel</button></div>
        {:else if download?.state==="fetching"}
          <progress max={file.size || 1} value={download.done}></progress>
          <div>{humanBytes(download.done)} <button onclick={()=>app.cancelSharedDownload(download!.token)}>Cancel</button></div>
        {:else}
          <div>
            {#if playing}
              {#if !gallery}
                <button onclick={showGallery}>Enlarge ↗</button>
                <button onclick={closeVideo}>Close video</button>
              {/if}
            {:else if video && (app.browserWorkspace || home || saved?.state==="done")}
              <button class="watch" disabled={busy} onclick={()=>open(true)}><span aria-hidden="true">▶</span> Watch here</button>
            {/if}
            {#if video && !playing && !gallery}<button onclick={showGallery}>Gallery ↗</button>{/if}
            {#if playing && videoUrl}
              <a href={videoUrl} download={file.name}>Download</a>
            {:else}
              <button disabled={busy || (!!app.browserWorkspace && !!phase)} onclick={()=>open()}>{action}</button>
            {/if}
            {#if sender && !gallery}<button disabled={busy} onclick={()=>confirming=true}>Remove</button>{/if}
          </div>
        {/if}
        {#if error || download?.state==="error"}<small role="alert">{error||download?.note}</small>{/if}
      {/if}
    </div>
  {/if}
{/if}

<style>
  .card{display:grid;gap:.62em;width:min(17em,100%);min-width:min(12em,100%);font-size:.94em;white-space:normal;padding:.25em 0}
  .card.expanded { width:min(32em,100%); grid-template-columns:minmax(0,1fr); }
  .card.playing .title { grid-row:1; }
  .card.gallery { box-sizing:border-box; margin:auto; width:100%; justify-items:center; padding:.5em; }
  .gallery.playing { height:100%; min-height:0; grid-template-rows:minmax(0,1fr) auto auto; }
  .gallery.playing .title { display:none; }
  .gallery>div { justify-content:center; }
  .card.tile { width:100%; min-width:0; }
  .tile .thumbnail img { aspect-ratio:1; object-fit:cover; max-height:none; }
  .card.playing :is(button,a) { padding-inline:.62em; }
  .card .watch { background:#ffffff25; }
  .watch span { font-size:.82em; margin-right:.15em; }
  .card .title > div { min-width:0; overflow-wrap:anywhere; }
  .sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  .image-progress {
    position:absolute; z-index:1; left:50%; bottom:min(.85rem,8%); transform:translateX(-50%);
    display:flex; align-items:center; gap:.5em; width:max-content; max-width:95%; padding:.45em .85em;
    border:1px solid #ffffff30; border-radius:2em; box-shadow:0 2px 10px #0004; background:#10101eef;
    color:#fff; font-size:.82rem; font-weight:600; font-variant-numeric:tabular-nums; pointer-events:none;
  }
  .card:not(.expanded) .image-progress { font-size:.76rem; padding:.25em .6em; gap:.35em; }
  .image-progress svg { color:#62e1c2; transform:rotate(-90deg); flex:none; }
  @media (prefers-reduced-motion:no-preference) {
    .image-progress .spin { animation:loading 1s linear infinite; }
  }
  @keyframes loading { to { transform:rotate(270deg); } }
  .card .thumbnail { position:relative; display:block; border:none; padding:0; border-radius:.65em; overflow:hidden; cursor:zoom-in; }
  .thumbnail:hover { outline:2px solid var(--accent-ink); }
  .thumbnail { touch-action:manipulation; min-height:2.5em; }
  .thumbnail img { display:block; }
  .expanded img { max-height:45dvh; }
  .card>div{display:flex;gap:.55em;align-items:center;flex-wrap:wrap}
  .card .title{flex-wrap:nowrap;gap:.75em}
  .title svg{flex:none;opacity:.9}
  small{font-size:.85em;display:block;opacity:.9}
  img{width:100%;max-height:11em;object-fit:contain;border-radius:.6em;background:#0002}
  button,a{text-decoration:none;cursor:pointer;color:inherit;font:inherit;font-weight:600;font-size:.9em;background:#ffffff14;border:1px solid #ffffff38;border-radius:1em;padding:.32em .85em}
  button:hover,a:hover{background:#ffffff30}
  progress{width:100%;accent-color:#62e1c2;height:.5em}
</style>
