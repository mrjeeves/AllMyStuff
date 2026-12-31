<script lang="ts">
  import { supportsPasskeys } from "../../owner-vault";
  import { onMount, onDestroy } from "svelte";
  import { desk, me, isOwner, label, title } from "../../owner-desk.svelte";
  import { needsWarning, type Rules, type Mode } from "../../owner-security";
  import { app } from "../../store.svelte";
  import { deviceLock } from "../../device-lock.svelte";
  import { fleetMfaDisable } from "../../tauri";
  import OwnerDevicesMenu from "../OwnerDevicesMenu.svelte";
  import Icon from "../tasks/Icon.svelte";

  import SecuritySwitch from "./SecuritySwitch.svelte";

  let { panel = "security" }: { panel?: "security" | "recovery" | "manager" } = $props();
  const recoveryOnly = $derived(panel === "recovery");
  let passkeys = $state(false),
    registered = $state(false);
  let ownerFile = $state<HTMLInputElement>();
  onMount(() => {
    if (!recoveryOnly) void supportsPasskeys().then((available) => (passkeys = available));
  });
  const p = $derived(desk.rules);
  const managerSettings = $derived(panel === "manager");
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
  let step = $state<
    "setup" | "change" | "enroll" | "unlock" | "recover" | "backup" | "passkey" | "save" | ""
  >("");
  let pin = $state(""),
    next = $state(""),
    repeat = $state(""),
    legacy = $state("");
  let error = $state(""),
    status = $state(""),
    busy = $state(false),
    removeLegacy = $state(false);
  let registering = $state(false);
  let waiting = $state(false);
  function trackEnrollment() {
    waiting = desk.enrollmentPending();
  }
  $effect(() => {
    if (!p || own || p.manager_keys?.[self]) {
      waiting = false;
      return;
    }
    trackEnrollment();
    if (!waiting) return;
    const timer = setInterval(trackEnrollment, 1000);
    return () => clearInterval(timer);
  });
  const usesManager = $derived(p && [p.add, p.remove, p.managers].includes("manager"));
  let pending = $state.raw<Awaited<ReturnType<typeof desk.prepare>>>();
  let recovery = $state(""),
    downloaded = $state(false);
  function reset() {
    pending = undefined;
    registering = false;
    recovery = "";
    downloaded = false;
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
    registered = desk.hasPasskey();
    reset();
    if (!recoveryOnly) desk.lock();
  });
  onDestroy(() => {
    if (!recoveryOnly) desk.lock();
  });
  $effect(() => {
    if (!desk.unlocked && (step === "save" || step === "change" || step === "passkey")) reset();
  });
  function download() {
    if (!pending) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([pending.file], { type: "application/json" }));
    link.download = "AMS-owner-recovery-" + pending.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 10) + ".json";
    link.click();
    downloaded = true;
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  async function readFile(file?: File) {
    if (!file) return;
    error = "";
    recovery = "";
    const setup = pending;
    const action = step;
    try {
      if (file.size > 2048) throw Error("Choose an Owner PIN recovery file.");
      const data = await file.text();
      if (action !== step || pending !== setup) return;
      if (setup) {
        busy = true;
        status = await setup.apply(data);
        reset();
      } else if (recoveryOnly && data) {
        recovery = data;
        step = "recover";
      }
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
    } finally {
      busy = false;
    }
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = status = "";
    try {
      await action();
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
    } finally {
      busy = false;
    }
  }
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
      if (step === "setup" || step === "change" || step === "recover") {
        const action = step;
        const prepared = await desk.prepare(
          next,
          repeat,
          action === "recover" ? recovery : pin,
          action === "recover",
        );
        if (step !== action) return;
        pending = prepared;
        step = "backup";
        next = pin = repeat = recovery = "";
        return;
      } else if (step === "unlock") await desk.unlock(pin);
      else if (step === "passkey") {
        await desk.setPasskey(!registered, pin);
        registered = desk.hasPasskey();
        status = registered ? "Passkey enabled on this device." : "Passkey disabled on this device.";
      } else if (step === "enroll") {
        await desk.enroll(pin);
        trackEnrollment();
      } else if (step === "save" && draft && p) {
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

<section class="mfa-block" class:recoveryOnly>
  {#if !recoveryOnly}
    <div class="heading">
      <Icon name={managerSettings || (!direct && usesManager) ? "keypad" : "shield"} size={21} />
      <h3>
        {managerSettings || (!direct && usesManager) ? "Manager PIN" : "Fleet Authenticator"}
      </h3>
      {#if p && direct && !managerSettings}
        <span class="count">{count} {count === 1 ? "authenticator" : "authenticators"}</span>
      {/if}
    </div>
    {#if p === null}<p role="alert">Update AMS to read this fleet’s security policy.</p>
    {:else if !direct && managerSettings && !usesManager}
      <p>An owner must allow at least one action before you can register a PIN for this device.</p>
    {:else if !direct && p && usesManager}
      <p>
        {p.manager_keys?.[self]
          ? "Registered on this device. Enter your Manager PIN each time."
          : "Set a PIN for this manager device. An owner must approve registration."}
      </p>
      <small
        >Allowed with this PIN · {choices
          .filter(([field]) => p?.[field] === "manager")
          .map(([, name]) => name)
          .join(", ")}</small
      >
      {#if p.manager_keys?.[self]}
        <p>To reset a lost PIN, ask an owner to revoke this registration.</p>
      {:else if waiting}
        <p class="waiting" role="status">
          Waiting for owner approval. The request expires after two minutes.
        </p>
      {:else if registering}
        <form
          onsubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              if (next !== repeat) throw Error("Manager PINs must match.");
              await desk.enroll(next, true);
              trackEnrollment();
              reset();
            });
          }}
        >
          <label
            >New Manager PIN<input
              type="password"
              inputmode="numeric"
              autocomplete="new-password"
              placeholder="6 to 16 digits"
              maxlength="16"
              required
              bind:value={next}
            /></label
          >
          <label
            >Confirm Manager PIN<input
              type="password"
              inputmode="numeric"
              autocomplete="new-password"
              maxlength="16"
              required
              bind:value={repeat}
            /></label
          >
          <div class="buttons">
            <button type="submit" class="btn primary" disabled={busy}>Request registration</button>
            <button type="button" class="btn" disabled={busy} onclick={reset}>Cancel</button>
          </div>
        </form>
      {:else}
        <button class="btn primary" onclick={() => (registering = true)}>Register Manager PIN</button>
      {/if}
    {:else if !direct}
      <p>{p ? "Owners review protected changes in Security." : "Only owners can set up an authenticator."}</p>
    {:else if !own && waiting}
      <p class="waiting" role="status">
        Waiting for another owner to approve this device. The request expires after two minutes.
      </p>
    {:else if !own}
      <p>
        {p
          ? "Enter the shared Owner PIN and ask an enrolled owner to approve this device."
          : "Use one PIN across owner devices. It protects ownership changes and unlocks Fleet Authenticator. This device will issue the first codes."}
      </p>
      {#if !step}<button class="btn primary" onclick={() => (step = p ? "enroll" : "setup")}
          >{p ? "Enroll this owner" : "Set Owner PIN"}</button
        >{/if}
    {:else if p && !desk.unlocked}
      {#if managerSettings}
        <p>
          Unlock with your Owner PIN to choose which actions managers can confirm and review registered
          devices.
        </p>
      {:else}
        <p>
          {desk.queue.length ? desk.queue.length + " pending · " : ""}Unlock with your Owner PIN to review
          fleet changes and manage authenticators.
        </p>
      {/if}
      {#if !step}
        <div class="buttons">
          <button class="btn primary" onclick={() => (step = "unlock")}>Unlock authenticator</button>
          {#if !managerSettings && registered && passkeys}
            <button class="btn" disabled={busy} onclick={() => run(() => desk.unlockPasskey())}
              >Unlock with passkey</button
            >
          {/if}
        </div>
      {/if}
    {:else if p}
      {#if managerSettings}
        <div class="line">
          <b>Allow with a Manager PIN</b>
          <button
            class="btn small"
            onclick={() => {
              reset();
              desk.lock();
            }}>Lock</button
          >
        </div>
        <p>
          Approve each manager device once. It must enter its own PIN for every enabled action. Ownership and
          security settings always require an owner.
        </p>
        <div class="delegation">
          {#each choices as [field, name]}
            <div class="rule">
              <SecuritySwitch
                title={name}
                checked={p[field] === "manager"}
                disabled={!!step || busy}
                change={(checked) => change(field, checked ? "manager" : "approval")}
                hint={p[field] === "manager"
                  ? "Manager PIN required"
                  : p[field] === "approval"
                    ? "Owner approval required"
                    : p[field] === "code"
                      ? "Authenticator code required"
                      : "No extra check"}
              />
            </div>
          {/each}
        </div>
        <p>
          Turning a switch off requires owner approval for that action. Change managers also covers Limited
          roles.
        </p>
      {:else}
        <div class="line">
          <b>Pending changes · {desk.queue.length}</b><button
            class="btn small"
            onclick={() => {
              reset();
              desk.lock();
            }}>Lock</button
          >
        </div>
        {#each desk.queue as r (r.c.nonce)}
          <article>
            <b>{title(r)}</b>
            {#if r.manager}<p>
                This device can use its PIN for {choices
                  .filter(([field]) => p?.[field] === "manager")
                  .map(([, name]) => name.toLowerCase())
                  .join(", ")}.
              </p>{/if}
            <small>Requested by {label(r.peer)} · {r.peer.slice(-9)}</small>
            <div class="buttons">
              {#if r.c.mode === "code"}<button class="btn primary small" onclick={() => (desk.prompt = r)}
                  >Enter code</button
                >
              {:else}<button
                  class="btn primary small"
                  disabled={busy}
                  onclick={() => {
                    if (desk.passkeySession && (r.enroll || r.c.mode === "owner")) desk.prompt = r;
                    else void run(() => desk.approve(r, ""));
                  }}>Approve</button
                >{/if}
              <button class="btn small" disabled={busy} onclick={() => run(() => desk.dismiss(r))}
                >{r.local ? "Cancel" : "Decline"}</button
              >
            </div>
            <OwnerDevicesMenu request={r} />
          </article>
        {:else}<p>No changes waiting for review.</p>{/each}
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
              <button class="btn small primary" disabled={busy} onclick={() => run(() => desk.show(""))}
                >Show code</button
              >
            {/if}
          </div>
        {/if}

        <div class="line">
          <span>Owner PIN<small>Shared across owner devices</small></span>
          <button
            class="btn small"
            onclick={() => {
              reset();
              step = "change";
            }}>Change PIN</button
          >
        </div>
        {#if passkeys || registered}
          <SecuritySwitch
            title="Unlock with a passkey"
            checked={registered}
            disabled={busy || !!step}
            hint="Only Fleet Authenticator on this device. Changing settings or your PIN still requires your Owner PIN."
            change={() => {
              reset();
              step = "passkey";
            }}
          />
        {/if}
        <details open={!!draft}>
          <summary>Roster approvals</summary>
          <div class="line"><span>Ownership &amp; Owner PIN</span><b>Owner PIN required</b></div>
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
                <option value="manager">Manager PIN</option>
                <option value="code" disabled={!count}>6-digit code</option>
              </select>
            </div>
          {/each}
          <p>
            Manager PIN lets a registered manager confirm this action with their own PIN. Changing a device to
            or from Limited follows Change managers. Codes require an online authenticator. Update all fleet
            devices for consistent checks.
          </p>
        </details>
      {/if}
      {#if managerSettings && (usesManager || Object.keys(p.manager_keys ?? {}).length)}
        <details>
          <summary>Registered managers · {Object.keys(p.manager_keys ?? {}).length}</summary>
          {#each Object.keys(p.manager_keys ?? {}) as device (device)}
            <div class="line">
              <span>{label(device)}<small>{device}</small></span>
              <button
                class="btn small"
                disabled={!!step}
                onclick={() => {
                  if (!p) return;
                  const manager_keys = { ...p.manager_keys };
                  delete manager_keys[device];
                  edit({ ...p, manager_keys });
                }}>Revoke Manager PIN</button
              >
            </div>
          {:else}<p>Managers can request registration in Security on their device.</p>{/each}
        </details>
      {/if}
      {#if !managerSettings}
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
          <p>To add another owner device, open Security on it and enter the same Owner PIN.</p>
        </details>
      {/if}
    {/if}
  {:else if !step && own && direct}
    <input
      hidden
      bind:this={ownerFile}
      aria-label="Current Owner PIN recovery file"
      type="file"
      accept=".json,application/json"
      onchange={(e) => {
        void readFile(e.currentTarget.files?.[0]);
        e.currentTarget.value = "";
      }}
    />
    <button class="btn" disabled={busy} onclick={() => ownerFile?.click()}>Choose Owner PIN file</button>
  {/if}
  {#if direct}
    {#if step === "backup" && pending}
      <div class="backup">
        <b>Save your Owner PIN recovery file</b>
        <p>
          This file can reset the PIN on an enrolled owner device. Store it privately. It replaces any
          previous Owner PIN backup.
        </p>
        <button class="btn primary" disabled={busy} onclick={download}
          >Download Owner PIN recovery file</button
        >
        {#if downloaded}
          <label
            >Choose the saved file to activate your Owner PIN
            <input
              type="file"
              disabled={busy}
              accept=".json,application/json"
              onchange={(e) => {
                void readFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = "";
              }}
            />
          </label>
        {/if}
        <button class="btn" disabled={busy} onclick={reset}>Cancel</button>
      </div>
    {:else if step}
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
                >{name} · {{
                  manager: "Manager PIN",
                  approval: "Owner approval",
                  code: "6-digit code",
                  allow: "No extra check",
                }[draft[field]]}</b
              >{/if}
          {/each}
          {#each Object.keys(p.manager_keys ?? {}) as device}
            {#if !draft.manager_keys?.[device]}<b>Revoke the Manager PIN on {label(device)}?</b>{/if}
          {/each}
          {#each Object.keys(p.keys) as device}
            {#if !draft.keys[device]}<b>Revoke the owner key on {label(device)}?</b>
            {:else if draft.keys[device].code !== p.keys[device].code && !warning}
              <b>{draft.keys[device].code ? "Enable" : "Disable"} codes on {label(device)}?</b>
            {/if}
          {/each}
        {/if}
        {#if step === "passkey"}<p>
            {registered
              ? "Disable passkey unlock here?"
              : "Enter your Owner PIN to enable passkey unlock here."}
          </p>{/if}
        {#if step !== "setup" && step !== "recover"}<label
            >Owner PIN<input
              type="password"
              autocomplete="off"
              inputmode="numeric"
              maxlength="16"
              bind:value={pin}
              required
            /></label
          >{/if}
        {#if step === "change" || step === "setup" || step === "recover"}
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
          <p>Owners will use this PIN when they reconnect. The Fleet PIN stays the same.</p>
        {/if}
        <div class="buttons">
          <button type="submit" class="btn primary" disabled={busy || (step === "recover" && !recovery)}
            >{busy
              ? "Checking…"
              : step === "unlock"
                ? "Unlock"
                : step === "recover"
                  ? "Reset Owner PIN"
                  : step === "enroll"
                    ? "Request enrollment"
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
  {#if app.fleetMfaEnrolled && panel === "security"}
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
  .recoveryOnly input[hidden] {display:none;}
  .recoveryOnly .btn {
    justify-self: start;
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
  .rule + .rule {
    border-top: 1px solid var(--line);
  }
  .delegation {
    background: var(--surface-2);
    padding: 0.15rem 1rem;
    border-radius: 1rem;
  }
  p.waiting {
    color: var(--warn);
  }
  .heading :global(svg) {
    color: var(--tone, var(--accent-ink));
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
  article,
  .backup,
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
  .line > * {
    min-width: 0;
  }
  .line > label {
    flex: 1 1 9rem;
  }
  .line select {
    max-width: 100%;
  }
  form,
  .backup,
  .delegation {
    min-width: 0;
  }
  input,
  select {
    min-width: 0;
  }
  .btn {
    justify-self: start;
  }
</style>
