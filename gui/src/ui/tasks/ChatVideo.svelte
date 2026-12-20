<script lang="ts">
  import { onMount } from "svelte";
  import type { ChatLine } from "../../chat";
  import { chatVideo, fleetfilesMaterialize } from "../../tauri";

  let { id, file, source, body, path, large = false }: {
    large?: boolean;
    id: string;
    file: NonNullable<ChatLine["attachment"]>;
    source?: string;
    body?: Blob;
    path?: string;
  } = $props();

  let player: HTMLVideoElement;
  let url = $state("");
  let error = $state("");
  let progress = $state<number>();
  let attempted = $state(false);
  let preview = $state("");
  let warning = $state("");
  let handle: Awaited<ReturnType<typeof chatVideo>> | undefined;
  const request = new AbortController();
  const unavailable = "This device can’t play the video here. Try the original file in another player.";

  function failed() {
    if (request.signal.aborted || progress !== undefined) return;
    player.pause();
    error = attempted ? unavailable : "This player couldn’t read the original video.";
  }
  async function retry() {
    const fileSource = body ?? handle?.read;
    if (attempted || !fileSource) return;
    attempted = true;
    progress = 0;
    player.pause();
    const {signal} = request;
    try {
      const {compatiblePreview} = await import("../../chat-video-preview");
      const clip = await compatiblePreview(file.size, fileSource, signal, player, n => progress = n);
      if (signal.aborted) return;
      preview = URL.createObjectURL(clip);
      error = "";
      player.src = preview;
    } catch {
      if (signal.aborted) return;
      if (error) error = unavailable;
      else warning = "Couldn’t prepare a preview. The original video is still open.";
    } finally {
      progress = undefined;
    }
  }

  function original() {
    player.pause();
    player.src = url;
    URL.revokeObjectURL(preview);
    preview = error = "";
  }

  onMount(() => {
    const element = player;
    let closed = false;
    async function load() {
      if (source) {
        url = source;
        return;
      }
      if (/[\\/]/.test(id + file.name)) throw Error("Invalid video name.");
      const local = path ?? (await fleetfilesMaterialize("Desktop/Attachments/" + id + "--" + file.name)).path;
      if (closed) return;
      if (!local) throw Error("This video isn’t available in Fleetfiles yet.");
      handle = await chatVideo(local, file.size, file.sha256);
      if (closed) return handle.release();
      url = handle.url;
    }
    void load().then(() => {
      if (!closed) element.src = url;
    }).catch(e => { if (!closed) error = String(e); });
    return () => {
      closed = true;
      element.pause();
      element.removeAttribute("src");
      element.load();
      request.abort();
      if (preview) URL.revokeObjectURL(preview);
      handle?.release();
    };
  });
</script>

<!-- svelte-ignore a11y_media_has_caption (Shared files may include embedded captions, but have no separate caption track.) -->
<video class:large bind:this={player} controls playsinline preload="metadata"
  hidden={!url || !!error || progress !== undefined} aria-label={file.name}
  onerror={failed} onloadedmetadata={()=>{if (!player.videoWidth) failed();}}></video>
{#if progress !== undefined}
  <small role="status">Preparing a local preview… {progress}%</small>
  <progress max="100" value={progress}></progress>
{:else if error}
  <small role="alert">{error}</small>
{:else if !url}<small role="status">Preparing video…</small>
{:else if warning}<small role="status">{warning}</small>{/if}
{#if url && !attempted}
  <!-- A decoder can show video but silently drop the audio track. -->
  <button class:secondary={!error} onclick={retry} title="Make a temporary copy for this player on your device">Try compatible preview</button>
{:else if preview}
  <button class="secondary" onclick={original}>Use original video</button>
{/if}

<style>
  progress { width:100%; accent-color:#62e1c2; }
  button { justify-self:start; color:inherit; font:inherit; font-weight:600; font-size:.9em; background:#ffffff20;
    border:1px solid #ffffff38; border-radius:1em; padding:.45em .85em; cursor:pointer; }
  button.secondary { font-size:.82em; padding:.24em .1em; background:none; text-decoration:underline;
    text-underline-offset:.21em; text-decoration-color:#ffffff77; border-color:transparent; }
  button:hover { background:#ffffff30; }
  video.large { height:100%; min-height:0; max-height:none; }
  video { width:100%; min-width:0; max-height:min(48dvh,26em); background:#05050b; border-radius:.65em; }
</style>
