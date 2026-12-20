<script lang="ts">
  import { app } from "../../store.svelte";
  import { displayName } from "../../types";
  import ComputerSteps from "./ComputerSteps.svelte";
  import AddPhone from "./AddPhone.svelte";
  import Icon from "./Icon.svelte";

  import { untrack } from "svelte";
  import RemoteClaimForm from "../settings/RemoteClaimForm.svelte";

  let { close, initial = "welcome" }: { close: () => void; initial?: "welcome" | "phone" | "computer" } = $props();
  type Page = "welcome" | "join" | "phone" | "computer" | "solo";
  const offering = $derived(!app.inFleet && !!(app.localNode?.claimable || app.publicOffer));
  const connected = $derived(app.backendConnected && (app.browserWorkspace ? app.canClaimDevice : !!app.localNode && !!app.ownedFleet));
  let page = $state<Page>(untrack(() => initial));
  // An existing fleet is only a completion signal during first-time setup.
  const adding = untrack(() => initial === "computer" && app.inFleet);
  const guide = $derived(page === "computer" && (adding || !app.inFleet));
  const nearby = $derived(app.claimables.filter(device => device.kind !== "this" && !app.isMe(device.id)));
  const nameRequired = $derived(!app.inFleet && !app.browserWorkspace);
  let name = $derived(app.identity?.label || app.localNode?.label || "");
  let owner = $state("");
  let error = $state("");
  let busy = $state(false);
  let startedHere = $state(false);
  let remote = $state(false);
  const canSave = $derived(!busy && connected && !!name.trim() && !app.inFleet);
  const canReview = $derived(!busy && app.canClaimDevice && (!nameRequired || (canSave && !offering)));
  const ready = $derived(app.inFleet && !!(app.browserWorkspace ? app.fleetNetworkId : app.ownedFleet?.key));

  function modal(dialog: HTMLDialogElement) {
    dialog.showModal();
    return { destroy: () => dialog.close() };
  }

  function show(next: Page) {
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
  <dialog class:computer={guide} use:modal aria-labelledby="fleet-heading" oncancel={e => { e.preventDefault(); void exit(); }}>
    <header>
      {#if page !== "welcome" && !app.inFleet}
        <button class="back" disabled={busy} onclick={() => (page === "join" || (page === "computer" && initial === "computer")) ? exit(true) : show(page === "solo" ? "computer" : "phone")}>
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
        <p role="status">{ready ? (page === "solo" ? "You can add a phone or another computer from Overview." : "Find your computers in Devices.") : "Your computer was claimed. Keep both computers online while they finish linking."}</p>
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
        {#if offering}
          <div class="symbol success"><Icon name="claim" size={26}/></div>
          <h2 id="fleet-heading">Ready to claim</h2>
          <p>Finish on the computer that’s adding you.</p>
          <div class="note" role="status">
            <Icon name="remote" size={22}/>
            <span>Choose <strong>{app.localNode?.label || name}</strong> and click <strong>Claim</strong>.</span>
          </div>
          <p>Already past setup? Open <strong>Overview → Add device → Other device</strong>.</p>
          {#if app.publicOffer}<p>This offer ends after one claim or five minutes.</p>{/if}
          <button class="btn wide" disabled={busy} onclick={stopOffer}>Stop offering</button>
        {:else}
          <h2 id="fleet-heading">Join my fleet</h2>
          <p>Use the same network as your other computer.</p>
          <form onsubmit={e => { e.preventDefault(); void act("join"); }}>
            {@render deviceName()}
            <div class="note"><Icon name="claim" size={22}/><span>{app.publicClaims ? "Public claiming is on. Devices on joined networks" : "Other devices on this network"} can claim and control this computer. Only continue if you trust them.</span></div>
            <button class="btn primary wide" disabled={!canSave}>{busy ? "Getting ready…" : "Make claimable"}</button>
          </form>
          {#if !app.publicClaims}
            <button class="skip" disabled={!canSave} onclick={() => act("public")}>On different networks?</button>
          {/if}
        {/if}
      {:else if page === "computer"}
        <ComputerSteps browser={!!app.browserWorkspace} />
        <h3><span>4</span> Claim it here</h3>
        {#if !app.inFleet && app.browserWorkspace}
          <p>This browser will own the fleet. Clearing site data removes its owner identity.</p>
        {:else if nameRequired && nearby.length}
          {@render deviceName()}
        {/if}
        {#if offering}
          <p role="status">Stop offering this computer for claiming before adding another device.</p>
        {:else if app.addDeviceBlockReason && !app.browserFleetStatus.progress}
          <p role="status">{app.addDeviceBlockReason}</p>
        {:else}
          {#if nearby.length}
            <div class="nearby">
              {#each nearby as device (device.id)}
                <button class="choice" disabled={!canReview} onclick={() => review(device.id)}>
                  <span class="symbol"><Icon name="remote" size={20}/></span>
                  <span><strong>{displayName(device)}</strong><small>Ready to claim</small></span>
                  <b>Review <Icon name="next" size={14}/></b>
                </button>
              {/each}
            </div>
            <p>Check the name, then choose <strong>Claim</strong>.</p>
          {:else if !app.browserWorkspace}
            <div class="note" role="status"><Icon name="host" size={23}/><span>Waiting for a device on your network. When it appears, review its name and choose <strong>Claim</strong>.</span></div>
          {/if}
          {#if app.browserWorkspace}
            {#if !nearby.length}<p>Wi-Fi alone won’t show devices in a browser. Use a shared mesh or a remote claim ID.</p>{/if}
            <RemoteClaimForm onclaimed={close} />
          {/if}
          <details bind:open={remote}>
            <summary>{app.browserWorkspace ? "Where do I find the ID?" : "On a different network? Use a remote claim ID"}</summary>
            <p>On the new computer, close setup and open <strong>Settings → Fleet</strong>. Review <strong>Allow claiming over the public mesh</strong> and only enable it if you trust everyone on those meshes.</p>
            <p>Choose <strong>Make claimable</strong> on its card in Devices, then copy its remote claim ID from Fleet settings. Keep the ID private and turn public claiming off again when you’re done.</p>
            {#if remote && !app.browserWorkspace}
              <RemoteClaimForm onclaimed={close} />
            {/if}
          </details>
        {/if}
        {#if !app.inFleet}
          <button class="btn wide" disabled={busy || !connected} onclick={() => show("solo")}><span>or</span> Start with just this computer <Icon name="next" size={15}/></button>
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
  dialog { width:min(30rem,94vw); max-height:92vh; margin:auto; padding:0; color:var(--ink); background:var(--surface);
    border-radius:1.25rem; border:1px solid var(--line); box-shadow:0 24px 90px #0007; }
  dialog.computer { width:min(36rem,94vw); }
  .computer header { position:sticky; top:0; gap:.8em; background:var(--surface); z-index:1; }
  .computer header h2 { font-size:1.25em; }
  .computer section { padding-top:1em; }
  .computer .note,.computer .choice { margin-top:.75em; }
  .computer .note { padding:.8em; }
  h3 { display:flex; align-items:center; gap:.65em; margin:1.15em 0 0; padding-top:1em; border-top:1px solid var(--line); font-size:1.1em; }
  h3 span { display:grid; place-items:center; width:1.85em; height:1.85em; border-radius:50%; font-size:.85em; color:var(--accent-ink); background:var(--accent-soft); }
  details { margin-top:1em; font-size:.92em; }
  summary { color:var(--accent-ink); cursor:pointer; font-weight:600; }
  dialog::backdrop { background:#05040dcc; }
  header,.choice,.symbol,.note,.back,b { display:flex; align-items:center; }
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
  .back,b { gap:.35em; font-size:.94em; }
  .choice { gap:.9em; border:1px solid var(--line); border-radius:1em; color:var(--ink-soft); text-align:left;
    width:100%; padding:1em; background:var(--surface-2); margin-top:1em; }
  .choice:not(:disabled):hover,.choice:focus-visible { border-color:var(--accent); background:var(--accent-soft); }
  .choice span:nth-child(2) { flex:1; min-width:0; overflow-wrap:anywhere; }
  small { display:block; font-size:.9em; margin-top:.2em; }
  .symbol { flex:none; width:2.65em; height:2.65em; justify-content:center; color:var(--accent-ink); background:var(--accent-soft); border-radius:.85em; }
  .start .symbol,.success { color:var(--ok); background:color-mix(in srgb,var(--ok) 12%,transparent); }
  .success { margin-bottom:1em; }
  b,.note :global(svg) { color:var(--accent-ink); flex:none; }
  .note { background:var(--surface-2); padding:1em; gap:.85em; border-radius:.85em; font-size:.94em; margin-top:1.2em; overflow-wrap:anywhere; }
  .nearby { max-height:34vh; overflow:auto; }
  label { display:block; font-weight:600; margin-top:1.15em; }
  input { display:block; box-sizing:border-box; margin-top:.4em; padding:.7em; width:100%; font:inherit;
    color:var(--ink); background:var(--bg); border-radius:.65em; border:1px solid var(--line); }
  input:focus { outline:2px solid var(--accent); }
  .wide { justify-content:center; margin-top:1.35em; width:100%; min-height:2.8em; }
  .wide span { color:var(--ink-soft); font-weight:500; }
  @media(max-width:520px) {
    .computer { max-width:calc(100vw - 1rem); width:calc(100vw - 1rem); }
    .computer header,.computer section { padding:.85em; }
    .computer header h2 { font-size:1.1em; }
    .computer .choice { gap:.5em; padding:.75em; }
  }
  [role=alert] { color:var(--danger); }
</style>
