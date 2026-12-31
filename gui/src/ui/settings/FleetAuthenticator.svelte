<script lang="ts">
  import { onDestroy } from "svelte";
  import { desk, me, isOwner, label } from "../../owner-desk.svelte";
  import { needsWarning, type Rules, type Mode } from "../../owner-security";
  import { app } from "../../store.svelte";
  import { deviceLock } from "../../device-lock.svelte";
  import { fleetMfaDisable } from "../../tauri";
  import Icon from "../tasks/Icon.svelte";

  const p = $derived(desk.rules);
  const self = $derived(me());
  const own = $derived(p?.keys[self]);
  const direct = $derived(isOwner());
  const holders = $derived(Object.keys(p?.keys ?? {}).filter((id) => isOwner(id)));
  const count = $derived(holders.filter((id) => p?.keys[id].code).length);
  const choices = [
    ["add", "Add members"],
    ["remove", "Remove members"],
    ["managers", "Change managers"],
  ] as const;
  let draft = $state<Rules>();
  let warning = $state("");
  let step = $state<"setup" | "change" | "reveal" | "save" | "">("");
  let pin = $state(""),
    next = $state(""),
    repeat = $state(""),
    legacy = $state("");
  let error = $state(""),
    status = $state(""),
    busy = $state(false),
    removeLegacy = $state(false);
  function reset() {
    step = "";
    pin = next = repeat = legacy = warning = error = "";
    draft = undefined;
    removeLegacy = false;
  }
  $effect(() => {
    void p?.revision;
    void direct;
    void self;
    void deviceLock.locked;
    reset();
    desk.hide();
  });
  onDestroy(() => desk.hide());
  function edit(rules: Rules, device?: string) {
    reset();
    status = "";
    if (device && p && needsWarning(p, device) && rules.keys[device]?.code) warning = device;
    draft = rules;
    step = "save";
  }
  function change(which: "add" | "remove" | "managers", value: Mode) {
    if (p) edit({ ...p, [which]: value });
  }
  async function submit() {
    if (busy || !step) return;
    error = status = "";
    busy = true;
    try {
      if (step === "setup" || step === "change") status = await desk.setup(next, repeat, pin);
      else if (step === "reveal") await desk.show(pin);
      else if (step === "save" && draft && p) {
        if (draft.revision !== p.revision) throw Error("Review the updated rules.");
        await desk.change(p, draft, pin, !!warning);
        status = "Fleet protection updated.";
      }
      reset();
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
      pin = "";
    } finally {
      busy = false;
    }
  }
  async function disableLegacy() {
    if (!legacy.trim() || busy) return;
    error = "";
    busy = true;
    try {
      await fleetMfaDisable(legacy.trim());
      app.fleetMfaEnrolled = false;
      await app.loadFleetMfa();
      reset();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
</script>

<section class="mfa-block">
  <div class="heading">
    <Icon name="shield" size={21} />
    <h3>Fleet Authenticator</h3>
    {#if p}<span class="count">{count} active</span>{/if}
  </div>
  {#if p === null}<p role="alert">Update AMS to read this fleet’s security policy.</p>
  {:else if !direct}
    <p>{p ? "Owners review protected changes in Security." : "Only owners can set up an authenticator."}</p>
  {:else}
    {#if !own}
      <p>
        {p
          ? "An enrolled owner must approve this device."
          : "Use a separate Owner PIN to protect fleet changes. This device will be your first authenticator."}
      </p>
      {#if step !== "setup"}<button
          class="btn primary"
          onclick={() => {
            reset();
            step = "setup";
          }}>Set Owner PIN</button
        >{/if}
    {:else if p}
      {#if own.code}
        <div class="pass">
          {#if desk.view.digits}
            <strong aria-label="Rotating code"
              >{desk.view.digits.slice(0, 3)} {desk.view.digits.slice(3)}</strong
            >
            <span class="timer" style:--time={(desk.view.left / 30) * 100 + "%"}
              ><span>{desk.view.left}s</span></span
            >
            <button class="btn small" onclick={() => desk.hide()}>Hide</button>
          {:else}
            <strong aria-label="Code locked">••• •••</strong>
            <button
              class="btn small primary"
              onclick={() => {
                reset();
                step = "reveal";
              }}>Show code</button
            >
          {/if}
        </div>
      {/if}
      <div class="line">
        <span>Owner PIN<small>Only on this owner device</small></span>
        <button
          class="btn small"
          onclick={() => {
            reset();
            step = "change";
          }}>Change PIN</button
        >
      </div>
      <details open={!!draft}>
        <summary>Roster approvals</summary>
        <div class="line"><span>Ownership &amp; Owner PINs</span><b>Owner PIN required</b></div>
        {#each choices as [field, name]}
          <div class="line">
            <label for={"policy-" + field}>{name}</label>
            <select
              id={"policy-" + field}
              value={(draft ?? p)[field]}
              onchange={(e) => change(field, e.currentTarget.value as Mode)}
            >
              <option value="allow">No extra check</option>
              <option value="approval">Owner approval</option>
              <option value="code" disabled={!count}>6-digit code</option>
            </select>
          </div>
        {/each}
        <p>
          Fleet roles still apply. Codes require an online authenticator. Update all fleet devices for
          consistent checks.
        </p>
      </details>
      <details>
        <summary>Owner devices · {holders.length}</summary>
        {#each Object.entries(p.keys) as [device, k] (device)}
          <div class="line">
            <span
              >{label(device)}{device === self ? " · This device" : ""}<small
                >{k.code ? "Authenticator" : "Owner key"}</small
              ></span
            >
            <div class="buttons">
              {#if isOwner(device)}
                <button
                  class="btn small"
                  disabled={!!step}
                  onclick={() => {
                    if (p) edit({ ...p, keys: { ...p.keys, [device]: { ...k, code: !k.code } } }, device);
                  }}>{k.code ? "Turn off" : "Make authenticator"}</button
                >
              {/if}
              {#if device !== self}<button
                  class="btn small"
                  disabled={!!step}
                  onclick={() => {
                    if (p) {
                      const keys = { ...p.keys };
                      delete keys[device];
                      edit({ ...p, keys });
                    }
                  }}>Revoke key</button
                >{/if}
            </div>
          </div>
        {/each}
        <p>To add another owner device, open Security on it and set its Owner PIN.</p>
      </details>
    {/if}
    {#if step}
      <form
        onsubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {#if warning}
          <aside role="alert">
            <b>Add authenticator #{count + 1}?</b>
            {label(warning)} can issue codes for your fleet. Only add a device you control.
          </aside>
        {/if}
        {#if step === "save" && p && draft}
          {#each choices as [field, name]}
            {#if p[field] !== draft[field]}<b
                >{name} · {{ approval: "Owner approval", code: "6-digit code", allow: "No extra check" }[
                  draft[field]
                ]}</b
              >{/if}
          {/each}
          {#each Object.keys(p.keys) as device}
            {#if !draft.keys[device]}<b>Revoke the owner key on {label(device)}?</b>
            {:else if draft.keys[device].code !== p.keys[device].code && !warning}
              <b>{draft.keys[device].code ? "Enable" : "Disable"} codes on {label(device)}?</b>
            {/if}
          {/each}
        {/if}
        {#if step !== "setup"}<label
            >Owner PIN<input
              type="password"
              autocomplete="off"
              inputmode="numeric"
              maxlength="16"
              bind:value={pin}
              required
            /></label
          >{/if}
        {#if step === "change" || step === "setup"}
          <label
            >New Owner PIN<input
              type="password"
              autocomplete="new-password"
              placeholder="6–16 digits"
              inputmode="numeric"
              maxlength="16"
              bind:value={next}
              required
            /></label
          >
          <label
            >Confirm Owner PIN<input
              type="password"
              autocomplete="new-password"
              inputmode="numeric"
              maxlength="16"
              bind:value={repeat}
              required
            /></label
          >
          <p>
            Keep this PIN safe. Your Fleet PIN recovery file cannot restore an owner key. Set up a second
            owner before losing access to this one.
          </p>
        {/if}
        <div class="buttons">
          <button type="submit" class="btn primary" disabled={busy}
            >{busy
              ? "Checking…"
              : step === "reveal"
                ? "Unlock code"
                : step === "setup"
                  ? "Set Owner PIN"
                  : warning
                    ? "Add authenticator"
                    : "Confirm"}</button
          >
          <button class="btn" disabled={busy} type="button" onclick={reset}>Cancel</button>
        </div>
      </form>
    {/if}
  {/if}
  {#if app.fleetMfaEnrolled}
    <aside>
      <b>Existing external authenticator</b>
      <p>Its code is still required on this device until you remove it.</p>
      <button class="btn small" onclick={() => (removeLegacy = !removeLegacy)}
        >{removeLegacy ? "Cancel" : "Remove authenticator"}</button
      >
      {#if removeLegacy}
        <input
          aria-label="Current authenticator or recovery code"
          type="password"
          autocomplete="one-time-code"
          bind:value={legacy}
        />
        <button class="btn small" disabled={!legacy.trim() || busy} onclick={disableLegacy}>Disable</button>
      {/if}
    </aside>
  {/if}
  {#if status}<p role="status">{status}</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  .mfa-block {
    display: grid;
    gap: 0.65rem;
    min-width: 0;
  }
  .heading,
  .line,
  .pass,
  .buttons {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
  }
  .heading :global(svg) {
    color: var(--accent-ink);
  }
  .line,
  .pass {
    justify-content: space-between;
    padding: 0.65rem 0;
  }
  .pass {
    background: linear-gradient(125deg, #34213e, #171729);
    border-radius: 1rem;
    padding: 0.9rem;
  }
  .pass strong {
    font-size: clamp(1.45rem, 8cqi, 2.25rem);
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.07em;
  }
  .timer {
    display: grid;
    place-items: center;
    background: conic-gradient(var(--ok) var(--time), var(--line-strong) 0);
    width: 2.7rem;
    height: 2.7rem;
    border-radius: 50%;
  }
  .timer span {
    display: grid;
    place-items: center;
    background: #211b33;
    width: 2.38rem;
    height: 2.38rem;
    border-radius: 50%;
    font-size: 0.78rem;
  }
  h3,
  p {
    margin: 0;
  }
  h3 {
    font-size: 1rem;
  }
  p,
  small {
    display: block;
    color: var(--ink-soft);
    font-size: 0.84rem;
    line-height: 1.45;
  }
  small {
    margin-top: 0.2rem;
  }
  .count {
    margin-left: auto;
    color: var(--ok);
    font-size: 0.8rem;
  }
  details {
    border-top: 1px solid var(--line);
    padding-top: 0.7rem;
  }
  summary {
    cursor: pointer;
    font-weight: 650;
  }
  form,
  aside {
    display: grid;
    gap: 0.7rem;
    background: var(--surface-2);
    padding: 0.85rem;
    border-radius: 0.8rem;
  }
  aside,
  [role="alert"] {
    color: var(--warn);
  }
  [role="status"] {
    color: var(--ok);
  }
  .line span {
    overflow-wrap: anywhere;
  }
  .line b {
    font-size: 0.82rem;
    color: var(--ink-soft);
  }
  input,
  select {
    font: inherit;
    color: var(--ink);
    padding: 0.58rem;
    border-radius: 0.65rem;
    border: 1px solid var(--line-strong);
    background: var(--surface);
    max-width: 100%;
  }
  input {
    margin-top: 0.3rem;
    display: block;
    width: 100%;
  }
  .btn {
    justify-self: start;
  }
</style>
