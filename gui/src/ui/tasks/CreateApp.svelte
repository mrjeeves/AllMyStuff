<script module lang="ts">
  export type BuilderPage = "Basics" | "Source" | "Connect" | "Launch" | "Setup" | "Review";
</script>

<script lang="ts">
  import type { Item } from "./catalog";
  import { untrack } from "svelte";
  import { app } from "../../store.svelte";
  import { siteIsWeb } from "../../types";
  import type { Snippet } from "svelte";
  import {
    readClient,
    type BundleRef,
    nextVersion,
    compareVersions,
    clientTitle,
    readInstallation,
    type Visibility,
    type Client,
    type FolderRef,
    type Binding,
    type Installation,
  } from "../../fleet-apps";
  import AppIconPicker from "./AppIconPicker.svelte";
  import Icon from "./Icon.svelte";
  import SetupBuilder from "./SetupBuilder.svelte";
  import { compatibility } from "../../app-compatibility";
  import AppCompatibility from "./AppCompatibility.svelte";
  import AppHelp from "./AppHelp.svelte";
  import AppIcon from "./AppIcon.svelte";

  let {
    editing,
    installWeb,
    initialService,
    scheme,
    servers,
    installed,
    review,
    reviewing,
    page,
    changeStep,
    chooseServer,
    chooseFolder,
    folder,
    binding,
    fleet,
  }: {
    initialService?: Item;
    installWeb:(url:string)=>void;
    editing?: Installation;
    scheme?: string;
    servers: Item[];
    installed: Installation[];
    review: (entry: Installation) => void;
    reviewing: boolean;
    page: BuilderPage;
    changeStep: (step: BuilderPage) => void;
    chooseServer: Snippet;
    chooseFolder: Snippet;
    folder?: FolderRef;
    binding?: Binding;
    fleet: boolean;
  } = $props();
  const templates = $derived([
    {
      id: "browser",
      title: "Browser app",
      description: "Open a web address or a service on your fleet.",
      placeholder: "Project dashboard",
    },
    {
      id: "binary",
      title: "Desktop program",
      description: "Start an installed program, with or without a server.",
      placeholder: "Photo editor",
    },
    {
      id: "page",
      title: "Self-contained app",
      description: "Bring one HTML file. Add a multiplayer room if you like.",
      placeholder: "High Tide",
    },
    {
      id: "checklist",
      title: fleet ? "Shared checklist" : "Checklist",
      description: fleet ? "Check off tasks together." : "Track tasks on this device.",
      placeholder: "Studio checklist",
    },
    {
      id: "service",
      title: "Service connection",
      description: "Get a local address for a service.",
      placeholder: "Media server",
    },
    {
      id: "room",
      title: "Chat room",
      description: "Invite guests by room number.",
      placeholder: "Studio lounge",
    },
  ] as const);
  const original = untrack(() => editing);
  const def = original?.app;
  const initial = untrack(() => initialService);
  const site =
    initial?.site ?? (initial?.portId ? app.myExposedSites.find((s) => s.id === initial.portId) : undefined);
  let kind = $state<(typeof templates)[number]["id"]>(
    def ? (def.view === "connection" ? def.client!.kind : def.view) :
      initial && !(site && siteIsWeb(site)) ? "binary" : "browser"
  );
  let tags = $state(def?.tags?.join(", ") ?? "");
  let publisher = $state(def?.publisher ?? "");
  let visibility = $state<Visibility>(def?.visibility ?? "private"),
    icon = $state<string | undefined>(def?.icon);
  let program = $state(def?.client?.program ?? ""),
    url = $state(def?.client?.url ?? ""),
    links = $state(def?.client?.routes?.join(", ") ?? ""),
    alternative = $state(!!def?.client?.alternative),
    external = $state(!!def?.client?.external);
  const browser = $derived(kind === "browser");
  import { prepareFolder, quotaMiB } from "../../bundle-cache";
  import { bytesLabel, MiB } from "../../app-bundle";
  let bundle = $state.raw<BundleRef | undefined>(def?.page?.bundle);
  let packing = $state(false);
  async function pack(files: {path:string;file:Blob}[]) {
    if(packing)return;
    problem="";packing=true;
    try {
      bundle=await prepareFolder(files);
      html="";
    } catch(e) {problem=String(e);}
    finally {packing=false;}
  }
  async function chooseFiles(input:HTMLInputElement,folder:boolean) {
    const files=Array.from(input.files??[]);
    if(!files.length)return;
    input.value="";
    if(!folder && files[0].size<=6144) {
      try {html=new TextDecoder("utf-8",{fatal:true}).decode(await files[0].arrayBuffer());bundle=undefined;problem="";}
      catch {problem="Choose a UTF-8 HTML file.";}
      return;
    }
    await pack(files.map(file=>({path:folder ? file.webkitRelativePath.split("/").slice(1).join("/") : "index.html",file})));
  }
  let html = $state(def?.page?.html ?? ""), multiplayer = $state(!!def?.page?.multiplayer);
  let players = $state(def?.page?.players ?? 8);
  let dropIn = $state(!!def?.page?.dropIn);
  const online = $derived(kind === "room" || (kind === "page" && multiplayer));
  const custom = $derived(browser || kind === "binary");
  let hasServer = $state(def?.client?.server ?? !!initial);
  const connected = $derived(custom && hasServer);
  let live = $state(def ? !!def.client?.liveService : true),
    desktopOnly = $state(!!def?.client?.desktopOnly),
    hardware = $state(def?.client?.hardware ?? "");
  const web = $derived(browser || (connected && alternative));
  const needsProgram = $derived(!browser || (connected && alternative));
  const template = $derived(templates.find((t) => t.id === kind)!);
  const id = def?.id ?? ("local." + crypto.randomUUID());
  let linkId = $state(def?.id ?? "");
  let version = $state(def ? nextVersion(def.version) : "1.0.0");
  let name = $state(def?.name ?? initial?.title.slice(0, 48) ?? ""),
    signal = $state(def?.signal ?? ""),
    stun = $state(def?.stun ?? ""),
    problem = $state("");
  let primary = $state(def?.desktop === "main-if-open");

  let builder = $state<SetupBuilder>();
  const configurable = $derived(custom || kind === "service");
  export function pages(): BuilderPage[] {
    return configurable ? ["Basics", "Source", "Connect", "Launch", "Review"] : ["Basics", "Setup", "Review"];
  }
  const basics = $derived(page === "Basics");
  const source = $derived(page === "Source" || page === "Setup");
  const preferences = $derived(page === "Launch" || page === "Setup");
  const order = $derived(pages());
  const index = $derived(order.indexOf(page));
  const next = $derived(order[index + 1]);
  export function clearProblem() {
    problem = "";
  }
  const view = $derived(kind === "room" || kind === "checklist" || kind === "service" || kind === "page" ? kind : "connection");
  const client = $derived<Client | undefined>(
    custom
      ? {
          kind: browser ? "browser" : "binary",
          server: connected,
          alternative: connected && alternative ? true : undefined,
          external: web && external ? true : undefined,
          liveService: connected && web && live ? true : undefined,
          desktopOnly: web && desktopOnly ? true : undefined,
          hardware: hardware.trim() || undefined,
          url: browser && !connected ? url : undefined,
          program: needsProgram ? program : undefined,
          routes: links.trim() ? links.split(",").map((l) => l.trim()) : undefined,
        }
      : undefined
  );
  const appId = $derived(!original && custom && links.trim() && linkId.trim() ? linkId.trim() : id);
  const info = $derived(
    compatibility(
      { view, client, setup: configurable ? builder?.collect(true).setup : undefined },
      connected || kind === "service" ? scheme : undefined,
      custom && !!folder
    )
  );
  const sourceMissing = $derived.by(() => {
    if (kind === "page" && packing) return "Preparing app…";
    if (kind === "page" && !bundle && !html.trim()) return "Choose an HTML file or paste a page.";
    if (kind === "page" && new TextEncoder().encode(html).length > quotaMiB()*MiB) return "Increase the limit in App Library → App storage.";
    if ((connected || kind === "service") && !binding && !original) return "Choose a service exposed to your fleet first.";
    if (browser && !connected && !url.trim()) return "Enter the website address.";
    if (custom && needsProgram && !program.trim()) return "Enter the program’s display name.";
    return "";
  });
  const suggestedName = $derived.by(() => {
    if (connected || kind === "service") return initialService?.title.slice(0, 48);
    if (kind === "binary") return program.trim().slice(0, 48);
    if (browser && url.trim()) {
      try { return new URL(url).hostname.replace(/^www\./, "").slice(0, 48); }
      catch { return ""; }
    }
    return "";
  });
  const canReview = $derived(!!(name.trim() || suggestedName) && !sourceMissing && !info.fixAt);
  function fail(at: BuilderPage, message: string) {
    problem = message;
    changeStep(at);
    return false;
  }
  function validateSource() {
    if (sourceMissing) return fail(configurable ? "Source" : "Setup", sourceMissing);
    if (client) {
      try {
        readClient({ ...client, routes: undefined });
      } catch (e) {
        return fail(
          "Source",
          e instanceof TypeError
            ? "Enter a valid HTTPS website address."
            : String(e instanceof Error ? e.message : e)
        );
      }
    }
    if (info.fixAt === "Source") return fail("Source", info.reason);
    return true;
  }
  function advance() {
    if (!name.trim() && suggestedName) name = suggestedName;
    if (next === "Review") {
      prepare();
      return;
    }
    if (source && !validateSource()) return;
    if (page === "Connect") {
      try {
        builder?.collect();
      } catch (e) {
        fail("Connect", e instanceof Error ? e.message : String(e));
        return;
      }
    }
    clearProblem();
    changeStep(next);
  }
  export async function prepare() {
    if (packing) return;
    if (kind==="page" && !bundle && new Blob([html]).size>6144) {
      await pack([{path:"index.html",file:new Blob([html])}]);
      if (!bundle) return;
    }
    if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version) || (def && compareVersions(version,def.version) <= 0)) {
      fail("Basics", def ? "Choose a version newer than " + def.version + "." : "Use a version such as 1.0.0.");
      return;
    }
    if (!name.trim() && suggestedName) name = suggestedName;
    if (!name.trim()) {
      fail("Basics", "Give your app a name.");
      return;
    }
    if (!validateSource()) return;
    if (info.fixAt) {
      fail(info.fixAt, info.reason);
      return;
    }
    let at: BuilderPage = configurable ? "Connect" : "Setup";
    try {
      const { setup, attachments } = configurable ? (builder?.collect() ?? {}) : {};
      if (custom) at = "Launch";
      const entry = readInstallation({
        attachments,
        source: original?.source ?? "own",
        receivedFrom: original?.receivedFrom,
        originalSender: original?.originalSender,
        customizedFrom: original && original.source !== "own" ? original.customizedFrom ?? def?.version : undefined,
        instance: original?.instance,
        mode: kind === "page" && multiplayer ? "full_mesh" : kind==="room" && original ? original.mode : "hubs",
        binding: connected || kind === "service" ? binding : undefined,
        folder: custom ? folder : undefined,
        app: {
          format: "ams.app/v1",
          version,
          publisher,
          basedOn: def?.basedOn,
          overview: def?.overview,
          network: kind==="room" ? def?.network : undefined,
          visibility,
          tags: tags.split(",").map(s=>s.trim()).filter(Boolean),
          icon,
          setup,
          id: appId,
          name,
          view,
          page: kind === "page" ? {html,...(bundle?{bundle}:{}),multiplayer,players: multiplayer ? players : undefined,
            ...(multiplayer && dropIn ? {dropIn:true} : {})} : undefined,
          client,
          description: def?.description ?? (client
            ? clientTitle(client)
            : kind === "checklist"
              ? "Shared checklist"
              : kind === "room"
                ? "Chat room"
                : kind === "page" ? "Self-contained app" : "Fleet service"),
          requests: {},
          desktop: primary || (!original && kind === "page") ? "main-if-open" : "window",
          signal: online && signal.trim() ? signal.trim() : undefined,
          stun: online && signal.trim() && stun.trim() ? stun.trim() : undefined,
        },
      });
      problem = "";
      if (configurable) at = "Connect";
      review(entry);
    } catch (error) {
      fail(
        at,
        kind === "room" && (error instanceof TypeError || String(error).includes("signaling address"))
          ? "Enter a valid wss:// signaling server address."
          : error instanceof Error
            ? error.message
            : String(error)
      );
    }
  }
</script>

<div hidden={reviewing}>
  <form
    onsubmit={(event) => {
      event.preventDefault();
      if (basics && canReview) prepare();
      else advance();
    }}
    oninput={() => (problem = "")}
  >
    <fieldset hidden={!basics} disabled={!basics}>
      <div class="identity">
        <AppIconPicker bind:icon fallback={kind === "page" ? "code:lagoon" : kind} />
        <label
          >App name<input required={!suggestedName} maxlength="48" bind:value={name} placeholder={suggestedName || template.placeholder} /></label
        >
      </div>
      {#if def}
        <label>New version<input maxlength="40" bind:value={version} /></label>
        <small>{template.title} · Currently v{def.version} · {def.id}</small>
        {#if original?.source==="copy"}<small>Edits apply to your fleet’s copy. Future updates can replace your changes.</small>{/if}
      {/if}
      <fieldset hidden={!!def}>
        <legend>What are you making?</legend>
        <div class="templates">
          {#each templates as option, i}
            {#if i === 2}
              {#if basics && (custom || kind === "service")}
                <div class="quick-source">
                  {#if custom && servers.length}
                    <button type="button" class="switch-source" onclick={() => hasServer = !hasServer}>
                      {hasServer ? (browser ? "Use a web address" : "No server needed") : "Use a fleet service"}
                    </button>
                  {/if}
                  {#if connected || kind === "service"}
                    {@render chooseServer()}
                  {:else if browser}
                    <label>Website<input inputmode="url" maxlength="512" autocapitalize="off"
                      spellcheck={false} bind:value={url} placeholder="https://example.org" /></label>
                    {#if url.trim() && !def}
                      <button class="btn small" type="button" onclick={()=>installWeb(url)}>
                        <Icon name="download" size={17}/>{fleet?"Install to Fleet":"Install web app"}
                      </button>
                    {/if}
                  {/if}
                  {#if custom && needsProgram}
                    <label>Program name<input maxlength="64" bind:value={program} placeholder="Studio Player" /></label>
                  {/if}
                </div>
              {/if}
              <strong class="divider">Or bring your own page</strong>
            {:else if i === 3}
              <strong class="divider">Or use a built-in tool</strong>
            {/if}
            <label class:selected={kind === option.id} class:preset={i >= 3} class:standalone={option.id === "page"} title={option.description}>
              <input
                type="radio"
                name="template"
                aria-label={option.title}
                aria-describedby={"template-" + option.id}
                value={option.id}
                bind:group={kind}
              />
              <AppIcon id={option.id==="page" ? "code:lagoon" : option.id} size={32} />
              <span
                ><strong>{option.title}</strong><small id={"template-" + option.id}>{option.description}</small
                ></span
              >
            </label>
          {/each}
        </div>
      </fieldset>
      {#if !original || original.source==="own"}
        <label>Created by<input bind:value={publisher} maxlength="80" placeholder="Optional public name" /></label>
      {/if}
      <label>Tags<input bind:value={tags} placeholder="Games, Flying, Multiplayer" maxlength="406" />
        <small>Separate tags with commas. App Library groups apps by tag.</small>
      </label>
      <fieldset class="distribution forwarding" disabled={!!original && original.source !== "own"}>
        <legend>App Library visibility</legend>
        <div class="modes">
          {#each ["private", "requestable", "public"] as v}
            <label class:selected={visibility === v}>
              <input type="radio" name="visibility" aria-label={v === "private" ? "Private" : v==="requestable" ? "Requestable" : "Public"}
                value={v} bind:group={visibility} />
              {v === "private" ? "Private" : v==="requestable" ? "Requestable" : "Public"}
            </label>
          {/each}
        </div>
        <small>{visibility === "private"
          ? "Only people you send a share card to can get this app."
          : visibility==="requestable" ? "Visible fleets can browse the app and ask you for a copy. You approve each request."
          : "Visible fleets can download and share a copy. Service and drive access stay separate."}</small>
      </fieldset>
    </fieldset>
    <fieldset hidden={basics} disabled={basics}>
      <div class="summary">
        <AppIcon id={icon ?? kind} size={42} />
        <div>
          <strong>{name || "Untitled app"}</strong><small
            >{template.title} · {visibility === "private" ? "Private" : visibility==="requestable" ? "Requestable" : "Public"}</small
          >
        </div>
        {#if configurable && page !== "Launch" && name.trim() && !sourceMissing && !info.fixAt}
          <button type="button" class="btn small" onclick={prepare}>Review now</button>
        {/if}
      </div>
      {#if source}
        {#if custom}
          <fieldset class="distribution">
            <legend>{browser ? "Where is the web app?" : "Does it need a server?"}</legend>
            <div class="modes">
              <label class:selected={!hasServer}
                ><input type="radio" name="source" value={false} bind:group={hasServer} />{browser
                  ? "Web address"
                  : "Standalone"}</label
              >
              <label class:selected={hasServer}
                ><input type="radio" name="source" value={true} bind:group={hasServer} />Fleet service</label
              >
            </div>
          </fieldset>
          {#if browser && !connected}
            <AppHelp
              label="the website"
              tip="Use an HTTPS address without a login, query string or fragment. By default the website fills the app in AMS."
              ><label
                >Website<input
                  required
                  maxlength="512"
                  inputmode="url"
                  autocapitalize="off"
                  spellcheck={false}
                  bind:value={url}
                  placeholder="https://example.org"
                /></label
              ></AppHelp
            >
            <small
              >The site connects to its own APIs and WebSockets. No AMS port is needed for those connections.</small
            >
            {#if !def && url.trim()}
              <button class="btn small" type="button" onclick={()=>installWeb(url)}>
                <Icon name="download" size={17}/>{fleet?"Install to Fleet":"Install web app"}
              </button>
            {/if}
          {/if}
          {#if connected}
            {@render chooseServer()}
            {#if web}
              <AppHelp
                label="how the page loads"
                tip="Live apps load more files or use an API or WebSocket through this service. A single page runs after one request and needs no live connection."
              >
                <label
                  >How does it work?<select bind:value={live}>
                    <option value={true}>Live web app</option>
                    <option value={false}>Self-contained page</option>
                  </select></label
                >
              </AppHelp>
              {#if live}
                <small
                  >Use this for files, APIs or WebSockets on this service. A phone browser can’t map the local
                  port. If the site has a reachable HTTPS address, choose Web address.</small
                >
              {:else if scheme === "http" && !external}
                <small
                  >Serve one page up to 256 KiB with no further requests. For phone browsers include <code
                    >X-AMS-App: {appId}</code
                  >.</small
                >
              {:else if external}
                <small>Opening a fleet service outside AMS needs a local port, even for a single page.</small>
              {:else if scheme === "https"}
                <small
                  >Private HTTPS services need a local port. For phone browsers, use a reachable web address.</small
                >
              {/if}
            {/if}
            <AppHelp
              label="another client"
              tip="Offer both clients for the same service. Each device can remember which one to use. The service must also have a web interface."
            >
              <label class="check"
                ><input type="checkbox" bind:checked={alternative} />{browser
                  ? "Also offer a desktop program"
                  : "Also offer a web version"}</label
              >
            </AppHelp>
          {/if}
          {#if web}
            <AppHelp
              label="the external browser"
              tip="Choose this if the site blocks embedded views or needs a browser sign-in. The link opens the site directly. Users can change this in App settings."
            >
              <label class="check"
                ><input type="checkbox" bind:checked={external} />Open in external browser</label
              >
            </AppHelp>
          {/if}
          {#if needsProgram}
            <AppHelp
              label="the program"
              tip="Only the display name is shared. Each user chooses a trusted program on their computer before they can launch it."
            >
              <label
                >Program name<input
                  required
                  maxlength="64"
                  bind:value={program}
                  placeholder="Studio Player"
                /></label
              >
            </AppHelp>
          {/if}
          {#if needsProgram}<small
              >Each person chooses an installed copy on their computer. Phones can’t run desktop programs.</small
            >{/if}
          <details class="extra" open={!!hardware.trim() || (web && desktopOnly)}>
            <summary>Device requirements{(web && desktopOnly) || hardware.trim() ? " · On" : ""}</summary>
            {#if web}<label class="check"
                ><input type="checkbox" bind:checked={desktopOnly} />Requires a computer</label
              >{/if}
            <label
              >Required hardware (optional)<input
                maxlength="96"
                bind:value={hardware}
                placeholder="USB audio interface"
              /></label
            >
            <small
              >People will see this before installing. AMS doesn’t inspect the device or grant hardware access.</small
            >
          </details>
        {:else if kind === "service"}
          {@render chooseServer()}
        {:else if kind === "page"}
          <label>HTML file<input type="file" disabled={packing} accept="text/html,.html,.htm" onchange={e=>chooseFiles(e.currentTarget,false)}/></label>
          <label>App folder<input type="file" disabled={packing} {...{webkitdirectory:true}} multiple onchange={e=>chooseFiles(e.currentTarget,true)}/></label>
          <small>Choose just the app’s files, including index.html. Everyone you send it to receives the entire folder. Leave out secrets and personal files.</small>
          {#if packing}<p role="status">Preparing app…</p>
          {:else if bundle}
            <strong>{bundle.files} {bundle.files===1?"file":"files"} · {bytesLabel(bundle.bytes)} compressed · {bytesLabel(bundle.unpacked)} expanded</strong>
            <button class="btn small" type="button" onclick={()=>{bundle=undefined;html="";}}>Replace with pasted source</button>
          {:else}
            <label>Page source<textarea rows="7" spellcheck="false" bind:value={html} placeholder="<h1>Hello!</h1>"></textarea></label>
          {/if}
          <small>Progress stays on this device. Manage package space in App Library.</small>
          <label class="check"><input type="checkbox" bind:checked={multiplayer}/>Enable multiplayer rooms</label>
          {#if multiplayer}
            <small>Players can host, join or find a match. Use window.ams to exchange game messages.</small>
            <label>Room size<select bind:value={players}>
              {#each [2,3,4,5,6,7,8] as size}<option value={size}>{size} players</option>{/each}
            </select></label>
            {#if !signal.trim()}
              <label class="check"><input type="checkbox" bind:checked={dropIn}/>Let friends join during play</label>
              {#if dropIn}<small>Skip the lobby. Your game handles late arrivals and host changes through the AMS session event.</small>{/if}
            {/if}
            {#if !dropIn}
              <details><summary>Custom coordinator</summary>
                <label>Signaling server<input type="url" bind:value={signal} placeholder="wss://…" /></label>
              </details>
            {/if}
          {/if}
        {:else if kind === "room"}
          <p>
            Share a room number or match with a guest. The temporary room uses MyOwnMesh and keeps guests outside
            your fleet.
          </p>
          <details open={!!signal.trim() || !!stun.trim()}>
            <summary>Use a custom coordinator</summary>
            <AppHelp
              label="the signaling server"
              tip="Enter the secure WebSocket address of the server that matches room numbers. It helps participants find each other and can see their network addresses."
            >
              <label>Room signaling server<input bind:value={signal} placeholder="wss://…" /></label>
            </AppHelp>
            <AppHelp
              label="STUN"
              tip="A STUN server helps devices find their public network address. It can see that address. Leave this blank for local testing."
            >
              <label>STUN server (optional)<input bind:value={stun} placeholder="stun:example.org:3478" /></label>
            </AppHelp>
          </details>
        {:else}
          <p>
            {fleet
              ? "Your devices will share the same list. Add your first task when you open it."
              : "Your list will stay on this device. Add your first task when you open it."}
          </p>
        {/if}
      {/if}
      {#if configurable}
        <SetupBuilder
          bind:this={builder}
          {original}
          {servers}
          installed={installed.filter(r=>r.app.id!==id)}
          {visibility}
          connected={connected || kind === "service"}
          primary={connected || kind === "service" ? binding : undefined}
          folder={custom ? folder : undefined}
          {page}
        />
        {#if page === "Connect" && custom}
          {@render chooseFolder()}
        {/if}
      {/if}
      {#if preferences}
        <AppHelp
          label="the main window"
          tip="On desktop, open this app inside AllMyStuff when the main window is visible. Otherwise it opens in its own window. Phones always use the main screen."
        >
          <label class="check"
            ><input type="checkbox" bind:checked={primary} />Use the main window when open</label
          >
        </AppHelp>
        {#if custom}
          <details class="extra" open={!!links.trim()}>
            <summary>Open specific items from Chat{links.trim() ? " · On" : ""}</summary>
            <small>Only set this up if the app supports links to items like projects or playlists.</small>
            <AppHelp
              label="Chat links"
              tip="List the link names your app understands, separated by commas. For example, album lets Chat open a link to album/42. The browser receives a URL fragment and native clients receive AMS_APP_LINK."
            >
              <label
                >Chat links (optional)<input
                  maxlength="270"
                  bind:value={links}
                  placeholder="album, track"
                /></label
              >
            </AppHelp>
            {#if links.trim()}
              <AppHelp
                label="the link ID"
                tip="If the app already makes Chat links, enter its published ID. Otherwise AMS creates a unique ID. Everyone who opens a link needs an installed app with that ID."
              >
                <label
                  >App ID for links (optional)<input readonly={!!original} maxlength="80" bind:value={linkId} placeholder={id} /></label
                >
              </AppHelp>
            {/if}
          </details>
        {/if}
      {/if}
    </fieldset>
    <footer>
      {#if !basics}
        <button
          type="button"
          class="btn"
          onclick={() => {
            problem = "";
            changeStep(order[index - 1]);
          }}>Back</button
        >
      {/if}
      {#key page}<AppCompatibility {info} />{/key}
      {#if problem}<small role="alert">{problem}</small>
      {/if}
      {#if basics && canReview}
        <button type="button" class="btn" onclick={advance}>Next</button>
        <button type="submit" class="btn primary">
          Review now <Icon name="next" size={14}/>
        </button>
      {:else}
      <button
        type="submit"
        class="btn primary"
        disabled={basics
          ? !name.trim() && !suggestedName
          : (source && (connected || kind === "service") && !binding) || info.fixAt === page}
      >
        {next === "Review" ? "Review app" : "Next"}
        <Icon name="next" size={14} />
      </button>
      {/if}
    </footer>
  </form>
</div>

<style>
  textarea { width:100%;box-sizing:border-box;background:var(--bg);color:inherit;font: .85rem/1.5 monospace;border:1px solid var(--line);border-radius:.7rem;padding:.8rem;resize:vertical; }
  select {
    width: 100%;
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--line-strong);
    min-height: 2.65rem;
    padding: 0.55em 0.7em;
    border-radius: 0.6em;
    font: inherit;
  }
  code {
    overflow-wrap: anywhere;
    user-select: text;
  }
  .identity {
    display: grid;
    grid-template-columns: 54px minmax(0, 1fr);
    align-items: center;
    gap: 0.9em;
    margin: 0.8em 0;
  }
  .identity label {
    grid-area: 1/2;
    margin: 0;
    min-width: 0;
  }
  .identity input {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
  }
  .distribution {
    margin-bottom: 0.65em;
  }
  .quick-source { grid-column: 1/-1; min-width: 0; }
  .templates label.standalone { grid-column: 1/-1; }
  .quick-source label { display: block; }
  .quick-source input { margin-top: .4em; box-sizing: border-box; }
  .switch-source {
    float: right;
    background: transparent;
    color: var(--accent-ink);
    font: inherit;
    font-size: .9em;
    border: 0;
    padding: .35em 0;
    cursor: pointer;
  }
  .forwarding { margin-top: 1em; font-size: .92em; }
  .forwarding legend { margin-bottom: .3em; }
  .forwarding label { text-align: center; }
  .modes {
    display: grid;
    grid-template-columns: 1fr 1.4fr 1fr;
    gap: 4px;
    border-radius: 14px;
    padding: 4px;
    background: var(--bg);
    border: 1px solid var(--line);
  }
  .modes label {
    margin: 0;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.45em;
    min-height: 42px;
    border-radius: 10px;
    cursor: pointer;
    font-weight: 650;
  }
  .modes input {
    opacity: 0;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: pointer;
    margin: 0;
  }
  .modes label.selected {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 13%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 42%, transparent);
  }
  .modes label:focus-within {
    outline: 2px solid var(--accent);
  }
  .distribution small {
    display: block;
    line-height: 1.4;
    margin-top: 0.55em;
    color: var(--ink-soft);
  }
  fieldset {
    border: 0;
    min-width: 0;
    margin: 0;
    padding: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 0.75em;
  }
  .divider {
    grid-column: 1/-1;
    margin: 0.5em 0 0.2em;
    font-size: 0.92em;
    color: var(--ink-soft);
  }

  .templates {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 0.5em;
    margin-bottom: 0.25em;
  }
  .templates label.preset {
    grid-column: span 2;
    align-content: start;
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .templates label.preset span {
    grid-column: 1/-1;
    grid-row: 2;
  }
  .templates > label {
    grid-column: span 3;
    position: relative;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.9em;
    margin: 0;
    padding: 0.65em;
    gap: 0.6em;
    cursor: pointer;
  }
  .templates > label::after {
    content: "";
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 50%;
    border: 1.5px solid var(--ink-soft);
  }
  .templates > label:hover {
    border-color: var(--accent);
  }
  .templates label.selected::after {
    background: var(--accent-ink);
    border-color: var(--accent-ink);
    box-shadow: inset 0 0 0 3px var(--surface);
  }
  .templates small {
    display: block;
    font-size: 0.89em;
    line-height: 1.35;
    color: var(--ink-soft);
    margin-top: 0.2em;
  }
  .templates > label > input {
    position: absolute;
    opacity: 0;
    width: 100%;
    height: 100%;
    inset: 0;
    margin: 0;
    cursor: pointer;
  }
  .templates > label:focus-within {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .templates .selected {
    border-color: var(--accent-ink);
    background: color-mix(in srgb, var(--accent) 10%, var(--bg));
  }
  p {
    color: var(--ink-soft);
    font-size: 0.94em;
    line-height: 1.4;
    margin: 0.85em 0;
  }
  label {
    display: grid;
    gap: 0.45em;
    margin: 0.4em 0;
  }
  input:not([type]) {
    min-width: 0;
    width: 100%;
    padding: 0.65em;
    color: var(--ink);
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: 0.6em;
    font: inherit;
  }
  .check {
    display: flex;
    align-items: center;
  }
  .check input {
    accent-color: var(--accent);
  }
  .check input {
    flex-shrink: 0;
  }
  @media (max-width: 625px) {
    .templates label.preset span {
      grid-column: auto;
      grid-row: auto;
    }
    .templates {
      grid-template-columns: 1fr;
    }
    .templates > label,
    .templates label.preset {
      grid-column: 1/-1;
      grid-template-columns: auto minmax(0, 1fr) auto;
      font-size: 0.95em;
      gap: 0.65em;
      padding: 0.65em;
    }
  }
  [role="alert"] {
    color: var(--warn);
  }
  .summary,
  footer {
    display: flex;
    align-items: center;
    gap: 0.8em;
  }
  .summary {
    padding: 0 0 0.9em;
    margin-bottom: 0.85em;
    border-bottom: 1px solid var(--line);
  }
  .summary button {
    margin-left: auto;
    flex-shrink: 0;
  }
  .summary > div {
    min-width: 0;
  }
  .summary strong {
    overflow-wrap: anywhere;
    font-size: 1.15em;
  }
  .summary small,
  fieldset > small,
  details > small,
  footer small {
    display: block;
    color: var(--ink-soft);
    line-height: 1.4;
    margin-top: 0.2em;
  }
  fieldset > small {
    margin-bottom: 0.75em;
  }
  legend {
    font-weight: 650;
    margin-bottom: 0.5em;
  }
  summary {
    cursor: pointer;
    padding: 0.55em 0;
  }
  .extra {
    border-top: 1px solid var(--line);
    margin-top: 0.6em;
  }
  footer {
    position: sticky;
    bottom: 0;
    background: var(--surface);
    padding: 0.8rem 0 1rem;
    border-top: 1px solid var(--line);
    margin-top: 1em;
    z-index: 1;
    flex-wrap: wrap;
  }
  footer small {
    flex: 1 1 9em;
  }
  footer small[role="alert"] {
    flex-basis: 100%;
    order: -1;
    color: var(--warn);
  }
  footer .primary {
    margin-left: auto;
  }
  @media (max-width: 450px) {
    footer {
      gap: 0.4em;
    }
    footer .btn {
      padding-inline: 0.8em;
    }
  }
</style>
