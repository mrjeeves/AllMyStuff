<script lang="ts">
  import { watchWidget } from "../../widget-snapshot";
  import { startActivity, type Phase } from "../../app-activity";
  import { memberKey } from "../../app-layout";
  import RefreshButton from "../RefreshButton.svelte";
  import { acceptsServicePage, appIcon, mayShare } from "../../fleet-apps";
  import type { Snippet } from "svelte";
  import { onDestroy, tick, untrack } from "svelte";
  import { onAmsRefresh } from "../../window-refresh";
  import { localClient, openExternal, isTauri, type AppProgram } from "../../tauri";
  import { app } from "../../store.svelte";
  import { mapKey, externalBrowser, prefersNative, webAddress } from "../../user-app-launch";
  import Icon from "./Icon.svelte";
  import WebInstall from "./WebInstall.svelte";
  let installer:WebInstall;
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
  import { serviceReadiness, canChooseProgram, clientRestriction } from "../../app-readiness";
  import { resolveAppService, serviceEndpoint, type AppSurface } from "../../app-host";
  import { folderFor, sharedFolders } from "../../app-folders";
  import type { AppLibrary } from "../../app-library.svelte";
  import type { Item } from "./catalog";
  import { additionalServices, preparation, prepared } from "../../app-preparation";
  import AppPreparation from "./AppPreparation.svelte";
  import AppIcon from "./AppIcon.svelte";
  import SendApp from "./SendApp.svelte";
  let {
    record,
    back,
    library,
    resources,
    surface,
    settings,
    link,
    key,
  }: {
    record: Installation;
    back?: () => void;
    library: AppLibrary;
    resources: Item[];
    surface: AppSurface;
    settings: Snippet;
    link?: string;
    key: string;
  } = $props();

  const def = $derived(record.app);
  const client = $derived(def.client!);
  const desktop = canChooseProgram;
  const native = $derived(prefersNative(record));
  let suggestion = $state("");
  const ready = $derived(prepared(preparation(record, resources, library.installed)));
  const method = $derived(def.setup?.launch === "service" ? suggestion : (def.setup?.launch ?? "client"));
  const restriction = $derived(clientRestriction(record));
  const canLaunch = $derived(!restriction && ready && method === "client");
  const service = $derived(surface.kind === "service" ? surface.service : undefined);
  const endpoint = $derived(service ? serviceEndpoint(record, resources) : undefined);
  const website = $derived(canLaunch ? webAddress(record, resources, link) : undefined);
  $effect(() => {
    if (!ready) suggestion = "";
  });
  const path = $derived(link ? readLink(link, def)?.path : undefined);
  const folder = $derived(record.folder ? folderFor(record.folder) : undefined);
  const own = $derived(
    record.folder &&
      app.isMyDevice(record.folder.host) &&
      sharedFolders().find((f) => f.ref.id === record.folder?.id && f.ref.host === record.folder.host)
  );
  // Browser-only fleets can receive a self-contained app over the approved
  // HTTP service. Do not subscribe the request to unrelated catalog updates.
  const pageHost = $derived.by(() => {
    if (
      !canLaunch ||
      !app.browserWorkspace ||
      isTauri() ||
      !app.webSites ||
      native ||
      !acceptsServicePage(client) ||
      !service ||
      !record.binding ||
      (link && !path)
    )
      return;
    const target = resolveAppService(record, resources);
    return target?.live && target.site?.scheme === "http" ? record.binding.host : undefined;
  });
  let remotePage = $state(""),
    pageProblem = $state(""),
    attempt = $state(0);
  let pageRead: Promise<void> | undefined;
  $effect(() => {
    const host = pageHost;
    void attempt;
    pageRead = undefined;
    remotePage = pageProblem = "";
    if (!host) return;
    const controller = new AbortController();
    untrack(() => {
      const target = resolveAppService(record, resources);
      if (!target?.site || !app.webSites) return;
      const job = startActivity(memberKey(record), "Connecting");
      pageRead = app.webSites
        .read(host, target.site, "home", controller.signal, def.id)
        .then((result) => {
          if (
            controller.signal.aborted ||
            pageHost !== host ||
            !library.ready ||
            !library.installed.includes(record)
          )
            return;
          if (!result.page) throw Error("This service did not return an app.");
          remotePage = result.page + (path ? "#" + path : "");
        })
        .catch((error) => {
          if (!controller.signal.aborted) pageProblem = String(error);
        }).finally(job.end);
    });
    return () => controller.abort();
  });
  const frame = $derived(
    !native && library.ready && library.installed.includes(record)
      ? pageHost
        ? remotePage
        : !externalBrowser(record)
          ? website
          : undefined
      : undefined
  );
  let reload = $state(0);
  onAmsRefresh(async () => {
    if (app.settingsOpen) return;
    if (pageHost) {
      // Fetch a fresh service response, even if the last read failed.
      attempt++;
      await tick();
      await pageRead;
      if (pageProblem) throw new Error(pageProblem);
    } else if (frame) {
      // The sandbox prevents location.reload(). Recreate only the frame so
      // the approved URL (including any Chat fragment) loads again.
      reload++;
    }
  });
  // Settings uses the workspace overlay. Leave the top layer before it opens.
  let controls = $state<HTMLElement>();
  $effect(() => {
    if (app.settingsOpen) controls?.hidePopover?.();
  });
  const controller = new AbortController();
  onDestroy(() => controller.abort());
  let program = $state.raw<AppProgram | null>(null);
  let busy = $state(false),
    problem = $state(""),
    status = $state("");
  let route = $state(untrack(() => path?.split("/")[0] ?? "")),
    item = $state(untrack(() => path?.split("/")[1] ?? ""));
  const url = $derived(appLink(def, route || client.routes?.[0] || "", item));
  const selectable = $derived(!restriction && desktop && native && method === "client");
  const direct = $derived((def.setup?.launch ?? "client") === "client");
  let remember = $state(untrack(() => appOptions.get(mapKey(record), "launch", true)));
  $effect(() => {
    const subject = key;
    let cancelled = false;
    program = null;
    if (selectable)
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
  async function run(action: () => Promise<void>, phase?: Phase) {
    if (busy) return;
    const job = phase && startActivity(memberKey(record), phase);
    busy = true;
    problem = status = "";
    try {
      if (!library.ready || !library.installed.includes(record) || controller.signal.aborted)
        throw Error("Reopen the app to use the current installation.");
      await action();
    } catch (e) {
      problem = String(e);
    } finally {
      job?.end();
      busy = false;
    }
  }
  function local(action: "choose" | "launch" | "forget") {
    return run(async () => {
      if (!selectable || (action === "launch" && !canLaunch)) throw Error("Finish device setup first.");
      const current = client.server ? serviceEndpoint(record, resources) : undefined;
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
        services: action === "launch" ? additionalServices(record, resources) : undefined,
        route: path,
      });
      if (action === "forget" || result) program = result;
      if (action === "forget") appOptions.set(mapKey(record), "launch", false);
      if (action === "launch") {
        if (direct && library.installed.includes(record)) appOptions.set(mapKey(record), "launch", remember);
        status = "Program launched";
      }
    }, action === "launch" ? "Opening" : undefined);
  }
  function openBrowser() {
    return run(async () => {
      if (!website || webAddress(record, resources, link) !== website)
        throw Error("Check the website and service access.");
      await openExternal(website);
    }, "Opening");
  }
  function openFolder() {
    return run(async () => {
      const current = record.folder && folderFor(record.folder);
      if (!current?.node.online) throw Error("This share is no longer available.");
      if (app.browserWorkspace) app.openBrowserDrive(current.node.id, current.folder.id);
      else if (await app.mountSharedFolderFrom(current.node.id, current.folder)) app.openTask("files", "Drives");
    }, "Connecting");
  }
</script>

<WebInstall bind:this={installer} {library}/>
<div class="app-frame">
  <div class="web-bar" data-pull-refresh>
    {#if back}<button class="btn small" onclick={back}><Icon name="back" size={16} /> Back</button>{/if}
    <div class="title">
      <strong>{def.name}</strong>
      {#if path}<small>{path}</small>{:else if client.url}<small>{new URL(client.url).hostname}</small>{/if}
    </div>
    {#if frame && website}
      {#if client.url}
        {@const installed=library.webSources.has(def.id)}
        <button class="btn small" title={installed?"Check for updates":"Install to Fleet"}
          aria-label={installed?"Check for updates":"Install to Fleet"} disabled={busy}
          onclick={()=>installer.open(client.url,installed?record:undefined,installed)}>
          <Icon name="download" size={17}/><span class="browser-label">{installed?"Check for updates":"Install to Fleet"}</span>
        </button>
      {/if}
      <button
        class="btn small"
        title="Open in browser"
        aria-label="Open in browser ↗"
        onclick={openBrowser}
        disabled={busy}><span class="browser-label">Browser</span> ↗</button
      >
    {/if}
    {#if frame || pageHost}
      <button
        class="btn small controls"
        title="App controls"
        aria-label="App controls"
        popovertarget="app-controls"><Icon name="menu" size={18} /></button
      >
    {/if}
    <RefreshButton mobileOnly />
  </div>
  {#if restriction}
    <div class="setup">
      <div class="connection">
        <p role="status">{restriction}</p>
        {#if client.hardware}<p>Required hardware · {client.hardware}</p>{/if}
        {#if path}<p>From Chat · {path}</p>{/if}
        {@render settings()}
      </div>
    </div>
  {:else if frame || pageHost}
    {#if frame}
      {#key reload + ":" + frame}
        <iframe
          use:watchWidget={{record,library}}
          title={def.name}
          sandbox="allow-scripts"
          referrerpolicy="no-referrer"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'; payment 'none'; fullscreen 'none'"
          src={frame}
        ></iframe>
      {/key}
    {:else if pageProblem}
      <div class="loading">
        <p role="alert">{pageProblem}</p>
        <button class="btn" onclick={() => attempt++}>Try again</button>
      </div>
    {:else}<div class="loading" role="status">Opening {def.name}…</div>{/if}
    <div id="app-controls" popover="auto" bind:this={controls}>
      <button
        class="btn small close"
        aria-label="Close controls"
        popovertarget="app-controls"
        popovertargetaction="hide">×</button
      >
      {@render details()}
    </div>
  {:else}<div class="setup">{@render details()}</div>{/if}
</div>

{#snippet details()}
  <div class="connection">
    <header>
      <AppIcon id={appIcon(def)} size={48} />
      <div>
        {#if frame || pageHost}<h2>{def.name}</h2>{/if}
        <small>{clientTitle(client)}</small>
      </div>
      {@render settings()}
    </header>
    {#if client.hardware}<p>Required hardware · {client.hardware}</p>{/if}
    {#if link}<p class="path">From Chat · {path ?? "This app doesn’t support that link."}</p>{/if}
    {#if def.setup}
      <AppPreparation {record} {library} {resources} bind:suggestion />
    {/if}
    {#if client.server && !def.setup}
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
                }, "Connecting")}>{service.action}</button
            >
          {/if}
        {:else if !record.binding}<p>Choose a server in App settings.</p>
        {:else}<p>
            {serviceReadiness(record, resources)}. Check Services or ask the host to review Sharing.
          </p>{/if}
      </section>
    {/if}
    {#if canLaunch || selectable}
      <section>
        {#if offersBrowser(record) && offersBinary(record) && desktop}
          <div class="buttons">
            {#each ["Website", "Desktop program"] as name, i}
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
          <div class="row">
            <strong>{client.program}</strong>
            {#if selectable && status === "Program launched"}<span role="status">{status}</span>{/if}
          </div>
          {#if !desktop}<p>Open {client.program} yourself, or use desktop AMS to choose and launch it.</p>
          {:else}
            <p>
              {program
                ? "Check the file below before you launch. It runs with your account’s access."
                : "Choose your installed copy of " + client.program + ". AMS will remember it on this computer."}
            </p>
            {#if program}
              <code>{program.path}</code>
              {#if direct}
                <label><input type="checkbox" bind:checked={remember} /> Launch directly from Home next time</label>
              {/if}
            {/if}
            <div class="buttons">
              <button class="btn" class:primary={!program} disabled={busy} onclick={() => local("choose")}
                >{program ? "Change program" : "Choose program"}</button
              >
              {#if program}
                <button class="btn" disabled={busy} onclick={() => local("forget")}>Forget</button>
                <button
                  class="btn primary"
                  disabled={busy || !canLaunch || (client.server && !endpoint) || !!(link && !path)}
                  onclick={() => local("launch")}
                  >{def.setup ? "Launch " + client.program : "Launch program"}</button
                >
              {/if}
            </div>
          {/if}
        {:else}
          <strong>Browser</strong>
          {#if pageHost}
            <p>Opened through the shared service. No local port is needed.</p>
          {:else if website}
            <p>{website}</p>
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
    {/if}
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
            Check folder access in Sharing.
          </p>{/if}
      </section>
    {/if}
    {#if client.routes && mayShare(record)}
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
        {#if def.visibility === "public"}<code>{url || "Use letters, numbers, dashes or underscores."}</code>
          <button
            class="btn small"
            disabled={!url || busy}
            onclick={() =>
              run(async () => {
                await navigator.clipboard.writeText(url);
                status = "Link copied";
              })}>Copy link</button
          >
        {/if}
        <button
          class="btn primary"
          disabled={!url || busy}
          onclick={() => app.openTask("apps", "share-link", url)}>Share app at this link</button
        >
        {#if def.visibility === "public"}<details>
            <summary>Send link only</summary><SendApp message={url} />
          </details>{/if}
      </section>
    {/if}
    {#if problem}<p role="alert">{problem}</p>{/if}
    {#if status && status !== "Program launched"}<p role="status">{status}</p>{/if}
  </div>
{/snippet}

<style>
  .app-frame {
    height: 100%;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .web-bar {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex: none;
    background: var(--surface);
    padding: calc(0.5rem + var(--safe-top, 0px)) 0.8rem 0.5rem;
    border-bottom: 1px solid var(--line);
  }
  .web-bar button {
    min-height: 2.55rem;
    flex: none;
  }
  .title {
    flex: 1;
    min-width: 0;
  }
  .title strong,
  .title small {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: 1.24;
  }
  .title strong {
    font-size: 1.05rem;
  }
  .title small {
    font-size: 0.84em;
  }
  .web-bar .controls {
    width: 2.55rem;
    padding: 0;
    display: grid;
    place-items: center;
  }
  .setup,
  iframe {
    flex: 1;
    min-height: 0;
    width: 100%;
    border: 0;
  }
  .setup {
    overflow: auto;
  }
  iframe {
    display: block;
    background: var(--bg);
  }
  .loading {
    margin: auto;
    padding: 1.5rem;
    text-align: center;
  }
  #app-controls {
    margin: auto;
    max-height: 90dvh;
    width: min(35rem, 94vw);
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    padding: 0;
    border-radius: 1.2em;
    overflow: auto;
    overscroll-behavior: contain;
  }
  #app-controls::backdrop {
    background: #060315aa;
  }
  .close {
    float: right;
    margin: 0.9rem 0.9rem 0.45rem 0.35rem;
  }
  #app-controls section {
    background: var(--bg);
  }
  @container tasks (width<450px) {
    :global(html.is-mobile) .web-bar .browser-label { display: none; }
  }
  @container tasks (width<375px) {
    .web-bar {
      gap: 0.35rem;
      padding-inline: 0.45rem;
    }
    .web-bar button {
      font-size: 0.8rem;
    }
  }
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
