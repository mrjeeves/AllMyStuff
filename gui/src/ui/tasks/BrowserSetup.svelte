<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { clipboardWrite, isMobile } from "../../tauri";
  import type { BrowserWorkspace } from "../../browser/browser-workspace";
  import { scanPhoneCode } from "../../browser/phone-camera";
  import { readInvite } from "../../phone-setup";
  import Icon from "./Icon.svelte";
  import { isSamsungInternet } from "../../browser/browser-notifications";
  import AndroidNotificationHelp from "../AndroidNotificationHelp.svelte";
  import InstallPreview from "./InstallPreview.svelte";
  import SetupNotifications from "./SetupNotifications.svelte";

  let { workspace, startFleet }: { workspace: BrowserWorkspace; startFleet: () => void } = $props();
  const mobile = isMobile();
  const status = $derived(app.browserFleetStatus);
  const label = $derived(app.identity?.label || workspace.suggestedName);
  const installing = $derived(workspace.setup.step === "install" && !workspace.installed && !!workspace.addToHomeScreen);
  let warning = $state(false);
  let justInstalled = $state(false);

  function useTab() {
    workspace.acceptTab?.();
    workspace.setSetup({ step: "name" });
    warning = false;
  }

  const naming = $derived(workspace.setup.step === "name");
  const index = $derived(app.inFleet ? 3 : installing ? 0 : naming ? 1 : 2);
  let name = $derived(mobile && workspace.suggestedName ? "My phone" : label);
  let busy = $state(false);
  let error = $state("");
  let copied = $state(false);
  let seconds = $state(0);
  let expires = $state(0);
  let video = $state<HTMLVideoElement>();
  let camera = $state.raw<AbortController>();
  let disposed = false;

  $effect(() => {
    const step = workspace.setup.step;
    if (app.inFleet && step !== "done" && step !== "alerts") workspace.setSetup({ step:"alerts" });
  });
  $effect(() => {
    const until = status.until;
    if (!until) return;
    expires = until;
    const update = () => seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  });
  function stopCamera() {
    camera?.abort();
    camera = undefined;
  }
  onMount(() => {
    const installed = () => { justInstalled = true; warning = false; };
    window.addEventListener("appinstalled", installed);
    return () => window.removeEventListener("appinstalled", installed);
  });
  onDestroy(() => { disposed = true; stopCamera(); });

  function cancel() {
    stopCamera();
    error = "";
    expires = 0;
    if (status.phonePin || status.code) app.browserFleet?.cancelClaim();
  }

  function finish() {
    if (!app.inFleet) cancel();
    workspace.setSetup({ step: "done" });
  }

  async function saveName(event: SubmitEvent) {
    event.preventDefault();
    const next = name.trim();
    if (busy || !next) return;
    busy = true;
    error = "";
    try {
      // Keep this step resumable even if a rename clears the new-device flag.
      workspace.setSetup({ step: "name" });
      if (!await app.setIdentityLabel(next)) throw new Error();
      if (!disposed && !app.inFleet) workspace.setSetup({ step: "link" });
    } catch {
      error = "Couldn’t save this device name. Try again.";
    } finally {
      busy = false;
    }
  }

  async function start(scan: boolean) {
    if (busy || camera || !app.canClaimDevice || !video) return;
    error = "";
    expires = 0;
    copied = false;
    const request = scan ? new AbortController() : undefined;
    camera = request;
    try {
      let qr: string | undefined;
      if (request) {
        qr = await scanPhoneCode(video, request.signal);
        if (request.signal.aborted) return;
        readInvite(qr);
        camera = undefined;
      }
      busy = true;
      if (disposed || !app.canClaimDevice) return;
      if (qr) await app.browserFleet?.linkPhone(qr);
      else app.browserFleet?.startClaim();
    } catch (e) {
      if (!request?.signal.aborted) error = e instanceof Error ? e.message : "Couldn’t connect. Try again.";
    } finally {
      if (camera === request) camera = undefined;
      if (!request?.signal.aborted) busy = false;
    }
  }

  async function copy(code: string) {
    try { await clipboardWrite(code); copied = true; }
    catch { error = "Select the ID and copy it, or type it on your PC."; }
  }
</script>

<svelte:document onvisibilitychange={() => { if (document.hidden) stopCamera(); }} />
<svelte:window onpagehide={stopCamera} />

<section class="setup" aria-label="Set up AllMyStuff">
  <div class="steps">
    {#each ["Install", "Name", "Link", "Alerts"] as step, i}
      <span class:current={index === i} class:done={index > i} aria-current={index === i ? "step" : undefined}>
        <b>{index > i ? "✓" : i+1}</b>{step}
      </span>
    {/each}
    {#if !app.inFleet}
      <button class="link skip" disabled={busy} onclick={finish}>Skip</button>
    {/if}
  </div>
  <div class="inner">
    {#if !app.inFleet && (error || status.error)}<p role="alert">{error || status.error}</p>{/if}
    {#if app.inFleet}
      <SetupNotifications {finish} />
    {:else if status.joining}
      <h2>Linking to your PC…</h2>
      <p role="status">Keep both apps open.</p>
      <button class="link" onclick={() => app.openSettings("fleet")}>Check connection</button>
    {:else if status.code || status.phonePin}
      <h2>{status.phonePin ? "Enter these digits on your PC" : "Enter this ID on your PC"}</h2>
      {#if status.phonePin}
        <div class="secret pin">{status.phonePin.slice(0,3)} {status.phonePin.slice(3)}</div>
        <p>Then click <strong>Add this phone</strong>.</p>
      {:else if status.code}
        {@const code = status.code}
        <div class="secret">{code}</div>
        <button class="link" onclick={() => copy(code)}>{copied ? "Copied" : "Copy ID"}</button>
        <p>On the PC, choose <strong>Use an ID instead</strong>. Enter the ID and click <strong>Add this phone</strong>.</p>
        <details><summary>Can’t find the phone option?</summary>
          <p>Go to <strong>Settings → Fleet → Claim a remote device</strong>. Enter this ID, choose <strong>Claim device</strong>, then <strong>Allow once and claim</strong> if asked.</p>
        </details>
      {/if}
      <p class="hint">Keep this private · {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")} left</p>
      <button class="link" onclick={cancel}>Cancel and start over</button>
    {:else if status.offering || status.progress}
      <h2>Another setup is in progress</h2>
      <p>Finish it first.</p>
      <button class="btn" onclick={() => app.openSettings("fleet")}>Go to Fleet settings</button>
    {:else if installing && warning}
      <div class="choice">
        <Icon name="bell" size={30} />
        <h2>Link this browser tab?</h2>
        <p>You may miss alerts when this tab closes. You may need to link the {mobile ? "Home Screen" : "installed"} app again.</p>
      </div>
      <div class="actions">
        {#if justInstalled}
          <button class="btn primary" onclick={() => warning = false}>Back to app instructions</button>
        {:else}
          <button class="btn primary" onclick={workspace.addToHomeScreen}>{mobile ? "Add to Home Screen" : "Install web app"}</button>
        {/if}
        <button class="link" onclick={useTab}>Link this tab anyway</button>
      </div>
    {:else if installing}
      <div class="install">
        <InstallPreview {mobile} {justInstalled} />
        <AndroidNotificationHelp installed={false} needsPermission={false} linked={false} />
      </div>
      <div class="actions">
        {#if !justInstalled}
          <button class="btn" class:primary={!isSamsungInternet()} aria-haspopup="dialog" onclick={workspace.addToHomeScreen}>
            {isSamsungInternet() ? "Install with Samsung Internet" : mobile ? "Add to Home Screen" : "Install web app"}
          </button>
        {/if}
        <button class="link" onclick={() => warning = true}>Continue in browser</button>
      </div>
    {:else if naming}
      <form class="naming" onsubmit={saveName}>
        <h2>{mobile ? "Name this phone" : "Name this device"}</h2>
        <p>This is how it’ll appear on your other devices.</p>
        <label class="device">
          <input id="browser-name" aria-label="Device name" maxlength="64" placeholder={mobile ? "Sam’s phone" : "Studio laptop"}
            bind:value={name} required disabled={busy} autocomplete="off" onfocus={e => e.currentTarget.select()} />
          <Icon name="edit" size={18} />
        </label>
        <div class="actions">
          <button class="btn primary" disabled={!name.trim() || busy}>{busy ? "Saving…" : mobile ? "Next · Link to PC" : "Next · Fleet setup"}</button>
        </div>
      </form>
    {:else}
      <h2>{camera ? "Scan the new code" : !mobile ? "Set up this browser" : workspace.tabAccepted ? "Link this browser tab" : "Link to your PC"}</h2>
      {#if camera}
        <p>Allow camera access. Fit the code inside the frame.</p>
      {/if}
      <div class="camera" hidden={!camera}>
        <video bind:this={video} playsinline muted aria-label="Scan PC code"></video>
      </div>
      {#if camera}
        <button class="btn" onclick={stopCamera}>Cancel scan</button>
      {:else}
        {#if !mobile}
          <div class="directions">
            <Icon name="devices" size={22} />
            <div><strong>First device?</strong><span>Link your phone or start with just this browser.</span></div>
            <button class="btn primary" aria-haspopup="dialog" disabled={!app.canClaimDevice || busy} onclick={startFleet}>Start a fleet</button>
          </div>
        {/if}
        <div class="directions">
          <Icon name="remote" size={22} />
          <div>
            <strong>{mobile ? "On your PC" : "Already have a fleet? On the owner PC"}</strong>
            <span>Choose {#if mobile}<strong>Start a fleet</strong> or {/if}<strong>Overview → Add device → Phone or tablet</strong>.</span>
            <span>Click <strong>I opened the app</strong>. Name the PC if asked.</span>
          </div>
        </div>
        <p class="hint">Only scan your own PC.</p>
        {#if expires && Date.now() >= expires}<p role="alert">Time’s up. Get a new code on your PC.</p>{/if}
        <div class="actions">
          <button class="btn primary" disabled={!app.canClaimDevice || busy} onclick={() => start(true)}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M2 7V2h5m6 0h5v5m0 6v5h-5m-6 0H2v-5M1 10h18"/>
            </svg>Scan PC code
          </button>
          <button class="link" disabled={!app.canClaimDevice || busy} onclick={() => start(false)}>Use an ID instead</button>
        </div>
        <details><summary>Can’t find the phone option?</summary>
          <p>Use the PC that owns your fleet. In older versions, choose <strong>Add phone</strong>. If you see a code, tap <strong>Scan PC code</strong>.</p>
        </details>
      {/if}
    {/if}
  </div>
</section>

<style>
  .choice { display:grid; justify-items:center; gap:.65em; color:var(--warn); }
  .choice h2 { color:var(--ink); }
  .setup { container: guide / inline-size; margin-bottom:1.3em; border-radius:1.1em; overflow:hidden;
    background:linear-gradient(120deg, color-mix(in srgb,var(--accent) 6%,var(--surface)), var(--surface) 66%);
    border:1px solid color-mix(in srgb,var(--accent) 24%,var(--line)); }
  .steps,.actions,.steps span { display:flex; align-items:center; gap:.85em; flex-wrap:wrap; }
  .steps { padding:.9em 1.3em; border-bottom:1px solid var(--line); font-size:.91em; color:var(--ink-soft); }
  .steps span { gap:.38em; font-weight:650; }
  .steps b { display:grid; place-items:center; width:1.7em; height:1.7em; border:1px solid var(--line); border-radius:100%; }
  .steps .current { color:var(--accent-ink); }
  .current b { background:var(--accent-soft); border-color:currentColor; }
  .steps .done { color:var(--ok); }
  .inner { padding:1.3em; max-width:46em; }
  .install { text-align:center; margin-top:.5em; }
  .directions { display:flex; align-items:center; gap:.8em; padding:.9em; background:var(--surface-2);
    border-radius:.8em; margin:1.1em 0; line-height:1.5; color:var(--ink-soft); }
  .directions :global(svg) { flex:none; color:var(--accent-ink); }
  .directions .btn { margin-left:auto; flex:none; }
  .directions span { display:block; font-size:.92em; }
  .naming { max-width:24em; margin:auto; text-align:center; }
  .naming .actions { justify-content:center; }
  .naming .device { margin:1.3em 0; background:var(--bg); border-radius:.75em; border:1px solid var(--line); padding:.75em 1em; }
  .naming .device:focus-within { border-color:var(--accent); }
  .naming input { font-size:max(1.15em,16px); border:none; }
  .device { display:flex; align-items:center; gap:.6em; font-size:.9em; color:var(--ink-soft); cursor:text; }
  .device input { background:none; color:var(--ink); font:inherit; font-weight:650; min-width:0; flex:1;
    border:none; border-bottom:1px dashed var(--line-strong); padding:.6em .15em; text-overflow:ellipsis; }
  .device input:focus { outline:none; border-color:var(--accent-ink); }
  .device:hover :global(svg),.device:focus-within :global(svg) { color:var(--accent-ink); }
  .device :global(svg) { flex:none; }
  h2 { margin:0; font-size:1.5em; line-height:1.2; }
  p { color:var(--ink-soft); line-height:1.5; margin:.65em 0; overflow-wrap:anywhere; }
  strong { color:var(--ink); }
  .hint, details { font-size:.92em; }
  .hint { font-variant-numeric:tabular-nums; }
  .actions { margin-top:1em; }
  .actions button { min-height:2.75em; }
  .link,summary { background:none; border:none; font:inherit; color:var(--accent-ink); cursor:pointer; padding:.3em 0; }
  .skip { margin-left:auto; }
  .skip,summary { color:var(--ink-soft); }
  details { margin-top:1em; }
  .link:hover,summary:hover { text-decoration:underline; color:var(--ink); }
  .secret { width:100%; max-width:26em; box-sizing:border-box; color:var(--ink); background:var(--bg);
    border:1px solid var(--line); border-radius:.6em; font:inherit; font-size:max(1em,16px); padding:.7em; }
  .secret { margin-top:1em; overflow-wrap:anywhere; font-family:monospace; color:var(--accent-ink);
    user-select:all; -webkit-user-select:all; text-align:center; }
  .pin { padding:.6em .25em; color:var(--ink); background:var(--accent-soft); border-color:color-mix(in srgb,var(--accent) 35%,transparent);
    letter-spacing:.11em; max-width:10em; font-size:clamp(1.6em,10cqw,2.5em); font-weight:750; margin-top:.6em; }
  .camera { width:min(100%,20em); margin:1em auto; position:relative; }
  video { display:block; width:100%; aspect-ratio:1; object-fit:cover; background:black; border-radius:.85em; }
  .camera::after { content:""; position:absolute; inset:7%; border:2px solid #fffd; border-radius:.8em;
    box-shadow:0 0 0 1px #0004; pointer-events:none; }
  @container guide (min-width:35.01em) {
    .install + .actions { justify-content:center; }
  }
  [role=alert] { color:var(--danger); }
  @container guide (max-width: 35em) {
    .inner { padding:1em; }
    .steps { gap:.72em; padding:.85em 1em; }
    .actions { flex-direction:column; gap:.25em; }
    .actions button { width:100%; justify-content:center; }
  }
  @container guide (max-width: 18em) {
    .steps { gap:.6em; font-size:.81em; }
    .steps b { display:none; }
    .steps .done::before { content:"✓"; }
    .directions { font-size:.92em; gap:.55em; padding:.8em; }
    .steps .current { text-decoration:underline; text-underline-offset:.28em; }
  }
  @container guide (max-width: 24em) {
    .steps { padding:.9em .8em; gap:.65em; font-size:.83em; }
    .steps span { flex-direction:column; }
  }
</style>
