<script lang="ts">
  import { app } from "../../store.svelte";
  import { programKey } from "../../user-app-launch";
  import { appSurface } from "../../app-host";
  import type { AppLibrary } from "../../app-library.svelte";
  import { appKey, type Installation } from "../../fleet-apps";
  import type { Item } from "./catalog";
  import Icon from "./Icon.svelte";
  import { preparation, prepared } from "../../app-preparation";
  import AppPreparation from "./AppPreparation.svelte";
  import ConnectedApp from "./ConnectedApp.svelte";
  import UserApp from "./UserApp.svelte";
  import PageApp from "./PageApp.svelte";
  let {
    record,
    back,
    library,
    resources,
    link,
  }: { back?: () => void; link?: string; record: Installation; library: AppLibrary; resources: Item[] } =
    $props();
  const def = $derived(record.app);
  const key = $derived(programKey(record));
  let suggestion = $state("");
  const ready = $derived(!def.client && prepared(preparation(record, resources, library.installed)));
  const serviceReady = $derived(
    ready && (!def.setup || def.setup.launch === "client" || suggestion === "client")
  );
  $effect(() => {
    if (!ready) suggestion = "";
  });
  const surface = $derived(appSurface(library, record, () => resources));

</script>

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

{#if surface.kind === "page"}
  <PageApp {library} {record} {surface} {back} {link} />
{:else if def.client}
  <ConnectedApp {back} {link} {record} {library} {resources} {surface} {settings} {key} />
{:else}
  <UserApp {serviceReady} {record} {surface} {settings}>
    {#snippet details()}
      {#if def.setup}<AppPreparation {record} {library} {resources} bind:suggestion />{/if}
    {/snippet}
  </UserApp>
{/if}

<style>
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
</style>
