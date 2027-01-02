<script lang="ts">
  import { frame } from "../../window-frame.svelte";
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { alwaysOnStatus } from "../../always-on";
  import { isMobile, isTauri } from "../../tauri";
  import AlwaysOnIllustration from "./AlwaysOnIllustration.svelte";
  import Icon from "../tasks/Icon.svelte";

  let { serviceOnly = false }: { serviceOnly?: boolean } = $props();
  const desktop = isTauri();
  let copyStatus = $state("");
  async function copyFailure() {
    try {
      await navigator.clipboard.writeText(app.serviceError);
      copyStatus = "Copied";
    } catch { copyStatus = "Select the error text to copy it."; }
  }
  const svc = $derived(app.serviceInfo);
  const startup = $derived(app.autostartEnabled);
  const wb = $derived(app.windowBehavior);
  const busy = $derived(app.serviceBusy);
  const status = $derived(alwaysOnStatus(svc, startup));
  const tray = $derived(svc?.platform === "macos" ? "menu bar" : "system tray");
  const serviceLabels = {
    running: "Running", stopped: "Stopped", missing: "Not installed",
    unsupported: "Unavailable", unknown: "Unknown",
  };
  let reading = $state(false);
  let operation = $state("");
  let armed = $state(false);
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;

  async function refresh() {
    if (!desktop || reading) return;
    reading = true;
    try {
      if (serviceOnly) await app.loadServiceStatus();
      else await Promise.all([app.loadAlwaysOn(), app.loadWindowBehavior()]);
    }
    finally { reading = false; }
  }

  onMount(() => {
    void refresh();
    return () => clearTimeout(confirmTimer);
  });

  async function run(label: string, action: () => Promise<void>) {
    clearTimeout(confirmTimer);
    armed = false;
    copyStatus = "";
    operation = label;
    try { await action(); }
    finally { operation = ""; }
  }

  async function toggleStartup(input: HTMLInputElement) {
    const enabled = input.checked;
    // Keep the switch at the last confirmed state until the OS accepts the change.
    input.checked = !enabled;
    await app.setAutostart(enabled);
    input.checked = app.autostartEnabled === true;
  }

  function uninstall() {
    if (armed) void run("Uninstalling…", () => app.uninstallService());
    else {
      armed = true;
      confirmTimer = setTimeout(() => armed = false, 3500);
    }
  }
</script>

<div class="section">
  <header>
    <h3>{serviceOnly ? "Always On service" : "Always On"}</h3>
    {#if desktop}
      <button class="btn small" disabled={reading || busy || app.autostartBusy} onclick={refresh}>
        <Icon name="refresh" size={14}/>{reading ? "Checking…" : "Refresh"}
      </button>
    {/if}
  </header>
  {#if !desktop}
    <p>Open Settings → Always On in the desktop app to manage startup and the background service.</p>
  {:else}
    {#if !serviceOnly}
    <div class="summary" data-always-on={status.severity} aria-live="polite">
      <div class="art"><AlwaysOnIllustration severity={status.severity}/></div>
      <div>
        {#if status.running}
          <h4>Reachable after you quit</h4>
          <p>{status.warning ?? "Authorized devices can still connect while this PC is awake and online."}</p>
        {:else if status.offline}
          <h4>Other devices lose access when you quit</h4>
          <p>{status.state === "missing" ? "Install" : status.manual ? "Reinstall" : "Start"} the service to keep files, shared services and remote control available while this PC is awake and online.</p>
        {:else}
          <h4>{reading ? "Checking this computer…" : "Service status unavailable"}</h4>
          <p>Keep AllMyStuff open until you can confirm the service is running.</p>
        {/if}
      </div>
    </div>

    {/if}
    <section class="settings">
      <div class="setting">
        <div class="row">
          <h4>Run as a service</h4>
          <span class="status" class:on={status.running && !operation} class:warn={status.offline && !operation}>
            {operation || (reading && !svc ? "Checking…" : serviceLabels[status.state])}
          </span>
        </div>
        {#if status.state === "unsupported"}
          <p>AllMyStuff can’t manage a background service on this system.</p>
        {:else if status.state === "unknown"}
          <p>{reading ? "Reading the system service settings…" : "Choose Refresh to check the service again."}</p>
        {:else}
          {#if status.manual}
            <p class="warn">Automatic service startup is off. Reinstall to enable it at {status.automatic}. This may briefly interrupt connections.</p>
          {:else if svc?.scope === "system"}
            <p>The service {svc?.enabled === true ? "starts" : "can start"} when Windows boots, before anyone signs in.</p>
          {:else if svc?.platform === "macos"}
            <p>The service runs from sign-in until you sign out of macOS.</p>
          {:else}
            <p>The service starts at sign-in. With user lingering enabled, it can start at boot and stay on after sign-out.</p>
          {/if}
          <div class="service-actions">
            {#if status.state === "missing" || status.manual}
              <button class="btn primary small" disabled={busy || reading}
                onclick={() => run("Installing…", () => app.installService())}>
                {status.manual ? "Reinstall & enable" : "Install service"}
              </button>
              {#if svc?.needs_privilege}<small>Requires administrator approval</small>{/if}
            {/if}
            {#if svc?.installed && (!serviceOnly || !status.running)}
              {#if status.running}
                <button class="btn small" disabled={busy || reading} onclick={() => run("Stopping…", () => app.stopService())}>Stop</button>
                <button class="btn small" disabled={busy || reading} onclick={() => run("Restarting…", () => app.restartService())}>Restart</button>
              {:else}
                <button class="btn small" class:primary={!status.manual} disabled={busy || reading}
                  onclick={() => run("Starting…", () => app.startService())}>{status.manual ? "Start once" : "Start service"}</button>
              {/if}
              {#if !serviceOnly}<button class="btn small remove" class:armed disabled={busy || reading} onclick={uninstall}>
                {armed ? "Confirm uninstall" : "Uninstall"}
              </button>{/if}
            {/if}
          </div>
        {/if}
        {#if app.serviceError}
          <div class="failure" role="alert">
            <strong>Always On needs attention</strong>
            <p>{app.serviceError}</p>
            <p>Refresh the status first. If the service is installed but stopped, try Start service.
              {#if svc?.needs_privilege}Approve the administrator prompt when you retry.{/if}
              If it fails again, copy the error for Support.</p>
            <button class="btn small" onclick={copyFailure}>Copy error</button> {copyStatus}
          </div>
        {/if}
      </div>

      {#if !serviceOnly}
      <label class="setting row">
        <span>
          <b>Start with computer</b>
          <span class="hint">Open the AllMyStuff app automatically when you sign in.</span>
        </span>
        <span class="switch">
          <span class:on={startup} class:warn={startup === false}>
            {app.autostartBusy || (reading && startup == null) ? "…" : startup == null ? "Unknown" : startup ? "On" : "Off"}
          </span>
          <input type="checkbox" role="switch" aria-label="Start with computer" checked={startup === true}
            disabled={app.autostartBusy || startup == null || reading}
            onchange={e => toggleStartup(e.currentTarget)} />
        </span>
      </label>
      {/if}
    </section>

    {#if !serviceOnly}
    <p class="security">Remote screen access still requires signing in to the OS.</p>

    <section class="window">
      <h4>Window behavior</h4>
      {#if !isMobile()}
      <label class="row">
        <span>Reopen windows<span class="hint">Restore the app windows you left open when AllMyStuff restarts on this computer. Calls and remote sessions stay closed.</span></span>
        <input type="checkbox" role="switch" aria-label="Reopen windows" checked={wb?.reopen_windows ?? true} disabled={!wb}
          onchange={e => app.setWindowBehavior({ reopen_windows: e.currentTarget.checked })} />
      </label>
      {/if}
      <label class="row" class:disabled={!startup}>
        <span>Start minimized<span class="hint">{startup ? "Open quietly in the " + tray + "." : "Turn on Start with computer to use this."}</span></span>
        <input type="checkbox" role="switch" aria-label="Start minimized" checked={wb?.start_minimized ?? false} disabled={!wb || !startup}
          onchange={e => app.setWindowBehavior({ start_minimized: e.currentTarget.checked })} />
      </label>
      <label class="row">
        <span>Keep running when I close the window<span class="hint">Hide the app in the {tray}. Choose Quit there to exit.</span></span>
        <input type="checkbox" role="switch" aria-label="Keep running when I close the window" checked={wb?.close_to_tray ?? false} disabled={!wb}
          onchange={e => app.setWindowBehavior({ close_to_tray: e.currentTarget.checked })} />
      </label>
      <label class="row">
        Minimize to the {tray}
        <input type="checkbox" role="switch" aria-label={"Minimize to the " + tray} checked={wb?.minimize_to_tray ?? false} disabled={!wb}
          onchange={e => app.setWindowBehavior({ minimize_to_tray: e.currentTarget.checked })} />
      </label>
      {#if frame.available}
        <label class="row">
          <span>Use system title bars<span class="hint">Use a separate system title bar. Quit and reopen AllMyStuff to apply.</span></span>
          <input type="checkbox" role="switch" aria-label="Use system title bars" checked={wb?.system_title_bars ?? false} disabled={!wb}
            onchange={e => app.setWindowBehavior({ system_title_bars: e.currentTarget.checked })} />
        </label>
      {/if}
    </section>
    {/if}
  {/if}
</div>

<style>
  .section { display:grid; grid-template-columns:minmax(0,1fr); gap:.82rem; container-type:inline-size;
    font-size:calc(.91 * var(--ui-font-unit,1rem)); }
  header,.row,.summary,.service-actions,.switch,.status { display:flex; align-items:center; gap:.6rem; }
  header,.row { justify-content:space-between; }
  header { padding-right:1.6rem; }
  h3,h4,p { margin:0; }
  h3 { font-size:1.35em; }
  h4,b { font-size:1.04em; font-weight:700; }
  p,.hint,small { color:var(--ink-soft); font-size:.88em; line-height:1.4; }
  .hint,p { display:block; margin-top:.2em; }
  .summary { padding:1em; gap:1.05em; border-radius:var(--r-lg);
    border:1px solid color-mix(in srgb,var(--always-on-color) 22%,var(--line));
    background:radial-gradient(ellipse 85% 170% at 0 105%,color-mix(in srgb,var(--always-on-color) 12%,transparent),transparent),
      var(--surface-2); }
  .art { width:22%; max-width:7.5em; flex:none; }
  .summary h4 { font-size:1.12em; }
  .settings { border:1px solid var(--line-strong); border-radius:var(--r-md); background:var(--surface-2); }
  .setting { padding:.92em 1em; }
  .setting + .setting, .window .row + .row { border-top:1px solid var(--line); }
  .service-actions { flex-wrap:wrap; gap:.48em; margin-top:.72em; }
  .service-actions small { font-size:.8em; }
  .remove { margin-left:auto; color:var(--ink-soft); }
  .remove:hover,.armed { color:var(--danger); border-color:var(--danger); }
  .status,.switch { font-size:.83em; font-weight:650; color:var(--ink-soft); }
  .status { gap:.4em; }
  .status::before { content:""; width:.52em; height:.52em; border-radius:50%; background:currentColor; }
  .on { color:var(--ok); }
  .warn { color:var(--warn); }
  .failure { margin-top:.75em; padding:.75em; border:1px solid var(--warn); border-radius:var(--r-sm); overflow-wrap:anywhere; user-select:text; }
  .failure strong { color:var(--warn); }
  .failure button { margin-top:.5em; }
  .security { margin:0 .2em; font-size:.82em; }
  .window { margin-top:.2em; }
  .window h4 { margin-bottom:.2em; }
  .window .row { padding:.6em 1em .6em .12em; font-size:.94em; font-weight:550; }
  .window .hint { font-weight:400; }
  label,input { cursor:pointer; }
  label.disabled { color:var(--ink-soft); cursor:default; }
  input { appearance:none; margin:0; width:2.35rem; height:1.31rem; flex:none; border-radius:2rem;
    background:var(--bg); border:1px solid var(--line-strong); display:grid; align-content:center; padding:0 .16rem; }
  input::before { content:""; width:.86rem; height:.86rem; border-radius:50%; background:var(--ink-soft); }
  input:checked { background:var(--ok-soft); border-color:var(--ok); }
  input:checked::before { justify-self:end; background:var(--ok); }
  input:hover:enabled { border-color:var(--accent-ink); }
  input:focus-visible { outline:2px solid var(--accent-ink); outline-offset:3px; }
  input:disabled { opacity:.48; cursor:default; }
  @container (max-width: 28rem) {
    .summary { flex-direction:column; align-items:start; gap:.55em; }
    .art { width:6em; }
    .setting .row,.service-actions { flex-wrap:wrap; }
    .remove { margin-left:0; }
    .setting.row { flex-wrap:wrap; }
  }
</style>
