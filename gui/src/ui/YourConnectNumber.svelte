<script lang="ts">
  import { app } from "../store.svelte";
  import type { useSupportNumber } from "../support-number.svelte";
  import { clipboardWrite } from "../tauri";
  import Icon from "./tasks/Icon.svelte";
  import InviteCode from "./tasks/InviteCode.svelte";

  let { number, qr = false, show, busy = false }: {
    number: ReturnType<typeof useSupportNumber>;
    qr?: boolean;
    show?: () => void;
    busy?: boolean;
  } = $props();

  let expanded = $state(false);
  let copied = $state("");
  let copyError = $state(false);
  const paused = $derived(app.browserWorkspace && !app.browserReceivingSupport.online
    && !app.browserReceivingSupport.starting && !!app.browserSupportReceiver);

  async function copy() {
    const raw = number.raw;
    if (!raw) return;
    copyError = false;
    try {
      await clipboardWrite(raw);
      copied = raw;
    } catch {
      copied = "";
      copyError = true;
    }
  }

  $effect(() => {
    if (!copied) return;
    const timer = setTimeout(() => copied = "", 2000);
    return () => clearTimeout(timer);
  });
</script>

<div class="identity">
  <div class="line">
    <button type="button" class="my-number" disabled={!number.raw}
      aria-label={number.raw ? "Copy your Connect Number " + number.formatted : undefined}
      title={number.raw ? "Copy your Connect Number" : undefined} onclick={copy}>
      <span class="digits">
        <span>Your Connect Number</span>
        {#if number.raw}<strong dir="ltr">{number.formatted}</strong>
        {:else if !number.error && !paused}<span>Connecting…</span>{/if}
      </span>
      {#if number.raw}
        <span class="action" aria-live="polite"><Icon name="copy" size={16}/>{copied === number.raw ? "Copied" : "Copy"}</span>
      {/if}
    </button>
    {#if !number.raw && number.error}
      <button type="button" class="action" onclick={number.retry}>Retry</button>
    {:else if show}
      <button type="button" class="action" disabled={busy} onclick={show}><Icon name="scan" size={18}/>Show QR</button>
    {:else if qr && number.raw}
      <button type="button" class="action" aria-expanded={expanded} onclick={() => expanded = !expanded}>
        <Icon name="scan" size={18}/>{expanded ? "Hide QR" : "Show QR"}
      </button>
    {/if}
  </div>
  {#if copyError}<small role="alert">Couldn’t copy your Connect Number.</small>{/if}
  {#if qr && expanded && number.raw}
    <div class="code"><InviteCode value={"ams://connect/" + number.raw} expanded/></div>
  {/if}
  {#if paused}
    <button class="action listen" type="button" onclick={() => app.browserSupportReceiver?.start()}>Listen for requests</button>
  {/if}
</div>

<style>
  .identity {--tint:#87ceff;--soft:color-mix(in srgb,var(--tint) 10%,transparent);
    container-type:inline-size;min-width:0;text-align:left;border-radius:.9rem;
    background:color-mix(in srgb,var(--tint) 5%,var(--surface-2));border:1px solid color-mix(in srgb,var(--tint) 25%,var(--line))}
  .line,.my-number,.action {display:flex;align-items:center}
  .line {flex-wrap:wrap;padding:.25rem;gap:.2rem}
  button {font:inherit;cursor:pointer;border:0;background:transparent;color:inherit;border-radius:.65rem;min-height:44px}
  button:enabled:hover,button:focus-visible {background:var(--soft)}
  button:disabled {cursor:default}
  .my-number {flex:1 1 13rem;min-width:0;justify-content:space-between;gap:.35rem;padding:.3rem .6rem;text-align:left}
  .digits {display:grid;gap:.14rem;color:var(--ink-soft);font-size:.82rem;line-height:1.25;font-weight:600}
  strong {color:var(--ink);font-size:clamp(1rem,5.8cqi,1.32rem);font-variant-numeric:tabular-nums;letter-spacing:.04em;white-space:nowrap}
  .action {justify-content:center;gap:.32rem;color:var(--tint);font-size:.84rem;font-weight:650}
  button.action {padding:.35rem .65rem;background:var(--soft);margin-right:.25rem}
  button.action:hover {color:var(--ink)}
  small {display:block;color:var(--warn);padding:0 .9rem .5rem}
  .code {width:min(70%,14rem,36dvh);margin:.5rem auto 1rem}
  button.listen {margin:0 auto .35rem .5rem}
  @container (max-width:21rem) {
    .my-number {flex-basis:10.8rem;padding-inline:.35rem}
    .action {flex-direction:column;flex:none;gap:.15rem;font-size:.74rem;min-width:2.65rem}
    .digits {font-size:.74rem;letter-spacing:-.015em}
    button.action {padding:.25rem .38rem;margin:0}
  }
  @container (max-width:15rem) {
    .my-number {flex-wrap:wrap}
    .line > button.action {flex:auto;flex-direction:row;gap:.35rem}
  }
</style>
