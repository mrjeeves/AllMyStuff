<script lang="ts">
  // Always On: keep this machine on the mesh without the app open (an OS
  // background service: systemd / launchd / the Windows SCM), and keep the app
  // itself a click away in the tray (close / minimize to the notification area
  // or menu bar). The service half delegates to `allmystuff service …`; the
  // window half persists a backend-owned preference the native close/minimize
  // handler reads.
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { isTauri } from "../../tauri";
  import AlwaysOnIllustration from "./AlwaysOnIllustration.svelte";

  let { featureView = false }: { featureView?: boolean } = $props();
  const web = !isTauri();
  const svc = $derived(app.serviceInfo);
  const wb = $derived(app.windowBehavior);
  const busy = $derived(app.serviceBusy);

  const loaded = $derived(svc != null);
  // All three desktop OSes have a service layer, so `supported` reflects the
  // platform. The GUI manages the service in-process (no separate CLI), so
  // there's no "can't reach the tool" state: it's just supported or not.
  const supported = $derived(svc?.supported === true);
  const unsupported = $derived(loaded && svc?.supported !== true);
  const reachable = $derived(supported);
  const installed = $derived(svc?.installed === true);
  const running = $derived(svc?.running === true);
  const enabled = $derived(svc?.enabled === true);

  // Platform-aware wording so the copy reads right on each OS: derived from
  // the CLI's reported manager when we have it, else from the platform.
  const isMac = $derived(svc?.platform === "macos");
  const trayWord = $derived(isMac ? "menu bar" : "system tray");
  const startsWhen = $derived(svc?.scope === "system" ? "boot" : "login");
  const serviceKind = $derived(
    svc?.manager === "windows-service" || svc?.platform === "windows"
      ? "Windows"
      : svc?.manager === "launchd" || svc?.platform === "macos"
        ? "launchd"
        : svc?.manager === "systemd" || svc?.platform === "linux"
          ? "systemd"
          : "background",
  );
  const statusWord = $derived(
    !reachable ? "Unavailable" : !installed ? "Off" : running ? "Running" : "Stopped",
  );

  const autostartOn = $derived(app.autostartEnabled === true);

  let armedUninstall = $state(false);
  function uninstall() {
    if (armedUninstall) {
      armedUninstall = false;
      void app.uninstallService();
    } else {
      armedUninstall = true;
      setTimeout(() => (armedUninstall = false), 3500);
    }
  }

  function platformLabel(p?: string): string {
    return p === "windows" ? "Windows" : p === "macos" ? "macOS" : p === "linux" ? "Linux" : "this system";
  }

  onMount(() => {
    void app.loadServiceStatus();
    void app.loadWindowBehavior();
    void app.loadAutostart();
  });
</script>

<div class="section" class:feature-view={featureView}>
  {#if !featureView}
    <h3>Always On</h3>
  {/if}

  <AlwaysOnIllustration platform={svc?.platform} systemService={svc?.scope === "system"} />

  {#if web}
    <section class="block">
      <p class="notice">
        These controls live in the desktop app: this is the in-browser preview.
      </p>
    </section>
  {:else}
    <div class="controls">
      <!-- Background service -->
      <section class="block">
        <div class="row">
          <div class="grow">
            <div class="title">Run as a background service</div>
            <div class="hint">
              The {serviceKind} service keeps this device available after the app quits.
            </div>
          </div>
          <span class="pill" class:on={running} class:idle={installed && !running}>{statusWord}</span>
        </div>

        {#if !loaded}
          <p class="fineprint">Reading service status…</p>
        {:else if unsupported}
          <p class="fineprint">
            A background service isn't available on {platformLabel(svc?.platform)}: you can still run
            <code>allmystuff serve</code> by hand.
          </p>
        {:else if !installed}
          <div class="actions">
            <button class="btn primary" disabled={busy} onclick={() => app.installService()}>
              {busy ? "Installing…" : "Install as a service"}
            </button>
          </div>
          {#if svc?.needs_privilege}
            <p class="fineprint">Windows will ask for administrator approval to install it.</p>
          {/if}
        {:else}
          <div class="actions">
            {#if running}
              <button class="btn" disabled={busy} onclick={() => app.stopService()}>Stop</button>
              <button class="btn" disabled={busy} onclick={() => app.restartService()}>Restart</button>
            {:else}
              <button class="btn primary" disabled={busy} onclick={() => app.startService()}>Start</button>
            {/if}
            <button class="btn danger" class:armed={armedUninstall} disabled={busy} onclick={uninstall}>
              {armedUninstall ? "Click to confirm" : "Uninstall"}
            </button>
          </div>
          <div class="meta">
            <span>Starts at {startsWhen}: <b>{enabled ? "yes" : "no"}</b></span>
            <span>Status: <b>{running ? "running" : "stopped"}</b></span>
          </div>
        {/if}
      </section>

      <!-- Startup -->
      <section class="block">
        <div class="title">Startup</div>
        <label class="toggle">
          <input
            type="checkbox"
            checked={autostartOn}
            onchange={(e) => app.setAutostart(e.currentTarget.checked)}
          />
          <span>
            <b>Start with computer</b>
            <span class="hint">Launch AllMyStuff automatically when you log in.</span>
          </span>
        </label>
        <label class="toggle" class:disabled={!autostartOn}>
          <input
            type="checkbox"
            checked={wb?.start_minimized ?? false}
            disabled={!autostartOn}
            onchange={(e) => app.setWindowBehavior({ start_minimized: e.currentTarget.checked })}
          />
          <span>
            <b>Start minimized</b>
            <span class="hint">
              Open in the {trayWord} instead of showing the window.
            </span>
          </span>
        </label>
      </section>

      <!-- Window behaviour -->
      <section class="block">
        <div class="title">Window</div>
        <label class="toggle">
          <input
            type="checkbox"
            checked={wb?.close_to_tray ?? false}
            onchange={(e) => app.setWindowBehavior({ close_to_tray: e.currentTarget.checked })}
          />
          <span>
            <b>Closing keeps it running</b>
            <span class="hint">
              Close the window without quitting AllMyStuff.
            </span>
          </span>
        </label>
        <label class="toggle">
          <input
            type="checkbox"
            checked={wb?.minimize_to_tray ?? false}
            onchange={(e) => app.setWindowBehavior({ minimize_to_tray: e.currentTarget.checked })}
          />
          <span>
            <b>Minimize to the {trayWord}</b>
            <span class="hint">Minimizing hides the window to the {trayWord} instead of the taskbar.</span>
          </span>
        </label>
      </section>
    </div>
  {/if}
</div>

<style>
  .section {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }
  .feature-view .controls {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    gap: 0.8rem;
  }
  .section.feature-view .block {
    border: 1px solid var(--line);
    border-top-color: var(--accent);
    border-radius: var(--r-md);
    background: var(--surface);
    padding: 0.9rem;
  }
  h3 {
    margin: 0;
    font-size: calc(1.2 * var(--ui-font-unit, 1rem));
  }
  .block {
    border-top: 1px solid var(--line);
    padding: 0.9rem 0;
  }
  .block:first-of-type {
    border-top: none;
    padding-top: 0.2rem;
  }
  .row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
  }
  .grow {
    min-width: 0;
  }
  .title {
    font-size: calc(0.95 * var(--ui-font-unit, 1rem));
    font-weight: 600;
  }
  .hint {
    font-size: calc(0.78 * var(--ui-font-unit, 1rem));
    color: var(--ink-soft);
    margin: 0.2rem 0 0;
    line-height: 1.45;
    display: block;
  }
  .pill {
    flex-shrink: 0;
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
    font-weight: 700;
    padding: 0.2rem 0.55rem;
    border-radius: var(--r-pill);
    background: var(--surface-2);
    color: var(--ink-faint);
    white-space: nowrap;
  }
  .pill.on {
    background: var(--ok-soft, var(--surface-2));
    color: var(--ok);
  }
  .pill.idle {
    background: var(--warn-soft, var(--surface-2));
    color: var(--warn);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.9rem;
  }
  .danger {
    color: var(--danger);
    border-color: var(--danger);
  }
  .danger.armed {
    background: var(--danger);
    color: #fff;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 1.2rem;
    margin-top: 0.8rem;
    font-size: calc(0.8 * var(--ui-font-unit, 1rem));
    color: var(--ink-soft);
  }
  .fineprint {
    font-size: calc(0.76 * var(--ui-font-unit, 1rem));
    color: var(--ink-faint);
    margin: 0.5rem 0 0;
  }
  .notice {
    font-size: calc(0.82 * var(--ui-font-unit, 1rem));
    color: var(--ink-soft);
    background: var(--surface-2);
    border-radius: var(--r-sm);
    padding: 0.6rem 0.7rem;
    margin: 0.2rem 0 0;
    line-height: 1.45;
  }
  code {
    font-family: var(--mono);
    font-size: calc(0.78 * var(--ui-font-unit, 1rem));
    background: var(--surface-2);
    padding: 0.05rem 0.3rem;
    border-radius: var(--r-sm);
  }
  .toggle {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    cursor: pointer;
    margin-top: 0.7rem;
  }
  .toggle:first-of-type {
    margin-top: 0.4rem;
  }
  .toggle input {
    margin-top: 0.2rem;
  }
  .toggle.disabled {
    opacity: 0.55;
    cursor: default;
  }
</style>
