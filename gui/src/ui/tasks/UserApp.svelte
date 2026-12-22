<script lang="ts">
  import { app } from "../../store.svelte";
  import { appIcon } from "../../fleet-apps";
  import { onDestroy, untrack, type Snippet } from "svelte";
  import type { AppSurface } from "../../app-host";
  import type { Installation } from "../../fleet-apps";
  import AppIcon from "./AppIcon.svelte";
  import AppRoom from "./AppRoom.svelte";

  let {
    record,
    surface,
    details,
    serviceRequest,
    serviceReady,
    settings,
  }: {
    record: Installation;
    surface: AppSurface;
    details: Snippet;
    serviceRequest: Snippet;
    serviceReady: boolean;
    settings: Snippet;
  } = $props();
  const def = $derived(record.app);
  let input = $state(""),
    error = $state(""),
    busy = $state(false);
  let draft = $state(untrack(() => surface.draft?.read() ?? ""));
  let saved = $state(false),
    preview = $state("");
  const abort = new AbortController();
  onDestroy(() => abort.abort());
  $effect(() => {
    if (!serviceReady || !surface.service) preview = "";
  });
  async function useService() {
    if (!serviceReady || !surface.service || !surface.service.action || busy) return;
    busy = true;
    error = "";
    try {
      preview = await surface.service.use(abort.signal);
    } catch (err) {
      error = String(err);
    } finally {
      busy = false;
    }
  }
  async function copyDraft() {
    try {
      await surface.draft?.copy();
    } catch {
      error = "Select the draft and copy it manually.";
    }
  }
  function updateDraft(text: string) {
    draft = text;
    try {
      surface.draft?.write(text);
      saved = true;
      error = "";
    } catch {
      saved = false;
      error = "Could not save this draft on this device.";
    }
  }
  async function edit(id: string, value: { text: string; done: boolean } | null, adding = false) {
    busy = true;
    error = "";
    try {
      if (surface.kind === "checklist") await surface.edit(id, value);
      if (adding) input = "";
    } catch (err) {
      error = String(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="work">
  <header data-pull-refresh>
    <AppIcon id={appIcon(def)} size={42} />
    <div>
      {#if app.appWindow}<h1>{def.name}</h1>{/if}
      <small>{def.description}</small>
    </div>
    {@render settings()}
  </header>
  {@render details()}
  {#if surface.kind === "checklist"}
    <form
      onsubmit={(event) => {
        event.preventDefault();
        if (input.trim()) void edit(crypto.randomUUID(), { text: input.trim(), done: false }, true);
      }}
    >
      <input
        aria-label="New item"
        placeholder="Add an item for your fleet"
        bind:value={input}
        maxlength="240"
        disabled={busy}
      />
      <button class="btn primary" disabled={busy || !input.trim()}>Add</button>
    </form>
    {#each surface.rows as row (row.id)}
      <div class="entry">
        <label class:done={row.done}
          ><input
            type="checkbox"
            checked={row.done}
            disabled={busy}
            onchange={() => edit(row.id, { text: row.text, done: !row.done })}
          />{row.text}</label
        >
        <button
          class="btn small"
          disabled={busy}
          aria-label={"Remove " + row.text}
          onclick={() => edit(row.id, null)}>Remove</button
        >
      </div>
    {:else}<p>Your fleet’s list is empty.</p>{/each}
  {:else if surface.kind === "room"}
    <AppRoom {record} startRoom={surface.start} />
  {:else if serviceReady}
    {#if surface.draft}
      <label
        >Draft on this device
        <textarea rows="6" maxlength="65536" value={draft} oninput={(e) => updateDraft(e.currentTarget.value)}
        ></textarea>
      </label>
      <button class="btn small" disabled={!draft} onclick={copyDraft}>Copy draft</button>
      <small>{saved ? "Saved locally. " : ""}Your draft stays here until you copy it into the service.</small>
    {/if}
    <h2>Server</h2>
    {#if record.binding}<p>{record.binding.host} · {record.binding.site}</p>{/if}
    {#if surface.service}
      {@const service = surface.service}
      <strong>{service.title}</strong>
      <p>{service.detail} · {service.status}</p>
      {#if service.action}
        <button class="btn primary" disabled={busy} onclick={useService}>{service.action}</button>
        {#if preview}<p>{preview}</p>{/if}
      {:else}
        <p>Service unavailable on this device.</p>
      {/if}
    {:else if surface.available}
      {@render serviceRequest()}
    {:else if record.binding}
      <p>Server unavailable. Check the host and its grant in Sharing.</p>
    {:else}
      <p>Open App settings to choose a service.</p>
    {/if}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
  .work {
    max-width: 44rem;
    padding: clamp(1em, 4cqw, 2.5em);
    margin: auto;
    font-size: 1.1em;
    overflow-wrap: anywhere;
  }
  header,
  form,
  .entry,
  .entry label {
    display: flex;
    align-items: center;
    gap: 0.9em;
  }
  h1 {
    font-size: 1.4em;
    margin: 0;
  }
  header div {
    min-width: 0;
  }
  header {
    margin-bottom: 1.6em;
  }
  small,
  p {
    color: var(--ink-soft);
  }
  .entry {
    padding: 0.7em 0;
    border-bottom: 1px solid var(--line);
  }
  .entry label,
  form input {
    min-width: 0;
    flex: 1;
  }
  .done {
    text-decoration: line-through;
    color: var(--ink-soft);
  }
  form input,
  textarea {
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    padding: 0.8em;
    border-radius: 0.6em;
    font: inherit;
  }
  textarea {
    width: 100%;
    display: block;
    margin: 0.5em 0;
  }
  [role="alert"] {
    color: var(--warn);
  }
</style>
