<script lang="ts">
  import { onMount, tick } from "svelte";
  import { captureCall, channelFrames, type CapturePacket } from "../../browser/browser-call-capture";
  import { changed, decision, inputs, isInput, recording, remember,
    type Decision, type Input, type Use } from "../../app-media";
  import Icon from "./Icon.svelte";

  let {name, scope, available, frame}: {
    name:string; scope:string; available:boolean; frame?:HTMLIFrameElement
  } = $props();

  type Request = {
    id:number; input:Input; use:Use; scope:string; port:MessagePort; valid:()=>boolean;
    controller:AbortController; permission:Decision; started:boolean; outstanding:number;
    timeout?:ReturnType<typeof setTimeout>;
  };
  import { appPermissions } from "../../app-permissions.svelte";
  let asking = $state.raw<Request>();
  $effect(()=>{
    const r=asking;
    // A Start button on an older webview is a local gesture, not consent.
    if (!r || r.permission!=="ask") return;
    return appPermissions.offer(name,{kind:r.input,use:r.use},choice=>{
      if (asking!==r) return;
      if (choice==="cancel" || decision(r.scope,r.input,r.use)!=="ask") return end(r);
      choose(r,choice==="once"?"ask":choice);
    });
  });
  let live = $state.raw<Request[]>([]);
  let capture = $state.raw<Request>();
  let preview = $state(""), result = $state.raw<Blob>(), seconds = $state(0);
  let chunks:Int16Array[] = [], samples = 0, rate = 0;
  let camera = $state<HTMLVideoElement>();
  let ready = $state(false);
  let focusing:Request|undefined;
  const sessions = () => [...live, asking, capture].filter((r):r is Request => !!r);
  export function busy() { return !!asking || !!capture || !!focusing; }

  function discard() {
    if (preview) URL.revokeObjectURL(preview);
    preview = "";
    if (camera) camera.srcObject = null;
    ready = false;
    result = undefined;
    seconds = samples = rate = 0;
    chunks = [];
  }
  function end(r:Request, error="Input stopped.", value?:Blob) {
    if (!sessions().includes(r)) return;
    clearTimeout(r.timeout);
    r.controller.abort();
    if (r === asking) asking = undefined;
    if (r === capture) { capture = undefined; discard(); }
    live = live.filter(s=>s!==r);
    if (r.started && r.use === "live") r.port.postMessage({mediaEnded:r.id,reason:error});
    else r.port.postMessage({reply:r.id,error:value ? undefined : error,value});
  }
  export function reset() {
    if (focusing) {
      clearTimeout(focusing.timeout);
      focusing.port.postMessage({reply:focusing.id,error:"Input stopped."});
      focusing = undefined;
    }
    for (const r of sessions()) end(r);
  }
  function check(r:Request) {
    return available && scope === r.scope && r.valid() && document.hasFocus() && !document.hidden;
  }
  function revoke() {
    for (const r of sessions()) if (r.permission !== decision(r.scope,r.input,r.use)) end(r,"Permission changed.");
  }
  $effect(()=>{
    for (const r of sessions()) if (!available || scope !== r.scope || !r.valid()) end(r);
  });
  onMount(()=>{
    const abort = new AbortController(), options = {signal:abort.signal};
    const hidden = ()=>{ if (document.hidden) reset(); };
    window.addEventListener("storage",revoke,options);
    window.addEventListener(changed,revoke,options);
    window.addEventListener("pagehide",reset,options);
    // Focus moving into the embedded app also raises blur on the shell.
    window.addEventListener("blur",()=>{ if (!document.hasFocus()) reset(); },options);
    document.addEventListener("visibilitychange",hidden,options);
    return ()=>{ abort.abort(); reset(); };
  });

  export function message(data:{media:unknown; input:unknown; id:number}, port:MessagePort, valid:()=>boolean) {
    const {media:use,input,id} = data;
    if (!Number.isSafeInteger(id) || id < 1) return;
    if (use === "stop" || use === "ack") {
      const r = live.find(s=>s.id===id && s.port===port);
      if (r && use === "stop") end(r);
      else if (r && r.outstanding > 0) r.outstanding--;
      return;
    }
    const fail = (error:string)=>port.postMessage({reply:id,error});
    if (!isInput(input) || (use!=="live" && use!=="capture") || !available || !valid() || !document.hasFocus())
      return fail("Open this app to use its microphone or camera.");
    if (busy() || live.some(r=>r.input===input || r.id===id) || (use==="capture" && live.length))
      return fail("Finish the current input first.");
    const permission = decision(scope,input,use);
    if (permission === "block") return fail(inputs[input].name+" blocked in App Settings on this device.");
    const r:Request = {id,input,use,port,scope,valid,permission,controller:new AbortController(),started:false,outstanding:0};
    // A saved choice is never a request to start at launch. Require a gesture
    // in this frame or a separate Start click in AMS on older webviews.
    const activation = navigator.userActivation;
    const proceed = () => {
      if (activation && (!activation.isActive || document.activeElement!==frame))
        return fail("Tap a button in the app to start.");
      if (!check(r) || permission!==decision(scope,input,use)) return fail("Input stopped.");
      r.timeout = setTimeout(()=>end(r,"Input request expired."),60000);
      if (permission === "allow" && activation) void start(r);
      else asking = r;
    };
    // On touch, a cross-process frame's port can deliver the tap before
    // Chromium reports focus moving back from the shell's Stop button.
    // Only defer an already active gesture. Require both checks on retry.
    if (activation?.isActive && document.activeElement!==frame) {
      focusing = r;
      r.timeout = setTimeout(()=>{
        focusing = undefined;
        proceed();
      },64);
    } else proceed();
  }

  function choose(r:Request, option:Decision) {
    if (r!==asking || !check(r)) return end(r);
    if (option!=="ask") {
      r.permission = option;
      try { remember(r.scope,r.input,r.use,option); }
      catch { return end(r,"Couldn’t save this choice. Try Allow once."); }
    }
    if (option==="block") return end(r,"Input blocked.");
    void start(r);
  }
  async function start(r:Request) {
    asking = undefined;
    if (r.use==="capture") capture = r;
    else live = [...live,r];
    const kind = r.input==="microphone" ? "mic" : "cam";
    const signal = r.controller.signal;
    const ended = ()=>end(r,inputs[r.input].name+" disconnected.");
    try {
      const photo = kind==="cam" && r.use==="capture";
      const track = await captureCall(kind,signal,ended,photo);
      if (!track || signal.aborted || !check(r)) return end(r);
      if (photo) {
        await tick();
        if (signal.aborted || !check(r) || !camera) return end(r);
        camera.srcObject = new MediaStream([track]);
        await camera.play();
        if (!signal.aborted) ready = true;
      } else {
        await channelFrames(track,kind,signal,ended,
          ()=>r.started && r.outstanding < (kind==="cam" ? 2 : 8),
          packet=>receive(r,packet));
      }
      if (signal.aborted || !check(r)) return end(r);
      clearTimeout(r.timeout);
      r.started = true;
      if (r.use==="live") r.port.postMessage({reply:r.id,value:true});
      else r.timeout = setTimeout(()=>end(r,"Capture expired."), 11*60*1000);
    } catch {
      end(r,"Couldn’t start the "+r.input+". Check browser and system permissions.");
    }
  }

  function receive(r:Request, packet:CapturePacket) {
    if (r.controller.signal.aborted) return;
    if (!check(r)) return end(r);
    if (r.use==="live") {
      r.outstanding++;
      r.port.postMessage({mediaFrame:r.id,packet});
    } else if ("samples" in packet) {
      chunks.push(packet.samples);
      samples += packet.samples.length;
      rate = packet.rate;
      seconds = samples/rate;
      if (seconds >= 600) finish(r);
    }
  }
  function finish(r:Request) {
    if (r!==capture || !check(r)) return end(r);
    if (r.input==="camera") {
      if (!camera || !ready) return end(r);
      const canvas=document.createElement("canvas");
      const scale=Math.min(1,2560/Math.max(camera.videoWidth,camera.videoHeight));
      canvas.width=Math.round(camera.videoWidth*scale);
      canvas.height=Math.round(camera.videoHeight*scale);
      try {
        canvas.getContext("2d")!.drawImage(camera,0,0,canvas.width,canvas.height);
        ready = false;
        r.controller.abort();
        camera.srcObject = null;
        canvas.toBlob(blob=>{
          if (r!==capture) return;
          if (!blob || !check(r)) return end(r,"Couldn’t save photo.");
          review(r,blob);
        },"image/jpeg",.94);
      } catch { end(r,"Couldn’t save photo."); }
      return;
    }
    r.controller.abort();
    review(r,recording(chunks,rate));
  }
  function review(r:Request, blob:Blob) {
    result = blob;
    chunks = [];
    preview = URL.createObjectURL(result);
    clearTimeout(r.timeout);
    r.timeout = setTimeout(()=>end(r,"Review expired."),5*60*1000);
  }
  function accept(r:Request) {
    if (r===capture && result && check(r)) end(r,"",result);
    else end(r);
  }
  function show(node:HTMLDialogElement) {
    node.showModal();
    return {destroy:()=>node.close()};
  }
</script>

{#each live as r (r.id)}
  <div class="indicator">
    <span role="status"><i></i><Icon name={inputs[r.input].icon}/>{inputs[r.input].name} · Live</span>
    <button class="btn small" aria-label={"Stop "+r.input} onclick={()=>end(r)}>Stop</button>
  </div>
{/each}
{#if asking}
  {@const r=asking}
  {@const info=inputs[r.input]}
  <dialog use:show aria-labelledby="input-title" oncancel={()=>end(r)}>
    <small><Icon name={info.icon}/> AllMyStuff · This device</small>
    <h3 id="input-title">{r.use==="live" ? "Allow "+name+" to use your "+r.input+" live?" :
      "Let "+name+" request a "+info.result+"?"}</h3>
    <p>{r.use==="live" ? "The app receives live "+(r.input==="camera" ? "video" : "audio")+
      " until you stop or leave. It can save or share what it receives." :
      "AllMyStuff shows you the "+info.result+" first. The app only gets it if you choose to send it."}</p>
    <div class="actions">
      {#if r.permission==="allow"}
        <button class="btn primary" onclick={()=>choose(r,"ask")}>Start</button>
      {:else}
        <button class="btn primary" onclick={()=>choose(r,"ask")}>Allow once</button>
        <button class="btn" onclick={()=>choose(r,"allow")}>Always allow on this device</button>
        <button class="btn" onclick={()=>choose(r,"block")}>Block on this device</button>
      {/if}
      <button class="btn" onclick={()=>end(r)}>Cancel</button>
    </div>
  </dialog>
{:else if capture}
  {@const r=capture}
  <dialog use:show aria-labelledby="capture-title" oncancel={()=>end(r)}>
    <small><Icon name={inputs[r.input].icon}/> AllMyStuff · {result ? "Review" : "Capture"}</small>
    <h3 id="capture-title">{result ? "Send this "+inputs[r.input].result+" to "+name+"?" :
      r.input==="camera" ? "Take a photo" : "Record audio"}</h3>
    {#if r.input==="camera" && preview}
      <img src={preview} alt="Your capture"/>
    {:else if r.input==="camera"}
      <video bind:this={camera} muted playsinline aria-label="Camera preview"></video>
    {:else if result}
      <audio controls src={preview}></audio>
    {:else if seconds}
      <p class="time"><i></i>{Math.floor(seconds/60)}:{String(Math.floor(seconds%60)).padStart(2,"0")} / 10:00</p>
    {:else}
      <p>Waiting for your {r.input}…</p>
    {/if}
    <div class="actions">
      {#if result}
        <button class="btn primary" onclick={()=>accept(r)}>Use {inputs[r.input].result}</button>
      {:else}
        <button class="btn primary" disabled={!seconds && !ready} onclick={()=>finish(r)}>
          {r.input==="camera" ? "Take photo" : "Stop recording"}
        </button>
      {/if}
      <button class="btn" onclick={()=>end(r)}>Cancel</button>
    </div>
  </dialog>
{/if}

<style>
  .indicator,.indicator span,small,.time{display:flex;align-items:center;gap:.55rem}
  .indicator{flex:none;padding:.3rem 1rem;justify-content:center;background:var(--surface);font-weight:650;font-size:.9rem}
  i{width:.6rem;height:.6rem;background:#ff5277;border-radius:50%}
  dialog{width:min(25rem,92vw);padding:1.35rem;border-radius:1.25rem;border:1px solid var(--line);background:var(--surface);color:var(--ink);overflow-wrap:anywhere}
  dialog::backdrop{background:#040410aa}
  small{color:var(--accent);font-weight:650}
  h3{font-size:1.25rem;line-height:1.24;margin:.7rem 0}
  p{color:var(--ink-soft);margin:.75rem 0}
  .time{justify-content:center;font-size:1.6rem;font-variant-numeric:tabular-nums}
  .actions{display:grid;gap:.5rem;margin-top:1.25rem}
  img,video,audio{display:block;width:100%;max-height:46dvh;border-radius:.7rem;object-fit:contain}
</style>
