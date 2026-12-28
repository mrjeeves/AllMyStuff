<script lang="ts">
  import { onMount, tick } from "svelte";
  import { desktopCodec, desktopLink, desktopPoint, mediaEngine, type DesktopCall } from "../../personal-browser";
  import Icon from "./Icon.svelte";

  let { name, call, leave }: { name: string; call: DesktopCall; leave: () => void } = $props();
  let video: HTMLVideoElement;
  let keyboard = $state<HTMLInputElement>();
  let surface: HTMLDivElement;
  let fault = $state(""), ready = $state(false), typing = $state(false), sound = $state(false);
  let stopped = false, url = "", last = 0;
  let finger: { x: number; y: number; id: number; scrolled: boolean } | undefined;
  let mouse: ReturnType<typeof desktopPoint>;
  const stream = desktopLink(req => call(req), fail);

  function fail(e: unknown) {
    if (stopped) return;
    fault = e instanceof Error ? e.message : String(e);
    disconnect();
  }
  function disconnect() {
    stopped = true;
    stream.close();
    video?.pause();
    video?.removeAttribute("src");
    video?.load();
    if (url) URL.revokeObjectURL(url);
  }
  function key(key: string) { stream.input({ kind: "key", key }); }
  function type(text: string) { if (text) stream.input({ kind: "text", text }); }
  function press(e: KeyboardEvent) {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key.length === 1) {
      if (e.target === keyboard) return;
      type(e.key);
    } else if (["Backspace","Tab","Enter","Escape","Delete","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End","PageUp","PageDown"].includes(e.key)) key(e.key);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  function point(e: MouseEvent) { return desktopPoint(video.getBoundingClientRect(), e.clientX, e.clientY); }
  function down(e: PointerEvent) {
    const p = point(e);
    if (!ready || !p || !e.isPrimary || e.button !== 0) return;
    surface.focus({ preventScroll: true });
    surface.setPointerCapture(e.pointerId);
    if (e.pointerType === "touch") {
      finger = { ...p, id:e.pointerId, scrolled:false };
    } else {
      mouse=p;
      stream.input({kind:"down",...p});
    }
  }
  function move(e: PointerEvent) {
    const p = point(e);
    if (!p || !ready || !e.isPrimary || performance.now()-last < 45) return;
    if (e.pointerType === "touch") {
      if (!finger || e.pointerId !== finger.id) return;
      const delta = (finger.y - p.y) * 720;
      if (Math.abs(delta) < 24) return;
      stream.input({kind:"wheel",...p,delta});
      finger.y=p.y;
      finger.scrolled=true;
    } else {
      if (mouse) mouse=p;
      stream.input({kind:"move",...p});
    }
    last=performance.now();
  }
  function up(e: PointerEvent) {
    if (!e.isPrimary) return;
    const p = point(e);
    if (mouse) stream.input({kind:"up",...(p ?? mouse)});
    if (e.type==="pointerup" && finger?.id===e.pointerId && !finger.scrolled && p)
      stream.input({kind:"click",...p});
    mouse=finger=undefined;
  }
  function wheel(e: WheelEvent) {
    const p=point(e);
    if (!ready || !p) return;
    e.preventDefault();
    stream.input({ kind:"wheel", ...p, delta:e.deltaY });
  }
  export function reload() { key("reload"); }
  async function play(source: MediaSource) {
    if (stopped) return;
    const buffer = source.addSourceBuffer(desktopCodec);
    const wait = () => new Promise<void>((resolve,reject)=>{
      buffer.addEventListener("updateend",()=>resolve(),{once:true});
      if (stopped) reject(Error("Closed"));
    });
    buffer.addEventListener("error",()=>fail(Error("This device could not decode the Chrome stream.")));
    if (!await stream.start()) return;
    while (!stopped && source.readyState==="open") {
      const data = await stream.read();
      if (stopped) break;
      if (!data) continue;
      buffer.appendBuffer(data);
      await wait();
      if (stopped || !buffer.buffered.length) continue;
      const end = buffer.buffered.end(buffer.buffered.length-1);
      if (end - video.currentTime > 0.85) video.currentTime = Math.max(0,end-.22);
      if (video.currentTime - buffer.buffered.start(0)>12) {
        buffer.remove(0,video.currentTime-5);
        await wait();
      }
      if (video.paused && end > 0 && !document.hidden) {
        // Do not block appending while the player waits for more buffered audio.
        void video.play().catch(fail);
      }
    }
  }
  onMount(()=>{
    const engine = mediaEngine();
    if (!engine) {fail(Error("This browser needs support for live H.264 video and AAC audio.")); return;}
    const source = new engine();
    video.disableRemotePlayback=true;
    video.muted=true;
    source.addEventListener("sourceopen",()=>{ void play(source).catch(fail); },{once:true});
    video.addEventListener("error",()=>fail(Error("Playback stopped. Reopen the desktop to resume.")));
    url=URL.createObjectURL(source);
    video.src=url;
    surface.focus({preventScroll:true});
    const hidden=()=>{if(document.hidden) leave()};
    document.addEventListener("visibilitychange",hidden);
    return ()=>{
      document.removeEventListener("visibilitychange",hidden);
      disconnect();
    };
  });
</script>

<div class="bar">
  <button onclick={leave} aria-label="Back to Browser"><Icon name="back"/></button>
  <strong>{name}</strong>
  <button aria-label="New Chrome tab" title="New Chrome tab" onclick={()=>key("newTab")} disabled={!ready}><Icon name="add"/></button>
  <button aria-label={sound?"Mute audio":"Play audio"} aria-pressed={sound} disabled={!ready}
    onclick={()=>{video.muted=sound; sound=!video.muted;void video.play().catch(fail);}}>{sound?"Mute":"Sound"}</button>
  <button aria-pressed={typing} disabled={!ready} onclick={async()=>{
    typing=!typing;
    await tick();
    if(typing)keyboard?.focus();else surface.focus();
  }}>Keyboard</button>
</div>
<!-- The interactive desktop needs both pointer and keyboard focus, including Tab. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="screen" bind:this={surface} role="application" aria-label="Chrome virtual desktop"
  tabindex="0" onkeydown={press} onpointerdown={down} onpointerup={up} onpointercancel={up}
  onpointermove={move} onwheel={wheel} oncontextmenu={e=>e.preventDefault()}>
  <video playsinline muted bind:this={video} onplaying={()=>ready=true} aria-label="Hosted Chrome"></video>
  {#if fault}<p role="alert">{fault}</p>{:else if !ready}<p role="status">Opening Chrome…</p>{/if}
</div>
{#if typing && !fault}
  <div class="bar">
    <input bind:this={keyboard} aria-label="Type in Chrome" autocomplete="off" autocorrect="off"
      spellcheck="false" autocapitalize="off" type="password" placeholder="Type in Chrome"
      oninput={(e)=>{if (!(e instanceof InputEvent && e.isComposing)){type(e.currentTarget.value); e.currentTarget.value="";}}}
      onkeydown={press}/>
    <button onclick={()=>key("Backspace")}>⌫</button>
    <button onclick={()=>key("Enter")}>Return</button>
  </div>
{/if}

<style>
  .bar { display:flex;align-items:center;gap:.38rem;padding:.42rem .5rem;background:var(--panel,#171322); }
  .bar strong {flex:1;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;min-width:0;font-size:.86rem}
  .bar button {display:grid;place-items:center;min-width:40px;min-height:40px;border:1px solid #ffffff22;border-radius:22px;background:#ffffff09;color:inherit;font-weight:600;padding:0 .67rem;font-size:.82rem}
  .bar button[aria-pressed=true] {background:#e42b862b;border-color:#ef64ad99;color:#ff96ca}
  .bar button:disabled {opacity:.5}
  .bar input {flex:1;min-width:0;font-size:16px;background:#0c0b14;color:inherit;border:1px solid #ffffff24;border-radius:12px;padding:.6rem}
  .screen {background:#080710;flex:1;min-height:0;position:relative;touch-action:none;user-select:none;outline:none}
  video {position:absolute;width:100%;height:100%;inset:0;object-fit:contain;pointer-events:none}
  p {position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:1.4rem;margin:0}
</style>
