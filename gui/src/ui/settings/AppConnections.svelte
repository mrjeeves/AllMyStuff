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
    reconnect,
    close,
  }: {
    record: Installation;
    resources: Item[];
    library: AppLibrary;
    reconnect?: (next: Installation) => void;
    close: () => void;
  } = $props();

  // Keep selections stable when a host goes offline while the form is open.
  function key(ref?: Binding | FolderRef) {
    return ref ? ref.host + ":" + ("site" in ref ? ref.site : ref.id) : "";
  }
  const original = untrack(() => record);
  const def = original.app;
  const setup = def.setup;
  let busy = $state(false);
  let problem = $state("");
  const servers = $derived(
    (reconnect ? resources.filter(item => item.page === "sites" &&
      (item.filter === "Hosted" || (item.node && item.site && app.siteAllowed(item.node, item.site)))) : appServers(resources)).flatMap((item) => {
      const ref = serviceBinding(item);
      return ref ? [{ key: key(ref), ref, title: item.title, detail: item.detail }] : [];
    })
  );
  const folders = $derived(sharedFolders());
  function initial(ref?: Binding | FolderRef) {
    if(!ref || !reconnect) return key(ref);
    const options="site" in ref ? servers : folders;
    return options.some(o=>o.key===key(ref)) ? key(ref) : "";
  }
  let primary = $state(untrack(()=>initial(original.binding)));
  let folder = $state(untrack(()=>initial(original.folder)));
  let services = $state(untrack(()=>setup?.services.map((_, i) => initial(original.attachments?.services[i])) ?? []));
  let drives = $state(untrack(()=>setup?.drives.map((_, i) => initial(original.attachments?.drives[i])) ?? []));
  function resolve<T extends Binding | FolderRef>(
    choices: { key: string; ref: T }[],
    value: string,
    current?: T
  ) {
    if (!reconnect && current && value === key(current)) return current;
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
      const updated = {
        ...record,
        binding: usesServer(def) ? resolve(servers, primary, original.binding) : undefined,
        folder: folder ? resolve(folders, folder, original.folder) : undefined,
        attachments: setupNeedsRefs(def)
          ? {
              services: services.map((s, i) => resolve(servers, s, original.attachments?.services[i])),
              drives: drives.map((d, i) => resolve(folders, d, original.attachments?.drives[i])),
            }
          : undefined,
      };
      if (reconnect) return reconnect(updated);
      await library.save(updated);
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
      {#if !reconnect && value && !servers.some((s) => s.key === value)}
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
    {#if reconnect}
      <small>Choose an available service or shared folder for each connection. Ask the host to grant access in Sharing if a resource is missing.</small>
    {:else}
      <small>Changes apply across your fleet. Access is managed separately in Sharing.</small>
    {/if}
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
      <button type="submit" class="btn primary">{reconnect ? "Review installation" : "Save connections"}</button>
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
