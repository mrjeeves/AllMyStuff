<script lang="ts">
  import { untrack, tick } from "svelte";
  import { app } from "../store.svelte";
  import type { AppLibrary } from "../app-library.svelte";
  import { builtInKey } from "../app-options.svelte";
  import { deviceLock as guard } from "../device-lock.svelte";
  import { evidence } from "../incident-capture.svelte";
  import {
    pinActions,
    createPin,
    verify,
    initialOptions,
    validPin,
    idleOptions,
    blockOptions,
    type Policy,
    type Failure,
  } from "../security";
  import Icon from "./tasks/Icon.svelte";
  import PinMark from "./settings/PinMark.svelte";
  import { activity } from "../security-activity.svelte";
  import OwnerActivity from "./settings/OwnerActivity.svelte";
  import PinCards from "./settings/PinCards.svelte";
  import PinBackup from "./settings/PinBackup.svelte";
  import SecuritySwitch from "./settings/SecuritySwitch.svelte";
  import { desk, isOwner, me } from "../owner-desk.svelte";
  import FleetAuthenticator from "./settings/FleetAuthenticator.svelte";
  import { isTauri } from "../tauri";

  const canSign = $derived(!app.browserWorkspace && isTauri() && app.inFleet && app.canManageFleet);
  $effect(() => {
    if (canSign) {
      void app.fleetNetworkId;
      untrack(() => void app.loadFleetMfa());
    }
  });

  let { library, settings = false }: { library: AppLibrary; settings?: boolean } = $props();
  const policy = $derived(library.policy);
  const canManage = $derived(!library.securityScope || app.canManageFleet);
  let options = $state({ ...initialOptions, screenLock: false });
  let pin = $state(""),
    repeat = $state(""),
    current = $state("");
  let changing = $state(false),
    removing = $state(false),
    busy = $state(false);
  let status = $state(""),
    error = $state("");
  let pending = $state.raw<{ policy: Policy; file: string }>();
  const dirty = $derived(!!policy && (options.screenLock !== (policy.screenLock ?? true)
    || options.idle !== policy.idle || options.attempts !== policy.attempts || options.minutes !== policy.minutes
    || options.screen !== policy.screen || options.camera !== policy.camera));
  let fleetFile = $state<HTMLInputElement>();
  let currentInput = $state<HTMLInputElement>();
  let missingCredential = $state(false);
  let recovery = $state("");
  let selected = $state("");
  const incident = $derived(library.incidents.find((r) => r.id === selected));
  let detail = $state<HTMLElement>();
  $effect(() => {
    if (selected) void tick().then(() => detail?.scrollIntoView({ block: "nearest" }));
  });
  const duration = (n: number) => (n === 0 ? "Off" : n >= 60 ? n / 60 + " h" : n + " min");
  const lockSummary = (p: Policy) => p.screenLock === false ? "Lock screen off"
    : p.idle ? "Lock screen on · " + duration(p.idle) + " idle" : "Lock screen on · manual";
  const date = (n: number) => new Date(n).toLocaleString();
  const update = () => app.openAppSettings(builtInKey("security"));
  let selectedPIN = $state<"fleet" | "owner" | "manager">("fleet");
  const fleetSettings = $derived(!settings && app.inFleet);
  const activePIN = $derived(fleetSettings ? selectedPIN : "fleet");

  function selectPIN(next: typeof selectedPIN) {
    if (selectedPIN === next || busy || pending) return;
    clearDraft();
    status = gatePIN = "";
    options = storedOptions();
    selectedPIN = next;
  }
  function storedOptions() {
    const p = policy;
    return p
      ? {
          screenLock: p.screenLock ?? true,
          idle: p.idle,
          attempts: p.attempts,
          minutes: p.minutes,
          camera: p.camera,
          screen: p.screen,
        }
      : { ...initialOptions, screenLock: !library.securityScope };
  }
  let passed = $state.raw<Policy | null>(null);
  let gatePIN = $state("");
  async function unlockScreen() {
    if (!gatePIN || busy) return;
    const before = policy;
    busy = true;
    error = "";
    try {
      await guard.authenticate(gatePIN, false, "security");
      if (policy === before && !guard.locked) passed = before;
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
    } finally {
      gatePIN = "";
      busy = false;
    }
  }
  function clearDraft() {
    pin = repeat = current = recovery = "";
    pending = undefined;
    missingCredential = false;
    changing = removing = false;
    error = "";
  }
  $effect(() => {
    const locked = guard.locked;
    options = storedOptions();
    untrack(() => {
      clearDraft();
      if (locked) status = "";
      passed = null;
      gatePIN = "";
    });
  });
  $effect(() => {
    const target = app.taskLocation.selected || "";
    selected = target;
    if (!settings && target) selectedPIN = target.startsWith("owner-") ? "owner" : "fleet";
  });
  function download(data: Blob, name: string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(data);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  async function original(row: Failure) {
    error = "";
    try {
      const prefix = "ams.failures." + library.securityScope + "." + row.source + ".";
      for (let slot = 0; slot < 16; slot++) {
        const record = await evidence(prefix + slot);
        if (record?.id === row.id) {
          record.local.forEach(({ data, kind }, i) => download(data, "AMS-" + kind + "-" + (i + 1) + ".jpg"));
          return;
        }
      }
      error = "Local copies are no longer available.";
    } catch {
      error = "Couldn’t open the local copies.";
    }
  }
  async function save() {
    if (busy) return;
    error = status = "";
    const previous = policy;
    // A missing credential is a form error, not a failed unlock attempt.
    missingCredential = !!previous && !recovery && !current.trim();
    if (missingCredential) {
      currentInput?.focus();
      return;
    }
    busy = true;
    try {
      if ((!previous || changing) && !removing && (!validPin(pin) || pin !== repeat))
        throw Error("Enter matching PINs of 4 to 12 digits.");
      if (previous)
        await guard.authenticate(
          recovery || current,
          !!recovery,
          removing ? "remove" : changing ? "change" : "save",
        );
      if (guard.locked || library.policy !== previous) return;
      if (removing || (previous && !changing)) {
        const action = removing ? "fleetRemoved" : settings ? "access" : "lock";
        const scope = library.securityScope;
        await library.savePolicy(previous && !removing ? { ...previous, ...options } : null, previous);
        activity.record(action, {}, scope);
        await tick();
        if (!settings && !guard.locked && library.policy?.id === previous?.id) passed = library.policy;
        status = settings
          ? "Access requests saved."
          : removing
            ? "Fleet PIN removed."
              : "PIN settings saved.";
        clearDraft();
      } else {
        const next = await createPin(pin, { ...options });
        if (guard.locked || library.policy !== previous) return;
        pending = next;
        pin = repeat = current = recovery = "";
      }
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
    } finally {
      busy = false;
    }
  }
  async function confirm(file: string) {
    const next = pending,
      before = policy;
    if (!next) return;
    error = "";
    if (!(await verify(next.policy, file, true))) throw Error("Choose the recovery file you just saved.");
    if (pending !== next || guard.locked || before !== library.policy) throw Error("Settings changed. Check Security.");
    guard.acceptSetup(next.policy);
    const scope = library.securityScope;
    await library.savePolicy(next.policy, before);
    activity.record(!before ? "fleetSet" : settings ? "fleetReset" : "fleetChanged", {}, scope);
    await tick();
    if (!settings && !guard.locked && library.policy?.id === next.policy.id) passed = library.policy;
    clearDraft();
    status = "PIN active. Recovery file verified.";
  }
  async function recoverFleet(file: File) {
    const before = policy;
    if (!before || busy || !settings || !canManage) return;
    busy = true;
    error = status = "";
    try {
      if (file.size > 1024) throw Error("Choose the current Fleet PIN recovery file.");
      const data = await file.text();
      if (!(await verify(before, data, true))) {
        activity.record("recoveryFailed", {}, library.securityScope);
        throw Error("Choose the current Fleet PIN recovery file.");
      }
      if (policy !== before || guard.locked) return;
      clearDraft();
      options = storedOptions();
      recovery = data;
      changing = true;
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
    } finally {
      busy = false;
    }
  }
</script>

{#snippet fields()}
  <div class="pair">
    <label
      >New PIN · 4–12 digits
      <input
        type="password"
        autocomplete="new-password"
        inputmode="numeric"
        maxlength="12"
        bind:value={pin}
      />
    </label>
    <label
      >Confirm PIN
      <input
        type="password"
        autocomplete="new-password"
        inputmode="numeric"
        maxlength="12"
        bind:value={repeat}
      />
    </label>
  </div>
{/snippet}
{#snippet currentPIN()}
  <div class="confirm">
    <label
      >Current PIN<input
        bind:this={currentInput}
        aria-invalid={missingCredential}
        oninput={() => (missingCredential = false)}
        type="password"
        autocomplete="off"
        inputmode="numeric"
        maxlength="12"
        bind:value={current}
      /></label
    >
    {#if missingCredential}
      <p role="alert">Enter your current PIN.</p>
    {/if}
  </div>
{/snippet}
{#snippet backup()}
  {#if pending}
    <p>Pending · {lockSummary(pending.policy)}</p>
    <PinBackup file={pending.file} filename={"AMS-recovery-" + pending.policy.id.slice(0, 8) + ".json"}
      existing={!!policy} bind:busy {confirm} cancel={clearDraft} />
  {/if}
{/snippet}
{#snippet settingsCards()}
  <section class="permissions">
    <h3>Screen &amp; camera access</h3>
    {#if !policy}
      <p>Set a PIN in Security before requesting images for failed unlock reports.</p>
    {:else if canManage}
      <p>Request stills for failed unlock reports. Each device decides what to allow.</p>
      <form
        onsubmit={(event) => {
          event.preventDefault();
          if (!changing && !pending) void save();
        }}
      >
        <div class="row">
          <SecuritySwitch
            title="Request screen access"
            icon="remote"
            disabled={busy || changing || !!pending}
            checked={options.screen}
            change={(value) => (options.screen = value)}
          />
        </div>
        <div class="row">
          <SecuritySwitch
            title="Request camera access"
            icon="camera"
            disabled={busy || changing || !!pending}
            checked={options.camera}
            change={(value) => (options.camera = value)}
          />
        </div>

        {#if !changing && !pending && (options.screen !== policy.screen || options.camera !== policy.camera)}
          {@render currentPIN()}
          <div class="buttons">
            <button class="btn primary" type="submit" disabled={busy}>Save access requests</button>
          </div>
        {/if}
      </form>
    {:else}
      <p>
        {policy.screen || policy.camera
          ? "Choose which sources to allow on this device."
          : "Your fleet hasn’t requested any images."}
      </p>
    {/if}
  </section>
  <div class="recoveries">
    <section class="recover" class:wide={changing || !!pending}>
      <div class="identity">
        <PinMark icon="shield" />
        <div>
          <h3>{library.securityScope ? "Fleet PIN" : "Device PIN"}</h3>
          <small>{library.securityScope ? "Shared across the fleet" : "This device"}</small>
        </div>
      </div>
      {#if !policy}<p>No PIN set. Set one in Security to create a backup.</p>
      {:else if !canManage}<p>Ask your fleet owner or manager to reset the Fleet PIN.</p>
      {:else if pending}{@render backup()}
      {:else if changing}
        <p>File verified. Choose a new PIN and save a new backup.</p>
        <form
          onsubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {@render fields()}
          <div class="buttons">
            <button class="btn primary" type="submit" disabled={busy}>Continue to recovery file</button>
            <button class="btn" type="button" onclick={clearDraft} disabled={busy}>Cancel</button>
          </div>
        </form>
      {:else}
        <p>Use your backup to reset the PIN for Security and the optional lock screen.</p>
        <input
          hidden
          type="file"
          accept=".json,application/json"
          bind:this={fleetFile}
          aria-label="Fleet PIN recovery file"
          onchange={(e) => {
            const f = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (f) void recoverFleet(f);
          }}
        />
        <button class="btn" disabled={busy} onclick={() => fleetFile?.click()}>Choose Fleet PIN file</button>
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
    </section>
    {#if app.inFleet}
      <section class="recover owner">
        <div class="identity">
          <PinMark icon="crown" />
          <div>
            <h3>Owner PIN</h3>
            <small>Shared by owners</small>
          </div>
        </div>
        {#if !isOwner()}<p>Only an enrolled owner device can use this backup.</p>
        {:else if !desk.rules?.keys[me()]}<p>
            {desk.rules === null
              ? "Update AMS to recover the Owner PIN."
              : desk.rules
                ? "Use the backup on an enrolled owner device."
                : "Set an Owner PIN in Security to create a backup."}
          </p>
        {:else}
          <p>Use your backup here to reset the shared Owner PIN for all owners.</p>
          <FleetAuthenticator panel="recovery" />
        {/if}
      </section>
    {/if}
  </div>
{/snippet}

<div class="security" class:settings data-pin={activePIN}>
  {#if !settings && policy && policy !== passed}
    <section class="gate">
      <div class="summary">
        <div class="seal"><Icon name="shield" size={32} /></div>
        <div>
          <h2>Unlock Security</h2>
          <p>Enter your Fleet PIN to open Security and view failed unlock reports.</p>
        </div>
      </div>
      <form
        onsubmit={(e) => {
          e.preventDefault();
          void unlockScreen();
        }}
      >
        <label
          >Fleet PIN<input
            aria-label="Fleet PIN for Security"
            type="password"
            maxlength="12"
            required
            inputmode="numeric"
            autocomplete="off"
            bind:value={gatePIN}
          /></label
        >
        {#if error}<p role="alert">{error}</p>{/if}
        <div class="buttons">
          <button type="submit" class="btn primary" disabled={busy || !gatePIN}>Unlock Security</button>
          {#if canManage}<button type="button" class="btn" onclick={update}>Recover Fleet PIN</button>{/if}
          {#if policy.screenLock !== false}<button type="button" class="btn" onclick={() => guard.lock()}
              >Lock now</button
            >{/if}
        </div>
      </form>
    </section>
  {:else}
    {#if fleetSettings}
      <PinCards selected={activePIN} active={!!policy} disabled={busy || !!pending} choose={selectPIN} />
    {/if}

    {#if settings}
      {@render settingsCards()}
    {:else if activePIN !== "fleet"}
      <section class="authenticator">
        {#if !app.canManageFleet || (activePIN === "owner" && !isOwner())}
          <h3>{activePIN === "owner" ? "Owner PIN" : "Manager PIN"}</h3>
          <p>
            {activePIN === "owner"
              ? "Only owner devices can change the shared Owner PIN or issue codes."
              : "Only managers can register this device. Owners choose which changes qualify."}
          </p>
        {:else if activePIN === "manager" && isOwner() && desk.rules === undefined}
          <h3>Manager PIN</h3>
          <p>Set an Owner PIN first. Then choose which changes managers can confirm on their own devices.</p>
          <div><button class="btn primary" onclick={() => selectPIN("owner")}>Go to Owner PIN</button></div>
        {:else}
          {#key JSON.stringify([app.localId, app.fleetNetworkId, app.myFleetRole, activePIN])}
            <FleetAuthenticator panel={activePIN === "owner" ? "security" : "manager"} />
          {/key}
        {/if}
      </section>
    {:else}
      <section class="pin-form">
        <div class="feature">
          <h3>{library.securityScope ? "Fleet PIN" : "PIN for this device"}</h3>
          {#if policy && !changing && !removing && !pending && canManage}
            <div class="tools">
              {#if policy.screenLock !== false}<button
                  class="btn small"
                  type="button"
                  onclick={() => guard.lock()}>Lock now</button
                >{/if}
              <button class="btn small" type="button" disabled={busy} onclick={() => (changing = true)}
                >Change PIN</button
              >
              <button class="btn small danger" type="button" disabled={busy} onclick={() => (removing = true)}
                >Remove PIN</button
              >
            </div>
          {/if}
        </div>
        {#if !library.securityScope}
          <p>
            This PIN protects Security on this device. Joining a fleet replaces it with the fleet’s settings.
          </p>
        {/if}
        <div class="protection">
          <div class="protection-heading">
            <h4>{policy ? "Protected by your PIN" : "What this PIN protects"}</h4>
            {#if policy}<span class="saved">✓ PIN active</span>
            {:else if !pending}<span>No PIN set</span>{/if}
          </div>
          <ul>
            <li><Icon name="shield" size={17} />Security &amp; failed unlock reports</li>
            <li><Icon name="settings" size={17} />{library.securityScope ? "Fleet PIN settings" : "Device PIN settings"}</li>
            {#if library.securityScope}
              <li><Icon name="eye" size={17} />Revealing or copying the fleet key</li>
            {/if}
          </ul>
        </div>
        {#if !canManage}
          <p>Ask a fleet owner or manager to change these settings.</p>
        {:else if pending}
          {@render backup()}
        {:else}
          <form
            onsubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {#if removing}
              <p>
                {library.securityScope
                  ? "Remove Fleet PIN protection and turn off the AMS lock screen across your fleet? Your Owner PIN and manager registrations stay in place."
                  : "Remove PIN protection and turn off the AMS lock screen on this device?"}
              </p>
            {:else}
              {#if !policy || changing}
                {@render fields()}
              {/if}
              <div class="options">
                <div class="protection-heading">
                  <h4>Optional lock screen</h4>
                  {#if policy}<span>Saved · {lockSummary(policy)}</span>{/if}
                </div>
                <SecuritySwitch
                  title="Use the AMS lock screen"
                  disabled={busy}
                  icon="lock"
                  checked={options.screenLock}
                  change={(value) => (options.screenLock = value)}
                  hint={options.screenLock
                    ? "Lock every AMS window. Background services stay online."
                    : "Leave off to keep other apps open when AMS is idle."}
                />
                {#if options.screenLock}
                  <label class="inline"
                    >Lock after AMS is idle
                    <select disabled={busy} bind:value={options.idle}>
                      {#each idleOptions as n}<option value={n}>{duration(n)}</option>{/each}
                    </select>
                  </label>
                  {#if app.browserWorkspace}
                    <p>Closing the last AMS tab also locks the web app.</p>
                  {/if}
                {/if}
              </div>
              <div class="options">
                <h4>Failed unlock reports</h4>
                <p>
                  {library.securityScope
                    ? "Device and connection details go to your fleet. Each device must allow photos or screenshots separately."
                    : "Reports include device and connection details. Images require separate permission."}
                </p>
                <button class="btn small" type="button" onclick={update}
                  >Screen, camera &amp; PIN recovery</button
                >
                <details class="limits">
                  <summary
                    >PIN lockout <span>{options.attempts} attempts · {duration(options.minutes)}</span
                    ></summary
                  >
                  <div class="pair">
                    <label
                      >Wrong attempts before lockout
                      <select disabled={busy} bind:value={options.attempts}>
                        {#each [4, 5, 6, 7, 8, 9, 10, 11, 12] as n}<option value={n}>{n}</option>{/each}
                      </select>
                    </label>
                    <label
                      >Lockout duration
                      <select disabled={busy} bind:value={options.minutes}>
                        {#each blockOptions as n}<option value={n}>{duration(n)}</option>{/each}
                      </select>
                    </label>
                  </div>
                </details>
              </div>
            {/if}
            {#if policy}
              {#if dirty && !changing && !removing}
                <p class="unsaved">Unsaved changes. Enter your current PIN and save to apply them.</p>
              {/if}
              {@render currentPIN()}
            {/if}
            <div class="buttons">
              <button class="btn primary" type="submit" disabled={busy}>
                {removing
                  ? "Confirm removal"
                  : !policy || changing
                  ? "Continue to recovery file"
                    : "Save settings"}
              </button>
              {#if changing || removing}
                <button class="btn" type="button" disabled={busy} onclick={clearDraft}>Cancel</button>
              {/if}
            </div>
          </form>
        {/if}
      </section>
    {/if}

    {#if (!settings && error) || (status && !dirty) || guard.warning}<p role="status">
      {(!settings && error) || (!dirty && status) || guard.warning}
      </p>{/if}
    {#if settings && policy && (policy.screen || policy.camera)}
      <section>
        <h3>Access on this device</h3>
        <p>
          Your fleet requests stills on failed unlocks. Enable only with everyone’s consent. Sources stay live
          until you stop them or close this window. Failed unlocks in any AMS window on this device can use
          them. Larger images stay here. Small previews go to your fleet.
        </p>
        {#each ["screen", "camera"] as key}
          {@const kind = key === "screen" ? "screen" : "camera"}
          {#if policy[kind]}
            {@const live = guard.cameras.sources.filter((s) => s.kind === kind).length}
            <div class="access">
              <strong>{kind === "screen" ? "Selected screen" : "Available cameras (up to 3)"}</strong>
              <span>{live ? "On · " + live : "Not granted"}</span>
              <button
                class="btn small"
                disabled={guard.cameras.pending}
                onclick={() => (live ? guard.cameras.stop(kind) : guard.cameras.enable(kind))}
              >
                {live ? "Stop" : "Allow"}
                {kind}
              </button>
            </div>
          {/if}
        {/each}
        {#if guard.cameras.error}<p role="alert">{guard.cameras.error}</p>{/if}
      </section>
    {/if}
    {#if !settings && fleetSettings && isOwner()}<OwnerActivity {selected} />{/if}
    {#if !settings && activePIN === "fleet"}
      <section>
        <h3>Failed unlocks</h3>
        <p>Last 16 reports per device. Activity shows what AMS could see when the attempt failed.</p>
        {#if selected && !selected.startsWith("activity-") && !selected.startsWith("owner-") && !incident}<p>This report is no longer available.</p>{/if}
        {#if incident}
          <article bind:this={detail}>
            <h3>{incident.device}</h3>
            {#if incident.action}<p>Credential rejected in Settings · {pinActions[incident.action]}</p>{/if}
            <p>{date(incident.at)} · Attempt {incident.attempts}</p>
            {#if incident.until}<p>Lockout until {date(incident.until)}</p>{/if}
            <ul>
              {#each incident.details as item}<li>{item}</li>{:else}<li>
                  No active connections reported
                </li>{/each}
            </ul>
            <p>{incident.evidence}</p>
            <div class="images">
              {#each incident.images as src}<img {src} alt="Incident preview" />{/each}
            </div>
            {#if incident.images.length && app.isMe(incident.source)}
              <button class="btn small" onclick={() => incident && original(incident)}
                >Save local images</button
              >
            {/if}
            <button class="btn small" onclick={() => (selected = "")}>Close details</button>
          </article>
        {/if}
        {#each library.incidents as event (event.id)}
          <button class="report" aria-pressed={selected === event.id} onclick={() => (selected = event.id)}>
            <Icon name="lock" /><strong>{event.device}</strong>
            <span
              >{event.until
                ? "Locked out"
                : event.action
                  ? pinActions[event.action] + " failed"
                  : "Failed unlock"} · {date(event.at)}</span
            >
            <Icon name="next" />
          </button>
        {:else}<p>No failed unlocks recorded.</p>{/each}
      </section>
    {/if}
  {/if}
</div>

<style>
  .gate {
    max-width: 32rem;
    margin: 1rem auto;
  }
  .gate .summary {
    padding: 0;
    border: none;
  }

  .authenticator {
    container-type: inline-size;
  }
  .security {
    margin: auto;
    max-width: 55rem;
    padding: 0.2rem;
    display: grid;
    gap: 1rem;
    overflow-wrap: anywhere;
  }
  h2,
  h3,
  p,
  ul {
    margin: 0;
  }
  h3 {
    font-size: 1.08rem;
  }
  .summary p {
    margin-top: 0.4rem;
  }
  .settings {
    padding: 0;
    margin: 0;
    max-width: 100%;
  }
  .summary,
  section,
  article {
    border: 1px solid var(--line);
    background: var(--surface);
    padding: 1.1rem;
    border-radius: 1.15rem;
  }
  section,
  form,
  article {
    display: grid;
    gap: 0.85rem;
    min-width: 0;
  }
  .summary,
  .buttons,
  .access,
  .report,
  .images {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    flex-wrap: wrap;
  }
  .summary div:nth-child(2),
  .access strong,
  .report strong {
    flex: 1 1 10rem;
  }
  .seal {
    background: linear-gradient(145deg, #29beeb, #3a4acc);
    padding: 0.7rem;
    border-radius: 1rem;
    color: white;
    display: flex;
  }
  label {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    justify-content: space-between;
    flex-wrap: wrap;
  }

  input,
  select {
    max-width: 100%;
    min-width: 0;
    accent-color: var(--accent);
  }
  input[type="password"],
  select,
  input[type="file"] {
    width: min(100%, 13rem);
    border: 1px solid var(--line-strong);
    border-radius: 0.65rem;
    min-height: 44px;
    background: var(--surface-2);
    color: var(--ink);
    padding: 0.65rem;
    font: inherit;
  }
  input[type="file"] {
    width: 100%;
  }

  .access {
    border-top: 1px solid var(--line);
    padding-top: 0.85rem;
  }

  form label {
    font-weight: 550;
  }
  .buttons .btn {
    min-height: 42px;
    justify-content: center;
  }
  @media (max-width: 580px) {
    input[type="password"],
    select {
      width: 100%;
    }
    .buttons .primary {
      width: 100%;
    }
    .summary,
    section,
    article {
      padding: 0.9rem;
    }
    .report span {
      flex-basis: 100%;
      order: 1;
    }
    .security {
      padding: 0;
    }
  }
  summary {
    cursor: pointer;
  }
  p,
  .report span,
  .access span,
  summary {
    color: var(--ink-soft);
    line-height: 1.5;
    font-size: 0.92rem;
  }
  .report {
    border: 0;
    border-top: 1px solid var(--line);
    padding: 0.8rem 0.2rem;
    cursor: pointer;
    background: none;
    color: inherit;
    text-align: left;
    font: inherit;
  }
  .report:hover,
  .report[aria-pressed="true"],
  p[role="alert"] {
    color: var(--accent);
  }
  ul {
    padding-left: 1.25em;
  }
  .images img {
    max-width: 100%;
    border-radius: 0.45rem;
  }
  .security {
    --fleet: #6fc5ff;
    --owner: #ffc068;
    --manager: #65dfc6;
    --tone: var(--fleet);
    container: pins / inline-size;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    width: 100%;
  }
  .security[data-pin="owner"] {
    --tone: var(--owner);
  }
  .security[data-pin="manager"] {
    --tone: var(--manager);
  }
  .recoveries {
    display: grid;
    gap: 1rem;
    grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
  }
  .recover {
    align-content: start;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr auto;
  }
  .recover.wide,
  .recover:has(form),
  .recover:has(:global(.backup)) {
    grid-column: 1/-1;
  }
  .recover.owner {
    --tone: var(--owner);
  }
  .identity {
    display: flex;
    gap: 0.85rem;
    align-items: center;
  }
  .identity small {
    color: var(--tone);
    font-weight: 600;
  }
  .recover .btn {
    justify-self: start;
  }
  .settings .permissions { margin-top:1rem; }
  .permissions form {
    gap: 0;
  }
  .permissions .buttons {
    margin-top: 1rem;
  }
  .gate .summary {
    background: none;
  }
  .pin-form,
  .authenticator,
  .recover,
  .gate {
    padding: clamp(1rem, 3cqi, 1.5rem);
    background:
      linear-gradient(115deg, color-mix(in srgb, var(--tone) 6%, transparent), transparent 42%),
      var(--surface);
    border-color: color-mix(in srgb, var(--tone) 22%, var(--line));
    gap: 0.9rem;
  }
  .feature,
  .tools {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .feature {
    justify-content: space-between;
  }
  .feature h3 {
    font-size: 1.22rem;
    letter-spacing: -0.025em;
  }
  .tools .danger {
    color: var(--danger);
  }
  .pin-form form {
    gap: 1rem;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem;
  }
  .pair label {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.45rem;
    align-content: end;
  }
  .pair input,
  .pair select {
    width: 100%;
  }
  .options,
  .confirm {
    border-top: 1px solid var(--line);
    padding-top: 1rem;
  }
  .protection-heading {
    display:flex;
    align-items:baseline;
    flex-wrap:wrap;
    justify-content:space-between;
    gap:.3rem 1rem;
    color:var(--ink-soft);
    font-size:.84rem;
  }
  .protection ul {
    display:flex;
    flex-wrap:wrap;
    gap:.55rem 1.25rem;
    padding:0;
    margin-top:.5rem;
    list-style:none;
    font-size:.9rem;
  }
  .protection li {
    display:flex;
    align-items:center;
    gap:.5rem;
  }
  .protection li :global(svg) {color:var(--tone);flex:none}
  .options h4, .protection h4 {
    margin: 0 0 0.25rem;
    font-size: 0.84rem;
    color: var(--tone);
  }
  .options p {
    margin: 0.25rem 0 0.5rem;
    font-size: 0.85rem;
    line-height: 1.45;
  }
  .options .inline {
    margin: 0.2rem 0 0.4rem 2.2rem;
  }
  .row + .row,
  .limits {
    border-top: 1px solid var(--line);
  }
  .limits summary {
    color: var(--ink);
    font-size: 0.95rem;
    font-weight: 600;
    padding-top: 0.9rem;
  }
  .limits span {
    float: right;
    font-size: 0.86rem;
    line-height: 1.7;
    color: var(--ink-soft);
    font-weight: 500;
  }
  .limits .pair {
    margin-top: 0.75rem;
  }

  .saved {color:var(--ok);font-weight:600}
  .unsaved {color:var(--warn)}
  .buttons {
    margin-top: 0;
  }
  .pin-form,
  .pin-form form,
  .confirm,
  .options {
    grid-template-columns: minmax(0, 1fr);
  }
  @container pins (max-width:32rem) {
    .pair {
      grid-template-columns: minmax(0, 1fr);
      gap: 0.7rem;
    }
    .options .inline {
      margin-left: 0;
    }
    .confirm input,
    .inline select {
      width: 100%;
    }
    .limits span {
      float: none;
      display: block;
    }
  }
</style>
