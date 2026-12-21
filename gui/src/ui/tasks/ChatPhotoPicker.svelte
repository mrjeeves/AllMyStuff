<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { takePhoto } from "../../browser/chat-photos";
  import Icon from "./Icon.svelte";

  let { selected, shareApp }: { shareApp?:()=>void; selected: (files: File[], photos: boolean) => Promise<void> } = $props();
  let dialog: HTMLDialogElement;
  let library: HTMLInputElement, files: HTMLInputElement, native: HTMLInputElement;
  let video = $state<HTMLVideoElement>();
  let live = $state(false), ready = $state(false), saving = $state(false);
  let front = $state(false), error = $state("");
  let stream: MediaStream | undefined;
  let attempt = 0;

  export function open() {
    error = "";
    dialog.showModal();
  }

  function stop() {
    attempt++;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    if (video) video.srcObject = null;
    live = ready = saving = false;
  }
  onDestroy(stop);

  function close() {
    stop();
    dialog.close();
  }

  function choose(input: HTMLInputElement) {
    close();
    input.value = "";
    input.click();
  }

  async function picked(input: HTMLInputElement) {
    // The inputs stay mounted while iOS opens Photos and prepares the selection.
    const batch = Array.from(input.files ?? []);
    if (batch.length) await selected(batch, input !== files);
    input.value = "";
  }

  async function start(useFront = false) {
    stop();
    const id = attempt;
    error = "";
    front = useFront;
    live = true;
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: front ? "user" : "environment" }, width: { ideal: 1920 } },
      });
      if (id !== attempt) {
        camera.getTracks().forEach(track => track.stop());
        return;
      }
      stream = camera;
      await tick();
      if (id !== attempt || !video) return;
      video.srcObject = camera;
      await video.play();
      if (id === attempt) ready = true;
    } catch {
      if (id !== attempt) return;
      stop();
      error = "Can’t open the camera here. Allow camera access or use the phone camera.";
    }
  }

  async function shoot() {
    if (!ready || saving || !video) return;
    const id = attempt;
    saving = true;
    let photo: File;
    try {
      photo = await takePhoto(video);
    } catch {
      if (id === attempt) {
        stop();
        error = "Couldn’t save this photo. Try the phone camera or photo library.";
      }
      return;
    }
    if (id !== attempt) return;
    close();
    await selected([photo], true);
  }
</script>

<svelte:document onvisibilitychange={() => { if (document.hidden && live) close(); }}/>
<input type="file" accept="image/*,video/*" multiple hidden bind:this={library} onchange={() => picked(library)} />
<input type="file" accept="image/*" capture="environment" hidden bind:this={native} onchange={() => picked(native)} />
<input type="file" multiple hidden bind:this={files} onchange={() => picked(files)} />

<dialog bind:this={dialog} class:live aria-label={live ? "Take photo" : "Add to message"}
  oncancel={close} onclick={event => { if (event.target === dialog) close(); }}>
  {#if live}
    <video bind:this={video} playsinline muted aria-label="Camera preview"></video>
    <div class="controls">
      <button onclick={close}>Cancel</button>
      <button class="shutter" aria-label="Capture photo" onclick={shoot} disabled={!ready || saving}></button>
      <button disabled={saving} onclick={() => start(!front)}>Flip</button>
    </div>
  {:else}
    <div class="sheet">
      <strong>Add to message</strong>
      {#if error}<p role="alert">{error}</p>{/if}
      <button onclick={() => error || !navigator.mediaDevices?.getUserMedia ? choose(native) : start()}>
        <Icon name="camera" size={21}/>{error ? "Use phone camera" : "Take photo"}
      </button>
      <button onclick={() => choose(library)}><Icon name="photos" size={21}/>Photos and videos</button>
      <button onclick={() => choose(files)}><Icon name="files" size={21}/>Choose files</button>
      {#if shareApp}
        <button onclick={()=>{close();shareApp?.()}}><Icon name="apps" size={21}/>Share app</button>
      {/if}
      <button class="cancel" onclick={close}>Cancel</button>
    </div>
  {/if}
</dialog>

<style>
  dialog{position:fixed;top:var(--chat-top,0px);bottom:var(--chat-bottom,0px);overflow:auto;overscroll-behavior:contain;padding:0;color:var(--ink);background:var(--surface);border:1px solid var(--line-strong);border-radius:1.3rem;max-height:calc(var(--chat-height,100dvh) - 2rem);width:min(24rem,calc(100vw - 2rem));margin:auto auto max(1rem,env(safe-area-inset-bottom),min(4.5rem,var(--chat-height,100dvh) - 19rem));box-shadow:0 .75rem 3rem #0008}
  dialog::backdrop{background:#050511ac}
  .sheet{display:grid;gap:.35rem;padding:.8rem}
  strong{padding:.35rem .6rem .65rem}
  p{margin:0 .6rem .6rem;color:var(--ink-soft);line-height:1.4}
  button{display:flex;align-items:center;gap:.85rem;font:inherit;font-weight:600;background:var(--surface-2);border:0;border-radius:.8rem;color:inherit;padding:.9rem;cursor:pointer}
  button:active{background:var(--accent-soft)}
  button :global(svg){color:var(--accent-ink)}
  button.cancel{justify-content:center;background:none;color:var(--ink-soft)}
  dialog.live{width:min(36rem,calc(100vw - 1rem));margin:auto;background:#08080f;color:white}
  video{display:block;width:100%;object-fit:contain;height:min(125vw,calc(var(--chat-height,100dvh) - 9rem));background:black}
  :global(.short-chat) dialog:not(.live){margin:auto;max-height:calc(var(--chat-height) - 12px);width:min(30rem,100vw - 1rem)}
  :global(.short-chat) .sheet{grid-template-columns:1fr 1fr;padding:.4rem}
  :global(.short-chat) .sheet :is(strong,p){grid-column:1/-1;padding:.1em .4em}
  :global(.short-chat) .sheet button{padding:.55rem}
  .controls{display:grid;align-items:center;grid-template-columns:1fr auto 1fr;padding:.8rem}
  .controls button{background:none;justify-self:start;padding:.75rem}
  .controls button:last-child{justify-self:end}
  .controls .shutter{width:4rem;height:4rem;border:3px solid white;border-radius:50%;background:white;box-shadow:inset 0 0 0 3px #08080f}
  .shutter:disabled{opacity:.45}
</style>
