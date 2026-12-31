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
  let options = $state({ ...initialOptions,screenLock:false });
  let pin = $state(""),
    repeat = $state(""),
    current = $state("");
  let changing = $state(false),
    removing = $state(false),
    busy = $state(false);
  let status = $state(""),
    error = $state("");
  let pending = $state.raw<{ policy: Policy; file: string }>();
  let recoveryDownload = $state("");
  let downloading = $state(false);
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
  const date = (n: number) => new Date(n).toLocaleString();
  const update = () => app.openAppSettings(builtInKey("security"));
  let passed=$state.raw<Policy|null>(null);
  let gatePIN=$state("");
  async function unlockScreen(){
    if(!gatePIN||busy)return;
    const before=policy;
    busy=true;
    error="";
    try{
      await guard.authenticate(gatePIN,false,"security");
      if(policy===before && !guard.locked)passed=before;
    }catch(e){error=String(e).replace(/^Error: /,"")}
    finally{gatePIN="";busy=false}
  }
  function clearDraft() {
    pin = repeat = current = recovery = "";
    pending = undefined;
    recoveryDownload = "";
    downloading = false;
    missingCredential = false;
    changing = removing = false;
    error = "";
  }
  $effect(() => {
    const p = policy;
    const locked = guard.locked;
    untrack(() => {
      clearDraft();
      if (locked) status = "";
      passed=null; gatePIN="";
      options = p
        ? { screenLock:p.screenLock??true, idle: p.idle, attempts: p.attempts, minutes: p.minutes, camera: p.camera, screen: p.screen }
        : { ...initialOptions,screenLock:!library.securityScope };
    });
  });
  $effect(() => {
    selected = app.taskLocation.selected || "";
  });
  function download(data: Blob, name: string) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(data);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  $effect(() => {
    if (!downloading) return;
    const timer = setTimeout(() => downloading = false, 2000);
    return () => clearTimeout(timer);
  });
  function downloadRecovery() {
    if (!pending || downloading || busy) return;
    error = "";
    const name = "AMS-recovery-" + pending.policy.id.slice(0, 8) + ".json";
    try {
      download(new Blob([pending.file], { type: "application/json" }), name);
      recoveryDownload = name;
      downloading = true;
    } catch {
      recoveryDownload = "";
      error = "Couldn’t start the recovery file download. Try again.";
    }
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
      if (previous) await guard.authenticate(recovery || current, !!recovery, removing ? "remove" : changing ? "change" : "save");
      if (guard.locked || library.policy !== previous) return;
      if (removing || (previous && !changing)) {
        await library.savePolicy(previous && !removing ? { ...previous, ...options } : null, previous);
        status = removing ? "Fleet PIN removed." : "Lock settings saved.";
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
  async function confirm(file: File) {
    const next = pending,
      before = policy;
    if (!next || busy) return;
    busy = true;
    error = "";
    try {
      if (file.size > 1024 || !(await verify(next.policy, await file.text(), true)))
        throw Error("Choose the recovery file you just saved.");
      if (pending !== next || guard.locked || before !== library.policy) return;
      guard.acceptSetup(next.policy);
      await library.savePolicy(next.policy, before);
      clearDraft();
      status = "PIN active. Keep the recovery file somewhere safe.";
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
    } finally {
      busy = false;
    }
  }
</script>

<div class="security" class:settings>
  {#if !settings && policy && policy!==passed}
    <section class="gate">
      <div class="summary">
        <div class="seal"><Icon name="shield" size={32}/></div>
        <div><h2>Unlock Security</h2><p>Use your Fleet PIN to open security settings and reports.</p></div>
      </div>
      <form onsubmit={(e)=>{e.preventDefault();void unlockScreen()}}>
        <label>Fleet PIN<input aria-label="Fleet PIN for Security" type="password" maxlength="12" required inputmode="numeric" autocomplete="off" bind:value={gatePIN}/></label>
        {#if error}<p role="alert">{error}</p>{/if}
        <div class="buttons">
          <button type="submit" class="btn primary" disabled={busy||!gatePIN}>Unlock Security</button>
          {#if canManage}<button type="button" class="btn" onclick={update}>PIN settings &amp; recovery</button>{/if}
          {#if policy.screenLock!==false}<button type="button" class="btn" onclick={()=>guard.lock()}>Lock now</button>{/if}
        </div>
      </form>
    </section>
  {:else}
  {#if !settings}
    <header class="summary">
      <div class="seal"><Icon name="shield" size={32} /></div>
      <div>
        <h2>{policy ? "Fleet PIN active" : "Fleet PIN recommended"}</h2>
        <p>Protect Security, reports and fleet key access across your fleet.</p>
      </div>
      <button class="btn" class:primary={!policy} onclick={update}>{policy?"PIN settings":"Set up PIN"}</button>
    </header>
    <div class="summary">
      <div class="seal optional"><Icon name="lock" size={27}/></div>
      <div>
        <h3>AMS lock screen · {policy && policy.screenLock!==false?"On":"Off"}</h3>
        <p>{policy && policy.screenLock!==false ? policy.idle ? "Locks after "+duration(policy.idle)+" of AMS inactivity." : "Automatic locking is off." : "Optional. Use the Fleet PIN to lock all AMS windows."}</p>
      </div>
      {#if policy && policy.screenLock!==false}<button class="btn primary" onclick={()=>guard.lock()}>Lock now</button>
      {:else if policy && canManage}<button class="btn" onclick={update}>Set up lock screen</button>{/if}
    </div>
    {#if app.inFleet && app.canManageFleet}
      <section class="authenticator">
        {#key JSON.stringify([app.localId, app.fleetNetworkId, app.myFleetRole])}
          <FleetAuthenticator />
        {/key}
      </section>
    {/if}
  {:else}
    <section>
      <h3>{library.securityScope ? "Fleet PIN" : "PIN for this device"}</h3>
      <p>
        {library.securityScope
          ? "This PIN protects Security, reports and fleet key access on updated fleet devices."
          : "This device is outside a fleet. Joining uses the fleet’s policy."} The lock screen is optional. Background
        services keep running.
      </p>
      {#if app.browserWorkspace && options.screenLock}
        <p>Closing the last AMS tab locks the web app. Use your device’s screen lock to protect your browser profile.</p>
      {/if}
      {#if !canManage}
        <p>Ask a fleet owner or manager to change lock settings.</p>
      {:else if pending}
        <h3>Save your recovery file</h3>
        <p>
          Keep this file safe. Anyone who has it can unlock AMS. Email it to yourself at a private, protected
          address in case you forget your PIN, or use a secure vault.
        </p>
        <button class="btn primary" disabled={downloading || busy} onclick={downloadRecovery}>
          {downloading ? "Download started" : recoveryDownload ? "Download again" : "Download recovery file"}
        </button>
        {#if recoveryDownload}
          <p role="status">Download requested. Look for <strong>{recoveryDownload}</strong> in Downloads or the folder you chose.</p>
        {/if}
        <label
          >Choose the saved file to activate your PIN
          <input
            type="file"
            disabled={busy}
            onchange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (f) void confirm(f);
            }}
          />
        </label>
        <button class="btn" onclick={clearDraft}>Cancel</button>
      {:else}
        <form
          onsubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {#if policy}
            <label
              >Current PIN<input
                bind:this={currentInput}
                aria-invalid={missingCredential}
                oninput={() => missingCredential = false}
                type="password"
                autocomplete="off"
                inputmode="numeric"
                maxlength="12"
                bind:value={current}
              /></label
            >
            {#if missingCredential}
              <p role="alert">Enter your current PIN or choose your recovery file.</p>
            {/if}
            <details>
              <summary>Use recovery file instead</summary>
              <input
                type="file"
                aria-label="Current recovery file"
                onchange={async (e) => {
                  const f = e.currentTarget.files?.[0];
                  recovery = f && f.size <= 1024 ? await f.text() : "";
                  if (recovery) missingCredential = false;
                }}
              />
            </details>
          {/if}
          {#if !removing}
            {#if !policy || changing}
              <label
                >New PIN · 4–12 digits<input
                  type="password"
                  autocomplete="new-password"
                  inputmode="numeric"
                  maxlength="12"
                  bind:value={pin}
                /></label
              >
              <label
                >Confirm PIN<input
                  type="password"
                  autocomplete="new-password"
                  inputmode="numeric"
                  maxlength="12"
                  bind:value={repeat}
                /></label
              >
            {/if}
            <label class="check"><input type="checkbox" bind:checked={options.screenLock}/>Use the AMS lock screen</label>
            {#if options.screenLock}
            <label
              >Lock after AMS is idle<select bind:value={options.idle}>
                {#each idleOptions as n}<option value={n}>{duration(n)}</option>{/each}
              </select></label
            >
            {/if}
            <label
              >Wrong attempts before lockout<select bind:value={options.attempts}>
                {#each [4, 5, 6, 7, 8, 9, 10, 11, 12] as n}<option value={n}>{n}</option>{/each}
              </select></label
            >
            <label
              >Lockout duration<select bind:value={options.minutes}>
                {#each blockOptions as n}<option value={n}>{duration(n)}</option>{/each}
              </select></label
            >
            <p>
              Failed unlocks report device, connection and support details to your fleet. Ask each device to
              include still images below.
            </p>
            <label class="check"
              ><input type="checkbox" bind:checked={options.screen} />Request screen access</label
            >
            <label class="check"
              ><input type="checkbox" bind:checked={options.camera} />Request camera access</label
            >
          {:else}
            <p>Remove PIN protection from all devices in this fleet?</p>
          {/if}
          <div class="buttons">
            <button class="btn primary" type="submit" disabled={busy}
              >{removing
                ? "Confirm removal"
                : !policy || changing
                  ? "Create recovery file"
                  : "Save settings"}</button
            >
            {#if policy && !changing && !removing}
              <button class="btn" type="button" onclick={() => (changing = true)}>Change PIN</button>
              <button class="btn" type="button" onclick={() => (removing = true)}>Remove PIN</button>
            {:else if policy}
              <button class="btn" type="button" onclick={clearDraft}>Cancel</button>
            {/if}
          </div>
        </form>
      {/if}
    </section>
  {/if}

  {#if error || status || guard.warning}<p role="status">{error || status || guard.warning}</p>{/if}
  {#if policy && (policy.screen || policy.camera)}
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
  {#if !settings}
    <section>
      <h3>Failed unlocks</h3>
      <p>Last 16 reports per device. Activity shows what AMS could see when the attempt failed.</p>
      {#if selected && !incident}<p>This report is no longer available.</p>{/if}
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
            <button class="btn small" onclick={() => incident && original(incident)}>Save local images</button
            >
          {/if}
          <button class="btn small" onclick={() => (selected = "")}>Close details</button>
        </article>
      {/if}
      {#each library.incidents as event (event.id)}
        <button class="report" aria-pressed={selected === event.id} onclick={() => (selected = event.id)}>
          <Icon name="lock" /><strong>{event.device}</strong>
          <span>{event.until ? "Locked out" : event.action ? pinActions[event.action] + " failed" : "Failed unlock"} · {date(event.at)}</span>
          <Icon name="next" />
        </button>
      {:else}<p>No failed unlocks recorded.</p>{/each}
    </section>
  {/if}
  {/if}
</div>

<style>
  .gate {max-width:32rem; margin:1rem auto;}
  .gate .summary {padding:0;border:none;}
  .seal.optional {background:var(--surface-2);color:var(--accent-ink);}
  .authenticator { container-type: inline-size; }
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
  .check {
    justify-content: flex-start;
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
  input[type="checkbox"] {
    width: 20px;
    height: 20px;
  }
  .access {
    border-top: 1px solid var(--line);
    padding-top: 0.85rem;
  }
  .buttons {
    margin-top: 0.5rem;
  }
  form label:not(.check) {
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
</style>
