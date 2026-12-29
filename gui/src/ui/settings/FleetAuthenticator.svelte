<script lang="ts">
  import { app } from "../../store.svelte";
  import Icon from "../tasks/Icon.svelte";
  import {
    fleetMfaEnroll,
    fleetMfaDisable,
    type FleetMfaEnrolled,
  } from "../../tauri";

  let { externalGrant = false, checkingGrants = false, savingCodes = $bindable(false) }: {
    externalGrant?: boolean; checkingGrants?: boolean; savingCodes?: boolean;
  } = $props();
  const managed = $derived(externalGrant || app.fleetExternallyManaged === true);
  const conflict = $derived(managed && app.fleetMfaEnrolled);
  // The code protects fleet changes signed on this device.
  let mfaBusy = $state(false);
  let mfaError = $state<string | null>(null);
  let mfaEnrollResult = $state<FleetMfaEnrolled | null>(null);
  let mfaDisableCode = $state("");
  let mfaDisableOpen = $state(false);

  $effect(() => {
    savingCodes = !!mfaEnrollResult;
  });
  $effect(() => {
    if (!app.canManageFleet || !app.fleetMfaEnrolled) {
      mfaEnrollResult = null;
      mfaDisableOpen = false;
      mfaDisableCode = "";
    }
  });

  async function enrollMfa() {
    if (mfaBusy || managed || checkingGrants || !app.canManageFleet || app.fleetExternallyManaged !== false) return;
    mfaBusy = true;
    mfaError = null;
    try {
      mfaEnrollResult = await fleetMfaEnroll();
      app.fleetMfaEnrolled = true;
      await app.loadFleetMfa();
    } catch (e) {
      mfaError = e instanceof Error ? e.message : String(e);
    }
    mfaBusy = false;
  }

  async function disableMfa() {
    const code = mfaDisableCode.trim();
    if (mfaBusy || !app.canManageFleet || !code) return;
    mfaBusy = true;
    mfaError = null;
    try {
      await fleetMfaDisable(code);
      app.fleetMfaEnrolled = false;
      await app.loadFleetMfa();
      mfaEnrollResult = null;
      mfaDisableCode = "";
      mfaDisableOpen = false;
    } catch (e) {
      mfaError = e instanceof Error ? e.message : String(e);
    }
    mfaBusy = false;
  }
</script>

<svelte:window onfocus={() => { if (!mfaBusy) void app.loadFleetMfa(); }} />

<section class="mfa-block">
  <h4>Fleet Authenticator</h4>
  <div class="auth-choice" class:blocked={managed}>
    <div inert={managed}>
      <p class="hint">Require a code when this device signs fleet changes.</p>
      {#if !app.fleetMfaEnrolled}
        <button class="btn small primary" disabled={mfaBusy || checkingGrants || managed || app.fleetExternallyManaged !== false} onclick={enrollMfa}>
          {checkingGrants && !managed ? "Checking management…" : "Enroll an authenticator"}
        </button>
        {#if app.fleetExternallyManaged === null && !managed}
          <button class="btn small" onclick={() => app.loadFleetMfa()}>Check security status</button>
        {/if}
      {/if}
    </div>
    {#if managed}
      <div class="auth-overlay">
        <Icon name="shield" size={22} />
        <div><strong>Managed externally</strong>
          <p class="hint">An external manager needs to sign changes without a code. Remove external access before enrolling an authenticator.</p>
        </div>
      </div>
    {/if}
  </div>
  {#if conflict}
    <p class="hint conflict">Remove this authenticator or revoke external management to resolve the conflict.</p>
  {/if}

  {#if app.fleetMfaEnrolled}
    <div class="mfa-status on">✓ An authenticator is enrolled on this device for the fleet.</div>

    <div class="mfa-disable">
      <button
        class="btn small"
        onclick={() => (mfaDisableOpen = !mfaDisableOpen)}
      >
        {mfaDisableOpen ? "Cancel" : "Remove authenticator"}
      </button>
      {#if mfaDisableOpen}
        <div class="mfa-disable-row">
          <input
            class="mfa-input"
            type="text"
            aria-label="Current authenticator or recovery code"
            autocomplete="one-time-code"
            placeholder="Current 6-digit or recovery code"
            bind:value={mfaDisableCode}
            onkeydown={(e) => e.key === "Enter" && disableMfa()}
          />
          <button
            class="btn small danger"
            disabled={mfaBusy || !mfaDisableCode.trim()}
            onclick={disableMfa}
          >
            Disable
          </button>
        </div>
      {/if}
    </div>
  {/if}

  {#if mfaEnrollResult}
    <div class="mfa-enroll">
      <p class="mfa-enroll-lead">
        <b>Add this to your authenticator app now, and save the recovery
        codes.</b> You won’t see them again.
      </p>
      <div class="mfa-kv"><span>Secret</span><code>{mfaEnrollResult.secret}</code></div>
      <div class="mfa-kv"><span>otpauth URI</span><code class="wrap">{mfaEnrollResult.otpauth_uri}</code></div>
      <div class="mfa-kv">
        <span>Recovery codes</span>
        <ul class="mfa-recovery">
          {#each mfaEnrollResult.recovery_codes as rc (rc)}
            <li><code>{rc}</code></li>
          {/each}
        </ul>
      </div>
      <button class="btn small" onclick={() => (mfaEnrollResult = null)}>
        I've saved these
      </button>
    </div>
  {/if}

  {#if mfaError}
    <div class="mfa-status err" role="alert">⚠ {mfaError}</div>
  {/if}
</section>

<style>
  .hint { color:var(--ink-soft); line-height:1.45; margin:.4rem 0 0; font-size:.83rem; }
  h4 { margin:0 0 .48rem; font-size:.94rem; }
  .auth-choice { display:grid; }
  .auth-choice > div { grid-area:1/1; }
  .auth-choice .hint { margin:.3rem 0 .7rem; }
  .blocked { background:var(--surface-2); border:1px solid var(--line); border-radius:.8rem; overflow:hidden; }
  .blocked [inert] { opacity:.15; filter:blur(1px); padding:.6rem 1rem; }
  .auth-overlay { position:relative; display:flex; gap:.75rem; padding:1rem; align-items:center;
    background:color-mix(in srgb, var(--surface) 78%,transparent); color:var(--violet); }
  .auth-overlay :global(svg) { flex:none; }
  .auth-overlay .hint { margin:0; }
  .auth-choice + .mfa-status, .auth-choice + .hint { margin-top:.75rem; }
  .mfa-disable-row, .mfa-kv { flex-wrap:wrap; }
  .mfa-block .conflict { color:var(--warn); }
  .mfa-block > .hint:first-of-type { margin-bottom:.85rem; }
  .mfa-status {
    font-size: 0.8rem;
    border-radius: var(--r-sm);
    padding: 0.45rem 0.6rem;
    margin: 0.5rem 0;
  }
  .mfa-status.on {
    color: var(--ok);
    background: var(--ok-soft);
  }
  .mfa-status.err {
    color: var(--danger);
    background: var(--danger-soft);
  }
  .btn.danger {
    color: var(--danger);
    border-color: oklch(0.7 0.19 14 / 0.5);
    background: var(--danger-soft);
  }
  .mfa-disable {
    margin-top: 0.5rem;
  }
  .mfa-disable-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-top: 0.5rem;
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
  .mfa-enroll {
    margin-top: 0.7rem;
    padding: 0.7rem 0.8rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-sm);
    background: var(--surface-2);
  }
  .mfa-enroll-lead {
    margin: 0 0 0.5rem;
    font-size: 0.8rem;
    color: var(--ink-soft);
    line-height: 1.45;
  }
  .mfa-kv {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    margin: 0.35rem 0;
    font-size: 0.78rem;
  }
  .mfa-kv > span {
    min-width: 6.5rem;
    flex-shrink: 0;
    color: var(--ink-faint);
  }
  .mfa-kv code {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    padding: 0.15rem 0.4rem;
    font-size: 0.76rem;
    font-family: var(--mono);
  }
  .mfa-kv code.wrap {
    word-break: break-all;
  }
  .mfa-recovery {
    margin: 0;
    padding-left: 1rem;
    columns: 2;
    list-style: none;
  }
  .mfa-recovery code {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--r-sm);
    padding: 0.1rem 0.3rem;
    font-size: 0.74rem;
    font-family: var(--mono);
  }
  @container (max-width: 28rem) {
    .mfa-kv { display:flex; flex-direction:column; align-items:stretch; }
    .mfa-recovery { grid-template-columns:minmax(0,1fr); }
  }
</style>
