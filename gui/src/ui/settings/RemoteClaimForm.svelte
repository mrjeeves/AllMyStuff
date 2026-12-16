<script lang="ts">
  import { app } from "../../store.svelte";

  const progress = $derived(app.browserFleetStatus.progress);
  let claimCode = $state("");
  let claiming = $state(false);
  let confirmCode = $state("");
  let claimErr = $state<string | null>(null);

  async function claimByCode() {
    const code = claimCode.trim();
    if (!code || claiming || !app.canClaimDevice) return;
    if (app.browserWorkspace && confirmCode !== code) {
      confirmCode = code;
      return;
    }
    confirmCode = "";
    claiming = true;
    claimErr = null;
    try {
      await app.claimRemoteByCode(code, !!app.browserWorkspace);
      claimCode = "";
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
  <div class="claim-code-row">
    <input class="mfa-input code-input" aria-label="Remote claim ID"
      placeholder="Remote claim ID (xxxx-xxxx-…)" autocomplete="off" spellcheck="false"
      bind:value={claimCode} disabled={claiming || !!progress} oninput={() => { claimErr = null; confirmCode = ""; }} />
    {#if progress}
      <button type="button" class="btn small" onclick={() => app.browserFleet?.cancelOutgoing()}>Cancel</button>
    {:else if confirmCode}
      <button type="button" class="btn small" onclick={() => confirmCode = ""}>Cancel</button>
    {:else}
      <button class="btn small primary" type="submit" disabled={claiming || !claimCode.trim()}>
        {claiming ? "Claiming…" : "Claim device"}
      </button>
    {/if}
  </div>
  {#if confirmCode}
    <p class="hint">Check that this ID belongs to your device. This one attempt uses the public mesh to add it to your fleet.</p>
    <button type="submit" class="btn small primary">Allow once and claim</button>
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
    flex: 1;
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
  .browser .hint { color: var(--ink-soft); }
  .browser .claim-code-row { flex-wrap: wrap; }
  .browser .mfa-input { flex-basis: 11rem; }
</style>
