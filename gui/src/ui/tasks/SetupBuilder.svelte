<script lang="ts">
  import Icon from "./Icon.svelte";
  import { untrack } from "svelte";
  import type { Item } from "./catalog";
  import { serviceBinding } from "../../app-host";
  import { canBundle, type Visibility, type Installation, type Setup, type Attachments } from "../../fleet-apps";
  import { sharedFolders } from "../../app-folders";
  import AppFolderSelect from "./AppFolderSelect.svelte";
  import { hostFolders } from "../../app-folder-sources.svelte";
  import AppHelp from "./AppHelp.svelte";
  let {
    original,
    servers,
    installed,
    visibility,
    connected,
    primary,
    folder,
    page,
  }: {
    original?: Installation;
    servers: Item[];
    installed: Installation[];
    visibility: Visibility;
    connected: boolean;
    primary?: Installation["binding"];
    folder?: Installation["folder"];
    page: string;
  } = $props();
  const serviceChoices = $derived(
    servers
      .flatMap((s) => {
        const ref = serviceBinding(s);
        return ref ? [{ name: s.title, detail: s.detail, ref }] : [];
      })
      .filter((s) => s.ref.host !== primary?.host || s.ref.site !== primary?.site)
  );
  const drives = $derived(sharedFolders().filter((d) => d.ref.host !== folder?.host || d.ref.id !== folder?.id));
  const apps = $derived(installed.filter((r) => canBundle(r, visibility)));
  const key = (ref: { host: string; site: string } | { host: string; id: string }) =>
    ref.host + ":" + ("site" in ref ? ref.site : ref.id);
  const prior = untrack(()=>original);
  const saved = prior?.app.setup;
  let launch = $state<Setup["launch"]>(saved?.launch ?? "client"),
    instructions = $state(saved?.instructions ?? ""),
    link = $state(saved?.link ?? "");
  $effect(() => {
    if (!connected && launch === "service") launch = "client";
  });
  type Choice = { id: string; optional: boolean };
  const initial = {
    services: saved?.services.map((s,i)=>({id:prior?.attachments ? key(prior.attachments.services[i]) : "", optional:s.optional})) ?? [],
    folders: saved?.drives.map((s,i)=>({id:prior?.attachments ? key(prior.attachments.drives[i]) : "", optional:s.optional})) ?? [],
    others: saved?.apps.map(s=>({id:s.app.id,optional:s.optional})) ?? [],
  };
  const initialSlots = JSON.stringify(initial);
  let services = $state<Choice[]>(initial.services),
    folders = $state<Choice[]>(initial.folders),
    others = $state<Choice[]>(initial.others);
  const groups = $derived([
    {
      title: "Services",
      label: "service",
      list: services,
      options: serviceChoices.map((s) => ({ id: key(s.ref), title: s.name + " · " + s.detail })),
    },
    {
      title: "Folders to map",
      label: "drive",
      list: folders,
      options: drives.map((d) => ({ id: d.key, title: d.label })),
    },
    {
      title: "Companion apps",
      label: "app",
      list: others,
      options: apps.map((r) => ({ id: r.app.id, title: r.app.name })),
    },
  ]);
  // Only data and stable references leave this form. Labels are for review,
  // never for locating a service or choosing a drive.
  export function collect(preview = false): { setup?: Setup; attachments?: Attachments } {
    if (saved && JSON.stringify({services,folders,others}) === initialSlots) {
      return {setup: {...saved, launch, instructions:instructions.trim() || undefined,
        link: launch === "link" || launch === "service" ? link.trim() || undefined : undefined},
        attachments:prior?.attachments};
    }
    if (launch === "client" && !instructions.trim() && !services.length && !folders.length && !others.length)
      return {};
    const sites = services.map((c) => serviceChoices.find((s) => key(s.ref) === c.id));
    const shares = folders.map((c) => drives.find((d) => d.key === c.id));
    const companions = others.map((c) => apps.find((r) => r.app.id === c.id));
    if (!preview && [...sites, ...shares, ...companions].some((r) => !r))
      throw Error("Choose each connection and companion, or remove the unfinished row.");
    const setup: Setup = {
      launch,
      instructions: instructions.trim() || undefined,
      link: launch === "link" || launch === "service" ? link.trim() || undefined : undefined,
      services: services.map(({ optional }, i) => ({
        optional,
        name: sites[i]?.name.slice(0, 64) ?? "Service " + (i + 1),
      })),
      drives: folders.map(({ optional }, i) => ({
        optional,
        name: shares[i]?.label.split(" · ")[0].slice(0, 64) ?? "Drive " + (i + 1),
      })),
      apps: others.flatMap(({ optional }, i) => (companions[i] ? [{ optional, app: companions[i].app }] : [])),
    };
    if (preview) return { setup };
    const attachments =
      services.length || folders.length
        ? { services: sites.map((s) => s!.ref), drives: shares.map((d) => d!.ref) }
        : undefined;
    return { setup, attachments };
  }
</script>

{#if page === "Connect"}
  <section class="builder">
    <strong>What else does it need?</strong>
    <small>Skip this page if the app works on its own. AMS waits for required items before opening it.</small>
    {#each groups as group}
      {@const full = group.list.length >= 4}
      {@const browse = group.label === "drive" && hostFolders.hosts.length > 0}
      {@const used = !browse && group.list.length >= group.options.length}
      <div class="bar">
        <strong
          ><Icon
            name={group.label === "service" ? "sites" : group.label === "drive" ? "files" : "apps"}
            size={17}
          />{group.title}</strong
        >
        <button
          type="button"
          class="btn small"
          disabled={full || used}
          onclick={() => group.list.push({ id: "", optional: group.label === "app" })}>+ Add {group.label}</button
        >
      </div>
      {#if group.label === "drive"}
        <small
          >{browse
            ? "Choose a share or browse for any folder, even an empty one."
            : "Choose an existing share. To browse folders on your computers, use desktop AMS."} Only computers can
          mount drives at launch. Choosing a folder grants no access.</small
        >
      {/if}
      {#if group.label === "service" && services.length}<small
          >Extra services use local ports. A web page can’t discover them through AMS. For browser access, have
          your server connect to them.</small
        >{/if}
      {#if full}
        <small>Four per setup. Remove a row to add another.</small>
      {:else if used && group.options.length}
        <small>All available {group.label === "drive" ? "folders" : group.label + "s"} are in this setup.</small>
      {:else if !group.options.length && group.label !== "drive"}<small
          >{group.label === "service"
            ? "Add another service in Services."
            : "Install a standalone app first."}</small
        >{/if}
      {#each group.list as choice, i (choice)}
        <div class="item">
          {#if group.label === "drive"}
            <div class="drive">
              <AppFolderSelect
                label={group.title + " " + (i + 1)}
                bind:value={choice.id}
                options={drives}
                taken={folders.filter((c) => c !== choice).map((c) => c.id)}
              />
            </div>
          {:else}
            <select required aria-label={group.title + " " + (i + 1)} bind:value={choice.id}>
              <option value="">Choose {group.label}</option>
              {#each group.options as option}<option
                  value={option.id}
                  disabled={group.list.some((c) => c !== choice && c.id === option.id)}>{option.title}</option
                >{/each}
            </select>
          {/if}
          <select aria-label={group.label + " " + (i + 1) + " requirement"} bind:value={choice.optional}
            ><option value={false}>Required</option><option value={true}>Optional</option></select
          >
          <button
            class="btn small"
            type="button"
            aria-label={"Remove " + group.label + " " + (i + 1)}
            title={"Remove " +
              (group.options.find((o) => o.id === choice.id)?.title ?? group.label) +
              " from this setup"}
            onclick={() => group.list.splice(i, 1)}>Remove</button
          >
        </div>
      {/each}
    {/each}
    {#if others.length}<small
        >{visibility === "public"
          ? "Only public standalone apps can be included."
          : "Private apps from other fleets can’t be included."} Each app keeps separate permissions.</small
      >{/if}
  </section>
{:else if page === "Launch"}
  <section class="builder">
    <strong>How should it open?</strong>
    <AppHelp
      label="the launch method"
      tip="Use the selected client, give instructions for another program, open a companion’s declared link, or let the primary HTTP service recommend a supported action. No commands or local paths."
    >
      <label
        >After setup<select bind:value={launch}>
          <option value="client">Open the program or website</option>
          <option value="manual">Let the user open the program</option>
          <option value="link">Open a companion app link</option>
          {#if connected}<option value="service">Let the main service suggest what to open</option>{/if}
        </select></label
      >
    </AppHelp>
    {#if launch === "link" || launch === "service"}
      <label
        >Companion link{launch === "service" ? " (optional)" : ""}<input
          required={launch === "link"}
          bind:value={link}
          placeholder="ams://app/studio.clock/cue/intro"
          maxlength="210"
        /></label
      >
      <small>Use a Chat link declared by a required companion.</small>
    {/if}
    {#if launch === "service"}<small
        >The mapped HTTP service can recommend a launcher at /.well-known/ams-launch.json. AMS will ask before
        handing off.</small
      >{/if}
    <label
      >Instructions (optional)<textarea
        bind:value={instructions}
        maxlength="240"
        rows="2"
        placeholder="Open Resolve and select the shared project library."
      ></textarea></label
    >
  </section>
{/if}

<style>
  .builder {
    margin: 0.75em 0;
    padding: 0.8em 1em;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 1em;
  }
  .bar,
  .item {
    display: flex;
    align-items: center;
    gap: 0.45em;
  }
  .bar {
    justify-content: space-between;
    margin: 0.8em 0 0.4em;
  }
  .item {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    margin: 0.4em 0;
  }
  select,
  textarea,
  input {
    box-sizing: border-box;
    min-width: 0;
    width: 100%;
  }
  select,
  textarea,
  input {
    border: 1px solid var(--line-strong);
    color: var(--ink);
    background: var(--surface);
    border-radius: 0.6em;
    font: inherit;
    min-height: 2.65rem;
    padding: 0.55em 0.7em;
  }
  select:focus,
  textarea:focus,
  input:focus {
    outline: 2px solid var(--accent-ink);
    outline-offset: 1px;
  }
  .drive {
    min-width: 0;
  }
  .drive,
  .item select {
    font-size: 0.94em;
    padding-inline: 0.55em;
  }
  .item button {
    height: 2.4rem;
    padding-inline: 0.8em;
  }
  .bar strong {
    display: flex;
    align-items: center;
    gap: 0.5em;
    font-size: 1em;
    color: var(--ink);
  }
  .bar button {
    color: var(--accent-ink);
    flex-shrink: 0;
    border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
  }
  .bar button:disabled {
    opacity: 1;
    color: var(--ink-soft);
    border-color: var(--line);
    cursor: not-allowed;
  }
  .bar {
    flex-wrap: wrap;
  }
  .item + .item {
    margin-top: 0.55em;
  }
  textarea {
    resize: vertical;
    min-height: 4.5em;
    line-height: 1.4;
  }
  label {
    display: grid;
    gap: 0.25em;
    margin-top: 0.75em;
  }
  small {
    display: block;
    color: var(--ink-soft);
    line-height: 1.45;
  }
  @media (max-width: 450px) {
    .item {
      padding-top: 0.5em;
      border-top: 1px solid var(--line);
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .drive,
    .item select:first-child {
      grid-column: span 2;
    }
    .builder {
      padding: 0.65em;
    }
  }
</style>
