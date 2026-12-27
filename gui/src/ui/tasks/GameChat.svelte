<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { watchChatViewport } from "../../chat-viewport";
  import type { GameSocial } from "../../game-social";
  import { playerTag } from "../../room-players";
  import Icon from "./Icon.svelte";

  let {social,participants}:{social:GameSocial;participants:{id:string;name:string;connected:boolean}[]}=$props();
  let info=$state.raw(untrack(()=>social.snapshot()));
  let lines=$state.raw(untrack(()=>social.messages()));
  let panel:HTMLDivElement, log=$state<HTMLDivElement>();
  let visible=$state(false), people=$state(false), unread=$state(0);
  let draft=$state(""), target=$state(""), error=$state("");
  let holding=$state(false);
  const mic=$derived(info.live || info.opening);
  const talking=$derived(info.players.find(p=>p.speaking));
  const names=new Map<string,string>();
  const name=(id:string)=>id===info.me?"You":participants.find(p=>p.id===id)?.name || names.get(id) || playerTag(id).name;
  const eligible=$derived(info.players.filter(p=>p.ready && !p.blocked));
  const valid=$derived(target==="team"?info.team:!target || eligible.some(p=>p.id===target));
  const listening=$derived(info.players.filter(p=>p.audible).length);
  function scroll() {
    void tick().then(()=>{if(log) log.scrollTop=log.scrollHeight;});
  }
  function read() {
    if (visible && !people) {unread=0;scroll();}
  }
  export function open() {
    people=false;
    panel.showPopover();
    read();
  }
  async function voice(mode:string) {
    error="";
    try {await social.voiceAction(mode);}
    catch (e) {error=e instanceof Error ? e.message : "Check microphone access and try again.";}
  }
  function hold() {
    if (holding || mic) return;
    holding=true;
    void voice("unmute");
  }
  function release() {
    if (!holding) return;
    holding=false;
    social.mute();
  }
  function send(event:SubmitEvent) {
    event.preventDefault();
    if (!draft.trim() || !valid) return;
    try {
      social.send(draft,target||undefined);
      draft=error="";
    } catch (e) {error=String(e);}
  }
  $effect(()=>{
    if (!visible) return;
    return watchChatViewport((height,top,layout)=>{
      panel.style.setProperty("--visible-height",height+"px");
      panel.style.setProperty("--keyboard",Math.max(0,layout-top-height)+"px");
    });
  });
  onMount(()=>{
    const stop=social.observe(line=>{
      info=social.snapshot();
      lines=social.messages();
      if (!line) return;
      names.set(line.from,name(line.from));
      if (line.to && line.to!=="team") names.set(line.to,name(line.to));
      if (line.from!==info.me && (!visible || people)) unread++;
      read();
    });
    window.addEventListener("blur",release);
    return ()=>{release();stop();window.removeEventListener("blur",release);};
  });
</script>

<div class="tools">
  <button class:active={talking} class="tab" aria-label="Game chat" title={talking?name(talking.id)+" speaking":"Game chat"}
    popovertarget="game-social">
    <Icon name="rooms" size={18}/>
    {#if unread}<b>{unread>99?"99+":unread}</b>{/if}
  </button>
  {#if info.joined}
    <button class="tab" class:live={mic} class:active={info.speaking} aria-label={mic?"Mute microphone":"Unmute microphone"}
      title={mic?"Mute microphone":"Unmute microphone"} onclick={()=>void voice(mic?"mute":"unmute")}>
      <Icon name={mic?"mic":"micOff"} size={18}/>
    </button>
  {/if}
</div>
<div id="game-social" popover="auto" bind:this={panel}
  ontoggle={e=>{visible=e.newState==="open";if(!visible)release();read();}}>
  <header>
    <button class:selected={!people} onclick={()=>{people=false;read();}}><Icon name="rooms"/>Chat{unread?" · "+unread:""}</button>
    <button class:selected={people} onclick={()=>people=true}><Icon name="users"/>Players · {participants.length+1}</button>
    <button aria-label="Close game chat" onclick={()=>panel.hidePopover()}><Icon name="close" size={16}/></button>
  </header>
  <div class="voice">
    {#if !info.joined}
      <button class="btn small" onclick={()=>void voice("join")}><Icon name="micOff"/>Join voice</button>
      <small>Starts muted</small>
    {:else}
      <button class="btn small" class:live={mic} disabled={holding} onclick={()=>void voice(mic?"mute":"unmute")}>
        <Icon name={mic?"mic":"micOff"}/>{info.opening?"Cancel":info.live?"Mute":"Unmute"}
      </button>
      {#if !mic || holding}
        <button class="btn small hold" class:live={holding}
          onpointerdown={e=>{if(e.button===0 && e.isPrimary){e.currentTarget.setPointerCapture(e.pointerId);hold();}}}
          onpointerup={release} onpointercancel={release} onlostpointercapture={release} onblur={release}
          onkeydown={e=>{if(e.key===" " || e.key==="Enter"){e.preventDefault();hold();}}}
          onkeyup={e=>{if(e.key===" " || e.key==="Enter")release();}}
          oncontextmenu={e=>e.preventDefault()}>Hold to talk</button>
      {/if}
      <button class="plain" onclick={()=>void voice("leave")}>Leave voice</button>
      <div class="route">
        <select aria-label="Voice audience" value={info.audience} onchange={e=>void voice(e.currentTarget.value)}>
          <option value="room">Whole room</option>
          {#if info.team || info.audience==="team"}<option value="team">Team</option>{/if}
          {#if info.nearby || info.audience==="nearby"}<option value="nearby">Nearby</option>{/if}
        </select>
        <small class:speaking={!!talking || info.speaking} aria-live="polite">
          {info.speaking?"You’re speaking":talking?name(talking.id)+" speaking":listening+" listening"}
        </small>
      </div>
      {#if info.audience!=="room"}
        <small>{(info.audience==="team" ? info.team : info.nearby) ?
          "The game determines who’s in range or on your team." : "Waiting for game data. Voice paused."}</small>
      {/if}
    {/if}
  </div>
  {#if people}
    <div class="roster">
      <div class="player"><strong>You</strong><small>{info.live?"Mic on":info.joined?"Muted":"Voice off"}</small></div>
      {#each info.players as p (p.id)}
        <div class="player">
          <div><strong class:speaking={p.speaking}>{name(p.id)}</strong>
            <small>{p.blocked?"Blocked":!p.ready?"Chat unavailable":p.muted?"Muted by you":p.speaking?"Speaking":p.live?"Mic on":p.voice?"Listening":"Voice off"}</small></div>
          {#if !p.blocked}
            <button class="plain" disabled={!p.ready} aria-label={"Message "+name(p.id)}
              onclick={()=>{target=p.id;people=false;read();}}><Icon name="rooms"/></button>
            <button class="plain" onclick={()=>social.player(p.id,p.muted?"unmute":"mute")}>{p.muted?"Unmute":"Mute"}</button>
          {/if}
          <button class="plain" onclick={()=>social.player(p.id,p.blocked?"unblock":"block")}>{p.blocked?"Unblock":"Block"}</button>
        </div>
      {/each}
      <small>Mute silences a player. Block stops room chat and voice with them. Gameplay continues.</small>
    </div>
  {:else}
    <div class="history" bind:this={log} role="log" aria-label="Game messages">
      {#each lines as line (line.seq)}
        <div class="bubble" class:mine={line.from===info.me}>
          <small>{name(line.from)}{line.to==="team"?" · Team":line.to?" → "+name(line.to)+" · Private":""}{line.game?" · Game":""}</small>
          <bdi>{line.text}</bdi>
        </div>
      {:else}
        <small class="empty">Messages disappear when you leave.</small>
      {/each}
    </div>
    <form onsubmit={send}>
      <select aria-label="Send to" value={target} onchange={e=>target=e.currentTarget.value}>
        <option value="">Everyone</option>
        {#if info.team || target==="team"}<option value="team" disabled={!info.team}>Team</option>{/if}
        {#each eligible as p}<option value={p.id}>Private · {name(p.id)}</option>{/each}
        {#if !valid && target!=="team"}<option value={target} disabled>Player unavailable</option>{/if}
      </select>
      <div class="compose">
        <input aria-label="Game message" maxlength="500" bind:value={draft} placeholder={target?"Message selected players":"Message everyone"}/>
        <button class="btn primary" aria-label="Send game message" disabled={!draft.trim() || !valid || !eligible.length}><Icon name="sendUp"/></button>
      </div>
    </form>
  {/if}
  {#if error}<small role="alert">{error}</small>{/if}
</div>
<style>
  .tools {display:grid;gap:5px;margin-top:4px}
  .tab {position:relative;display:grid;place-items:center;border-radius:20px 0 0 20px;background:#100e20a8;border:1px solid #ffffff40;border-right:0;width:37px;height:40px;color:white}
  .tab b {position:absolute;right:25px;top:-3px;background:var(--accent,#e92599);color:white;padding:.16rem .35rem;border-radius:12px;font-size:.75rem}
  .tab.active {box-shadow:inset 0 0 0 2px #62ebbd}
  #game-social {box-sizing:border-box;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:1.1rem;
    box-shadow:0 .6rem 2rem #0007;margin:0;inset:auto calc(env(safe-area-inset-right) + 8px) calc(max(env(safe-area-inset-bottom),var(--keyboard,0px)) + 8px) auto;
    width:min(24rem,calc(100vw - 16px - env(safe-area-inset-left) - env(safe-area-inset-right)));
    max-height:calc(var(--visible-height,100dvh) - 16px - var(--safe-top) - env(safe-area-inset-bottom));overflow:auto;padding:.75rem;overflow-wrap:anywhere}
  header,.player,.voice,.compose,.route {display:flex;align-items:center;gap:.4rem}
  header button,.plain {display:flex;align-items:center;justify-content:center;gap:.35rem;color:var(--ink-soft);background:transparent;border:0;padding:.45rem;border-radius:.7rem;font-size:.88rem;font-weight:600;min-height:36px}
  header button:last-child,.voice .plain {margin-left:auto}
  .selected,header button:hover,.plain:hover {color:var(--ink);background:var(--surface-2)}
  .voice {flex-wrap:wrap;padding:.55rem 0;margin:.35rem 0;border-block:1px solid var(--line)}
  .route {justify-content:space-between;width:100%}
  .route small {text-align:right}
  .hold {touch-action:none;user-select:none;-webkit-touch-callout:none}
  .live {color:white;background:#b51654}
  .speaking {color:#63dcb3}
  .player {padding:.5rem 0;border-bottom:1px solid var(--line)}
  .roster>small {display:block;line-height:1.45;margin-top:.6rem}
  .roster strong {display:block;margin-bottom:.15rem}
  .player>:first-child {flex:1;min-width:0}
  .player small, .bubble small {display:block}
  small {font-size:.79rem;color:var(--ink-soft)}
  .history {display:flex;flex-direction:column;gap:.45rem;min-height:4rem;max-height:min(38dvh,19rem,max(4rem,var(--visible-height,100dvh) - 19rem));overflow:auto;overscroll-behavior:contain}
  .bubble {background:var(--surface-2);border-radius:.85rem;padding:.5rem .7rem;max-width:88%;align-self:start;white-space:pre-wrap}
  .mine {align-self:end;background:color-mix(in srgb,var(--accent,#ff3099) 18%,var(--surface-2))}
  .empty {margin:auto;text-align:center}
  select {max-width:100%;font-size:.85rem;padding:.35rem;border-radius:.6rem;background:var(--surface-2);color:var(--ink);border:1px solid var(--line)}
  form select {margin:.45rem 0}
  input {flex:1;min-width:0;font-size:max(16px,1rem);padding:.65rem .85rem;border-radius:1.35rem;
    color:var(--ink);background:var(--surface-2);border:1px solid var(--line)}
  input::placeholder {color:var(--ink-soft)}
  input:focus-visible {outline:2px solid var(--accent,#f53798);outline-offset:-2px}
  @media (pointer:coarse) {
    .voice button,.player button,header button,select {min-height:40px}
    .voice button {padding:.35rem .55rem}
    select {font-size:16px}
  }
  .compose button {width:40px;height:40px;border-radius:50%;padding:0;justify-content:center}
  [role=alert] {display:block;color:var(--warn);margin-top:.4rem}
</style>
