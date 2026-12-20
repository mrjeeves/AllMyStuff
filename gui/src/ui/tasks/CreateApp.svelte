<script lang="ts">
  import type { Snippet } from "svelte";
  import { readInstallation, type Binding, type Installation } from "../../fleet-apps";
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
  const templates = [
    { id: "checklist", title: "Fleet checklist", placeholder: "Studio checklist" },
    { id: "service", title: "Service client", placeholder: "Media server" },
    { id: "room", title: "Public room", placeholder: "Studio lounge" },
  ] as const;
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
      <legend>Choose a template</legend>
      <div class="templates">
        {#each templates as option}
          <label class:selected={kind === option.id}>
            <input type="radio" name="template" value={option.id} bind:group={kind} />
            <AppIcon id={option.id} size={38} />
            {option.title}
          </label>
        {/each}
      </div>
    </fieldset>
    <p>
      {kind === "checklist"
        ? fleet
          ? "Share a list and check off items across your fleet."
          : "Keep a checklist on this device."
        : kind === "service"
          ? "Use a service running on one of your devices."
          : "Connect people by number through a signaling server."}
    </p>
    <label>App name<input required maxlength="48" bind:value={name} placeholder={template.placeholder} /></label>
    {#if kind === "service"}
      {@render chooseServer()}
    {:else if kind === "room"}
      <label>Room signaling server<input required bind:value={signal} placeholder="wss://…" /></label>
      <label
        >STUN server for internet connections (optional)<input
          bind:value={stun}
          placeholder="stun:example.org:3478"
        /></label
      >
    {/if}
    <label class="check"><input type="checkbox" bind:checked={primary} />Use the main window when open</label>
    <details bind:open={expanded}>
      <summary>Optional app requests</summary>
      <label class="check"><input type="checkbox" bind:checked={askFleet} />Ask to display the fleet name</label>
      <label class="check"
        ><input type="checkbox" bind:checked={askDevice} />Ask to display this device’s name</label
      >
      <p>Each device decides separately. The app can work without these names.</p>
    </details>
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
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.5em;
  }
  .templates label {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    justify-content: center;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.9em;
    font-weight: 600;
    margin: 0;
    padding: 1em 0.25em;
    font-size: 0.89em;
    gap: 0.65em;
    cursor: pointer;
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
    margin: 1em 0;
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
  summary {
    cursor: pointer;
  }
  [role="alert"] {
    color: var(--warn);
  }
  button {
    display: flex;
    margin: 1.35rem 0 0 auto;
  }
</style>
