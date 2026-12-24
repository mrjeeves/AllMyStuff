<script module lang="ts">
  export function connectDigits(text:string) {
    const digits = /^ams:\/\/connect\/(\d{9})$/.exec(text)?.[1];
    if (!digits) throw Error("Scan an AMS Connect Number.");
    return digits;
  }
</script>
<script lang="ts">
  import { tick, onDestroy } from "svelte";
  import qrcode from "qrcode-generator";
  import { scanPhoneCode } from "../../browser/phone-camera";

  let { value, scan, accept, expanded = false }: {
    value?: string; scan?: string; accept?: (text: string) => void | Promise<void>; expanded?: boolean;
  } = $props();
  let open = $state(false), error = $state(""), scanning = $state(false);
  let camera: AbortController | undefined;
  let video = $state<HTMLVideoElement>();
  const image = $derived.by(() => {
    if (!value || !(open || expanded)) return "";
    try {
      const qr = qrcode(0, "M");
      qr.addData(value);
      qr.make();
      return qr.createDataURL(5);
    } catch { return ""; }
  });
  function stop() {
    camera?.abort();
    camera = undefined;
    scanning = false;
  }
  async function read() {
    const current = camera = new AbortController();
    scanning = true;
    error = "";
    try {
      await tick();
      if (current.signal.aborted || !video) return;
      const text = await scanPhoneCode(video,current.signal);
      if (!current.signal.aborted) await accept?.(text);
    } catch (e) {
      if (!current.signal.aborted) error = e instanceof SyntaxError ? "Unrecognized code." : String(e);
    } finally {
      if (current === camera) stop();
    }
  }
  // A popover can disappear while the user is granting camera permission.
  $effect(()=>{
    const popover = video?.closest("[popover]");
    if (!popover) return;
    const dismiss = () => { if (!popover.matches(":popover-open")) stop(); };
    popover.addEventListener("toggle", dismiss);
    return () => popover.removeEventListener("toggle", dismiss);
  });
  onDestroy(stop);
</script>
<div class="invite">
  {#if value && !expanded}
    <button type="button" class="btn small" onclick={() => open = !open}>{open ? "Hide QR" : "Show QR"}</button>
  {/if}
  {#if scan && accept}
    <button type="button" class="btn small" onclick={() => scanning ? stop() : read()}>{scanning ? "Cancel scan" : scan}</button>
  {/if}
  {#if scanning}
    <video muted playsinline bind:this={video}></video>
  {:else if (open || expanded) && value}
    {#if image}<img src={image} alt="Invitation QR code" />
    {:else}<small>Too much connection data for a QR code. Try another connection method.</small>{/if}
  {/if}
  {#if error}<small role="alert">{error}</small>{/if}
</div>

<style>
  .invite {display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:.5rem;max-width:100%}
  img, video {display:block;width:min(100%,19rem);aspect-ratio:1;object-fit:cover;border-radius:.55rem}
  img {image-rendering:pixelated}
  small {flex-basis:100%;overflow-wrap:anywhere}
</style>
