<script lang="ts">
  import type { Snippet } from "svelte";
  import { onDestroy, untrack } from "svelte";
  import { localClient, type AppProgram } from "../../tauri";
  import { app } from "../../store.svelte";
  import { openExternal } from "../../tauri";
  import { appOptions } from "../../app-options.svelte";
  import {
    appKey,
    appLink,
    clientTitle,
    offersBinary,
    offersBrowser,
    readLink,
    type Installation,
  } from "../../fleet-apps";
  import { serviceReadiness, canChooseProgram } from "../../app-readiness";
  import { serviceEndpoint, type AppSurface } from "../../app-host";
  import { folderFor, sharedFolders } from "../../app-folders";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { Permission } from "../../app-permissions";
  import type { Item } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import SendApp from "./SendApp.svelte";
  let {
    record,
    library,
    resources,
    surface,
    settings,
    children,
    permitted,
    identity,
    link,
    key,
  }: {
    record: Installation;
    library: AppLibrary;
    resources: Item[];
    surface: AppSurface;
    settings: Snippet;
    children: Snippet;
    permitted: (p: Permission) => boolean;
    identity: (p: "device.name" | "fleet.name") => string | undefined;
    link?: string;
    key: string;
  } = $props();

  const def = $derived(record.app);
  const client = $derived(def.client!);
  const desktop = canChooseProgram;
  const native = $derived(
    offersBinary(record) &&
      (!offersBrowser(record) || (desktop && appOptions.get(appKey(def.id), "native", client.kind === "binary")))
  );
  const service = $derived(surface.kind === "service" ? surface.service : undefined);
  const endpoint = $derived(service ? serviceEndpoint(record, resources) : undefined);
  const website = $derived(client.url ?? (endpoint && endpoint.scheme !== "tcp" ? endpoint.address : ""));
  const path = $derived(link ? readLink(link, def)?.path : undefined);
  const folder = $derived(record.folder && permitted("folder.use") ? folderFor(record.folder) : undefined);
  const own = $derived(
    record.folder &&
      permitted("folder.use") &&
      app.isMyDevice(record.folder.host) &&
      sharedFolders().find((f) => f.ref.id === record.folder?.id && f.ref.host === record.folder.host)
  );
  const controller = new AbortController();
  onDestroy(() => controller.abort());
  let program = $state.raw<AppProgram | null>(null);
  let busy = $state(false),
    problem = $state(""),
    status = $state("");
  let route = $state(untrack(() => path?.split("/")[0] ?? "")),
    item = $state(untrack(() => path?.split("/")[1] ?? ""));
  const url = $derived(appLink(def, route || client.routes?.[0] || "", item));
  const allowed = $derived(desktop && permitted("binary.launch"));
  $effect(() => {
    const subject = key;
    let cancelled = false;
    program = null;
    if (allowed)
      void localClient({ subject, action: "read" })
        .then((value) => {
          if (!cancelled) program = value;
        })
        .catch((e) => {
          if (!cancelled) problem = String(e);
        });
    return () => {
      cancelled = true;
    };
  });
  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    problem = status = "";
    try {
      if (!library.ready || !library.installed.includes(record) || controller.signal.aborted)
        throw Error("Reopen the app to use the current installation.");
      await action();
    } catch (e) {
      problem = String(e);
    } finally {
      busy = false;
    }
  }
  function local(action: "choose" | "launch" | "forget") {
    return run(async () => {
      if (!desktop || !permitted("binary.launch")) throw Error("Local program access is off.");
      const current = client.server && permitted("service.use") ? serviceEndpoint(record, resources) : undefined;
      if (
        action === "launch" &&
        (!program || (link && !path) || (client.server && (!current || current.address !== endpoint?.address)))
      )
        throw Error("Check your client and server.");
      const result = await localClient({
        subject: key,
        action,
        expected: program?.digest,
        port: current?.port,
        scheme: current?.scheme,
        route: path,
      });
      if (action === "forget" || result) program = result;
      if (action === "launch") status = "Program launched";
    });
  }
  function openBrowser() {
    return run(async () => {
      if (
        !offersBrowser(record) ||
        !website ||
        (link && !path) ||
        (client.server && (!permitted("service.use") || serviceEndpoint(record, resources)?.address !== website))
      )
        throw Error("Check the website and service access.");
      await openExternal(website + (path ? "#" + path : ""));
    });
  }
  function openFolder() {
    return run(async () => {
      const current = record.folder && folderFor(record.folder);
      if (!current?.node.online || !permitted("folder.use")) throw Error("This share is no longer available.");
      if (app.browserWorkspace) app.openBrowserDrive(current.node.id, current.folder.id);
      else if (await app.mountSharedFolderFrom(current.node.id, current.folder)) app.openTask("files", "Drives");
    });
  }
</script>

<div class="connection">
  <header>
    <AppIcon id={native ? "binary" : "browser"} size={48} />
    <div>
      <h2>{def.name}</h2>
      <small>{clientTitle(client)}</small>
    </div>
    {@render settings()}
  </header>
  {#each ["fleet.name", "device.name"] as field}
    {@const value = identity(field as "fleet.name" | "device.name")}
    {#if value}<p>{value}</p>{/if}
  {/each}
  {#if link}<p class="path">From Chat · {path ?? "This app doesn’t support that link."}</p>{/if}
  {#if client.server}
    <section>
      <div class="row">
        <strong>{service ? service.title : "Server"}</strong>
        <button class="btn small" onclick={() => app.openTask("sites")}>Services ↗</button>
      </div>
      {#if service}
        <p>{service.detail} · {service.status}</p>
        {#if endpoint}<code>{endpoint.address}</code>
        {:else if service.action}
          <button
            class="btn"
            disabled={busy}
            onclick={() =>
              run(async () => {
                if (service) status = await service.use(controller.signal);
              })}>{service.action}</button
          >
        {/if}
      {:else if !record.binding}<p>Choose a server in Manage apps.</p>
      {:else if !permitted("service.use")}<p>Service access is off on this device.</p>
      {:else}<p>{serviceReadiness(record, resources)}. Check Services or ask the host to review Sharing.</p>{/if}
    </section>
  {/if}
  <section>
    {#if offersBrowser(record) && offersBinary(record) && desktop}
      <div class="buttons">
        {#each ["Browser", "Native client"] as name, i}
          <button
            class="btn small"
            aria-pressed={native === !!i}
            class:primary={native === !!i}
            onclick={() => appOptions.set(appKey(def.id), "native", !!i)}>{name}</button
          >
        {/each}
      </div>
    {/if}
    {#if native}
      <strong>{client.program}</strong>
      {#if !desktop}<p>Use AllMyStuff on a computer to choose and run this program.</p>
      {:else if !allowed}<p>Local program access is off.</p>
      {:else}
        <p>Choose a trusted program on this computer. It runs with your account’s access.</p>
        {#if program}<code>{program.path}</code>{/if}
        <div class="buttons">
          <button class="btn" disabled={busy} onclick={() => local("choose")}
            >{program ? "Change program" : "Choose program"}</button
          >
          {#if program}
            <button class="btn" disabled={busy} onclick={() => local("forget")}>Forget</button>
            <button
              class="btn primary"
              disabled={busy || (client.server && !endpoint) || !!(link && !path)}
              onclick={() => local("launch")}>Launch program</button
            >
          {/if}
        </div>
      {/if}
    {:else}
      <strong>Browser</strong>
      {#if website}
        <p>{website}{path ? "#" + path : ""}</p>
        <button class="btn primary" disabled={busy || !!(link && !path)} onclick={openBrowser}
          >Open in browser ↗</button
        >
      {:else}<p>
          {app.browserWorkspace
            ? "Use the desktop app to map this service and open its web interface."
            : "Connect an HTTP or HTTPS service to open the web interface."}
        </p>{/if}
    {/if}
  </section>
  {#if record.folder}
    <section>
      <div class="row">
        <strong>{folder?.folder.label ?? (own ? own.label : "Shared folder")}</strong><button
          class="btn small"
          onclick={() => app.openTask("files", "Drives")}>Files &amp; drives ↗</button
        >
      </div>
      {#if folder}
        <button class="btn" disabled={busy || !folder.node.online} onclick={openFolder}
          >{app.browserWorkspace ? "Open folder" : "Map shared folder"}</button
        >
      {:else if own}<p>Hosted by your fleet. Manage recipients in Sharing.</p>
      {:else}<p>
          {permitted("folder.use") ? "Waiting for a matching folder grant in Sharing." : "Folder access is off."}
        </p>{/if}
    </section>
  {/if}
  {@render children()}
  {#if client.routes}
    <section>
      <strong>Share a link</strong>
      <div class="buttons">
        <select
          aria-label="Link type"
          value={route || client.routes[0]}
          onchange={(e) => (route = e.currentTarget.value)}
          >{#each client.routes as name}<option value={name}>{name}</option>{/each}</select
        >
        <input aria-label="Item ID" placeholder="Item ID (optional)" maxlength="80" bind:value={item} />
      </div>
      <code>{url || "Use letters, numbers, dashes or underscores."}</code>
      <button
        class="btn small"
        disabled={!url || busy}
        onclick={() =>
          run(async () => {
            await navigator.clipboard.writeText(url);
            status = "Link copied";
          })}>Copy link</button
      >
      {#if record.source === "own" || record.source === "copy"}
        <button
          class="btn primary"
          disabled={!url || busy}
          onclick={() => app.openTask("apps", "share-link", url)}>Share app at this link</button
        >
        <details><summary>Send link only</summary><SendApp message={url} /></details>
      {:else}
        <SendApp message={url} />
      {/if}
    </section>
  {/if}
  {#if problem}<p role="alert">{problem}</p>{/if}
  {#if status}<p role="status">{status}</p>{/if}
</div>

<style>
  .connection {
    max-width: 42rem;
    margin: 0 auto;
    padding: clamp(1rem, 4cqw, 2.25rem);
    overflow-wrap: anywhere;
  }
  header,
  .row,
  .buttons {
    display: flex;
    align-items: center;
    gap: 0.7em;
    flex-wrap: wrap;
  }
  .row {
    justify-content: space-between;
  }
  header div {
    flex: 1;
    min-width: 8em;
  }
  h2 {
    font-size: 1.4em;
    margin: 0 0 0.18em;
  }
  section,
  .path {
    background: var(--surface);
    padding: 1.15em;
    margin: 1em 0;
    border: 1px solid var(--line);
    border-radius: 1em;
  }
  p,
  small {
    color: var(--ink-soft);
    line-height: 1.45;
  }
  p,
  .buttons,
  code {
    margin: 0.65em 0;
  }
  code {
    display: block;
  }
  input,
  select {
    color: var(--ink);
    font: inherit;
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: 0.5em;
    padding: 0.6em;
    min-width: 0;
  }
  input {
    flex: 1 1 10em;
  }
  [role="alert"] {
    color: var(--warn);
  }
</style>
