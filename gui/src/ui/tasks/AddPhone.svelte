<script lang="ts">
  import { onMount } from "svelte";
  import qrcode from "qrcode-generator";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { alwaysOnStatus } from "../../always-on";
  import { claimFor, phoneId, phoneInvite, readInvite } from "../../phone-setup";
  import Icon from "./Icon.svelte";

  let { close }: { close: () => void } = $props();
  const website = "https://allmystuff.works/app/";
  const owner = $derived(canonicalNodeId(app.localId));
  const available = $derived(app.backendConnected && /^[a-z2-7]{52}$/.test(owner));
  const otherOwner = $derived(app.inFleet && !app.isFleetOwner);
  const service = $derived(alwaysOnStatus(app.serviceInfo, app.autostartEnabled));
  let dialog: HTMLDialogElement;
  let step = $state<"install" | "link" | "done">("install");
  let manual = $state(false);
  let text = $state("");
  let invite = $state("");
  let expires = $state(0);
  let remaining = $state(0);
  let busy = $state(false);
  let error = $state("");
  const value = $derived(manual ? phoneId(text) : text.replace(/\s/g, ""));
  const valid = $derived(manual ? !!value : remaining > 0 && /^\d{6}$/.test(value));

  onMount(() => {
    dialog.showModal();
    return () => dialog.close();
  });

  function link(useId = false) {
    manual = useId;
    step = "link";
    text = error = "";
    invite = useId ? "" : phoneInvite(owner);
    expires = useId ? 0 : readInvite(invite).until;
  }

  $effect(() => {
    if (!expires || step !== "link") return;
    const update = () => remaining = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  });

  function qrUrl(payload: string) {
    const qr = qrcode(0, "M");
    qr.addData(payload);
    qr.make();
    return qr.createDataURL(6);
  }

  async function approve(event: SubmitEvent) {
    event.preventDefault();
    if (!valid || busy || !available || otherOwner) return;
    busy = true;
    error = "";
    try {
      const id = manual ? value : await claimFor(invite, value);
      if (!app.backendConnected || otherOwner || (!manual && readInvite(invite).owner !== owner)) {
        throw new Error("This PC changed. Start again.");
      }
      // Explicit one-time consent, using the normal owner-side claim command.
      await app.claimRemoteByCode(id, true);
      step = "done";
      invite = text = "";
      void app.loadAlwaysOn();
    } catch {
      error = "Couldn’t link. Keep the phone open and check both devices are online. Check the code, then try again.";
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="phone-title" aria-modal="true"
  oncancel={e => { if (busy) e.preventDefault(); }} onclose={close}>
  <div class="bar">
    <strong>Add phone</strong>
    {#each ["Get the app", "Link", "Alerts"] as label, i}
      <span class:active={["install", "link", "done"][i] === step}>{i+1} · {label}</span>
    {/each}
    <button class="dismiss" aria-label="Close" disabled={busy} onclick={close}>×</button>
  </div>
  <div class="body">
    {#if step === "done"}
      <h2 id="phone-title"><span class="ok">✓</span> Phone added</h2>
      <p>On your phone, tap <strong>Turn on notifications</strong>, then <strong>Allow</strong>. Wait for the name of a PC to appear.</p>
      <div class="note">
        <strong>{service.running ? "Always On is running" : "Keep AllMyStuff open"}</strong>
        <p>{service.running ? "This PC can send Chat alerts while it’s awake and online, even if you close the window." : "To send Chat alerts after you quit, set up Always On. Keep this PC awake and online."}</p>
      </div>
      <div class="buttons">
        <button class="btn" onclick={() => { close(); app.openSettings("always_on"); }}>Always On settings</button>
        <button class="btn primary" onclick={close}>Done</button>
      </div>
    {:else if otherOwner}
      <h2 id="phone-title">Use the PC that owns your fleet</h2>
      <p>Open AllMyStuff there and click <strong>Overview → Add phone</strong>. Only the owner can add a device.</p>
    {:else if !available}
      <h2 id="phone-title">Waiting for this PC to connect…</h2>
      <p>Check that AllMyStuff is online. This page will update when it’s ready.</p>
    {:else if step === "install"}
      <div class="pair">
        <img alt="Open AllMyStuff on your phone" src={qrUrl(website)} />
        <div>
          <h2 id="phone-title">Get the phone app</h2>
          <p>Use your phone’s <strong>Camera</strong> to scan this code, or open <strong>allmystuff.works/app</strong>.</p>
          <p>Tap <strong>Add to Home Screen</strong>. Open the new AllMyStuff icon on your phone.</p>
        </div>
      </div>
      <div class="buttons">
        <button class="btn primary" onclick={() => link()}>I opened the app <Icon name="next" size={16} /></button>
      </div>
    {:else}
      <form onsubmit={approve}>
        <div class="pair">
          {#if !manual}
            {#if remaining && !busy}
              <img alt="Private link code for the AllMyStuff scanner" src={qrUrl(invite)} />
            {:else}
              <div class="placeholder">
                {#if busy}Connecting…
                {:else}Code expired <button type="button" class="btn" onclick={() => link()}>New code</button>{/if}
              </div>
            {/if}
          {/if}
          <div>
            <h2 id="phone-title">Link your phone</h2>
            {#if manual}
              <p>On your phone, tap <strong>Use an ID instead</strong>. Type or paste the entire ID here.</p>
            {:else}
              <p>In <strong>AllMyStuff</strong> on the phone, tap <strong>Scan PC code</strong>. Point it at this new code.</p>
              <p class="expiry">{busy ? "Keep both apps open. This can take a minute." : remaining ? "Use within " + Math.floor(remaining/60) + ":" + String(remaining%60).padStart(2,"0") : "Scan a new code to continue"}</p>
            {/if}
            <label for="phone-id">{manual ? "Private ID" : "Six digits on your phone"}</label>
            <input id="phone-id" bind:value={text} class:digits={!manual} autocomplete="off" spellcheck="false"
              inputmode={manual ? "text" : "numeric"} placeholder={manual ? "xxxx-xxxx-…" : "000 000"}
              disabled={busy || (!manual && !remaining)} oninput={() => error = ""} />
          </div>
        </div>
        {#if text && !valid && (manual || remaining)}
          <p>{manual ? "Check all 26 letters and numbers. Spaces and dashes are fine." : "Enter all six digits."}</p>
        {/if}
        <p class="note">Only add your own phone. It will have access to your devices. You’re allowing this one claim over the internet.</p>
        {#if error}<p role="alert">{error}</p>{/if}
        <div class="buttons">
          <button type="button" class="link" disabled={busy} onclick={() => link(!manual)}>{manual ? "Use camera" : "Use an ID instead"}</button>
          <button class="btn primary" disabled={!valid || busy}>{busy ? "Linking…" : "Add this phone"}</button>
        </div>
      </form>
    {/if}
  </div>
</dialog>

<style>
  dialog { box-sizing:border-box; width:min(36rem,94vw); max-height:92vh; margin:auto; padding:0;
    border-radius:1.25rem; background:var(--surface); color:var(--ink); border:1px solid var(--line); box-shadow:0 24px 90px #0007; }
  dialog::backdrop { background:#05040dcc; }
  .bar,.buttons,.pair { display:flex; align-items:center; gap:1em; }
  .bar { padding:1em 1.6em; border-bottom:1px solid var(--line); font-size:.89em; color:var(--ink-soft); flex-wrap:wrap; }
  .bar strong { margin-right:auto; font-size:1.15em; }
  .bar .active { color:var(--accent-ink); font-weight:700; }
  .body { padding:1.5em; }
  .pair { gap:1.4em; }
  .pair > div { min-width:0; flex:1; }
  .pair img, .pair .placeholder { flex:none; width:min(12rem,40%); aspect-ratio:1; border-radius:.75em; image-rendering:pixelated; }
  .placeholder { display:grid; align-content:center; justify-items:center; gap:.8em; background:var(--surface-2); }
  h2 { margin:0; font-size:1.45em; line-height:1.15; }
  p { color:var(--ink-soft); line-height:1.5; margin:.6em 0 0; }
  strong { color:var(--ink); }
  .expiry,.ok { color:var(--ok); font-weight:600; font-size:.92em; font-variant-numeric:tabular-nums; }
  .note { margin-top:1.3em; padding:.85em 1em; font-size:.92em; border:1px solid var(--line); background:var(--surface-2); border-radius:.8em; }
  .note p { margin-top:.25em; }
  label { display:block; font-weight:600; margin:1em 0 .4em; font-size:.95em; }
  input { width:100%; box-sizing:border-box; background:var(--bg); color:inherit; border:1px solid var(--line); border-radius:.5em; padding:.6em; font:inherit; }
  input.digits { letter-spacing:.18em; font:700 1.32em monospace; }
  input:focus { outline:2px solid var(--accent); }
  .buttons { margin-top:1.4em; justify-content:flex-end; flex-wrap:wrap; }
  .dismiss,.link { background:none; border:none; color:var(--ink-soft); cursor:pointer; }
  .dismiss { font-size:1.65em; line-height:1; border-radius:.25em; }
  .dismiss:focus-visible { outline:2px solid var(--accent-ink); }
  .link { margin-right:auto; color:var(--accent-ink); }
  .link:hover { text-decoration:underline; }
  [role=alert] { color:var(--danger); }
  @media(max-width:520px) {
    .pair { flex-direction:column; align-items:stretch; }
    .pair img,.pair .placeholder { width:11rem; align-self:center; }
    .bar span { display:none; }
  }
</style>
