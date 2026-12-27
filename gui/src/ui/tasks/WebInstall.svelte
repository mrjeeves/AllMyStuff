<script lang="ts">
  import { tick, onDestroy } from "svelte";
  import { app } from "../../store.svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { Installation } from "../../fleet-apps";
  import { appIcon } from "../../fleet-apps";
  import { memberKey } from "../../app-layout";
  import { bytesLabel } from "../../app-bundle";
  import { installWeb, reviewWeb, type WebMode, type WebReview } from "../../web-install";
  import AppIcon from "./AppIcon.svelte";
  import { webPage } from "../../web-origin";
  import Icon from "./Icon.svelte";

  let { library, done }: { library: AppLibrary; done?: () => void } = $props();
  let dialog: HTMLDialogElement;
  let address = $state(""),
    problem = $state(""),
    waiting = $state(""),
    sync = $state(false);
  let review = $state.raw<WebReview>(),
    previous = $state.raw<Installation>();
  let mode = $state<WebMode>("online");
  const matching = $derived.by(() => {
    if (previous || review || !app.fleetNetworkId) return [];
    return library.installed.filter((item) => {
      if (!item.app.client?.url || !library.webSources.has(item.app.id)) return false;
      try {
        return webPage(item, address) !== item.app.client.url;
      } catch {
        return false;
      }
    });
  });
  async function savePage(item: Installation) {
    waiting = "Saving…";
    try {
      await library.saveWebPage(item, address);
      app.toast("ok", "Page saved in App Library");
      dialog.close();
      done?.();
    } catch (e) {
      problem = e instanceof Error ? e.message : "Couldn’t save this page.";
    } finally {
      waiting = "";
    }
  }
  let generation = 0;
  let pending = $state.raw<AbortController>();
  const committing = $derived(!!waiting && !pending);
  onDestroy(() => pending?.abort());
  export async function open(url = "", entry?: Installation, inspect = false) {
    pending?.abort();
    generation++;
    address = url;
    mode = entry?.app.page ? "offline" : "online";
    review = undefined;
    previous = entry;
    problem = waiting = "";
    sync = false;
    await tick();
    dialog.showModal();
    if (inspect) void check(mode);
  }
  async function check(choice: WebMode) {
    if (waiting) return;
    const current = ++generation;
    pending = new AbortController();
    waiting = choice === "offline" ? "Checking offline files…" : "Reading website…";
    problem = "";
    try {
      const result = await reviewWeb(library, address, choice, previous?.app.id, pending.signal);
      if (current !== generation || !dialog.open) return;
      review = result;
      mode = choice;
      sync = false;
    } catch (e) {
      if (current === generation) problem = e instanceof Error ? e.message : "Couldn’t read this website.";
    } finally {
      if (current === generation) {
        pending = undefined;
        waiting = "";
      }
    }
  }
  async function confirm() {
    if (!review || waiting) return;
    waiting = previous ? "Updating…" : "Installing…";
    problem = "";
    try {
      const result = await installWeb(library, review, sync);
      const record = library.installed.find((a) => a.app.id === result.id);
      if (record && !previous) library.reveal = memberKey(record);
      dialog.close();
      app.toast(
        result.warning ? "warn" : "ok",
        result.warning || result.name + (previous ? " updated" : " installed")
      );
      done?.();
    } catch (e) {
      problem = e instanceof Error ? e.message : "Couldn’t install this app.";
    } finally {
      waiting = "";
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-label="Install to Fleet"
  onclose={() => {
    generation++;
    pending?.abort();
    pending = undefined;
  }}
  oncancel={(e) => {
    if (committing) e.preventDefault();
  }}
>
  <div class="top">
    <strong
      >{previous ? "Check for updates" : app.fleetNetworkId ? "Install to Fleet" : "Install web app"}</strong
    >
    <button class="btn small" aria-label="Close" disabled={committing} onclick={() => dialog.close()}
      >×</button
    >
  </div>
  {#if !review}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void check(mode);
      }}
    >
      <label
        >Website<input
          required
          type="url"
          maxlength="512"
          placeholder="https://example.org/"
          autocapitalize="off"
          spellcheck={false}
          disabled={!!waiting || !!previous}
          bind:value={address}
        /></label
      >
      <small>Use a public address without a sign-in link. AMS checks the site without your cookies.</small>
      {#if matching.length}
        <small>Save this page for your fleet? It replaces the previous link for this app.</small>
        {#each matching as item}
          <button class="btn" type="button" disabled={!!waiting} onclick={() => savePage(item)}
            >Save page to {item.app.name}</button
          >
        {/each}
      {/if}
      <button class="btn primary" disabled={!!waiting || !address.trim()}>Review website</button>
    </form>
  {:else}
    {@const info = review.summary}
    <div class="identity">
      <AppIcon id={appIcon(review.entry.app)} size={54} />
      <div><strong>{info.name}</strong><small>{info.start}</small></div>
    </div>
    {#if info.warning}<p role="status">{info.warning}</p>{/if}
    {#if previous}
      <p>
        {info.changed
          ? "Update v" + previous.app.version + " to v" + info.version + " from this site?"
          : "You’re up to date."}
      </p>
      {#if info.changed && previous.app.page}<small
          >The new code can read this app’s saved data. Website access will turn off.</small
        >{/if}
    {:else}
      {#key problem}
        <label class="choice"
          ><input
            type="radio"
            name="delivery"
            checked={mode === "online"}
            disabled={!!waiting}
            onchange={() => check("online")}
          /><span>Open online<small>Use the browser chosen on this device. Change it in Browser settings.</small></span
          ></label
        >
        {#if info.offlineAvailable}
          <label class="choice"
            ><input
              type="radio"
              name="delivery"
              checked={mode === "offline"}
              disabled={!!waiting}
              onchange={() => check("offline")}
            /><span
              >Keep offline<small
                >{app.fleetNetworkId ? "Save a copy to your fleet." : "Save a copy here."} Live features may need
                the website.</small
              ></span
            ></label
          >
        {/if}
      {/key}
      {#if mode === "offline" && app.fleetNetworkId}
        <label class="choice"
          ><input type="checkbox" bind:checked={sync} disabled={!!waiting} />
          <span
            >Sync saves and files<small
              >Includes private app data. Turn this on for each device you use.</small
            ></span
          ></label
        >
      {/if}
    {/if}
    {#if info.bytes}<small>{bytesLabel(info.bytes)} · {info.files} files · Website access off</small>{/if}
    {#if !previous}<small
        >{app.fleetNetworkId ? "Private · Available to your fleet" : "Saved on this device"}</small
      >{/if}
    {#if info.changed}
      <button class="btn primary" disabled={!!waiting} onclick={confirm}
        ><Icon name="download" size={17} />
        {previous ? "Update app" : app.fleetNetworkId ? "Install to Fleet" : "Install app"}</button
      >
    {/if}
  {/if}
  {#if waiting}<p role="status">{waiting}</p>{/if}
  {#if problem}<p role="alert">{problem}</p>{/if}
</dialog>

<style>
  dialog {
    width: min(26rem, 94vw);
    max-height: 88dvh;
    overflow: auto;
    border-radius: 1.4rem;
    background: var(--surface);
    border: 1px solid var(--line);
    padding: 1.2rem;
    color: var(--ink);
    box-shadow: 0 1rem 4rem #0006;
  }
  dialog::backdrop {
    background: #040412a6;
    backdrop-filter: blur(5px);
  }
  dialog[open],
  form,
  label {
    display: grid;
    gap: 1rem;
  }
  .top,
  .identity,
  .choice {
    display: flex;
    align-items: center;
    gap: 0.85rem;
  }
  .top {
    justify-content: space-between;
    font-size: 1.15rem;
  }
  .identity {
    overflow-wrap: anywhere;
  }
  .choice {
    cursor: pointer;
    padding: 0.78rem;
    border-radius: 1rem;
    border: 1px solid var(--line);
    background: var(--bg);
  }
  .choice:has(input:checked) {
    border-color: var(--accent);
  }
  input[type="url"] {
    width: 100%;
    box-sizing: border-box;
    background: var(--surface);
    border: 1px solid var(--line);
    padding: 0.75rem;
    color: inherit;
    border-radius: 0.75rem;
    font-size: 1rem;
  }
  .choice input {
    width: 1.05rem;
    height: 1.05rem;
    flex: none;
    accent-color: var(--accent);
  }
  small {
    display: block;
    line-height: 1.4;
    opacity: 0.78;
    overflow-wrap: anywhere;
  }
  .btn.primary {
    min-height: 2.75rem;
    justify-content: center;
  }
  p {
    margin: 0;
    overflow-wrap: anywhere;
    font-size: 0.9rem;
  }
  [role="alert"] {
    color: var(--danger);
  }
</style>
