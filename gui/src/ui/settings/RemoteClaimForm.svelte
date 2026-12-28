<script lang="ts">
  import { app } from "../../store.svelte";

  import type { Snippet } from "svelte";
  import Icon from "../tasks/Icon.svelte";
  import ContactSetup from "../ContactSetup.svelte";
  import NumberClaim from "../NumberClaim.svelte";
  import ClaimFleet from "../ClaimFleet.svelte";
  import { fleetManagement } from "../../tauri";
  import { endpoint, fleetLabel, managedRequest, routeKey, type Choice, type Destination } from "../../claim-destinations";

  let { fixed, yours = "", onclaimed, setup, mesh, solo, digits = $bindable("") }: {
    digits?: string; yours?: string;
    fixed?: Destination; onclaimed?: () => void; setup?: Snippet; mesh?: Snippet; solo?: Snippet;
  } = $props();
  type Panel = "number" | "more" | "file" | "id" | "setup" | "mesh";
  let panel = $state<Panel>("number");
  const waiting = $derived(app.direct.deviceRequests?.some(r => !r.inbound && r.preview.intent === "claim"));
  const captions = {more:"More options", file:"Device without a screen", id:"Remote claim ID", setup:"Set up the other device", mesh:"Find on a mesh"};
  $effect(() => { if (waiting) { resetReview(); panel = "number"; } });
  const progress = $derived(app.browserFleetStatus.progress);
  let choice = $state<Choice | null>(null);
  let multiple = $state(false);
  let claimCode = $state("");
  let claiming = $state(false);
  let claimErr = $state<string | null>(null);
  let review = $state("");
  // Bind review to the entered ID and the current fleet. A managed route is
  // chosen within review, before the private ID is shared with any signer.
  const attempt = $derived(JSON.stringify([claimCode.trim(), app.localId, app.fleetNetworkId,
    fixed && routeKey(fixed), fixed ? endpoint(fixed).name : app.fleetName]));
  const confirming = $derived(review === attempt);
  const destination = $derived(fixed ?? (confirming ? choice : null));
  const target = $derived(destination && endpoint(destination));
  const name = $derived(target ? fleetLabel(target.name) : app.fleetName ? fleetLabel(app.fleetName) : "my fleet");
  const blocked = $derived(claiming || !!progress || !app.backendConnected || !app.canClaimDevice || (confirming && !!choice && !choice.ready));

  function resetReview() {
    review = "";
    choice = null;
    multiple = false;
    claimErr = null;
  }

  async function claimByCode() {
    const code = claimCode.trim();
    if (!code || blocked) return;
    const selected = destination;
    const approved = confirming;
    if (!approved) {
      resetReview();
      review = attempt;
      return;
    }
    claiming = true;
    claimErr = null;
    try {
      if (selected) {
        await fleetManagement(managedRequest(selected, { op: "claim_by_id", code }));
        app.toast("ok", "Device claimed in " + name + ".");
      } else {
        await app.claimRemoteByCode(code, approved);
      }
      resetReview();
      claimCode = "";
      onclaimed?.();
    } catch (e) {
      claimErr = e instanceof Error ? e.message : String(e);
    } finally {
      claiming = false;
    }
  }
</script>

<div class="claim-direction" class:browser={!!app.browserWorkspace}>
  {#if fixed}
    <strong>Claim into {name} by private ID</strong>
  {:else if panel === "number"}
    <NumberClaim {yours} fleet={name} disabled={blocked} bind:digits/>
    {#if !waiting}
      <div class="extras">
        <button class="more" type="button" onclick={() => panel = "more"}><Icon name="grid" size={17}/> More options</button>
        {@render solo?.()}
      </div>
    {/if}
  {:else}
    <div class="subhead">
      <button type="button" class="btn small" disabled={claiming || !!progress} aria-label={panel === "more" ? "Back to Connect Number" : "Back to options"} onclick={() => { resetReview(); panel = panel === "more" ? "number" : "more"; }}>
        <Icon name="back" size={17}/>
      </button>
      <strong>{captions[panel]}</strong>
    </div>
    {#if panel === "more"}
      <div class="methods">
        {#if setup}<button type="button" onclick={() => panel = "setup"}><Icon name="monitorPhone" size={24}/> Set up the other device</button>{/if}
        <button type="button" onclick={() => panel = "file"}><Icon name="server" size={24}/> Device without a screen?</button>
        {#if mesh}<button type="button" onclick={() => panel = "mesh"}><Icon name="mesh" size={24}/> Find on a mesh</button>{/if}
        <button type="button" onclick={() => panel = "id"}><Icon name="keypad" size={24}/> Use a remote claim ID</button>
      </div>
    {:else if panel === "file"}
      <ContactSetup disabled={blocked}/>
    {:else if panel === "setup"}
      {@render setup?.()}
    {:else if panel === "mesh"}
      {@render mesh?.()}
    {/if}
  {/if}
  {#if fixed || panel === "id"}
    <form onsubmit={(e) => { e.preventDefault(); void claimByCode(); }}>
  <div class="claim-code-row">
    <input class="mfa-input code-input" aria-label="Remote claim ID"
      placeholder="Remote claim ID (xxxx-xxxx-…)" autocomplete="off" spellcheck="false"
      bind:value={claimCode} disabled={claiming || !!progress} oninput={resetReview} />
    {#if progress}
      <button type="button" class="btn small" onclick={() => app.browserFleet?.cancelOutgoing()}>Cancel</button>
    {:else if confirming}
      <button type="button" class="btn small" disabled={claiming} onclick={resetReview}>Cancel</button>
    {:else}
      <button class="btn small primary" type="submit" disabled={blocked || !claimCode.trim()}>
        {fixed ? "Claim into " + name : "Review"}
      </button>
    {/if}
  </div>
  {#if confirming}
    {#if !fixed}
      <ClaimFleet bind:choice bind:multiple disabled={claiming || !!progress} onselect={() => claimErr = null}/>
    {/if}
    <p class="hint">
      {#if target}
        Add this device to <strong>{name} · {target.fleet.slice(0,8)}</strong>?
        The new device will have fleet access. Only continue if you trust the
        devices handling this private ID.
        <span class="route">{[destination!.gateway, ...destination!.route.map(link => link.contact.peer)].map(id => id.slice(0,8)).join(" → ")}</span>
      {:else}
        Check that this ID belongs to your device. This one attempt uses the public mesh to add it to {name}.
      {/if}
    </p>
    {#if !progress}
      <button class="btn small primary" type="submit" disabled={blocked}>
        {claiming ? "Claiming…" : target || multiple ? "Claim into " + name : "Allow once and claim"}
      </button>
    {/if}
  {/if}
  {#if claiming && target}
    <p class="hint" role="status">Waiting for {name} to find the device and confirm the claim…</p>
  {/if}
  {#if claimErr}<div class="mfa-status err" role="alert">{claimErr}</div>{/if}
  {#if progress}
    <p class="hint" role="status">{progress}</p>
  {:else if !confirming}
    <p class="hint">Use the private ID from the other device.</p>
  {/if}
    </form>
  {/if}
</div>

<style>
  .methods {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,11em),1fr));gap:.55em}
  .methods button {display:flex;align-items:center;gap:.8em;padding:.9em;text-align:left;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:.85rem;font:inherit;font-weight:600;font-size:.91em;cursor:pointer}
  .methods :global(svg) {color:var(--accent-ink);flex:none}
  .methods button:nth-child(2) :global(svg) {color:var(--ok)}
  .methods button:nth-child(1) :global(svg) {color:#83bbff}
  .methods button:nth-child(4) :global(svg) {color:#ffbb68}
  .methods button:hover {border-color:var(--accent)}
  .extras,.subhead,.more {display:flex;align-items:center;gap:.6em;flex-wrap:wrap}
  .subhead {margin-bottom:.85em}
  .extras {justify-content:space-between;border-top:1px solid var(--line);margin-top:.85em;padding-top:.45em}
  .more {color:var(--accent-ink);border:0;background:none;font:inherit;font-weight:600;font-size:.87em;cursor:pointer;padding:.65em .15em}
  .claim-code-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.5rem;
  }
  .claim-direction {
    margin-top: .5rem;
    min-width: 0;
  }
  .mfa-input {
    flex: 1 1 11rem;
    min-width: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    padding: 0.4rem 0.6rem;
    font-size: 0.84rem;
    font-family: var(--mono);
    background: var(--surface);
    color: var(--ink);
  }
  .hint {
    font-size: 0.78rem;
    color: var(--ink-faint);
    line-height: 1.45;
    margin: 0.4rem 0 0;
  }
  .mfa-status {
    font-size: 0.8rem;
    border-radius: var(--r-sm);
    padding: 0.45rem 0.6rem;
    margin: 0.5rem 0;
  }
  .mfa-status.err {
    color: var(--danger);
    background: var(--danger-soft);
  }
  .claim-direction:not(.browser) .btn.primary {
    background: var(--accent-soft);
    border-color: var(--line-strong);
    color: var(--accent-ink);
    font-weight: 650;
  }
  .browser .hint, .claim-direction .hint { color: var(--ink-soft); }
  .route { display:block; font-family:var(--mono); margin:.3rem 0; overflow-wrap:anywhere }
  .claim-direction .btn { white-space:normal; overflow-wrap:anywhere; max-width:100% }
</style>
