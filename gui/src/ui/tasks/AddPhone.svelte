<script lang="ts">
  import { onMount, tick } from "svelte";
  import qrcode from "qrcode-generator";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { alwaysOnStatus } from "../../always-on";
  import { connectInput, formatConnectNumber } from "../../connect-number";
  import DeviceRequestPrompt from "../DeviceRequestPrompt.svelte";
  import { reviewDesktopPhone, sharingConnection } from "../../tauri";
  import { claimFor, phoneId, phoneInvite, readInvite, suggestedPhone, type PhoneReview, type PhoneRequest } from "../../phone-setup";
  import { useSupportNumber } from "../../support-number.svelte";
  import YourConnectNumber from "../YourConnectNumber.svelte";
  import NumberClaim from "../NumberClaim.svelte";
  import ClaimDiscovery from "./ClaimDiscovery.svelte";
  import DeviceArt from "../DeviceArt.svelte";
  import Icon from "./Icon.svelte";

  let { close, back, otherComputer, quick, digits = $bindable("") }: {
    digits?: string;
    quick?: () => void;
    close: () => void;
    back?: () => void;
    otherComputer?: () => void;
  } = $props();
  const firstRun = $derived(!!otherComputer && !app.browserWorkspace);
  let phone = $state(suggestedPhone(navigator));
  let naming = $state(false);
  let deviceName = $derived(app.identity?.label || app.localNode?.label || "");

  async function setUpComputer(event: SubmitEvent) {
    event.preventDefault();
    if (busy || !deviceName.trim()) return;
    busy = true;
    error = "";
    try {
      if (!await app.setIdentityLabel(deviceName.trim())) throw new Error();
      naming = false;
      link();
    } catch {
      error = "Couldn’t save this name. Check your connection and try again.";
    } finally {
      busy = false;
    }
  }
  const website = "https://allmystuff.works/app/";
  const owner = $derived(canonicalNodeId(app.localId));
  const available = $derived(app.backendConnected && /^[a-z2-7]{52}$/.test(owner));
  const service = $derived(alwaysOnStatus(app.serviceInfo, app.autostartEnabled));
  let dialog: HTMLDialogElement;
  let step = $state<"install" | "link" | "done">("install");
  const steps = $derived(firstRun ? ["Install", "Name", "Link", "Alerts"] : ["Install", "Link", "Alerts"]);
  const stage = $derived(naming ? 1 : step === "install" ? 0 : steps.length - (step === "link" ? 2 : 1));
  let manual = $state(false);
  const asks = $derived(app.direct.deviceRequests?.filter(r => r.inbound && r.preview.intent === "ask") ?? []);
  const sending = $derived(app.direct.deviceRequests?.find(r => !r.inbound && r.preview.intent === "claim"));
  let numberSession = $state("");
  // Release the temporary QR claim before a number invitation takes over.
  $effect(() => {
    if (step !== "link" || manual || busy) return;
    if (sending) {
      numberSession = sending.number;
      if (invite) stopReview();
    } else if (numberSession && !app.direct.deviceNotice) {
      void link();
    }
  });
  let text = $state("");
  let invite = $state("");
  let invitingOwner = "";
  let expires = $state(0);
  let remaining = $state(0);
  let busy = $state(false);
  let error = $state("");
  let request = $state<PhoneRequest>();
  let review = $state.raw<PhoneReview>();
  let preparing = $state(false);
  const valid = $derived(manual ? !!phoneId(text) : !!request && !!review && remaining > 0);
  const landing = $derived(!!quick && step === "link" && !manual && !numberSession && !request && !busy);
  const number = useSupportNumber(() => step === "link" && !manual && !review);
  const simpleHeader = $derived(landing || !!numberSession);
  const backToAdd = $derived(!otherComputer && !naming && !numberSession &&
    (step === "install" || (manual && step === "link")) ? (quick ? returnToCode : back) : undefined);
  const showOffers = $derived(available && !numberSession && !busy && !naming && !text && (!invite || landing) && step !== "done" &&
    (!firstRun || step === "link") && !app.addDeviceBlockReason && app.nearbyClaimables.length > 0);

  onMount(() => {
    dialog.showModal();
    if (quick && available && !app.addDeviceBlockReason) void link();
    return () => { stopReview(); dialog.close(); };
  });

  function installHelp() {
    stopReview();
    step = "install";
    expires = 0;
    text = error = "";
    if (quick) void focusHeader();
  }

  async function focusHeader() {
    await tick();
    if (!dialog?.open) return;
    dialog.scrollTop = 0;
    dialog.querySelector<HTMLButtonElement>(".bar button")?.focus({ preventScroll: true });
  }

  function returnToCode() {
    if (!available || app.addDeviceBlockReason) return back?.();
    void link();
    void focusHeader();
  }

  $effect(() => {
    if (invite && !busy && (!available || app.addDeviceBlockReason || invitingOwner !== owner)) {
      stopReview();
    }
  });

  function reviewOffer(id: string) {
    if (busy || !app.canReviewClaim(id) || !app.nearbyClaimables.some(device => device.id === id)) return;
    app.openClaim(id);
    if (app.claimSheet) close();
  }

  function stopReview() {
    if (review) {
      for (const r of asks) void sharingConnection({action:"decline",ticket:r.ticket}).catch(() => {});
    }
    invite = "";
    review?.close();
    request = review = undefined;
    preparing = false;
  }

  async function link(useId = false) {
    stopReview();
    numberSession = "";
    manual = useId;
    step = "link";
    text = error = "";
    expires = 0;
    if (manual) return;
    invitingOwner = owner;
    const current = invite = phoneInvite(owner);
    expires = readInvite(current).until;
    preparing = true;
    function changed(phone?: PhoneRequest) {
      if (invite === current) request = phone;
    }
    function failed(reason: string) {
      if (invite !== current) return;
      stopReview();
      error = reason;
    }
    try {
      const session = app.browserFleet
        ? await app.browserFleet.reviewPhone(current, changed, failed)
        : await reviewDesktopPhone(await claimFor(current), changed, failed);
      if (invite !== current) return session.close();
      review = session;
      preparing = false;
    } catch {
      failed("Couldn’t open this invitation. Try again, update both devices or use a Connect Number.");
    }
  }

  $effect(() => {
    if (!expires || step !== "link") return;
    const update = () => {
      remaining = Math.max(0, Math.ceil((expires - Date.now()) / 1000));
      if (!remaining && !busy) stopReview();
    };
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
    if (!valid || busy || !available || !app.canClaimDevice) return;
    busy = true;
    error = "";
    try {
      if (manual) await app.claimRemoteByCode(phoneId(text), true);
      else {
        if (!review || !request || readInvite(invite).owner !== owner) throw Error("Invitation changed.");
        await review.approve(request.id);
        stopReview();
      }
      step = "done";
      invite = text = "";
      if (!app.browserWorkspace) void app.loadAlwaysOn();
    } catch {
      if (!manual) stopReview();
      error = manual ? "Check the ID and keep both apps online. Then try again."
        : "Couldn’t add this phone. Check both devices and scan a new code.";
    } finally {
      busy = false;
    }
  }
</script>

{#snippet numberEntry()}
  <div class="manual">
    {#if !review && !preparing}<YourConnectNumber {number}/>{/if}
    <NumberClaim phone yours={review?.number || number.raw} bind:digits useId={() => { void link(true); if (quick) void focusHeader(); }}/>
  </div>
{/snippet}

<dialog class:landing={simpleHeader} bind:this={dialog} aria-labelledby={simpleHeader ? "pair-title" : "phone-title"} aria-modal="true"
  oncancel={e => { e.preventDefault(); if (!busy) (backToAdd ?? close)(); }}>
  <div class="bar" class:subpage={!!backToAdd}>
    {#if backToAdd}
      <button type="button" class="back" disabled={busy} onclick={backToAdd}><Icon name="back" size={16}/> Back</button>
      <strong>{step === "install" ? "Phone or tablet setup" : "Add device"}</strong>
    {:else if simpleHeader}
      <strong id="pair-title">Add device</strong>
      {#if review && remaining}
        <span class="timer" class:soon={remaining <= 30}><Icon name="recent" size={15}/>{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")} left</span>
      {/if}
    {:else}
    <strong>{otherComputer ? "Start a fleet" : "Add phone"}</strong>
    {#each steps as label, i}
      <span class:active={i === stage} class:complete={i < stage} aria-current={i === stage ? "step" : undefined}>
        <b>{i < stage ? "✓" : i + 1}</b>{label}
      </span>
    {/each}
    {/if}
    <button class="dismiss" aria-label={landing ? "Cancel" : "Close"} disabled={busy} onclick={close}>×</button>
  </div>
  <div class="body">
    {#if showOffers}
      <ClaimDiscovery compact review={reviewOffer} />
    {/if}
    {#if naming}
      <form onsubmit={setUpComputer}>
        <h2 id="phone-title">Name this computer</h2>
        <p>Pick a name you’ll recognize on your other devices.</p>
        <label for="pc-name">Device name</label>
        <input id="pc-name" required maxlength="120" bind:value={deviceName} placeholder="Studio PC" />
        {#if error}<p role="alert">{error}</p>{/if}
        <div class="buttons">
          <button class="link" type="button" disabled={busy} onclick={() => { naming = false; error = ""; }}>Back</button>
          <button class="btn primary" disabled={busy || !deviceName.trim()}>Show PC code</button>
        </div>
      </form>
    {:else if step === "done"}
      <h2 id="phone-title"><span class="ok">✓</span> Phone added</h2>
      {#if app.browserWorkspace}
        <p>Keep both apps open until your phone shows the fleet.</p>
        <p>For alerts while the phone app is closed, add a computer running the desktop app to this fleet. Keep it online and enable notifications on the phone.</p>
      {:else}
        <p>On your phone, tap <strong>Turn on notifications → Allow</strong>.</p>
        <p>This PC can send Chat alerts and call invites while the phone app is closed. Keep both devices online.</p>
        <div class="service">
          <Icon name="remote" size={24}/>
          <div>
            <strong class:ok={service.running}>{service.running ? "Always On is running" : "Keep AllMyStuff open"}</strong>
            <p>{service.running ? "Keep this PC awake and online." : "Use Always On to send alerts after you quit."}</p>
          </div>
          <button class="btn small" onclick={() => { close(); app.openSettings("always_on"); }}>Always On settings</button>
        </div>
      {/if}
      <div class="buttons"><button class="btn primary" onclick={close}>Done</button></div>
    {:else if numberSession}
      {#if sending}
        <h2 id="phone-title">Invitation sent</h2>
        <YourConnectNumber {number}/>
        <NumberClaim phone yours={number.raw}/>
      {:else}
        <h2 id="phone-title">{formatConnectNumber(numberSession)}</h2>
        <p role="status">{app.direct.deviceNotice === "Adding device…" ? "Approved. Adding device…" : app.direct.deviceNotice}</p>
        <div class="buttons">
          <button type="button" class="link" disabled={!app.canClaimDevice} onclick={() => link()}>Back</button>
          <button type="button" class="btn primary" onclick={close}>{app.direct.deviceNotice === "Adding device…" ? "Close" : "Done"}</button>
        </div>
      {/if}
    {:else if !busy && app.addDeviceBlockReason}
      <h2 id="phone-title">Adding devices is unavailable</h2>
      <p role="status">{app.addDeviceBlockReason}</p>
    {:else if !available}
      <h2 id="phone-title">Waiting for this PC to connect…</h2>
    {:else if landing}
      <div class="hero">
        {#if preparing}
          <p role="status">Preparing your QR code…</p>
        {:else if review && remaining}
          <div class="pair">
            <div class="island">
              <img alt="Private link code for the AllMyStuff scanner" src={qrUrl(invite)} />
            </div>
            <div class="instructions">
              <h2>Scan in AMS</h2>
              <div class="route"><span><DeviceArt art={{icon:"phone"}}/></span><Icon name="next" size={15}/><b><Icon name="scan" size={19}/> Scan PC QR code</b></div>
              <p>Your Connect Number</p>
              <strong class="number">{formatConnectNumber(review.number)}</strong>
            </div>
          </div>
        {:else}
          <h2>{remaining ? "Start a new invitation" : "Code expired"}</h2>
          {#if error}<p role="alert">{error}</p>{/if}
          <button class="btn primary" type="button" onclick={() => link()}><Icon name="refresh"/> New code</button>
        {/if}
      </div>
      {@render numberEntry()}
      <div class="paths">
        <button type="button" onclick={installHelp}><Icon name="Phones"/> Phone or tablet setup</button>
        <button type="button" onclick={quick}><Icon name="remote"/> Other device</button>
      </div>
    {:else if step === "install"}
      <div class="platforms" role="group" aria-label="Phone type">
        <button aria-pressed={phone === "iphone"} onclick={() => phone = "iphone"}>
          <span><DeviceArt art={{icon:"phone", color:"#7abaff"}} /></span> iPhone
        </button>
        <button aria-pressed={phone === "android"} onclick={() => phone = "android"}>
          <span><DeviceArt art={{icon:"android", color:"#43deae"}} /></span> Android
        </button>
      </div>
      <div class="pair install">
        <img alt="Open AllMyStuff on your phone" src={qrUrl(website)} />
        <div>
          <h2 id="phone-title">Add your phone</h2>
          <ol>
            <li>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 6l1.5-2h5L16 6h4q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V8q0-2 2-2z"/><circle cx="12" cy="13" r="4"/></svg>
              <span>Scan with your camera and open in <strong>{phone === "iphone" ? "Safari" : "Chrome"}</strong>.</span>
            </li>
            {#if phone === "iphone"}
              <li>
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 15V2m-4 4 4-4 4 4M8 10H4v12h16V10h-4"/></svg>
                <span>On iPhone or iPad, tap <strong>Share → Add to Home Screen → Add</strong>.</span>
              </li>
            {:else}
              <li>
                <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 4h.1M12 12h.1M12 20h.1" stroke-width="4"/></svg>
                <span>Tap <strong>⋮ → Add to Home screen</strong>, then <strong>Install</strong> if prompted.</span>
              </li>
            {/if}
            <li>
              <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="1" y="1" width="22" height="22" rx="5" fill="var(--accent)" stroke="none"/><path d="M12 7 7 16h10Z" stroke="white"/><g fill="white" stroke="none"><circle cx="12" cy="7" r="2.4"/><circle cx="7" cy="16" r="2.2"/><circle cx="17" cy="16" r="2.2"/></g></svg>
              <span>Open the <strong>AllMyStuff</strong> icon.</span>
            </li>
          </ol>
        </div>
      </div>
      <p class="tip"><Icon name="bell" size={21}/><span><strong>Link from the Home Screen icon</strong> for messages and call alerts.</span></p>
      <div class="buttons">
        <span class="url">Or visit <strong>allmystuff.works/app</strong></span>
        <button class="btn primary" onclick={() => firstRun ? naming = true : quick ? returnToCode() : link()}>I opened the app <Icon name="next" size={16} /></button>
      </div>
      {#if otherComputer}
        <div class="alternatives">
          <button class="link" onclick={back}>Back</button>
          <button class="btn" onclick={otherComputer}>
            <span>or</span> Link another computer <Icon name="next" size={15}/>
          </button>
        </div>
      {/if}
    {:else}
      <form onsubmit={approve}>
        {#if busy}
          <h2 id="phone-title" role="status">Linking your phone…</h2>
          <p>Keep both apps open. This can take a minute.</p>
        {:else if !manual && !remaining}
          <h2 id="phone-title">Code expired</h2>
          <p>Get a new code and scan it in AllMyStuff.</p>
        {:else if preparing}
          <h2 id="phone-title" role="status">Preparing your QR code…</h2>
        {:else if !manual && !review}
          <h2 id="phone-title">Start a new invitation</h2>
        {:else}
          {#if manual}
            <h2 id="phone-title">Use a private ID</h2>
            <p>In the Home Screen app, tap <strong>Show QR → Use an ID instead</strong>.</p>
            <label for="phone-id">Full ID from your phone</label>
            <input id="phone-id" bind:value={text} autocomplete="off" spellcheck="false"
              placeholder="xxxx-xxxx-…" oninput={() => error = ""} />
            {#if text && !valid}
              <p role="alert">{connectInput(text).length === 9 ? "That’s a Connect Number. Use the private ID from your phone or scan the PC code." : "Check all 26 letters and numbers."}</p>
            {/if}
          {:else if request}
            <h2 id="phone-title" role="status"><bdi>{request.name}</bdi> wants to join your fleet</h2>
            <p>Phone’s Connect Number</p>
            <strong class="number">{formatConnectNumber(request.number)}</strong>
            <p>Check the number on your phone.</p>
          {:else if review}
            <div class="pair">
              <img alt="Private link code for the AllMyStuff scanner" src={qrUrl(invite)} />
              <div>
                <h2 id="phone-title">Scan with your phone</h2>
                <p>Your Connect Number</p>
                <strong class="number">{formatConnectNumber(review.number)}</strong>
                <p>Tap <strong>Scan PC QR code</strong> in AMS.</p>
              </div>
            </div>
          {/if}
          {#if !manual}
            <div class="expiry" class:soon={remaining <= 30}>
              <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>
              {Math.floor(remaining/60)}:{String(remaining%60).padStart(2,"0")} left
            </div>
          {/if}
          {#if manual || request}
          <p class="notice">
            <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v2"/></svg>
            <span>This phone will have access to your devices.
              {#if app.browserWorkspace && !app.inFleet}
                This browser will own the fleet. Clearing site data removes its owner identity.
              {/if}
            </span>
          </p>
          {/if}
        {/if}
        {#if error}<p role="alert">{error}</p>{/if}
        <div class="buttons">
          {#if !busy}
            {#if request}
              <button type="button" class="btn" onclick={close}>Decline</button>
            {:else if !backToAdd}
              <button type="button" class="link" onclick={installHelp}>Back</button>
              {#if manual}<button type="button" class="link" onclick={() => link()}>Back to QR code</button>{/if}
            {/if}
            {#if !manual && !preparing && (!remaining || !review)}
              <button type="button" class="btn primary" onclick={() => link()}>New code</button>
            {:else if manual || request}
              <button class="btn primary" disabled={!valid || !app.canClaimDevice}>{manual ? "Add this phone" : "Approve phone"}</button>
            {/if}
          {/if}
        </div>
      </form>
      {#if !manual && !request && !busy}{@render numberEntry()}{/if}
    {/if}
  </div>
  {#if review && !request && !busy && !sending && asks[0]}
    {#key asks[0].ticket}<DeviceRequestPrompt request={asks[0]} />{/key}
  {/if}
</dialog>

<style>
  .landing {width:min(33rem,94vw)}
  .landing .bar {justify-content:space-between;padding:.85em 1.4em}
  .landing .bar strong {font-size:1.4em}
  .landing .bar .timer {display:flex;font-variant-numeric:tabular-nums;font-size:.92em}
  .landing .body {padding:1.05rem}
  .hero {display:grid;gap:1rem;justify-items:center;padding:1.15rem .7rem;border:1px solid var(--line);border-radius:1rem;
    background:radial-gradient(ellipse at 25% 40%,#9b67fb26,transparent 70%),linear-gradient(145deg,var(--accent-soft),var(--surface-2))}
  .landing .body :global(.ready-claims) {margin-bottom:.75em}
  .hero .pair {width:100%;justify-content:center;gap:1.3em}
  .hero .pair .island {flex:none;position:relative;width:min(11.5rem,45%);padding:.3em;border-radius:1rem;background:#fff;box-shadow:0 .6rem 1.6rem #05041344}
  .hero .island img {display:block;width:100%;height:auto;border-radius:.65rem}
  .hero h2 {font-size:1.38em}
  .hero p {font-size:.84em;margin-top:1em}
  .hero .number {font-size:1.28em;letter-spacing:.04em}
  .route,.route b,.paths button {display:flex;align-items:center;gap:.45em}
  .route {margin-top:.6rem;color:var(--ink-soft)}
  .route span {width:2.25rem;display:grid}
  .route b {font-size:.86em;color:var(--ink)}
  .paths {display:grid;grid-template-columns:1.2fr 1fr;gap:.48em;margin-top:.85em}
  .paths button {padding:.6rem .4rem;min-height:2.8rem;justify-content:center;text-align:center;border-radius:.85em;font:inherit;font-size:.85em;
    color:var(--ink-soft);background:transparent;border:1px solid transparent;cursor:pointer}
  .paths button :global(svg) {flex:none;color:#85caff}
  .paths button:hover,.paths button:focus-visible {background:var(--accent-soft);border-color:var(--accent)}
  @media(max-width:520px){
    .landing .bar strong {display:block}
    .hero .pair .island {width:min(11.5rem,68%,31dvh);align-self:center}
    .hero .pair {gap:.85em;text-align:center}
    .landing .body {padding:.8em}
    .landing .hero {padding:.85em .6em}
    .hero .instructions {display:grid;justify-items:center}
    .hero .instructions h2 {display:none}
    .hero .instructions .route {margin-top:0}
    .hero p {margin-top:.45em}
    .paths button {flex-direction:column}
  }

  dialog { box-sizing:border-box; width:min(36rem,94vw); max-height:92vh; margin:auto; padding:0;
    border-radius:1.25rem; background:var(--surface); color:var(--ink); border:1px solid var(--line); box-shadow:0 24px 90px #0007; }
  dialog::backdrop { background:#05040dcc; }
  .bar,.buttons,.pair { display:flex; align-items:center; gap:1em; }
  .bar { padding:1em 1.6em; border-bottom:1px solid var(--line); font-size:.89em; color:var(--ink-soft); flex-wrap:wrap; }
  .bar strong { margin-right:auto; font-size:1.15em; }
  .bar.subpage { position:sticky; top:0; z-index:1; background:var(--surface); flex-wrap:nowrap; justify-content:space-between; }
  .subpage strong { margin:0; text-align:center; }
  .back { display:flex; align-items:center; flex:none; gap:.35em; padding:.25em; min-height:2.6rem; font:inherit;
    color:var(--ink-soft); background:none; border:none; cursor:pointer; }
  .back:hover { color:var(--ink); }
  .back:focus-visible { outline:2px solid var(--accent-ink); border-radius:.35em; }
  .bar span,.notice,.expiry,li,.service { display:flex; align-items:center; gap:.55em; }
  .bar span { font-weight:650; gap:.4em; }
  .bar .active { color:var(--accent-ink); }
  .bar .complete { color:var(--ok); }
  .bar b { display:grid; place-items:center; width:1.65em; height:1.65em; border-radius:50%; border:1px solid var(--line); }
  .active b { background:var(--accent-soft); border-color:currentColor; }
  ol { display:grid; gap:.85em; margin:1.2em 0 0; padding:0; }
  li,.notice,.url { color:var(--ink-soft); font-size:.94em; line-height:1.4; }
  .url { margin-right:auto; }
  li :global(svg),.notice svg,.expiry svg { flex:none; width:1.4em; height:1.4em; color:var(--accent-ink); }
  svg { fill:none; stroke:currentColor; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
  .notice { margin:1em 0 0; }
  .notice svg,.expiry svg { color:inherit; width:1.1em; height:1.1em; }
  .body { padding:1.5em; }
  .platforms { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.4em; padding:.35em; margin-bottom:1.4em;
    background:var(--bg); border:1px solid var(--line); border-radius:1em; }
  .platforms button { display:flex; justify-content:center; align-items:center; gap:.3em; min-height:4em; padding:.35em;
    border:1px solid transparent; border-radius:.65em; cursor:pointer; color:var(--ink-soft); background:transparent; font:inherit; font-size:1.25em; font-weight:700; }
  .platforms button:hover { background:var(--surface-2); color:var(--ink); }
  .platforms button[aria-pressed=true] { background:var(--accent-soft); color:var(--ink); border-color:var(--accent); }
  .platforms button:focus-visible { outline:2px solid var(--accent-ink); }
  .platforms span { width:2.6em; height:2.6em; }
  .manual {margin-top:.8em}
  .pair { gap:1.4em; }
  .pair > div { min-width:0; flex:1; }
  .pair img { flex:none; width:min(12rem,40%); aspect-ratio:1; border-radius:.75em; image-rendering:pixelated; }
  h2 { overflow-wrap:anywhere; margin:0; font-size:1.45em; line-height:1.15; }
  p { color:var(--ink-soft); line-height:1.5; margin:.6em 0 0; }
  strong { color:var(--ink); }
  .ok { color:var(--ok); }
  .expiry { margin-top:.65em; font-size:.85em; font-variant-numeric:tabular-nums; color:var(--ink-soft); gap:.4em; }
  .soon { color:var(--warn); }
  .service { margin-top:1.4em; padding:1em; gap:.9em; flex-wrap:wrap; border:1px solid var(--line); border-radius:.8em; background:var(--surface-2); }
  .service div { flex:1 1 13em; }
  .service p { margin-top:.25em; font-size:.92em; }
  label { display:block; font-weight:600; margin:1em 0 .4em; font-size:.95em; }
  input { width:100%; box-sizing:border-box; background:var(--bg); color:inherit; border:1px solid var(--line); border-radius:.5em; padding:.6em; font:inherit; }
  .number { font-weight:750; font-size:1.4em; color:var(--accent-ink); white-space:nowrap; font-variant-numeric:tabular-nums; }
  input:focus { outline:2px solid var(--accent); }
  .buttons { margin-top:1.4em; justify-content:flex-end; flex-wrap:wrap; }
  .dismiss,.link { background:none; border:none; color:var(--ink-soft); cursor:pointer; }
  .dismiss { font-size:1.65em; line-height:1; border-radius:.25em; }
  .tip,.alternatives { display:flex; align-items:center; gap:.8em; margin-top:1.1em; font-size:.94em; }
  .tip { padding:.8em 1em; background:var(--surface-2); border-radius:.8em; }
  .tip :global(svg) { flex:none; color:var(--accent-ink); }
  .alternatives { border-top:1px solid var(--line); padding-top:.9em; }
  .alternatives span { color:var(--ink-soft); font-weight:500; }
  .dismiss:focus-visible { outline:2px solid var(--accent-ink); }
  .link { margin-right:auto; color:var(--accent-ink); }
  .link:hover { text-decoration:underline; }
  [role=alert] { color:var(--danger); }
  @media(max-width:520px) {
    dialog { width:calc(100vw - 1rem); max-width:calc(100vw - 1rem); }
    .body { padding:1em; }
    .bar { position:sticky; top:0; background:var(--surface); padding:.8em 1em; }
    .platforms { margin-bottom:.9em; }
    .install h2 { font-size:1.2em; }
    .install { gap:.8em; }
    .pair.install img { width:8.5rem; }
    .install ol { margin-top:.7em; gap:.55em; }
    .tip { padding:.65em; margin-top:.85em; }
    .buttons { gap:.65em; margin-top:1em; }
    .buttons .btn.primary { flex:1 0 auto; justify-content:center; }
    .platforms button { flex-direction:column; gap:.2em; font-size:1.1em; padding:.5em .2em; }
    .platforms span { height:2.1em; }
    .pair { flex-direction:column; align-items:stretch; }
    .pair img { width:11rem; align-self:center; }
    .bar span { display:none; }
  }
</style>
