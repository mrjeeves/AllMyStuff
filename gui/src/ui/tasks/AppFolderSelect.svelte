<script lang="ts">
  import { onDestroy } from "svelte";
  import { app } from "../../store.svelte";
  import { hostFolders } from "../../app-folder-sources.svelte";
  import RemoteFolderPicker from "../RemoteFolderPicker.svelte";
  let {
    value = $bindable(""),
    options,
    label,
    optional = false,
    taken = [],
  }: {
    value: string;
    options: { key: string; label: string; ref: { host: string } }[];
    label: string;
    optional?: boolean;
    taken?: string[];
  } = $props();
  let remote = $state<string>(),
    pending = $state(false),
    error = $state("");
  let active = true;
  onDestroy(() => {
    active = false;
  });
  const hosts = $derived(hostFolders.hosts);
  async function browse(source: string, path?: string) {
    pending = true;
    error = "";
    try {
      const key = await hostFolders.choose(source, () => active, path);
      if (!key || !active) return;
      if (!options.some((o) => o.key === key) || taken.includes(key))
        throw Error("This folder is already in the setup.");
      value = key;
    } catch (e) {
      error = String(e instanceof Error ? e.message : e);
    } finally {
      pending = false;
      remote = undefined;
    }
  }
  function openPicker(dialog: HTMLDialogElement) {
    dialog.showModal();
  }
  function change(select: HTMLSelectElement) {
    error = "";
    if (!select.value.startsWith("browse/")) {
      value = select.value;
      return;
    }
    const source = select.value.slice(7);
    select.value = value;
    if (app.isMe(source)) void browse(source);
    else remote = source;
  }
</script>

<select
  aria-label={label}
  required={!optional}
  {value}
  disabled={pending}
  onchange={(e) => change(e.currentTarget)}
>
  <option value=""
    >{pending
      ? "Checking folder…"
      : optional
        ? "No shared folder"
        : hosts.length
          ? "Browse or choose a folder"
          : "Choose shared folder"}</option
  >
  {#if hosts.length}
    <optgroup label="Choose a folder on">
      {#each hosts as host}
        <option value={"browse/" + host.id}
          >Browse {host.label}{app.isMe(host.id) ? " (this device)" : ""}…</option
        >
      {/each}
    </optgroup>
  {/if}
  {#each options as item}
    <option value={item.key} disabled={taken.includes(item.key)}
      >{item.label}{hosts.length && app.isMyDevice(item.ref.host)
        ? " · " + (app.machineByAnyId(item.ref.host)?.label ?? item.ref.host)
        : ""}</option
    >
  {/each}
  {#if value && !options.some((o) => o.key === value)}<option {value} disabled>Folder unavailable</option>{/if}
</select>
{#if error}<small role="alert">{error}</small>{/if}
{#if remote}
  {@const source = remote}
  <dialog
    use:openPicker
    aria-label="Browse host folders"
    oncancel={(e) => {
      if (pending) e.preventDefault();
      else remote = undefined;
    }}
  >
    <strong>{app.machineByAnyId(source)?.label}</strong>
    {#if pending}<p role="status">Checking folder…</p>{:else}
      <p>Choose a folder for files or output. No one gets access yet.</p>
      <RemoteFolderPicker
        {source}
        chooseLabel="Use this folder"
        onpick={(path) => void browse(source, path)}
        oncancel={() => (remote = undefined)}
      />
      <button class="btn" type="button" onclick={() => (remote = undefined)}>Cancel</button>
    {/if}
  </dialog>
{/if}

<style>
  select {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    border: 1px solid var(--line-strong);
    color: var(--ink);
    background: var(--surface);
    border-radius: 0.6em;
    font: inherit;
    min-height: 2.65rem;
    padding: 0.55em 0.7em;
  }
  select:focus {
    outline: 2px solid var(--accent-ink);
    outline-offset: 1px;
  }
  small {
    display: block;
    color: var(--bad, var(--ink));
    overflow-wrap: anywhere;
  }
  dialog {
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 1em;
    width: min(26rem, 80vw);
  }
  dialog::backdrop {
    background: #08081599;
  }
  dialog button {
    margin-top: 0.75em;
  }
</style>
