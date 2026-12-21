<script lang="ts">
  import type { Item } from "./catalog";
  import { untrack } from "svelte";
  import { app } from "../../store.svelte";
  import { siteIsWeb } from "../../types";
  import type { Snippet } from "svelte";
  import { readInstallation, type FolderRef, type Binding, type Installation } from "../../fleet-apps";
  import AppIconPicker from "./AppIconPicker.svelte";
  import Icon from "./Icon.svelte";
  import type { Visibility } from "../../fleet-apps";
  import SetupBuilder from "./SetupBuilder.svelte";
  import type { Client } from "../../fleet-apps";
  import { compatibility } from "../../app-compatibility";
  import AppCompatibility from "./AppCompatibility.svelte";
  import AppHelp from "./AppHelp.svelte";
  import AppIcon from "./AppIcon.svelte";

  let {
    initialService,
    scheme,
    servers,
    installed,
    review,
    reviewing,
    basics,
    changeStep,
    chooseServer,
    chooseFolder,
    folder,
    binding,
    fleet,
  }: {
    initialService?: Item;
    scheme?: string;
    servers: Item[];
    installed: Installation[];
    review: (entry: Installation) => void;
    reviewing: boolean;
    basics: boolean;
    changeStep: (step: 1 | 2) => void;
    chooseServer: Snippet;
    chooseFolder: Snippet;
    folder?: FolderRef;
    binding?: Binding;
    fleet: boolean;
  } = $props();
  const templates = $derived([
    {
      id: "browser",
      title: "Website",
      description: "Open a site from its web address.",
      placeholder: "Project dashboard",
    },
    {
      id: "binary",
      title: "Desktop program",
      description: "Launch a program already on your computer.",
      placeholder: "Photo editor",
    },
    {
      id: "browser-server",
      title: "Web app on a server",
      description: "View a dashboard or library hosted on one of your devices.",
      placeholder: "Studio library",
    },
    {
      id: "binary-server",
      title: "Desktop program with a server",
      description: "Connect a program like Resolve to a shared server.",
      placeholder: "Studio player",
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
  const initial = untrack(() => initialService);
  const site =
    initial?.site ?? (initial?.portId ? app.myExposedSites.find((s) => s.id === initial.portId) : undefined);
  let kind = $state<(typeof templates)[number]["id"]>(
    initial ? (site && siteIsWeb(site) ? "browser-server" : "binary-server") : "browser"
  );
  let visibility = $state<Visibility>("private"),
    icon = $state<string>();
  let program = $state(""),
    url = $state(""),
    links = $state(""),
    alternative = $state(false),
    external = $state(false);
  const connected = $derived(kind === "browser-server" || kind === "binary-server");
  const browser = $derived(kind === "browser" || kind === "browser-server");
  const custom = $derived(browser || kind === "binary" || kind === "binary-server");
  const needsProgram = $derived(!browser || (connected && alternative));
  const template = $derived(templates.find((t) => t.id === kind)!);
  const id = "local." + crypto.randomUUID();
  let linkId = $state("");
  let name = $state(initial?.title.slice(0, 48) ?? ""),
    signal = $state(""),
    stun = $state(""),
    problem = $state("");
  let primary = $state(false),
    askDevice = $state(false),
    askFleet = $state(false),
    expanded = $state(false);

  let builder = $state<SetupBuilder>(),
    enabled = $state(false);
  const view = $derived(kind === "room" || kind === "checklist" || kind === "service" ? kind : "connection");
  const client = $derived<Client | undefined>(
    custom
      ? {
          kind: browser ? "browser" : "binary",
          server: connected,
          alternative: connected && alternative ? true : undefined,
          external: (browser || (connected && alternative)) && external ? true : undefined,
          url: kind === "browser" ? url : undefined,
          program: needsProgram ? program : undefined,
          routes: links.trim() ? links.split(",").map((l) => l.trim()) : undefined,
        }
      : undefined
  );
  const appId = $derived(custom && links.trim() && linkId.trim() ? linkId.trim() : id);
  const info = $derived(
    compatibility(
      { view, client, setup: basics ? undefined : builder?.collect(true).setup },
      basics ? undefined : scheme,
      custom && !!folder
    )
  );
  function prepare() {
    if (info.level === "conflict") return;
    if ((connected || kind === "service") && !binding) {
      problem = "Choose a service exposed to your fleet first.";
      return;
    }
    try {
      const { setup, attachments } = builder?.collect() ?? {};
      const entry = readInstallation({
        attachments,
        source: "own",
        mode: "hubs",
        binding: connected || kind === "service" ? binding : undefined,
        folder: custom ? folder : undefined,
        app: {
          format: "ams.app/v1",
          visibility,
          icon,
          setup,
          id: appId,
          name,
          view,
          client,
          description: custom
            ? template.title
            : kind === "checklist"
              ? "Shared checklist"
              : kind === "room"
                ? "Chat room"
                : "Fleet service",
          requests: {
            ...(askFleet ? { "fleet.name": "Show which fleet this app belongs to." } : {}),
            ...(askDevice ? { "device.name": "Show which device you are using." } : {}),
          },
          desktop: primary ? "main-if-open" : "window",
          signal: kind === "room" && signal.trim() ? signal.trim() : undefined,
          stun: kind === "room" && stun.trim() ? stun.trim() : undefined,
        },
      });
      problem = "";
      review(entry);
    } catch (error) {
      problem =
        kind === "room" && (error instanceof TypeError || String(error).includes("signaling address"))
          ? "Enter a valid wss:// signaling server address."
          : error instanceof Error
            ? error.message
            : String(error);
    }
  }
</script>

<div hidden={reviewing}>
  <form
    onsubmit={(event) => {
      event.preventDefault();
      if (basics) {
        if (name.trim()) changeStep(2);
      } else prepare();
    }}
    oninput={() => (problem = "")}
  >
    <fieldset hidden={!basics} disabled={!basics}>
      <fieldset class="distribution">
        <legend>Who can share this app?</legend>
        <div class="modes">
          {#each ["private", "public"] as v}
            <label class:selected={visibility === v}>
              <input
                type="radio"
                name="visibility"
                aria-label={v === "private" ? "Private" : "Public"}
                value={v}
                bind:group={visibility}
              />
              <Icon name={v === "private" ? "lock" : "sites"} size={17} />{v === "private" ? "Private" : "Public"}
            </label>
          {/each}
        </div>
        <small
          >{visibility === "private"
            ? "Only your fleet can invite people. Recipients can’t pass the app on."
            : "Anyone can pass the app on. Plan for more traffic. You still control access to your services and files."}</small
        >
      </fieldset>
      <div class="identity">
        <AppIconPicker bind:icon fallback={kind} />
        <label
          >App name<input required maxlength="48" bind:value={name} placeholder={template.placeholder} /></label
        >
      </div>
      <fieldset>
        <legend>What should it open?</legend>
        <div class="templates">
          {#each templates as option, i}
            {#if i === 4}<strong class="divider">Or use a built-in tool</strong>{/if}
            <label class:selected={kind === option.id} class:preset={i >= 4} title={option.description}>
              <input
                type="radio"
                name="template"
                aria-label={option.title}
                aria-describedby={"template-" + option.id}
                value={option.id}
                bind:group={kind}
              />
              <AppIcon id={option.id} size={32} />
              <span
                ><strong>{option.title}</strong><small id={"template-" + option.id}>{option.description}</small
                ></span
              >
            </label>
          {/each}
        </div>
      </fieldset>
    </fieldset>
    <fieldset hidden={basics} disabled={basics}>
      <div class="summary">
        <AppIcon id={icon ?? kind} size={42} />
        <div>
          <strong>{name}</strong><small
            >{template.title} · {visibility === "private" ? "Private" : "Public"}</small
          >
        </div>
      </div>
      {#if custom}
        {#if kind === "browser"}
          <AppHelp
            label="the website"
            tip="Use an HTTPS address without a login, query string or fragment. By default the website fills the app in AMS."
            ><label
              >Website<input required maxlength="512" bind:value={url} placeholder="https://example.org" /></label
            ></AppHelp
          >
        {/if}
        {#if connected}
          {@render chooseServer()}
          {#if (browser || alternative) && scheme === "http" && !external}
            <small
              >For phone browsers, serve one self-contained page with the response header <code
                >X-AMS-App: {appId}</code
              >.</small
            >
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
        {#if browser || (connected && alternative)}
          <AppHelp
            label="the external browser"
            tip="Choose this if the site blocks embedded views or needs a browser sign-in. The link opens the site directly. Users can change this in App settings."
          >
            <label class="check"><input type="checkbox" bind:checked={external} />Open in external browser</label>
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
        {@render chooseFolder()}
      {:else if kind === "service"}
        {@render chooseServer()}
      {:else if kind === "room"}
        <p>
          Share a room number or match with a guest. The temporary room uses MyOwnMesh and keeps guests outside
          your fleet.
        </p>
        <details>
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
      {#if custom || kind === "service"}
        <SetupBuilder
          bind:this={builder}
          {servers}
          {installed}
          {visibility}
          connected={connected || kind === "service"}
          primary={connected || kind === "service" ? binding : undefined}
          folder={custom ? folder : undefined}
          bind:enabled
        />
      {/if}
      <AppHelp
        label="the main window"
        tip="On desktop, open this app inside AllMyStuff when the main window is visible. Otherwise it opens in its own window. Phones always use the main screen."
      >
        <label class="check"><input type="checkbox" bind:checked={primary} />Use the main window when open</label>
      </AppHelp>
      {#if custom}
        <details class="extra">
          <summary>Open specific items from Chat{links.trim() ? " · On" : ""}</summary>
          <small>Only set this up if the app supports links to items like projects or playlists.</small>
          <AppHelp
            label="Chat links"
            tip="List the link names your app understands, separated by commas. For example, album lets Chat open a link to album/42. The browser receives a URL fragment and native clients receive AMS_APP_LINK."
          >
            <label
              >Chat links (optional)<input maxlength="270" bind:value={links} placeholder="album, track" /></label
            >
          </AppHelp>
          {#if links.trim()}
            <AppHelp
              label="the link ID"
              tip="If the app already makes Chat links, enter its published ID. Otherwise AMS creates a unique ID. Everyone who opens a link needs an installed app with that ID."
            >
              <label
                >App ID for links (optional)<input maxlength="80" bind:value={linkId} placeholder={id} /></label
              >
            </AppHelp>
          {/if}
        </details>
      {/if}
      <AppHelp
        label="optional requests"
        tip="Choose which names the app may ask to display. Each device decides whether to allow them. Both are off by default."
      >
        <button type="button" class="disclosure" aria-expanded={expanded} onclick={() => (expanded = !expanded)}
          ><span aria-hidden="true">{expanded ? "▾" : "▸"}</span>Optional name requests</button
        >
      </AppHelp>
      {#if expanded}
        <div class="optional">
          <AppHelp
            label="the fleet name"
            tip="Show the fleet’s display name in this app after approval. The app can still run without it."
          >
            <label class="check"
              ><input type="checkbox" bind:checked={askFleet} />Ask to display the fleet name</label
            >
          </AppHelp>
          <AppHelp
            label="the device name"
            tip="Show the name of the device using the app after approval. This does not give the app a list of other devices."
          >
            <label class="check"
              ><input type="checkbox" bind:checked={askDevice} />Ask to display this device’s name</label
            >
          </AppHelp>
        </div>
      {/if}
    </fieldset>
    <footer>
      {#if !basics}
        <button
          type="button"
          class="btn"
          onclick={() => {
            problem = "";
            changeStep(1);
          }}>Back</button
        >
      {/if}
      {#key basics}<AppCompatibility {info} />{/key}
      {#if problem}<small role="alert">{problem}</small>
      {/if}
      <button
        type="submit"
        class="btn primary"
        disabled={basics
          ? !name.trim()
          : ((connected || kind === "service") && !binding) || info.level === "conflict"}
      >
        {basics ? "Continue" : "Review app"}
        <Icon name="next" size={14} />
      </button>
    </footer>
  </form>
</div>

<style>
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
  .modes {
    display: grid;
    grid-template-columns: 1fr 1fr;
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
  .templates label {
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
  .templates label::after {
    content: "";
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 50%;
    border: 1.5px solid var(--ink-soft);
  }
  .templates label:hover {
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
  .templates input {
    position: absolute;
    opacity: 0;
    width: 100%;
    height: 100%;
    inset: 0;
    margin: 0;
    cursor: pointer;
  }
  .templates label:focus-within {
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
  .disclosure {
    display: flex;
    align-items: center;
    gap: 0.45em;
    cursor: pointer;
    padding: 0.5em 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
  }
  .optional {
    margin-left: 0.4em;
    padding-left: 0.6em;
    border-left: 2px solid var(--line);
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
    .templates label,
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
  .summary strong {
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
