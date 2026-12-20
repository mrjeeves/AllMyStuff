<script lang="ts">
  import type { Snippet } from "svelte";
  import { readInstallation, type Binding, type Installation } from "../../fleet-apps";
  import AppHelp from "./AppHelp.svelte";
  import AppIcon from "./AppIcon.svelte";

  let {
    review,
    reviewing,
    chooseServer,
    binding,
    fleet,
  }: {
    review: (entry: Installation) => void;
    reviewing: boolean;
    chooseServer: Snippet;
    binding?: Binding;
    fleet: boolean;
  } = $props();
  const templates = $derived([
    {
      id: "checklist",
      title: fleet ? "Shared checklist" : "Checklist",
      description: fleet ? "Check off tasks together across your fleet." : "Track tasks on this device.",
      placeholder: "Studio checklist",
    },
    {
      id: "service",
      title: "Service client",
      description: "Connect to a service already running on a device in your fleet.",
      placeholder: "Media server",
    },
    {
      id: "room",
      title: "Public chat room",
      description: "Chat by text with people outside your fleet using a room number.",
      placeholder: "Studio lounge",
    },
  ] as const);
  let kind = $state<(typeof templates)[number]["id"]>("checklist");
  const template = $derived(templates.find((t) => t.id === kind)!);
  const id = "local." + crypto.randomUUID();
  let name = $state(""),
    signal = $state(""),
    stun = $state(""),
    problem = $state("");
  let primary = $state(false),
    askDevice = $state(false),
    askFleet = $state(false),
    expanded = $state(false);

  function prepare() {
    if (kind === "service" && !binding) {
      problem = "Choose a service exposed to your fleet first.";
      return;
    }
    try {
      const entry = readInstallation({
        source: "own",
        mode: "hubs",
        binding: kind === "service" ? binding : undefined,
        app: {
          format: "ams.app/v1",
          id,
          name,
          view: kind,
          description:
            kind === "checklist" ? "Shared checklist" : kind === "room" ? "Public room" : "Fleet service",
          requests: {
            ...(askFleet ? { "fleet.name": "Show which fleet this app belongs to." } : {}),
            ...(askDevice ? { "device.name": "Show which device you are using." } : {}),
          },
          desktop: primary ? "main-if-open" : "window",
          signal: kind === "room" ? signal.trim() : undefined,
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

{#if !reviewing}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      prepare();
    }}
    oninput={() => (problem = "")}
  >
    <fieldset>
      <legend>What do you want to create?</legend>
      <div class="templates">
        {#each templates as option}
          <label class:selected={kind === option.id}>
            <input
              type="radio"
              name="template"
              aria-label={option.title}
              aria-describedby={"template-" + option.id}
              value={option.id}
              bind:group={kind}
            />
            <AppIcon id={option.id} size={38} />
            <span
              ><strong>{option.title}</strong><small id={"template-" + option.id}>{option.description}</small
              ></span
            >
          </label>
        {/each}
      </div>
    </fieldset>
    <label>App name<input required maxlength="48" bind:value={name} placeholder={template.placeholder} /></label>
    {#if kind === "service"}
      {@render chooseServer()}
    {:else if kind === "room"}
      <AppHelp
        label="the signaling server"
        tip="Enter the secure WebSocket address of the server that matches room numbers. It helps participants find each other and can see their network addresses."
      >
        <label>Room signaling server<input required bind:value={signal} placeholder="wss://…" /></label>
      </AppHelp>
      <AppHelp
        label="STUN"
        tip="A STUN server helps devices find their public network address. It can see that address. Leave this blank for local testing."
      >
        <label>STUN server (optional)<input bind:value={stun} placeholder="stun:example.org:3478" /></label>
      </AppHelp>
    {/if}
    <AppHelp
      label="the main window"
      tip="On desktop, open this app inside AllMyStuff when the main window is visible. Otherwise it opens in its own window. Phones always use the main screen."
    >
      <label class="check"><input type="checkbox" bind:checked={primary} />Use the main window when open</label>
    </AppHelp>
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
    {#if problem}<p role="alert">{problem}</p>{/if}
    <button
      type="submit"
      class="btn primary"
      disabled={!name.trim() || (kind === "room" && !signal.trim()) || (kind === "service" && !binding)}
      >Review app</button
    >
  </form>
{/if}

<style>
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
  .templates {
    display: grid;
    gap: 0.5em;
    margin-bottom: 1rem;
  }
  .templates label {
    position: relative;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.9em;
    margin: 0;
    padding: 0.75em;
    gap: 0.8em;
    cursor: pointer;
  }
  .templates label::after {
    content: "";
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 50%;
    border: 1.5px solid var(--ink-soft);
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
  @media (max-width: 480px) {
    .templates label {
      font-size: 0.95em;
      gap: 0.65em;
      padding: 0.65em;
    }
  }
  [role="alert"] {
    color: var(--warn);
  }
  .primary {
    display: flex;
    margin: 1.35rem 0 0 auto;
  }
</style>
