<script lang="ts">
  import { untrack } from "svelte";
  import { app } from "../../store.svelte";
  import { setWindowTitle } from "../../tauri";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { Installation } from "../../fleet-apps";
  import type { Item } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import TaskDetail from "./TaskDetail.svelte";
  import AppRoom from "./AppRoom.svelte";

  let { library, record, service }: { library: AppLibrary; record: Installation; service?: Item } = $props();
  const def = $derived(record.app);
  const rows = $derived(library.lists.get(def.id) ?? []);
  let input = $state(""),
    error = $state(""),
    busy = $state(false);
  const draftKey = untrack(() => "ams.app.draft.v1:" + JSON.stringify([app.localId, app.fleetNetworkId, def.id]));
  function readDraft() {
    try {
      return localStorage.getItem(draftKey) ?? "";
    } catch {
      return "";
    }
  }
  let draft = $state(readDraft());
  let saved = $state(false);
  let approved = $state(false);
  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(draft);
      app.toast("ok", "Draft copied");
    } catch {
      error = "Select the draft and copy it manually.";
    }
  }
  function updateDraft(text: string) {
    draft = text;
    try {
      localStorage.setItem(draftKey, text);
      saved = true;
      error = "";
    } catch {
      saved = false;
      error = "Could not save this draft on this device.";
    }
  }
  $effect(() => {
    if (app.appWindow) void setWindowTitle(def.name + " · AllMyStuff");
  });
  async function edit(id: string, value: { text: string; done: boolean } | null, adding = false) {
    busy = true;
    error = "";
    try {
      await library.edit(def.id, id, value);
      if (adding) input = "";
    } catch (err) {
      error = String(err);
    } finally {
      busy = false;
    }
  }
</script>

<div class="work">
  <header>
    <AppIcon id={def.view} size={42} />
    <div>
      <h1>{def.name}</h1>
      <small>{def.description}</small>
    </div>
  </header>
  {#if def.view === "checklist"}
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
    {#each rows as row (row.id)}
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
  {:else if def.view === "room"}
    <AppRoom {record} />
  {:else}
    {#if record.source !== "hosted"}
      <label
        >Draft on this device
        <textarea rows="6" value={draft} oninput={(e) => updateDraft(e.currentTarget.value)}></textarea>
      </label>
      <button class="btn small" disabled={!draft} onclick={copyDraft}>Copy draft</button>
      <small>{saved ? "Saved locally. " : ""}Your draft stays here until you copy it into the service.</small>
    {/if}
    <h2>Server</h2>
    {#if record.binding}<p>{record.binding.host} · {record.binding.site}</p>{/if}
    {#if service && !approved && (record.source === "client" || record.source === "hosted")}
      <p>{service.title} · {service.detail} · {service.status}</p>
      <p>
        Use this server for this session? Mapping a service in AMS is a separate action and can persist after the
        app closes.
      </p>
      <button class="btn primary" disabled={!service.live && !service.mapping} onclick={() => (approved = true)}
        >Use this server</button
      >
    {:else if service}
      <strong>{service.title}</strong>
      <p>{service.detail} · {service.status}</p>
      {#if service.portId}
        {#if service.open}<button class="btn" onclick={service.open}>Open service ↗</button>{/if}
      {:else}
        <TaskDetail item={service} inline />
      {/if}
    {:else if record.binding}
      <p>Server unavailable. Check the host and its grant in Sharing.</p>
      <button class="btn" onclick={() => app.openTask("sharing")}>Review Sharing</button>
    {:else}
      <p>Choose a service in Apps → Manage apps.</p>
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
