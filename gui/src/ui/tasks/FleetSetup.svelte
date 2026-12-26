<script lang="ts">
  import { app } from "../../store.svelte";
  import JoinByNumber from "../JoinByNumber.svelte";
  import ClaimDiscovery from "./ClaimDiscovery.svelte";
  import AddPhone from "./AddPhone.svelte";
  import Icon from "./Icon.svelte";

  import { untrack } from "svelte";

  let { close, back, initial = "welcome" }: {
    close: () => void; back?: () => void; initial?: "welcome" | "phone" | "computer" | "solo";
  } = $props();
  type Page = "welcome" | "join" | "phone" | "computer" | "solo";
  const offering = $derived(!app.inFleet && !!(app.localNode?.claimable || app.publicOffer));
  const connected = $derived(app.backendConnected && (app.browserWorkspace ? app.canClaimDevice : !!app.localNode && !!app.ownedFleet));
  let page = $state<Page>(untrack(() => initial));
  let soloFrom = $state<"join" | "computer">("computer");
  // An existing fleet is only a completion signal during first-time setup.
  const adding = untrack(() => initial === "computer" && app.inFleet);
  const guide = $derived(page === "computer" && (adding || !app.inFleet));
  const backToAdd = $derived(guide ? back : undefined);
  const nearby = $derived(app.nearbyClaimables);
  const nameRequired = $derived(!app.inFleet && !app.browserWorkspace);
  let name = $derived(app.identity?.label || app.localNode?.label || "");
  let owner = $state("");
  let error = $state("");
  let busy = $state(false);
  let startedHere = $state(false);
  const canSave = $derived(!busy && connected && !!name.trim() && !app.inFleet);
  const canReview = $derived(!busy && !app.nearbyClaimBlockReason && (!nameRequired || (canSave && !offering)));
  const ready = $derived(app.inFleet && !!(app.browserWorkspace ? app.fleetNetworkId : app.ownedFleet?.key));

  function modal(dialog: HTMLDialogElement) {
    dialog.showModal();
    return { destroy: () => dialog.close() };
  }

  function show(next: Page) {
    if (next === "solo") soloFrom = page === "join" ? "join" : "computer";
    if (next === "join" && app.browserWorkspace) {
      if (app.browserWorkspace.setup.step === "done") app.browserWorkspace.restartSetup();
      close();
      app.openTask("home");
      return;
    }
    error = "";
    page = next;
  }

  function review(id: string) {
    if (!canReview) return;
    if (nameRequired) {
      void act("review", id);
      return;
    }
    app.openClaim(id);
    if (app.claimSheet) close();
  }

  async function stopOffer() {
    if (!offering) return true;
    busy = true;
    try {
      if (!await app.setLocalClaimable(false)) {
        error = "Couldn’t stop claiming. Reconnect and try again.";
        return false;
      }
      startedHere = false;
      error = "";
      return true;
    } finally {
      busy = false;
    }
  }

  async function exit(back = false) {
    if (busy) return;
    // Don't cancel a pre-existing offer made elsewhere in AMS.
    if (startedHere && offering && !await stopOffer()) return;
    if (back && !app.inFleet) show("welcome");
    else close();
  }

  function goBack() {
    if (initial === "solo") close();
    else if (page === "join") void exit(true);
    else show(page === "solo" ? soloFrom : "phone");
  }

  async function act(action: "join" | "public" | "solo" | "review", target?: string) {
    if (!canSave || offering || (action === "solo" && !owner.trim())) return;
    busy = true;
    error = "";
    try {
      if (!await app.setIdentityLabel(name.trim())) {
        error = "Couldn’t save this name. Try again.";
        return;
      }
      if (!connected || app.inFleet || offering) return;
      if (action === "solo") {
        await app.startFleet(owner.trim());
      } else if (action === "review") {
        // Selection is by ID. The existing claim sheet handles confirmation,
        // one-time public consent and a disappearing or replaced target.
        if (target && app.canClaimDevice && nearby.some(node => node.id === target)) app.openClaim(target);
        else error = "That computer is no longer available. Make it claimable again.";
      } else {
        startedHere = true;
        if (action === "public") app.publicReview = "once";
        else if (!await app.setLocalClaimable(true) && !app.publicReview && !app.inFleet) {
          error = "Couldn’t make this computer claimable. Check the connection and try again.";
        }
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

{#snippet deviceName()}
  <label>This computer’s name
    <input bind:value={name} required maxlength={app.browserWorkspace ? 64 : 120} disabled={busy} placeholder="Studio PC" autocomplete="off" />
  </label>
{/snippet}

{#if page === "phone"}
  <AddPhone {close} back={() => show("welcome")} otherComputer={() => show("computer")} />
{:else if !app.claimSheet}
  <dialog class:computer={guide} use:modal aria-labelledby="fleet-heading"
    oncancel={e => { e.preventDefault(); if (!busy) (backToAdd ?? exit)(); }}>
    <header>
      {#if backToAdd}
        <button class="back" disabled={busy} onclick={backToAdd}><Icon name="back" size={16}/> Back</button>
      {:else if page !== "welcome" && !app.inFleet && !(page === "computer" && initial === "computer")}
        <button class="back" disabled={busy} onclick={goBack}>
          <Icon name="back" size={16}/> Back
        </button>
      {:else if !guide}
        <strong>Set up this computer</strong>
      {/if}
      {#if guide}<h2 id="fleet-heading">Link another computer</h2>{/if}
      <button class="cross" aria-label="Close setup" disabled={busy} onclick={() => exit()}>×</button>
    </header>
    <section>
      {#if app.inFleet && !adding}
        <div class="symbol success"><Icon name="devices" size={26}/></div>
        <h2 id="fleet-heading">{ready ? (app.isFleetOwner ? "Your fleet is ready" : "You’ve joined your fleet") : "Finishing setup…"}</h2>
        <p role="status">{ready ? (page === "solo" ? "You can add a phone or another computer from Home." : "Find your computers in Devices.") : "Your computer was claimed. Keep both computers online while they finish linking."}</p>
        <button class="btn primary wide" onclick={close}>{ready ? "Done" : "Continue in background"}</button>
      {:else if page === "welcome"}
        <h2 id="fleet-heading">Welcome to AllMyStuff</h2>
        <p>A fleet is a group of your own devices.</p>
        <button class="choice" onclick={() => show("join")}>
          <span class="symbol"><Icon name="devices" size={23}/></span>
          <span><strong>Join my fleet</strong><small>Use another computer to claim this one.</small></span>
          <Icon name="next" size={17}/>
        </button>
        <button class="choice start" onclick={() => show("phone")} disabled={offering || !app.canClaimDevice}>
          <span class="symbol"><Icon name="add" size={23}/></span>
          <span><strong>Start a fleet</strong><small>Link my phone or set up a new group of devices.</small></span>
          <Icon name="next" size={17}/>
        </button>
        {#if offering}<p>This computer is claimable. Open <strong>Join my fleet</strong> to stop.</p>{/if}
        <button class="skip" onclick={() => exit()}>Skip for now</button>
      {:else if page === "join"}
        {#if app.ownedFleet?.approved_number}
          <h2 id="fleet-heading">Joining the fleet…</h2>
          <p>Keep both devices online.</p>
          <button class="btn wide" disabled={busy} onclick={stopOffer}>Cancel</button>
        {:else if offering}
          <div class="symbol success"><Icon name="claim" size={26}/></div>
          <h2 id="fleet-heading">Ready to claim</h2>
          <p>Finish on the computer that’s adding you.</p>
          <div class="note" role="status">
            <Icon name="remote" size={22}/>
            <span>Choose <strong>{app.localNode?.label || name}</strong> and click <strong>Claim</strong>.</span>
          </div>
          <p>Already past setup? Open <strong>Home → Add device → Other device</strong>.</p>
          {#if app.publicOffer}<p>This offer ends after one claim or five minutes.</p>{/if}
          <button class="btn wide" disabled={busy} onclick={stopOffer}>Stop offering</button>
        {:else}
          <h2 id="fleet-heading">Join my fleet</h2>
          <JoinByNumber/>
          <details><summary>Other ways to join</summary>
          <form onsubmit={e => { e.preventDefault(); void act("join"); }}>
            {@render deviceName()}
            <div class="note"><Icon name="claim" size={22}/><span>Other devices on this network can claim and control this computer. Only continue if you trust them.</span></div>
            <button class="btn primary wide" disabled={!canSave}>{busy ? "Getting ready…" : "Make claimable"}</button>
          </form>
          <button class="btn wide" disabled={busy || !app.canClaimDevice} onclick={() => show("solo")}>
            <Icon name="add" size={16}/> Start a new fleet instead
          </button>
          <button class="skip" disabled={!canSave} onclick={() => act("public")}>On different networks?</button>
          </details>
        {/if}
      {:else if page === "computer"}
        {#if offering}
          <p role="status">This computer is waiting to be claimed. Stop offering it before adding another device.</p>
          <button class="btn wide" disabled={busy} onclick={stopOffer}>Stop offering</button>
        {:else if app.nearbyClaimBlockReason && !app.browserFleetStatus.progress}
          <p role="status">{app.nearbyClaimBlockReason}</p>
        {:else}
          <ClaimDiscovery {review} {canReview} onclaimed={close}>
            {#snippet beforeList()}
              {#if !app.inFleet && nearby.length}
                {#if app.browserWorkspace}<p>This browser will own the fleet. Clearing site data removes that identity.</p>{/if}
                {#if nameRequired && nearby.length}{@render deviceName()}{/if}
              {/if}
            {/snippet}
            {#snippet afterList()}
              {#if !app.inFleet}
                <button class="solo" aria-label="Start with just this computer" disabled={busy || !connected} onclick={() => show("solo")}><Icon name="remote" size={16}/> Start a fleet</button>
              {/if}
            {/snippet}
          </ClaimDiscovery>
        {/if}
      {:else}
        <h2 id="fleet-heading">Start with this computer</h2>
        <p>Give your fleet your name. Add more devices anytime.</p>
        {#if app.browserWorkspace}<p>This browser will own the fleet. Clearing site data removes its owner identity.</p>{/if}
        <form onsubmit={e => { e.preventDefault(); void act("solo"); }}>
          {@render deviceName()}
          <label>Your name
            <input required maxlength="120" placeholder="Fleet owner" autocomplete="name" disabled={busy} bind:value={owner} />
          </label>
          <button class="btn primary wide" disabled={!canSave || !owner.trim()}>{busy ? "Starting…" : "Start my fleet"}</button>
        </form>
      {/if}
      {#if error}<p role="alert">{error}</p>{:else if !connected && !guide}<p role="status">Waiting for AllMyStuff to connect…</p>{/if}
    </section>
  </dialog>
{/if}

<style>
  .solo {display:flex;align-items:center;gap:.45em;padding:.6em .15em;cursor:pointer;color:var(--ink-soft);border:none;background:none;font:inherit;font-size:.87em}
  dialog { width:min(30rem,94vw); max-height:92vh; margin:auto; padding:0; color:var(--ink); background:var(--surface);
    border-radius:1.25rem; border:1px solid var(--line); box-shadow:0 24px 90px #0007; }
  dialog.computer { width:min(36rem,94vw); }
  .computer header { position:sticky; top:0; gap:.8em; background:var(--surface); z-index:1; }
  .computer header h2 { font-size:1.25em; }
  .computer section { padding-top:1em; }
  dialog::backdrop { background:#05040dcc; }
  header,.choice,.symbol,.note,.back { display:flex; align-items:center; }
  header { padding:.85em 1.5em; justify-content:space-between; border-bottom:1px solid var(--line); }
  section { padding:1.5em; }
  h2 { font-size:1.5em; line-height:1.2; margin:0; }
  p,small,.note { color:var(--ink-soft); line-height:1.5; }
  p { margin:.55em 0 0; }
  strong { color:var(--ink); }
  button { font:inherit; cursor:pointer; }
  button:disabled { opacity:.55; cursor:default; }
  .cross,.back,.skip { background:none; border:none; color:var(--ink-soft); padding:.25em; }
  .cross:focus-visible,.back:focus-visible { outline:2px solid var(--accent-ink); border-radius:.35em; }
  .cross { font-size:1.5em; line-height:1; padding:.05em .2em; }
  .skip { display:block; margin:1em auto 0; font-size:.94em; }
  .skip:hover,.back:hover,.cross:hover { color:var(--ink); }
  .back { gap:.35em; font-size:.94em; flex:none; min-height:2.6rem; }
  .choice { gap:.9em; border:1px solid var(--line); border-radius:1em; color:var(--ink-soft); text-align:left;
    width:100%; padding:1em; background:var(--surface-2); margin-top:1em; }
  .choice:not(:disabled):hover,.choice:focus-visible { border-color:var(--accent); background:var(--accent-soft); }
  .choice span:nth-child(2) { flex:1; min-width:0; overflow-wrap:anywhere; }
  small { display:block; font-size:.9em; margin-top:.2em; }
  .symbol { flex:none; width:2.65em; height:2.65em; justify-content:center; color:var(--accent-ink); background:var(--accent-soft); border-radius:.85em; }
  .start .symbol,.success { color:var(--ok); background:color-mix(in srgb,var(--ok) 12%,transparent); }
  .success { margin-bottom:1em; }
  .note :global(svg) { color:var(--accent-ink); flex:none; }
  .note { background:var(--surface-2); padding:1em; gap:.85em; border-radius:.85em; font-size:.94em; margin-top:1.2em; overflow-wrap:anywhere; }
  label { display:block; font-weight:600; margin-top:1.15em; }
  input { display:block; box-sizing:border-box; margin-top:.4em; padding:.7em; width:100%; font:inherit;
    color:var(--ink); background:var(--bg); border-radius:.65em; border:1px solid var(--line); }
  input:focus { outline:2px solid var(--accent); }
  .wide { justify-content:center; margin-top:1.35em; width:100%; min-height:2.8em; }
  @media(max-width:520px) {
    .computer { max-width:calc(100vw - 1rem); width:calc(100vw - 1rem); }
    .computer header,.computer section { padding:.85em; }
    .computer header h2 { font-size:1.1em; }
    .computer .choice { gap:.5em; padding:.75em; }
  }
  [role=alert] { color:var(--danger); }
</style>
