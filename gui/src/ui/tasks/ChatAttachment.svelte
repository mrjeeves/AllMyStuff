<script lang="ts">
  import { browserCommand } from "../../browser/browser-backend";
  import { app } from "../../store.svelte";
  import { inbox } from "../../chat.svelte";
  import type { ChatLine, Conversation } from "../../chat";
  import { chatDestination } from "../../chat-previews";
  import { humanBytes } from "../../types";
  import ChatVideo from "./ChatVideo.svelte";
  import { videoMime } from "../../chat-video";
  import ChatImageViewer from "./ChatImageViewer.svelte";
  import { fleetfilesMaterialize, localFileOpen, chatImage } from "../../tauri";
  let { line, conversation, large = false }: {line:ChatLine;conversation:Conversation;large?:boolean} = $props();
  const token = $derived("chat:" + line.id);
  const saved = $derived(app.sharedDownloads[token]);
  const preview = $derived(app.sharedDownloads["chat:preview:" + line.id]);
  const download = $derived(preview?.state === "fetching" ? preview : saved ?? preview);
  let usingPreview = $state(false);
  const source = $derived(usingPreview ? preview : saved);
  const sender = $derived(app.isMe(line.author));
  const home = $derived(sender || inbox.ownDevices.has(line.author));
  const host = $derived.by(()=>{
    const author=app.machineByAnyId(line.author);
    if (author?.online) return author.id;
    // Only a known sibling of the sender can serve a replica. Never send
    // the token to another member of a multi-fleet group as a fallback.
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
  const removed = $derived(!!line.removed);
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
  let viewing = $state(false);
  let original = $state("");
  let previewStatus = $state("");
  let phase = $state<"download" | "decode" | null>(null);
  let received = $state(0);
  const bytes = $derived(app.browserWorkspace ? received : source?.done ?? 0);
  const size = $derived(line.attachment?.size ?? 0);
  const percent = $derived(size && bytes ? Math.min(99, Math.floor(100 * bytes / size)) : 0);
  const finishing = $derived(phase === "decode" || (size > 0 && bytes >= size));
  const image = $derived(original || "data:image/jpeg;base64," + line.attachment?.preview);

  // Expanding the card starts one transfer. The overlay shares that same
  // request and decoded source, even when opened mid-download.
  const requested = $derived(expanded || viewing);

  function enlarge(overlay: boolean) {
    const alreadyOpen = requested;
    if (overlay) viewing = true;
    else expanded = !expanded;
    const file = line.attachment;
    if (!file || line.removed || !requested || app.browserWorkspace || home) return;
    if (alreadyOpen) return;
    usingPreview = (!saved || saved.state === "error") && !!imageType(file.name) && file.size <= maxPhoto;
    if (usingPreview) void app.downloadSharedFile(host, {token, name:file.name, size:file.size}, "preview");
  }

  const maxPhoto = 64 * 1024 * 1024;
  function imageType(name: string) {
    const type = name.match(/\.(png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i)?.[1]?.toLowerCase();
    return type && "image/" + (type === "jpg" ? "jpeg" : type);
  }

  $effect(() => {
    const file = line.attachment;
    phase = null;
    if (!requested || !file?.preview || line.removed) return;
    const mime = imageType(file.name);
    if (!mime || file.size > maxPhoto) {
      previewStatus = "Thumbnail only · Open the file to see the original";
      return;
    }
    const browser = !!app.browserWorkspace;
    const remote = !browser && !home;
    if (remote && source?.state !== "done") {
      if (source?.state === "fetching") phase = "download";
      previewStatus = source?.state === "fetching" ? "Downloading original…" :
        source?.state === "error" ? "Thumbnail only · Download failed" : "Thumbnail only";
      return;
    }
    const cached = remote && source?.preview;
    const local = remote ? source?.note : undefined;
    const id = line.id;
    const peer = browser ? host : "";
    let url = "";
    const request = new AbortController();
    const { signal } = request;
    received = 0;
    phase = browser ? "download" : "decode";
    previewStatus = browser ? "Downloading original…" : "Loading original…";
    void (async () => {
      let blob: Blob;
      if (browser) {
        const fetchImage = browserCommand("chat_attachment");
        const body = await fetchImage?.({id, peer, signal, preview:true,
          progress:(bytes: number) => { if (!signal.aborted) received = bytes; }});
        if (!(body instanceof Blob)) throw Error("The original isn’t available yet.");
        blob = body;
      } else if (cached) {
        blob = await chatImage("", file.size, file.sha256, id);
      } else {
        if (/[\\/]/.test(id + file.name)) throw Error("Invalid photo name.");
        const path = local ?? (await fleetfilesMaterialize("Desktop/Attachments/" + id + "--" + file.name)).path;
        if (signal.aborted) return;
        if (!path) throw Error("The photo isn’t available on this device.");
        blob = await chatImage(path, file.size, file.sha256);
      }
      if (signal.aborted) return;
      phase = "decode";
      url = URL.createObjectURL(blob.slice(0, blob.size, mime));
      const probe = new Image();
      probe.src = url;
      await probe.decode();
      if (signal.aborted) return;
      original = url;
      phase = null;
      previewStatus = "Original image";
    })().catch(() => {
      if (signal.aborted) return;
      phase = null;
      previewStatus = "Thumbnail only · Couldn’t load the original";
    });
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
      original = "";
    };
  });

  async function open(watch = false){
    const file=line.attachment;
    if(!file || busy || line.removed)return;
    busy=true;error="";
    try{
      if(app.browserWorkspace){
        const download=browserCommand("chat_attachment");
        if(!download)throw Error("Chat is starting.");
        controller=new AbortController();done=0;
        const body=await download({id:line.id,peer:host,signal:controller.signal,preview:watch,progress:(n:number)=>done=n});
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
        if (preview?.state !== "done") usingPreview = false;
        if(video) watching=true;
        await app.downloadSharedFile(host,{token,name:file.name,size:file.size},
          file.preview && imageType(file.name) && file.size <= maxPhoto ? "save" : undefined, folder);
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
    <span class="image-progress" aria-hidden="true">
      <svg class:spin={finishing || !percent} width="16" height="16" viewBox="0 0 20 20" fill="none" stroke-width="2.5">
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
  {:else}
    <div class="card" class:expanded={large || expanded || playing} class:playing>
      {#if playing}
        <ChatVideo id={line.id} {file} path={saved?.state==="done" ? saved.note : undefined} source={videoUrl} body={videoBody}/>
      {:else if file.preview && !video}
        <button class="thumbnail" aria-label={large ? "Enlarge image" : expanded ? "Collapse image preview" : "Expand image preview"}
          aria-expanded={large ? undefined : expanded} onclick={() => enlarge(large)}>
          <img src={image} alt={file.name} />
          {#if expanded && !viewing}{@render loading()}{/if}
        </button>
        {#if large || expanded}
          <div>
            <button onclick={() => enlarge(true)}>Enlarge ↗</button>
            {#if expanded && !original && !viewing}<small class:sr-only={!!phase} role="status">{previewStatus}</small>{/if}
            {#if !large}<button onclick={() => expanded = false}>Collapse</button>{/if}
          </div>
        {/if}
        {#if viewing}
          <ChatImageViewer {loading} src={image} name={file.name} status={previewStatus} close={() => viewing = false}/>
        {/if}
      {/if}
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
            <button onclick={closeVideo}>Close video</button>
          {:else if video && (app.browserWorkspace || home || saved?.state==="done")}
            <button class="watch" disabled={busy} onclick={()=>open(true)}><span aria-hidden="true">▶</span> Watch here</button>
          {/if}
          {#if playing && videoUrl}
            <a href={videoUrl} download={file.name}>Download</a>
          {:else}
            <button disabled={busy || (!!app.browserWorkspace && !!phase)} onclick={()=>open()}>{action}</button>
          {/if}
          {#if sender}<button disabled={busy} onclick={()=>confirming=true}>Remove</button>{/if}
        </div>
      {/if}
      {#if error || download?.state==="error"}<small role="alert">{error||download?.note}</small>{/if}
    </div>
  {/if}
{/if}

<style>
  .card{display:grid;gap:.62em;width:min(17em,100%);min-width:min(12em,100%);font-size:.94em;white-space:normal;padding:.25em 0}
  .card.expanded { width:min(32em,100%); grid-template-columns:minmax(0,1fr); }
  .card.playing .title { grid-row:1; }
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
  .image-progress svg { color:#62e1c2; transform:rotate(-90deg); flex:none; }
  @media (prefers-reduced-motion:no-preference) {
    .image-progress .spin { animation:loading 1s linear infinite; }
  }
  @keyframes loading { to { transform:rotate(270deg); } }
  .card .thumbnail { position:relative; display:block; border:none; padding:0; border-radius:.65em; overflow:hidden; cursor:zoom-in; }
  .thumbnail:hover { outline:2px solid var(--accent-ink); }
  .thumbnail[aria-expanded=true] { cursor:zoom-out; }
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
