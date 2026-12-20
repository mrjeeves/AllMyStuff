<script lang="ts">
  // AMS owns the review and the ledger. The view only sees the capabilities
  // allowed for this installation on the current device.
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { permissions } from "../../app-permissions.svelte";
  import AppPermissionReview from "./AppPermissionReview.svelte";
  import { decision, labels, subject, type Permission, type ReviewRow } from "../../app-permissions";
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
  let pending = $state.raw<Permission[]>([]);
  const optional = ["fleet.name", "device.name"] as const;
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
  function identity(p: "fleet.name" | "device.name") {
    if (!permitted(p)) return undefined;
    const value = p === "fleet.name" ? app.fleetName : app.localNode?.label;
    return value?.trim() || "No name set";
  }
  const surface = $derived(appSurface(library, record, () => resources, permitted));

  const requests = $derived.by(() => {
    const list: Permission[] = [];
    if (needed && access(needed) === "ask") list.push(needed);
    if (surface.kind === "service" && surface.available && access("service.use") === "ask")
      list.push("service.use");
    for (const p of optional) if (def.requests[p] && access(p) === "ask") list.push(p);
    return list;
  });
  function review() {
    pending = requests;
  }
  // Only prompt automatically when the app cannot open without a decision.
  // Deferred names and offline drafts never trigger follow-up dialogs.
  onMount(() => {
    if (needed && requests.includes(needed) && !app.settingsOpen) review();
  });
  function save(rows: ReviewRow[]) {
    if (
      !library.installed.includes(record) ||
      rows.some((r) => r.answer !== "Later" && !requests.includes(r.permission))
    )
      return "Access changed. Close this review and try again.";
    const session = permissions.saveReview(record, key, rows);
    if (!session) return permissions.error;
    temporary = { ...temporary, ...session };
    return "";
  }
  function reason(p: Permission) {
    switch (p) {
      case "device.name":
      case "fleet.name":
        return def.requests[p];
      case "fleet.mesh":
        return "Read and edit this checklist across your fleet. AMS keeps mesh credentials and other apps’ data private.";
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

{#snippet reviewButton()}
  <button class="btn" onclick={review}><Icon name="shield" size={16} /> Review permissions</button>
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
    {#if access(needed) === "deny"}<span>{labels[needed]} blocked.</span>
    {:else}{@render reviewButton()}{/if}
  </div>
{:else}
  <UserApp {record} {surface} {settings}>
    {#snippet serviceRequest()}
      {#if access("service.use") === "deny"}<span>{labels["service.use"]} blocked.</span>
      {:else}{@render reviewButton()}{/if}
    {/snippet}
    {#snippet details()}
      {#each optional as field}
        {#if def.requests[field] && access(field) !== "ask"}
          <div class="field">
            {#if permitted(field)}
              <strong>{labels[field]} · {identity(field)}</strong>
            {:else}
              <span>{labels[field]} blocked.</span>
            {/if}
          </div>
        {/if}
      {/each}
      {#if requests.length && !requests.includes("service.use")}
        <div class="field">{@render reviewButton()}</div>
      {/if}
    {/snippet}
  </UserApp>
{/if}

{#if pending.length}
  <AppPermissionReview
    {record}
    requests={pending}
    required={needed}
    {reason}
    {save}
    dismiss={() => (pending = [])}
  />
{/if}

<style>
  .intro {
    display: flex;
    align-items: center;
    gap: 0.65em;
  }
  .intro h2 {
    min-width: 0;
  }
  .settings {
    margin-left: auto;
    flex: none;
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
  .field {
    display: flex;
    gap: 0.7em;
    flex-wrap: wrap;
    align-items: center;
    margin: 1em 0;
  }
  p {
    color: var(--ink-soft);
    line-height: 1.5;
  }
  h2 {
    font-size: 1.3em;
    margin: 0.4em 0;
  }
</style>
