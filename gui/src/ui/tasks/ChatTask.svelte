<script lang="ts">
  import EmojiPicker from "../EmojiPicker.svelte";
  import ChatText from "../ChatText.svelte";
  import { tick, untrack, onMount } from "svelte";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { notifications } from "../../notifications.svelte";
  import { inbox } from "../../chat.svelte";
  import { address, type ChatLine, type Conversation, type PendingAttachment } from "../../chat";
  import { isMobile, isTauri, localFilePreview, onNativeFileDrag, pickFilesToShare } from "../../tauri";
  import ChatAttachment from "./ChatAttachment.svelte";
  import { humanBytes } from "../../types";
  import { FEATURE_CHAT } from "../../types";
  import Icon from "./Icon.svelte";

  import ConnectFleet from "./ConnectFleet.svelte";

  let connecting = $state(false);
  let query = $state("");
  let openDevices = $state("");
  let group = $state(false);
  let name = $state("");
  let chosen = $state<string[]>([]);
  let expanded = $state(false);
  let menu = $state(false);
  let busy = $state(false);
  let error = $state("");
  let input = $state<HTMLTextAreaElement>();
  let log = $state<HTMLDivElement>();
  let focused = $state(document.hasFocus());
  let layoutWidth = $state(0);
  let logHeight = $state(0);
  let follow = true;
  let lastKey = "";
  const current = $derived(inbox.active);
  const key = $derived(group ? "new" : current?.key ?? "");
  const draft = $derived(inbox.drafts[key] ?? "");
  const latest = $derived(new Map(inbox.latest.map(m => [m.thread,m])));
  const fleets = $derived(inbox.threads.filter(t=>t.kind==="fleet"));
  const clock = new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit"});
  const date = new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric"});
  const stamp = (at:number) => new Date(at).toDateString() === new Date().toDateString() ? clock.format(at) : date.format(at);
  const initials = (s:string) => s.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase();
  const deviceName = (id:string) => app.isMe(id) ? "This device" : app.machineByAnyId(id)?.label ??
    fleets.flatMap(t=>t.peers).find(p=>p.id===id)?.label ?? id.slice(0,8);
  const label = (t:Conversation) => t.kind==="room" ? "Room" : t.kind==="group" ? "Group" : t.key==="own" ? "Your fleet" : "Fleet";
  const last = (t:Conversation) => t.room ? app.roomChat[t.room.id]?.at(-1) : latest.get(t.key);
  const newMeshChat = (t:Conversation) => !last(t) && (t.key.startsWith("fleet:mesh:") || t.unavailable==="upgrade");
  const rows = $derived.by(()=>{
    const term=query.trim().toLowerCase();
    return inbox.threads.filter(t=>[t.title,t.hint,label(t),last(t)?.text,...t.peers.map(p=>p.label)]
      .join(" ").toLowerCase().includes(term)).sort((a,b)=>
        (last(b)?.at??0)-(last(a)?.at??0) || Number(newMeshChat(a))-Number(newMeshChat(b)));
  });
  const firstVisible = $derived(rows.find(newMeshChat));
  const target = $derived(current?.peers.find(p=>p.id===inbox.target));
  const lines = $derived.by((): ChatLine[] => {
    if(!current?.room) return inbox.messages;
    return (app.roomChat[current.room.id] ?? []).map((line,i)=>{
      const who=app.roomChatWho(line);
      return {thread:key,seq:i,id:String(i),author:line.from,name:who.who,device:who.machine,text:line.text,at:line.at};
    });
  });
  const isMine=(m:ChatLine)=>app.isMe(m.author) || (!current?.room && current?.key!=="own" && inbox.ownDevices.has(m.author));
  const selectedGroup = $derived(latest.get(key)?.group);
  const needsUpdate = $derived(current?.kind === "fleet" && isTauri()
    ? current.peers.filter(p => {
        const features = app.machineByAnyId(p.id)?.features;
        return p.online && features?.length && !features.includes(FEATURE_CHAT);
      })
    : []);
  const call = $derived.by(()=>{
    if (!current || current.room) return current?.room;
    return app.rooms.find(r=>r.name===current.title && r.members.length===current.peers.length+1 &&
      current.peers.every(p=>r.members.some(m=>canonicalNodeId(m)===p.id)));
  });

  $effect(()=>{
    if(!inbox.jumpTo && !group && !current && rows.length && !query) {
      const first=rows[0];
      untrack(()=>void inbox.select(first));
    }
  });
  $effect(()=>{
    const t=current;
    void expanded;
    void logHeight;
    if (!t || inbox.jumpTo || group || !focused || app.settingsOpen || !layoutWidth || !log?.clientWidth) return;
    inbox.reading=t.key;
    untrack(()=>{
      if (notifications.log.unread || notifications.loading) {
        void notifications.change({ action:"thread", thread:t.key });
      }
    });
    if(t.room) {
      if(app.roomUnread[t.room.id])app.roomUnread[t.room.id]=0;
    } else if(lines.length) inbox.read(t.key);
    return ()=>{inbox.reading="";};
  });
  $effect(()=>{
    const key=inbox.jumpTo;
    if (!key) return;
    const row=inbox.threads.find(t=>t.key===key);
    untrack(()=>{
      inbox.jumpTo="";
      if (row) {query="";connecting=false;void choose(row);}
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
  async function choose(t:Conversation,peer:string|null=null){
    gallery=menu=group=false; expanded=true;error="";follow=true;
    await inbox.select(t,peer);
    input?.focus();
  }
  let pane = $state<HTMLElement>();
  let dragging = $state(false);
  let gallery = $state(false);
  let copying = $state("");
  const drafts = $derived(inbox.attachments);
  const pending = $derived(drafts[key] ?? []);
  const canAttach = $derived(isTauri() && !isMobile() && !!key && (group || (!current?.room && !current?.unavailable)));
  const space = $derived(error.match(/attachment-space:(\d+):(\d+)/));
  const shown = $derived(gallery ? lines.filter(m=>m.attachment && !m.removed) : lines.filter(m=>!m.withdrawn));

  $effect(()=>{
    void key;
    gallery=false;
  });
  function queue(items:PendingAttachment[],conversation=key) {
    if(!canAttach || busy || key!==conversation || !items.length)return;
    gallery=false;error="";
    drafts[key]=[...pending,...items];
    input?.focus();
  }
  function paths(files:string[],conversation=key){
    queue(files.map(path=>({path,name:path.split(/[\\/]/).pop()||"File"})),conversation);
  }
  async function pick(){
    const conversation=key;
    paths(await pickFilesToShare("Attach files to Chat"),conversation);
  }
  function paste(event:ClipboardEvent){
    if(!canAttach||busy)return;
    const file=Array.from(event.clipboardData?.files ?? []).find(f=>f.type==="image/png");
    if(!file)return;
    event.preventDefault();
    const conversation=key;
    const reader=new FileReader();
    reader.onload=()=>queue([{name:"Screenshot.png",png:String(reader.result).split(",")[1]}],conversation);
    reader.onerror=()=>error="Couldn’t read the screenshot. Try pasting again.";
    reader.readAsDataURL(file);
  }
  onMount(()=>{
    if(!isTauri() || isMobile())return;
    const off=onNativeFileDrag(event=>{
      dragging=false;
      if(event.type==="leave" || !pane || !canAttach || busy)return;
      if(!pane.contains(document.elementFromPoint(event.x,event.y)))return;
      if(event.type==="drop")paths(event.paths);
      else dragging=true;
    });
    return ()=>{void off.then(stop=>stop());};
  });
  async function preview(file:PendingAttachment){
    if(file.preview || !/\.(png|jpe?g|webp|gif)$/i.test(file.name)) return;
    try{
      const image=new Image();
      if(file.png) image.src="data:image/png;base64,"+file.png;
      else if(file.path){
        const result=await localFilePreview(file.path);
        if(result.kind!=="image")return;
        image.src="data:"+result.mime+";base64,"+result.data;
      }else return;
      await image.decode();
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
    const text=draft.trim();
    if((!text && !pending.length)||busy)return;
    busy=true;error="";
    const sending=key;
    const session=app.fleetNetworkId;
    const files=canAttach?[...pending]:[];
    const creating=group;
    try {
      if(creating && (!name.trim() || !chosen.length))throw Error("Give your group a name and choose a fleet.");
      if(!creating && current?.room){
        app.sendRoomChat(text,current.room);
        inbox.drafts[sending]="";
        return;
      }
      if(!creating && !current)return;
      const destination=creating ? {title:name.trim(),fleets:[...chosen]} : address(current!,inbox.target);
      let created:string|undefined;
      for(let i=0; i<Math.max(files.length,1); i++){
        const file=files[i];
        if(file){copying=file.name;await preview(file);}
        if(session!==app.fleetNetworkId)throw Error("Your fleet changed. Select a conversation again.");
        const caption=(i===0 && text) || (file ? "📎 "+file.name : "");
        const id:string=await inbox.send(created ? {thread:created}:destination,caption,file);
        if(session!==app.fleetNetworkId)return;
        if(creating)created=id;
        if(file) drafts[created??sending]=files.slice(i+1);
        if(i===0){
          if(inbox.drafts[sending]?.trim()===text)inbox.drafts[sending]="";
          if(created){
            drafts[sending]=[];
            const thread=inbox.threads.find(t=>t.key===created);
            if(thread && key===sending) await choose(thread);
            chosen=[];name="";
          }
        }
      }
      gallery=false;follow=true;
      await tick();
      if(log)log.scrollTop=log.scrollHeight;
    }catch(e){error=String(e);}
    finally {busy=false;copying="";input?.focus();}
  }
  async function older(){
    if(!log)return;
    const before=log.scrollHeight;follow=false;
    await inbox.load(true);await tick();
    log.scrollTop+=log.scrollHeight-before;
  }
  function startCall(){
    if(!current)return;
    if(call)app.joinRoom(call.id);
    else {
      const id=app.createRoom(current.title,current.peers.map(p=>p.id));
      app.joinRoom(id);
    }
  }
</script>

{#snippet avatar(t:Conversation)}
  <span class="avatar" class:group={t.kind==="group"} class:room={!!t.room}>
    {#if t.room}<Icon name="rooms"/>{:else if t.kind==="group"}<Icon name="sharing"/>{:else}{initials(t.title)}{/if}
    {#if t.peers.some(p=>p.online)}<i></i>{/if}
  </span>
{/snippet}

<svelte:window onfocus={()=>focused=true} onblur={()=>focused=false}
  onkeydown={e=>{ if(e.key==="Escape") menu=false; }}/>
{#if connecting}
  <ConnectFleet caption="Open chat" close={()=>connecting=false} proceed={id=>{
    const thread = fleets.find(t=>t.key==="fleet:"+id);
    if (thread) {query="";void choose(thread);}
  }}/>
{/if}
<div class="chat" class:expanded bind:clientWidth={layoutWidth}>
  <aside>
    <div class="tools">
      <h1>Chat</h1>
      <button class="icon" title="New group" aria-label="New group" onclick={()=>{group=true;expanded=true;menu=false;error="";}}><Icon name="edit"/></button>
      <button class="icon more" title="Chat and room options" aria-label="Chat and room options" aria-expanded={menu} onclick={()=>menu=!menu}>•••</button>
      {#if menu}
        <div class="options">
          <button onclick={()=>{menu=false;app.roomsDialog="create";}}>Create room</button>
          <button onclick={()=>{menu=false;app.roomsDialog="join";}}>Join with an ID</button>
          <button onclick={()=>{menu=false;app.roomsDialog="directory";}}>Manage rooms</button>
          <button onclick={()=>{menu=false;connecting=true;}}>Connect a fleet</button>
          <button onclick={() => { menu = false; app.openSettings("chat"); }}>Chat settings</button>
        </div>
      {/if}
    </div>
    {#if app.direct.requests.length}
      <button class="btn small" onclick={()=>connecting=true}>{app.direct.requests.some(r=>r.inbound) ? "Review connection request" : "View pending connection"}</button>
    {/if}
    <label class="find"><Icon name="search" size={16}/><input aria-label="Search chats" placeholder="Search chats, fleets or devices" bind:value={query}/></label>
    <nav aria-label="Conversations">
      {#each rows as t (t.key)}
        {@const line=last(t)}
        {#if t===firstVisible}<h3 class="visible">On your meshes</h3>{/if}
        {@const unread=t.room ? app.roomUnread[t.room.id] : inbox.unread[t.key]}
        <div class="row" class:active={key===t.key}>
          <button class="person" aria-pressed={key===t.key} onclick={()=>choose(t)}>
            {@render avatar(t)}
            <span class="name">
              <span class="line"><strong>{t.title}</strong>{#if line}<time>{stamp(line.at)}</time>{/if}</span>
              <small>{t.hint||label(t)} · {#if t.unavailable==="upgrade"}Update needed{:else if t.unavailable==="offline"}Offline{:else}{t.peers.length+ (t.kind==="fleet" && t.key!=="own" ? 0 : 1)} {t.peers.length+(t.kind==="fleet" && t.key!=="own" ? 0 : 1)===1?"device":"devices"}{/if}</small>
              {#if line}<span class="preview">{line.text}</span>{/if}
            </span>
            {#if unread}<b aria-label="Unread" class="dot"></b>{/if}
          </button>
          {#if !t.unavailable && t.kind==="fleet" && t.peers.length}
            <button class="disclose" aria-label={"Devices in "+t.title} aria-expanded={openDevices===t.key}
              onclick={()=>openDevices=openDevices===t.key?"":t.key}><Icon name="next" size={15}/></button>
          {/if}
        </div>
        {#if !t.unavailable && t.kind==="fleet" && (openDevices===t.key || query && t.peers.some(p=>p.label.toLowerCase().includes(query.toLowerCase())))}
          <div class="tree">
            {#each t.peers as p (p.id)}
              <button class:selected={key===t.key && inbox.target===p.id} onclick={()=>choose(t,p.id)} title="Highlight this device for everyone in the fleet">
                <Icon name="device" size={15}/><span>{p.label}</span><i class:live={p.online}></i>
              </button>
            {/each}
          </div>
        {/if}
      {:else}
        <p class="hint">{query?"No matching conversations":"Fleets on your meshes appear here automatically."}</p>
      {/each}
    </nav>
    <div class="fallback">Can’t see a fleet? <button onclick={()=>{menu=false;connecting=true;}}>Connect by number</button></div>
    {#if inbox.error && !current}<p class="error hint" role="alert">{inbox.error}</p>{/if}
  </aside>

  <section bind:this={pane}>
    {#if dragging}<div class="drop">Drop to attach to {group?"new group":current?.title}</div>{/if}
    {#if group || current}
      <header>
        <button class="icon back" aria-label="Back to conversations" onclick={()=>{expanded=false;menu=false;}}><Icon name="back"/></button>
        {#if group}<h2>New group</h2>
        {:else if current}
          {@render avatar(current)}
          <div class="name"><h2>{current.title}{#if current.hint && key!=="own"} · {current.hint}{/if}</h2>
            <small>{label(current)} · {current.peers.filter(p=>p.online).length} online{current.room?" · Session chat":""}</small>
          </div>
          {#if !current.room && isTauri()}
            <button class="btn small" aria-pressed={gallery} title="Attachments in this conversation" onclick={()=>gallery=!gallery}>{gallery?"Messages":"Files"}</button>
          {/if}
          {#if !current.unavailable}
          <button class="btn small" title="Start or join a room for video, audio, screen sharing and files" onclick={startCall}>
            <Icon name="remote" size={16}/>{call?"Open room":"Start call"}
          </button>
          {/if}
        {/if}
      </header>
      {#if group}
        <div class="new">
          <label>Group name<input placeholder="Design team" bind:value={name} maxlength="80"/></label>
          <h3>Invite fleets</h3>
          <p>Everyone in your fleet is included. Choose the other fleets to invite. This device hosts the group and relays messages when connected.</p>
          {#each fleets.filter(f=>f.key!=="own" && !f.unavailable) as f}
            <label class="pick"><input type="checkbox" value={f.key} bind:group={chosen}/>{@render avatar(f)} {f.title} {f.hint??""} <small>{f.peers.length} devices</small></label>
          {:else}
            <button class="btn" onclick={()=>{menu=false;connecting=true;}}>Connect a fleet</button>
          {/each}
        </div>
      {:else if current}
        <div class="log" bind:this={log} bind:clientHeight={logHeight} role="log" aria-label="Messages" onscroll={()=>{if(log)follow=log.scrollHeight-log.scrollTop-log.clientHeight<64;}}>
          {#if inbox.hasOlder && !current.room}<button class="btn small" onclick={older}>Load earlier messages</button>{/if}
          {#each shown as m,i (m.id)}
            {@const prev=shown[i-1]}
            {@const mine=isMine(m)}
            {@const first=!prev || prev.name!==m.name || prev.device!==m.device || isMine(prev)!==mine || m.at-prev.at>300000 || prev.target!==m.target}
            {#if !prev || new Date(prev.at).toDateString()!==new Date(m.at).toDateString()}
              <div class="day">{new Date(m.at).toLocaleDateString(undefined,{weekday:"long",month:"short",day:"numeric"})}</div>
            {/if}
            <div class="msg" class:mine class:first>
              {#if first}<div class="by">{mine?"You":m.name}{m.device?" · "+m.device:""}</div>{/if}
              <div class="bubble" class:forMe={m.target && app.isMe(m.target)}>
                {#if m.target}<div class="focus">@{deviceName(m.target)}</div>{/if}{#if !m.attachment || m.text!=="📎 "+m.attachment.name}<ChatText text={m.text}/>{/if}{#if m.attachment}<ChatAttachment line={m} conversation={current}/>{/if}</div>
              <time>{clock.format(m.at)}{#if !current.room && app.isMe(m.author) && isTauri()}
                · {m.saved ? (m.group && !app.isMe(m.group.host) ? "Sent to host" : "Delivered") : key==="own" && !current.peers.length ? "Saved" : "Queued"}
              {/if}</time>
            </div>
          {:else}
            {#if gallery}
              <div class="empty"><h2>No attachments here</h2><p>{inbox.hasOlder?"Load earlier messages to see older files.":"Drop a file or paste a screenshot in the message box."}</p></div>
            {:else}
            <div class="empty">{@render avatar(current)}
              <h2>{current.title}</h2>
              <p>{current.unavailable==="upgrade" ? "Update AllMyStuff on both sides to chat over a shared mesh, or connect by number." : current.room?"Messages here last for this session. Open the room for calls, screens and shared files.":"Start the conversation. Messages sync across your fleet."}</p>
            </div>
            {/if}
          {/each}
        </div>
      {/if}
      <footer>
        {#if space}
          <div class="space" role="alert">
            <strong>Needs {humanBytes(+space[1])} · {humanBytes(+space[2])} available</strong>
            <p>Chat keeps a copy in your fleet’s Attachments folder. Check the attachment limit and storage allocations, or free up space in Fleetfiles.</p>
            <button class="btn small" onclick={()=>app.openSettings("files")}>Storage settings</button>
            <button class="btn small" onclick={()=>app.openTask("files")}>Files &amp; Drives</button>
          </div>
        {:else if error || inbox.error}<div class="error" role="alert">{error || inbox.error}</div>{/if}
        {#if !group && current?.unavailable}
          {#if current.unavailable==="offline"}<small>Rejoin a shared mesh to continue this conversation.</small>{/if}
          <button class="btn" onclick={()=>connecting=true}>Connect by number</button>
        {:else}
        {#if !group && needsUpdate.length}
          <small class="update">{needsUpdate.map(p=>p.label).join(", ")} · Update AMS to receive Chat messages</small>
        {/if}
        {#if !group && current?.kind==="fleet"}
          <div class="audience">
            <select aria-label="Highlight a device" value={target?.id??""} onchange={e=>inbox.target=e.currentTarget.value||null}>
              <option value="">Entire fleet</option>
              {#each current.peers as p}<option value={p.id}>@{p.label}</option>{/each}
            </select>
            <small>{target?"Highlighted for this device. Everyone receives it.":key==="own"?"Visible to everyone in your fleet":"Visible to everyone in both fleets"}</small>
          </div>
        {:else if selectedGroup}<small>{app.isMe(selectedGroup.host)?"Hosted here":"Group chat"} · {selectedGroup.members.length} devices</small>{/if}
        {#if canAttach && pending.length}
          <div class="pending">
            {#each pending as item,i}
              <button disabled={busy} title={"Remove "+item.name} onclick={()=>{drafts[key]=pending.filter((_,n)=>i!==n);error="";}}>
                {#if item.png}<img src={"data:image/png;base64,"+item.png} alt=""/>{/if}
                <span>{item.name}</span> ×
              </button>
            {/each}
          </div>
          <small aria-live="polite">{copying?"Saving "+copying+" to Fleetfiles…":"A copy stays in Fleetfiles until you remove it."}</small>
        {/if}
        <div class="compose">
          {#if canAttach}
            <button class="icon attach" aria-label="Attach files" title="Attach files from this device" disabled={busy} onclick={pick}>
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M20 11.5 12 20a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.2-8.2"/></svg>
            </button>
          {/if}
          <textarea onpaste={paste} rows="1" bind:this={input} aria-label="Message" placeholder={group?"First message":"Message"} value={draft}
            oninput={e=>inbox.drafts[key]=e.currentTarget.value}
            onkeydown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.isComposing){e.preventDefault();void send();}}}></textarea>
          {#key key}<EmojiPicker {input} disabled={busy}/>{/key}
          <button class="send" aria-label="Send message" disabled={busy||(!draft.trim()&&!pending.length)} onclick={send}><Icon name="up" size={20}/></button>
        </div>
        {/if}
      </footer>
    {:else}
      <div class="empty"><Icon name="rooms" size={42}/><h2>Start a conversation</h2>
        <p>Choose a fleet on your mesh to start chatting. If you don’t share a mesh, connect with a nine-digit number.</p>
        <button class="btn primary" onclick={()=>{menu=false;connecting=true;}}>Connect a fleet</button>
        <button class="btn" onclick={()=>app.roomsDialog="join"}>Join with an ID</button>
      </div>
    {/if}
  </section>
</div>
<style>
  section{position:relative}
  .drop{pointer-events:none;position:absolute;inset:.65em;background:#121022ef;border:2px dashed var(--accent-ink);border-radius:1em;z-index:4;display:grid;place-content:center;font-size:1.2em;font-weight:650}
  .pending{display:flex;gap:.5em;overflow:auto}
  .pending button:not(.btn){display:flex;gap:.5em;align-items:center;padding:.4em .75em;border-radius:.8em;background:var(--surface-2);flex:none}
  .pending span{max-width:16em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .pending img{width:3.2em;height:2.6em;object-fit:cover;border-radius:.4em}
  .space{border:1px solid #f4be544f;border-radius:1em;padding:.85em 1em;background:#f4be540a}
  .space strong{color:#f4be54}
  .space p{margin:.3em 0 .7em;font-size:.93em}
  header{flex-wrap:wrap}
  .compose .attach{align-self:center;color:var(--accent-ink);flex:none}
  .bubble{min-width:0;max-width:100%;box-sizing:border-box}
  .chat{display:grid;grid-template-columns:clamp(18em,29%,25em) minmax(0,1fr);height:100%;min-height:0;color:var(--ink);font-size:1.04em}
  aside,section{display:flex;flex-direction:column;min-width:0;min-height:0}
  aside{border-right:1px solid var(--line);background:color-mix(in srgb,var(--surface) 69%,transparent);position:relative}
  button,select,textarea,input{font:inherit;color:inherit}
  button:not(.btn){background:none;border:0;cursor:pointer}
  button:not(.btn):hover{color:var(--accent-ink);background:var(--surface-2)}
  button:disabled{opacity:.55;cursor:default}
  h1,h2,h3,p{margin:0}
  h1{font-size:1.95em;letter-spacing:-.045em;margin-right:auto}
  h2{font-size:1.22em;letter-spacing:-.02em;overflow-wrap:anywhere}
  .tools,.line,.row,.person,.tree button,header,.compose,.find,.pick,.audience{display:flex;align-items:center;gap:.65em}
  .tools{padding:1.2em 1.1em .9em}
  .icon,.avatar,.send,.disclose{display:grid;place-items:center;flex:none;padding:0;border-radius:50%}
  button.icon{color:var(--accent-ink);background:var(--surface-2);height:2.3em;width:2.3em}
  button.icon:hover,.tree button.selected{background:var(--accent-soft);color:var(--accent-ink)}
  .more{font-size:.98em}
  .options{display:grid;position:absolute;z-index:5;top:4.4em;right:1em;padding:.4em;background:var(--surface-2);border:1px solid var(--line-strong);border-radius:1em;box-shadow:0 1em 3em #0008}
  .options button{padding:.8em 1em;text-align:left}
  .find,.new label:not(.pick) input,.compose{background:var(--bg);border:1px solid var(--line-strong);border-radius:.84em}
  .find{margin:0 1.1em .8em;color:var(--ink-soft);padding:0 .75em}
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
  .avatar.room{color:#79e4ca;background:#2dc49723}
  .avatar i,i{border-radius:50%;width:.58em;height:.58em;background:var(--line-strong);flex:none}
  .avatar i{position:absolute;bottom:0;right:0;border:2px solid var(--surface);box-sizing:content-box}
  i.live,.avatar i{background:var(--good,#5ce999)}
  .name{min-width:0;flex:1;display:grid;gap:.23em}
  strong,.preview,.tree span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  strong{letter-spacing:-.01em}
  .dot{background:var(--accent-ink);width:.55em;height:.55em;border-radius:50%;flex:none}
  .disclose{margin-right:.3em;width:1.9em;height:1.9em;color:var(--ink-soft)}
  .disclose[aria-expanded=true]{transform:rotate(90deg)}
  .tree{border-left:1px solid var(--line-strong);margin:.1em .6em .65em 2em;padding-left:.7em}
  .tree button{width:100%;padding:.52em;border-radius:.62em;font-size:.91em}
  .tree i,.line time,.pick small{margin-left:auto}
  small,.by,time,.preview,p{color:var(--ink-soft);line-height:1.4}
  small,.by,time{font-size:.84em}
  time{white-space:nowrap;font-variant-numeric:tabular-nums}
  .preview{font-size:.94em}
  .hint{padding:1em}
  select{border:1px solid var(--line-strong);border-radius:2em;padding:.38em .72em;background:var(--surface-2);font-size:.86em;font-weight:600;max-width:50%}
  header{border-bottom:1px solid var(--line);padding:1em 1.45em;gap:.9em;background:#16142761}
  header .btn{display:flex;align-items:center;gap:.5em}
  .empty{margin:auto;text-align:center;max-width:25em;display:grid;gap:.8em;justify-items:center;padding:2em}
  .empty .avatar{font-size:1.55em;margin-bottom:.25em}
  .log{display:flex;flex-direction:column;align-items:center;padding:1em 1.65em;overflow-anchor:none}
  .log>*{flex:none}
  .day{margin:.5em auto .3em;color:var(--ink-soft);font-weight:600;font-size:.88em}
  .msg{align-self:flex-start;max-width:min(78%,43em);display:flex;flex-direction:column;align-items:flex-start;gap:.22em;margin-top:.35em}
  .msg.mine{align-self:flex-end;align-items:flex-end}
  .msg.first{margin-top:.65em}
  .msg time{margin:.08em .55em;font-size:.78em}
  .by{font-weight:650;margin:0 .55em .1em}
  .bubble{font-size:1.05em;line-height:1.45;padding:.52em .95em;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:1.3em 1.3em 1.3em .38em;background:var(--surface-2)}
  .mine .bubble{background:linear-gradient(112deg,#b21870,#a12685);border-radius:1.3em 1.3em .38em 1.3em;color:white}
  .msg .bubble:has(> :global(.emoji-only):only-child){background:none;padding:0 .22em}
  .bubble.forMe{box-shadow:inset 0 0 0 1px #71e8c2}
  .focus{font-weight:700;color:#78edca;font-size:.87em;margin-bottom:.25em}
  .mine .focus{color:#ffe6f6}
  footer{display:grid;gap:.65em;padding:1em 1.45em 1.35em}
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
    .audience{flex-wrap:wrap;gap:.4em}
    header .btn{flex:none}
  }
  @container tasks (max-width:24rem){
    header .avatar{display:none}
    h2{font-size:1.07em}
    header{gap:.4em}
  }
</style>
