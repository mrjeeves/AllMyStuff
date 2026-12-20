<script lang="ts">
  import { onMount } from "svelte";
  import type { ChatLine } from "../../chat";
  import { chatVideo, fleetfilesMaterialize } from "../../tauri";

  let { id, file, source, path }: {
    id: string;
    file: NonNullable<ChatLine["attachment"]>;
    source?: string;
    path?: string;
  } = $props();

  let player: HTMLVideoElement;
  let url = $state("");
  let error = $state("");

  onMount(() => {
    const element = player;
    let closed = false;
    let release: (() => void) | undefined;
    async function load() {
      if (source) {
        url = source;
        return;
      }
      if (/[\\/]/.test(id + file.name)) throw Error("Invalid video name.");
      const local = path ?? (await fleetfilesMaterialize("Desktop/Attachments/" + id + "--" + file.name)).path;
      if (closed) return;
      if (!local) throw Error("This video isn’t available in Fleetfiles yet.");
      const handle = await chatVideo(local, file.size, file.sha256);
      if (closed) return handle.release();
      release = handle.release;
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
      release?.();
    };
  });
</script>

<!-- svelte-ignore a11y_media_has_caption (Shared files may include embedded captions, but have no separate caption track.) -->
<video bind:this={player} controls playsinline preload="metadata"
  hidden={!url || !!error} aria-label={file.name}
  onerror={() => error="This player can’t open the video. Try opening the downloaded file in another app."}></video>
{#if error}<small role="alert">{error}</small>
{:else if !url}<small role="status">Preparing video…</small>{/if}

<style>
  video { width:100%; min-width:0; max-height:min(48dvh,26em); background:#05050b; border-radius:.65em; }
</style>
