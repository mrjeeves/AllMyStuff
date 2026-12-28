<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { AppLibrary } from "../app-library.svelte";
  import { deviceLock as guard } from "../device-lock.svelte";
  import { notifications } from "../notifications.svelte";
  import { app } from "../store.svelte";
  import { appPinStatus, isMobile, isTauri, onApps, onOwned } from "../tauri";
  import { desktopProgress, desktopStartupMs } from "../refresh-flow";
  import RefreshProgress from "./RefreshProgress.svelte";
  import { firstFrameReady, watchInitialPin } from "../window-security";
  import Icon from "./tasks/Icon.svelte";

  let { library, mainWindow }: { library: AppLibrary; mainWindow: boolean } = $props();
  let dialog: HTMLDialogElement;
  let pin = $state(""),
    error = $state(""),
    busy = $state(false);
  let field = $state<HTMLInputElement>();
  let initial = $state(true);
  const desktop = isTauri() && !isMobile();
  let expired = $state(false);
  onMount(() => {
    if (!desktop) return;
    const timer = setTimeout(() => expired = true, Math.max(0, desktopStartupMs - performance.now()));
    return () => clearTimeout(timer);
  });
  let unprotectedScope = $state<string | null>(null);
  let slow = $state(false);
  $effect(() => {
    if (library.ready) {
      initial = false;
      unprotectedScope = null;
      return;
    }
    if (!initial || !isTauri()) return;
    return watchInitialPin(appPinStatus, onApps, onOwned, scope => { unprotectedScope = scope; });
  });
  const confirmed = $derived(unprotectedScope !== null && !library.policy && !library.error &&
    (!app.fleetNetworkId || app.fleetNetworkId === unprotectedScope));
  const pending = $derived((!library.ready && !confirmed) || library.policy !== guard.policy);
  const blocked = $derived(pending || guard.locked);
  const starting = $derived(desktop && initial && !expired && pending && !library.error);
  $effect(() => {
    if (!pending) { slow = false; return; }
    const timer = setTimeout(() => { slow = true; }, starting ? 500 : 2000);
    return () => clearTimeout(timer);
  });
  $effect(() => {
    const policy = library.policy;
    return untrack(() => guard.watch(library, policy));
  });
  $effect(() => {
    if (mainWindow && library.ready && !notifications.loading) guard.announce(library);
  });
  $effect(() => {
    if (blocked) {
      if (!dialog.open) dialog.showModal();
      field?.focus();
    } else {
      pin = error = "";
      dialog.close();
    }
    if (!pending || slow || library.error) firstFrameReady();
  });

  // A modal makes other windows' equivalent documents inert independently.
  // Suppress global keyboard handlers as well, including console forwarding.
  onMount(() => {
    const intercept = (e: KeyboardEvent) => {
      if (!blocked) return;
      e.stopImmediatePropagation();
      if (!dialog.contains(e.target as Node) || e.key === "Escape") e.preventDefault();
      if (e.key === "Enter" && e.target === field) {
        e.preventDefault();
        void unlock();
      }
    };
    const top = new MutationObserver((changes) => {
      if (!blocked || !dialog.open) return;
      // A new modal from a background event must not take the top layer.
      if (
        changes.some(({ target }) => target instanceof HTMLDialogElement && target !== dialog && target.open)
      ) {
        dialog.close();
        dialog.showModal();
        field?.focus();
      }
    });
    top.observe(document.body, { attributes: true, subtree: true, attributeFilter: ["open"] });
    window.addEventListener("keydown", intercept, true);
    window.addEventListener("keyup", intercept, true);
    return () => {
      top.disconnect();
      window.removeEventListener("keydown", intercept, true);
      window.removeEventListener("keyup", intercept, true);
    };
  });

  async function unlock(file?: File) {
    if (busy || (!file && (guard.remaining || !pin))) return;
    busy = true;
    error = "";
    const input = pin;
    pin = "";
    try {
      if (file && file.size > 1024) throw Error("Choose an AMS recovery file.");
      await guard.authenticate(file ? await file.text() : input, !!file);
    } catch (e) {
      error = String(e).replace(/^Error: /, "");
    } finally {
      busy = false;
      field?.focus();
    }
  }
</script>

<dialog bind:this={dialog} class="lock" class:pending={pending && !slow && !library.error}
  class:starting={starting && slow} aria-label={starting ? "Starting AllMyStuff" : undefined}
  aria-labelledby={starting ? undefined : "pin-title"} oncancel={(e) => e.preventDefault()}>
  {#if pending}
    {#if starting && slow}
      <RefreshProgress startup={desktopProgress(app.backendConnected, app.localId !== "this")} />
    {:else if library.error || slow}
      <h2 id="pin-title">{library.error ? "Couldn’t load this device’s settings" : "Waiting for AllMyStuff…"}</h2>
      {#if library.error}<p>{library.error}</p>{/if}
      <button class="btn" onclick={() => location.reload()}>Retry</button>
    {/if}
  {:else if guard.locked}
    <div class="lock-icon"><Icon name="lock" size={34} /></div>
    <h2 id="pin-title">AllMyStuff is locked</h2>
    {#if guard.cameras.sources.length}<p>
        Incident capture on · {guard.cameras.sources.map((s) => s.kind).join(" + ")}
      </p>{/if}
    {#if guard.remaining}
      <p role="status">
        Try again in {Math.floor(guard.remaining / 60)}:{String(guard.remaining % 60).padStart(2, "0")}
      </p>
    {:else}
      <form
        onsubmit={(e) => {
          e.preventDefault();
          void unlock();
        }}
      >
        <input
          type="password"
          inputmode="numeric"
          autocomplete="off"
          aria-label="Fleet PIN"
          placeholder="Fleet PIN"
          maxlength="12"
          bind:this={field}
          bind:value={pin}
          disabled={busy}
        />
        <button type="submit" class="btn primary" disabled={busy || !pin}>Unlock</button>
      </form>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    <details open={!!guard.remaining}>
      <summary>Use a recovery file</summary>
      <input
        type="file"
        aria-label="Recovery file"
        disabled={busy}
        onchange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (f) void unlock(f);
        }}
      />
    </details>
  {/if}
</dialog>

<style>
  .lock {
    position: fixed;
    inset: 0;
    margin: auto;
    width: min(24rem, 94vw);
    max-height: 95dvh;
    padding: 1.6rem;
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    border-radius: 1.35rem;
    text-align: center;
  }
  .lock::backdrop {
    background: radial-gradient(ellipse at top, #351b35, #0a0915 75%);
  }
  /* Keep the document inert until the node answers, without flashing a
     second dialog or briefly painting private content on a cold launch. */
  .lock.starting {
    width: fit-content;
    max-width: 100vw;
    text-align: left;
    outline: none;
  }
  .lock.pending, .lock.starting {
    background: transparent;
    border: none;
    box-shadow: none;
    padding: 0;
  }
  .lock.pending::backdrop { background: var(--bg, #0a0915); }
  .lock-icon {
    color: #ff80c4;
    margin-bottom: 0.75rem;
  }
  h2,
  p {
    margin: 0;
  }
  p,
  form,
  details {
    margin-top: 1rem;
  }
  form {
    display: grid;
    gap: 0.7rem;
  }
  input {
    width: 100%;
    min-height: 44px;
    text-align: center;
  }
  .lock-icon {
    display: inline-flex;
    background: var(--accent-soft);
    padding: 1rem;
    border-radius: 50%;
  }
  .btn {
    justify-content: center;
    min-height: 46px;
  }
  input[type="password"] {
    font-size: 1.2rem;
    letter-spacing: 0.12em;
    border: 1px solid var(--line-strong);
    border-radius: 0.8rem;
    background: var(--surface-2);
    color: var(--ink);
    min-height: 50px;
  }
  input[type="password"]:focus {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  input[type="file"] {
    margin-top: 0.5rem;
    font-size: 0.85rem;
  }
  summary {
    color: var(--accent-ink);
    font-size: 0.9rem;
    cursor: pointer;
  }
  :global(body:has(dialog.lock[open]) dialog:not(.lock)) {
    visibility: hidden !important;
  }
  :global(body:has(dialog.lock[open]) dialog:not(.lock)::backdrop) {
    background: transparent;
    pointer-events: none;
  }
</style>
