<script lang="ts">
  import InviteCode from "./tasks/InviteCode.svelte";
  import { connectDigits, connectNumberHint, editConnectNumber, formatConnectNumber } from "../connect-number";

  let { digits = $bindable(""), yours = "", submit = "Send request",
    disabled = false, busy = false, send, changed, scanPC }: {
    digits?: string; yours?: string; submit?: string;
    disabled?: boolean; busy?: boolean; send: () => void;
    changed?: () => void; scanPC?: (qr: string) => Promise<void>;
  } = $props();
  const id = $props.id();
  const label = $derived(scanPC ? "PC’s Connect Number" : "Their Connect Number");
  const hint = $derived(connectNumberHint(digits, yours));
  const ready = $derived(!disabled && !busy && !hint && digits.length === 9);
  let scanner = $state<InviteCode>();
  let form = $state<HTMLFormElement>();

  // A prefilled number can open inside a short, scrollable claiming panel.
  // Reveal the review and submit controls without focusing the keyboard.
  $effect(() => {
    if (!ready || !form) return;
    const frame = requestAnimationFrame(() => form?.scrollIntoView({block:"nearest"}));
    return () => cancelAnimationFrame(frame);
  });

  function edit(value: string) {
    digits = value;
    changed?.();
  }
  async function scanned(text: string) {
    if (scanPC && text.startsWith("ams:phone:")) await scanPC(text);
    else edit(connectDigits(text));
  }
  function request(event: SubmitEvent) {
    event.preventDefault();
    if (!ready) return;
    scanner?.stop();
    send();
  }
</script>

<div class="entry">
  {#if !busy}
    <InviteCode bind:this={scanner} scan={scanPC ? "Scan PC QR code" : "Scan QR code"} accept={scanned} primary={!!scanPC}/>
  {/if}
  <form bind:this={form} onsubmit={request}>
    <label for={id}>{busy ? label : scanPC ? "or enter the PC’s Connect Number" : "or enter their Connect Number"}</label>
    <div class="row">
      <input {id} aria-label={label} placeholder="••• ••• •••" inputmode="numeric" enterkeyhint="send"
        autocomplete="off" dir="ltr" spellcheck="false" disabled={busy}
        value={formatConnectNumber(digits)} onfocus={() => scanner?.stop()}
        oninput={e => edit(editConnectNumber(e.currentTarget))} />
      <button type="submit" class="btn primary" disabled={!ready}>{busy ? "Sending…" : submit}</button>
    </div>
    {#if hint}<small role="alert">{hint}</small>{/if}
  </form>
</div>

<style>
  .entry {container-type:inline-size;min-width:0;display:grid;gap:.75rem}
  form {display:grid;gap:.55rem;min-width:0;margin:0}
  label {display:flex;align-items:center;gap:.7em;color:var(--ink-soft);font-size:.86rem;text-align:center}
  label::before,label::after {content:"";height:1px;flex:1;background:var(--line-strong)}
  .row {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.5rem}
  input {width:100%;min-width:0;box-sizing:border-box;border:1px solid var(--line-strong);border-radius:.85rem;
    padding:.4rem .35rem;background:var(--bg);color:var(--ink);font:inherit;font-size:max(16px,1.15rem);
    font-variant-numeric:tabular-nums;font-weight:650;letter-spacing:.045em;text-align:center;min-height:46px}
  input:focus {outline:2px solid var(--accent);outline-offset:1px}
  input::placeholder {color:var(--ink-faint)}
  button {min-height:46px;justify-content:center;padding-inline:1rem;font-size:.94rem}
  small {color:var(--warn);line-height:1.4}
  @container (max-width:19rem) {
    button {font-size:.86rem;padding-inline:.7rem}
    input {letter-spacing:.02em;font-size:max(16px,1rem)}
  }
  @container (max-width:14.5rem) { .row {grid-template-columns:minmax(0,1fr)} }
</style>
