<script lang="ts">
  import { useSupportNumber } from "../support-number.svelte";
  import InviteCode from "./tasks/InviteCode.svelte";
  import { app } from "../store.svelte";
  import { clipboardWrite } from "../tauri";
  const number = useSupportNumber();
  let copied = $state(false);
  async function copy() {
    try { await clipboardWrite(number.raw); copied = true; }
    catch { app.toast("warn", "Couldn’t copy your Connect Number."); }
  }
</script>
<div class="join-number">
  {#if number.raw}<div class="qr"><InviteCode value={"ams://connect/"+number.raw} expanded /></div>{/if}
  <button type="button" disabled={!number.raw} onclick={copy}>
    <span>Your Connect Number</span>
    <strong dir="ltr">{number.formatted || "Connecting…"}</strong>
    <small>{copied ? "Copied" : "Copy"}</small>
  </button>
  <p>On the PC, open <b>Add device</b>. Scan this QR code or enter the number.</p>
  {#if app.browserWorkspace && !app.browserReceivingSupport.online && !app.browserReceivingSupport.starting}
    <button type="button" onclick={() => app.browserSupportReceiver?.start()}>Listen for requests</button>
  {/if}
</div>
<style>
  .qr {width:min(10rem,36vw,24dvh);margin:.55rem auto}
  .qr :global(img) {background:white;padding:.3em;box-shadow:0 .35rem 1rem #05041344}
  .join-number { margin-bottom:1em; display:grid; gap:.55em; width:100%; text-align:left; }
  button {display:flex;gap:.55em;align-items:center;justify-content:space-between;flex-wrap:wrap; padding:.8em; background:var(--bg);color:var(--ink);border:1px solid var(--line-strong);border-radius:.9em;font:inherit;cursor:pointer;}
  strong {color:var(--accent-ink);font-size:1.36em;font-variant-numeric:tabular-nums;white-space:nowrap}
  p,small,span {margin:0;color:var(--ink-soft);font-size:.9em;line-height:1.4}
</style>
