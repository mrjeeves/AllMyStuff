<script lang="ts">
  import Icon from "./Icon.svelte";
  import { tick, onDestroy } from "svelte";
  import qrcode from "qrcode-generator";
  import { scanPhoneCode } from "../../browser/phone-camera";

  let { value, scan, accept, expanded = false, primary = false }: {
    value?: string; scan?: string; accept?: (text: string) => void | Promise<void>; expanded?: boolean; primary?: boolean;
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
  export function stop() {
    error = "";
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
      if (!current.signal.aborted) error = e instanceof SyntaxError ? "Unrecognized code." : e instanceof Error ? e.message : String(e);
    } finally {
      if (current === camera) { camera = undefined; scanning = false; }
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
<svelte:document onvisibilitychange={() => { if (document.hidden) stop(); }} />
<svelte:window onpagehide={stop} />
<div class="invite">
  {#if value && !expanded}
    <button type="button" class="btn small" onclick={() => open = !open}>{open ? "Hide QR" : "Show QR"}</button>
  {/if}
  {#if scan && accept}
    <button type="button" class="btn scanner" class:primary={primary && !scanning} onclick={() => scanning ? stop() : read()}>
      <Icon name={scanning ? "close" : "scan"} size={23}/> {scanning ? "Cancel scan" : scan}
    </button>
  {/if}
  {#if scanning}
    <video aria-label={scan} muted playsinline bind:this={video}></video>
  {:else if (open || expanded) && value}
    {#if image}<img src={image} alt="Invitation QR code" />
    {:else}<small>Too much connection data for a QR code. Try another connection method.</small>{/if}
  {/if}
  {#if error}<small role="alert">{error}</small>{/if}
</div>

<style>
  .scanner {min-height:46px;gap:.55em;justify-content:center;width:100%;font-weight:700}
  .scanner:not(.primary) {border-color:color-mix(in srgb,var(--accent-ink) 40%,var(--line));background:var(--accent-soft);color:var(--accent-ink)}
  .scanner:not(.primary):hover {border-color:var(--accent-ink);color:var(--ink)}
  video {max-width:30dvh}
  .invite {display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:.5rem;max-width:100%}
  img, video {display:block;width:min(100%,19rem);aspect-ratio:1;object-fit:cover;border-radius:.55rem}
  img {image-rendering:pixelated}
  small {flex-basis:100%;overflow-wrap:anywhere}
</style>
