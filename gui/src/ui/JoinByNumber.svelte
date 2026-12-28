<script lang="ts">
  import { useSupportNumber } from "../support-number.svelte";
  import InviteCode from "./tasks/InviteCode.svelte";
  import YourConnectNumber from "./YourConnectNumber.svelte";
  const number = useSupportNumber();
</script>
<div class="join-number">
  {#if number.raw}<div class="qr"><InviteCode value={"ams://connect/"+number.raw} expanded /></div>{/if}
  <YourConnectNumber {number}/>
  <p>On the PC, open <b>Add device</b>. Scan this QR code or enter the number.</p>
</div>
<style>
  .qr {width:min(10rem,36vw,24dvh);margin:.55rem auto}
  .qr :global(img) {background:white;padding:.3em;box-shadow:0 .35rem 1rem #05041344}
  .join-number { margin-bottom:1em; display:grid; gap:.55em; width:100%; text-align:left; }
  p {margin:0;color:var(--ink-soft);font-size:.9em;line-height:1.4}
</style>
