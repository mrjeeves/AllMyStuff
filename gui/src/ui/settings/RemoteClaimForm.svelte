<script lang="ts">
  import { app } from "../../store.svelte";

  import ClaimFleet from "../ClaimFleet.svelte";
  import { fleetManagement } from "../../tauri";
  import { endpoint, fleetLabel, managedRequest, routeKey, type Choice, type Destination } from "../../claim-destinations";

  let { fixed, onclaimed }: { fixed?: Destination; onclaimed?: () => void } = $props();
  const progress = $derived(app.browserFleetStatus.progress);
  let choice = $state<Choice | null>(null);
  let multiple = $state(false);
  const destination = $derived(fixed ?? choice);
  const target = $derived(destination && endpoint(destination));
  const name = $derived(target ? fleetLabel(target.name) : app.fleetName ? fleetLabel(app.fleetName) : "my fleet");
  let claimCode = $state("");
  let claiming = $state(false);
  let claimErr = $state<string | null>(null);
  let review = $state("");
  const attempt = $derived(JSON.stringify([claimCode.trim(), destination && routeKey(destination), name]));
  const confirming = $derived(review === attempt);
  const blocked = $derived(claiming || !!progress || !app.backendConnected || !app.canClaimDevice || (!!choice && !choice.ready));

  async function claimByCode() {
    const code = claimCode.trim();
    if (!code || blocked) return;
    const selected = destination;
    const approved = confirming;
    if ((selected || app.browserWorkspace || !app.publicClaims) && !approved) {
      review = attempt;
      return;
    }
    review = "";
    claiming = true;
    claimErr = null;
    try {
      if (selected) {
        await fleetManagement(managedRequest(selected, { op: "claim_by_id", code }));
        app.toast("ok", "Device claimed in " + name + ".");
      } else {
        await app.claimRemoteByCode(code, approved);
      }
      claimCode = "";
      onclaimed?.();
    } catch (e) {
      claimErr = e instanceof Error ? e.message : String(e);
    } finally {
      claiming = false;
    }
  }
</script>

<form class="claim-direction" class:browser={!!app.browserWorkspace}
  onsubmit={(e) => { e.preventDefault(); void claimByCode(); }}>
  <div class="claim-direction-title">Claim a remote device</div>
  {#if !fixed}
    <ClaimFleet bind:choice bind:multiple disabled={claiming} onselect={() => { review = ""; claimErr = null; }}/>
  {/if}
  <div class="claim-code-row">
    <input class="mfa-input code-input" aria-label="Remote claim ID"
      placeholder="Remote claim ID (xxxx-xxxx-…)" autocomplete="off" spellcheck="false"
      bind:value={claimCode} disabled={claiming || !!progress} oninput={() => { claimErr = null; review = ""; }} />
    {#if progress}
      <button type="button" class="btn small" onclick={() => app.browserFleet?.cancelOutgoing()}>Cancel</button>
    {:else if confirming}
      <button type="button" class="btn small" onclick={() => review = ""}>Cancel</button>
    {:else}
      <button class="btn small primary" type="submit" disabled={blocked || !claimCode.trim()}>
        {claiming ? "Claiming…" : target || multiple ? "Claim into " + name : "Claim device"}
      </button>
    {/if}
  </div>
  {#if confirming}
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
    <button class="btn small primary" type="submit" disabled={blocked}>
      {target || multiple ? "Claim into " + name : "Allow once and claim"}
    </button>
  {/if}
  {#if claiming && target}
    <p class="hint" role="status">Waiting for {name} to find the device and confirm the claim…</p>
  {/if}
  {#if claimErr}<div class="mfa-status err" role="alert">{claimErr}</div>{/if}
  {#if progress}
    <p class="hint" role="status">{progress}</p>
  {:else if app.browserWorkspace}
    <p class="hint">Enter the ID shown on the other device. This attempt uses the public mesh only for that ID.</p>
  {:else}
    <p class="hint">Enter the remote claim ID shown on the other device.</p>
  {/if}
</form>

<style>
  .claim-code-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-top: 0.5rem;
  }
  .claim-direction {
    margin-top: 0.65rem;
    padding: 0.65rem 0.7rem;
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    background: var(--surface-2);
  }
  .claim-direction-title {
    color: var(--ink);
    font-size: 0.82rem;
    font-weight: 700;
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
  .browser {
    margin-top: 0.2rem;
    padding: 0.5rem 0 0;
    background: transparent;
    border: 0;
    border-top: 1px solid var(--line);
    border-radius: 0;
  }
  .browser .hint, .claim-direction .hint { color: var(--ink-soft); }
  .route { display:block; font-family:var(--mono); margin:.3rem 0; overflow-wrap:anywhere }
  .claim-direction .btn { white-space:normal; overflow-wrap:anywhere; max-width:100% }
</style>
