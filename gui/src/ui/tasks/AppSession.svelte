<script lang="ts">
  // This dialog, the grant ledger and the store stay on the AMS side.
  // The bundled view gets the result of one specific decision at a time.
  import { app } from "../../store.svelte";
  import { permissions } from "../../app-permissions.svelte";
  import GrantDuration from "../settings/GrantDuration.svelte";
  import { decision, labels, subject, type Permission, type Duration, durationOf } from "../../app-permissions";
  import { appSurface } from "../../app-host";
  import type { AppLibrary } from "../../app-library.svelte";
  import { appKey, type Installation } from "../../fleet-apps";
  import type { Item } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";
  import UserApp from "./UserApp.svelte";
  let { record, library, resources }: { record: Installation; library: AppLibrary; resources: Item[] } = $props();
  const def = $derived(record.app);
  const key = $derived(subject(record, app.localId, app.fleetNetworkId));
  let temporary = $state<Partial<Record<Permission, boolean>>>({});
  let prompt = $state<HTMLDialogElement>(),
    pending = $state<Permission>(),
    error = $state("");
  let duration = $state<Duration | null>(6);
  const canRemember = $derived(permissions.preferences.mode === "ask" && !!record.instance);
  const optional = ["device.name", "fleet.name"] as const;
  const needed = $derived<Permission | undefined>(
    def.view === "room"
      ? "room.connect"
      : def.view === "checklist" && app.fleetNetworkId
        ? "fleet.mesh"
        : undefined
  );

  function access(p: Permission) {
    const result = decision(permissions.preferences, record, key, p);
    if (result !== "ask" || temporary[p] === undefined) return result;
    return temporary[p] ? "allow" : "deny";
  }
  function permitted(p: Permission) {
    return access(p) === "allow";
  }
  function ask(p: Permission) {
    if (pending || access(p) !== "ask") return;
    error = "";
    duration = durationOf(permissions.preferences.duration);
    pending = p;
    prompt?.showModal();
  }
  function answer(allow: boolean) {
    if (!pending || access(pending) !== "ask") return;
    if (canRemember && duration !== null) {
      if (
        !permissions.remember(
          {
            subject: key,
            permission: pending,
            allowed: allow,
            appId: def.id,
            name: def.name,
          },
          duration
        )
      ) {
        error = permissions.error || "The setting changed. Reopen this app.";
        return;
      }
    } else temporary[pending] = allow;
    prompt?.close();
    pending = undefined;
  }
  function identity(p: "fleet.name" | "device.name") {
    if (!permitted(p)) return undefined;
    const value = p === "fleet.name" ? app.fleetName : app.localNode?.label;
    return value?.trim() || "No name set";
  }
  const surface = $derived(appSurface(library, record, () => resources, permitted));
  function question(p: Permission) {
    const action = {
      "device.name": "see this device’s name",
      "fleet.name": "see your fleet name",
      "fleet.mesh": "use your private fleet mesh",
      "room.connect": "connect to Public rooms",
      "service.use": "use this server",
    }[p];
    return "Allow " + def.name + " to " + action + "?";
  }
  function reason(p: Permission) {
    switch (p) {
      case "device.name":
      case "fleet.name":
        return def.requests[p];
      case "fleet.mesh":
        return "Read and edit this checklist on your current fleet’s private mesh. AMS handles the connection without revealing mesh credentials, the roster or other apps’ data.";
      case "room.connect":
        return (
          "Connect through " +
          def.signal +
          (def.stun ? " and " + def.stun : "") +
          ". The coordinator and peers can learn network addresses. This grants no fleet access."
        );
      case "service.use":
        return (
          "Use only " +
          record.binding?.host +
          " · " +
          record.binding?.site +
          ". Mapping a port is a separate action. Review active mappings in Services."
        );
    }
  }
</script>

{#snippet request(p: Permission, label: string)}
  {#if access(p) === "deny"}
    <span>{labels[p]} blocked.</span>
  {:else if access(p) === "ask"}
    <button class="btn" onclick={() => ask(p)}>{label}</button>
  {/if}
{/snippet}

{#snippet settings()}
  <button
    class="btn small settings"
    aria-label="App settings"
    title="App settings"
    onclick={() => app.openAppSettings(appKey(def.id))}
  >
    <Icon name="settings" size={17} /><span>App settings</span>
  </button>
{/snippet}

{#if needed && !permitted(needed)}
  <div class="gate">
    <div class="intro">
      <AppIcon id={def.view} size={42} />
      <h2>{def.name}</h2>
      {@render settings()}
    </div>
    <p>{reason(needed)}</p>
    {@render request(needed, needed === "fleet.mesh" ? "Use fleet mesh" : "Review connections")}
  </div>
{:else}
  <UserApp {record} {surface} {settings}>
    {#snippet serviceRequest()}{@render request("service.use", "Use this server")}{/snippet}
    {#snippet details()}
      {#each optional as field}
        {#if def.requests[field]}
          <div class="field">
            {#if permitted(field)}
              <strong>{labels[field]} · {identity(field)}</strong>
            {:else}
              {@render request(field, "Show " + labels[field].toLowerCase())}
            {/if}
          </div>
        {/if}
      {/each}
    {/snippet}
  </UserApp>
{/if}
<dialog aria-labelledby="app-request-title" bind:this={prompt} onclose={() => (pending = undefined)}>
  {#if pending}
    <div class="identity"><Icon name="shield" size={17} />AllMyStuff · App permissions</div>
    <h2 id="app-request-title">{question(pending)}</h2>
    <small
      >{def.id} · v{def.version} · {def.publisher
        ? def.publisher + " (unverified)"
        : "Unsigned definition"}</small
    >
    {#if pending === "device.name" || pending === "fleet.name"}
      <p>App’s reason · <q>{def.requests[pending]}</q></p>
      <p>AMS will show the name in this view only. It stays out of messages and invitations.</p>
    {:else}
      <p>{reason(pending)}</p>
    {/if}
    {#if canRemember}
      <div class="actions remember">
        <span>Remember my choice for</span>
        <GrantDuration
          label="Remember my choice for"
          value={duration}
          change={(value) => (duration = value)}
          once={() => (duration = null)}
        />
      </div>
    {/if}
    <p>
      {canRemember && duration !== null
        ? "Applies on this device. Change or forget this choice in Settings → Apps."
        : "This choice lasts until you leave the app."}
    </p>
    <div class="actions answers">
      <button class="btn" onclick={() => prompt?.close()}>Cancel</button>
      <button class="btn" onclick={() => answer(false)}>Block</button>
      <button class="btn primary" onclick={() => answer(true)}>Allow</button>
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
  {/if}
</dialog>

<style>
  .intro,
  .identity {
    display: flex;
    align-items: center;
    gap: 0.65em;
  }
  .identity {
    color: var(--accent-ink);
    font-size: 0.94em;
    font-weight: 600;
  }
  .intro h2 {
    min-width: 0;
  }
  .settings {
    margin-left: auto;
    flex: none;
  }
  .remember {
    border-block: 1px solid var(--line);
    padding: 0.9em 0;
    justify-content: space-between;
  }
  .answers {
    margin: 1.25em 0 0;
  }
  .answers button:first-child {
    margin-right: auto;
  }
  @container tasks (max-width:32em) {
    .settings span {
      display: none;
    }
    .settings {
      padding: 0.65em;
    }
  }
  .gate {
    margin: auto;
    max-width: 38rem;
    padding: 2em;
    font-size: 1.1em;
    overflow-wrap: anywhere;
  }
  .field,
  .actions {
    display: flex;
    gap: 0.7em;
    flex-wrap: wrap;
    align-items: center;
    margin: 1em 0;
  }
  dialog {
    margin: auto;
    max-height: 90dvh;
    width: min(30rem, 92vw);
    border: 1px solid var(--line-strong);
    border-radius: 1rem;
    padding: 1.5rem;
    background: var(--surface);
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  dialog::backdrop {
    background: #090818af;
    backdrop-filter: blur(6px);
  }
  @media (max-width: 480px) {
    dialog {
      padding: 1rem;
    }
    .answers {
      gap: 0.4em;
    }
    .answers button {
      padding-inline: 0.85em;
    }
  }
  small,
  p {
    color: var(--ink-soft);
    line-height: 1.5;
  }
  h2 {
    font-size: 1.3em;
    margin: 0.4em 0;
  }
</style>
