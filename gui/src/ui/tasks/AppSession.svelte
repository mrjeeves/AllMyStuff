<script lang="ts">
  import { appIcon } from "../../fleet-apps";
  // AMS owns the review and the ledger. The view only sees the capabilities
  // allowed for this installation on the current device.
  import { onMount, untrack, type Snippet } from "svelte";
  import { app } from "../../store.svelte";
  import { permissions } from "../../app-permissions.svelte";
  import AppPermissionReview from "./AppPermissionReview.svelte";
  import {
    appRequests,
    requiredAccess,
    permissionReason,
    decision,
    labels,
    subject,
    type Permission,
    type ReviewRow,
  } from "../../app-permissions";
  import { canChooseProgram } from "../../app-readiness";
  import { appSurface } from "../../app-host";
  import type { AppLibrary } from "../../app-library.svelte";
  import { appKey, type Installation } from "../../fleet-apps";
  import type { Item } from "./catalog";
  import AppIcon from "./AppIcon.svelte";
  import Icon from "./Icon.svelte";
  import { preparation, prepared } from "../../app-preparation";
  import AppPreparation from "./AppPreparation.svelte";
  import ConnectedApp from "./ConnectedApp.svelte";
  import UserApp from "./UserApp.svelte";
  import PageApp from "./PageApp.svelte";
  let {
    record,
    back,
    permissionHeader,
    library,
    resources,
    link,
  }: { back?: () => void; permissionHeader?: Snippet; link?: string; record: Installation; library: AppLibrary; resources: Item[] } =
    $props();
  const def = $derived(record.app);
  const key = $derived(subject(record, app.localId, app.fleetNetworkId));
  const firstSession = untrack(() => permissions.takeFirstSession(key));
  let temporary = $state<Partial<Record<Permission, boolean>>>(firstSession ?? {});
  let pending = $state.raw<Permission[]>([]);
  const optional = ["fleet.name", "device.name"] as const;
  const needed = $derived(requiredAccess(record, !!app.fleetNetworkId));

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
  let suggestion = $state("");
  const ready = $derived(!def.client && prepared(preparation(record, resources, library.installed, permitted)));
  const serviceReady = $derived(
    ready && (!def.setup || def.setup.launch === "client" || suggestion === "client")
  );
  $effect(() => {
    if (!ready) suggestion = "";
  });
  const surface = $derived(appSurface(library, record, () => resources, permitted));

  const requests = $derived(
    appRequests(record, !!app.fleetNetworkId).filter(
      (p) =>
        access(p) === "ask" &&
        (p !== "binary.launch" || canChooseProgram) &&
        (p !== "service.use" || (surface.kind === "service" && surface.available))
    )
  );
  function review() {
    pending = requests;
  }
  // Only prompt automatically when the app cannot open without a decision.
  // Deferred names and offline drafts never trigger follow-up dialogs.
  onMount(() => {
    if (!firstSession && needed && requests.includes(needed) && !app.settingsOpen) review();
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
  {@render permissionHeader?.()}
  <div class="gate">
    <div class="intro" data-pull-refresh>
      <AppIcon id={appIcon(def)} size={42} />
      {#if !back || (def.client && !permissionHeader)}<h2>{def.name}</h2>{/if}
      {@render settings()}
    </div>
    <p>{permissionReason(record, needed)}</p>
    {#if access(needed) === "deny"}<span>{labels[needed]} blocked.</span>
    {:else}{@render reviewButton()}{/if}
  </div>
{:else if surface.kind === "page"}
  {#key key}
    <PageApp {record} {surface} {settings} {link} />
  {/key}
{:else if def.client}
  <ConnectedApp {back} {link} {record} {library} {resources} {surface} {settings} {permitted} {identity} {key}>
    {#if requests.length}{@render reviewButton()}{/if}
  </ConnectedApp>
{:else}
  <UserApp {serviceReady} {record} {surface} {settings}>
    {#snippet serviceRequest()}
      {#if access("service.use") === "deny"}<span>{labels["service.use"]} blocked.</span>
      {:else}{@render reviewButton()}{/if}
    {/snippet}
    {#snippet details()}
      {#if def.setup}<AppPreparation {record} {library} {resources} {permitted} bind:suggestion />{/if}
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
      {#if requests.length && (!serviceReady || !requests.includes("service.use"))}
        <div class="field">{@render reviewButton()}</div>
      {/if}
    {/snippet}
  </UserApp>
{/if}

{#if pending.length}
  <AppPermissionReview {record} requests={pending} required={needed} {save} dismiss={() => (pending = [])} />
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
