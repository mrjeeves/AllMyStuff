<script lang="ts">
  import { untrack } from "svelte";
  import { app } from "../../store.svelte";
  import type { AppLibrary } from "../../app-library.svelte";
  import { sharedFolders } from "../../app-folders";
  import { appServers, serviceBinding } from "../../app-host";
  import { setupNeedsRefs, usesServer, type Binding, type FolderRef, type Installation } from "../../fleet-apps";
  import type { Item } from "../tasks/catalog";
  import AppFolderSelect from "../tasks/AppFolderSelect.svelte";

  let {
    record,
    resources,
    library,
    close,
  }: {
    record: Installation;
    resources: Item[];
    library: AppLibrary;
    close: () => void;
  } = $props();

  // Keep selections stable when a host goes offline while the form is open.
  function key(ref?: Binding | FolderRef) {
    return ref ? ref.host + ":" + ("site" in ref ? ref.site : ref.id) : "";
  }
  const original = untrack(() => record);
  const def = original.app;
  const setup = def.setup;
  let primary = $state(key(original.binding));
  let folder = $state(key(original.folder));
  let services = $state(setup?.services.map((_, i) => key(original.attachments?.services[i])) ?? []);
  let drives = $state(setup?.drives.map((_, i) => key(original.attachments?.drives[i])) ?? []);
  let busy = $state(false);
  let problem = $state("");
  const servers = $derived(
    appServers(resources).flatMap((item) => {
      const ref = serviceBinding(item);
      return ref ? [{ key: key(ref), ref, title: item.title, detail: item.detail }] : [];
    })
  );
  const folders = $derived(sharedFolders());
  function resolve<T extends Binding | FolderRef>(
    choices: { key: string; ref: T }[],
    value: string,
    current?: T
  ) {
    if (current && value === key(current)) return current;
    const ref = choices.find((item) => item.key === value)?.ref;
    if (!ref) throw Error("Choose an available service or folder for each required connection.");
    return ref;
  }
  async function save() {
    if (busy) return;
    problem = "";
    busy = true;
    try {
      if (JSON.stringify(record) !== JSON.stringify(original))
        throw Error("This app has changed. Cancel and reopen connections to review it.");
      await library.save({
        ...record,
        binding: usesServer(def) ? resolve(servers, primary, original.binding) : undefined,
        folder: folder ? resolve(folders, folder, original.folder) : undefined,
        attachments: setupNeedsRefs(def)
          ? {
              services: services.map((s, i) => resolve(servers, s, original.attachments?.services[i])),
              drives: drives.map((d, i) => resolve(folders, d, original.attachments?.drives[i])),
            }
          : undefined,
      });
      app.toast("ok", "Connections saved");
      close();
    } catch (err) {
      problem = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }
</script>

{#snippet server(label: string, value: string, set: (next: string) => void)}
  <label
    >{label}
    <select aria-label={label} required {value} onchange={(event) => set(event.currentTarget.value)}>
      <option value="">Choose a fleet service</option>
      {#each servers as item}
        <option
          value={item.key}
          disabled={item.key !== value && (primary === item.key || services.includes(item.key))}
          >{item.key === value ? item.title : item.title + " · " + item.detail}</option
        >
      {/each}
      {#if value && !servers.some((s) => s.key === value)}
        <option {value}>Keep current service (unavailable)</option>
      {/if}
    </select>
    {#if value}<small>{servers.find((s) => s.key === value)?.detail ?? value}</small>{/if}
  </label>
{/snippet}

<form
  onsubmit={(event) => {
    event.preventDefault();
    void save();
  }}
>
  <fieldset disabled={busy}>
    <legend>Fleet connections</legend>
    <small>Changes apply across your fleet. Access is managed separately in Sharing.</small>
    {#if usesServer(def)}
      {@render server("Primary service", primary, (value) => (primary = value))}
    {/if}
    {#each setup?.services ?? [] as slot, i}
      {@render server(slot.name, services[i], (value) => (services[i] = value))}
    {/each}
    {#if (usesServer(def) || services.length) && !servers.length}
      <small>Expose a service in Services first.</small>
    {/if}
    {#each setup?.drives ?? [] as slot, i}
      <div>
        {slot.name}
        <AppFolderSelect
          label={slot.name}
          options={folders}
          bind:value={drives[i]}
          taken={[folder, ...drives.filter((_, j) => j !== i)]}
        />
      </div>
    {/each}
    {#if def.client}
      <div>
        Shared folder (optional)
        <AppFolderSelect
          label="Shared folder (optional)"
          optional
          options={folders}
          bind:value={folder}
          taken={drives}
        />
      </div>
    {/if}
    {#if problem}<small role="alert">{problem}</small>{/if}
    <footer>
      <button type="button" class="btn" onclick={close}>Cancel</button>
      <button type="submit" class="btn primary">Save connections</button>
    </footer>
  </fieldset>
</form>

<style>
  fieldset {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 19em), 1fr));
    align-items: start;
    gap: 0.8em 1em;
    min-width: 0;
    padding: 1em;
    border: 0;
    margin: 0;
  }
  fieldset > small,
  footer {
    grid-column: 1 / -1;
  }
  label {
    align-content: start;
  }
  legend {
    font-weight: 700;
    padding-top: 1em;
  }
  label,
  div {
    display: grid;
    min-width: 0;
    gap: 0.4em;
    overflow-wrap: anywhere;
  }
  select {
    box-sizing: border-box;
    min-width: 0;
    width: 100%;
    border-radius: 0.6em;
    padding: 0.7em;
    font: inherit;
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
  }
  small {
    color: var(--ink-soft);
    line-height: 1.5;
  }
  footer {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
    justify-content: flex-end;
  }
</style>
