<script lang="ts">
  import { builtInKey } from "../../app-options.svelte";
  import { untrack } from "svelte";
  import { app } from "../../store.svelte";
  import type { LocalFileLocation } from "../../tauri";
  import type { FilesStorageAttention } from "../../files-storage-attention";
  import { useFilesDriveList } from "../../files-drive-list.svelte";
  import FilesWorkspace from "../FilesWorkspace.svelte";
  import DriveDirectory from "./DriveDirectory.svelte";
  import Icon from "./Icon.svelte";
  import type { Item } from "./catalog";

  let { items, initial, initialFilter, locations, refreshPlaces, storageAttention, onDismissStorageAttention,
    remember, onShare }: {
    items: Item[];
    initial?: Item;
    initialFilter: string;
    locations: LocalFileLocation[];
    refreshPlaces: () => void;
    storageAttention: FilesStorageAttention | null;
    onDismissStorageAttention: () => void;
    remember: (key: string) => void;
    onShare: (key: string) => void;
  } = $props();

  const drives = useFilesDriveList();
  // Snapshot the entry point only once. A route update must never send a
  // user who is already browsing back to the original shortcut.
  const start = untrack(() => initial);
  const startFilter = untrack(() => initialFilter);
  const startOnFleet = !!app.browserWorkspace && startFilter === "Fleetfiles";
  const startOnDrives = (!startOnFleet && startFilter !== "All") || (!!(start?.drive || start?.node) && !start?.directory);
  let managing = $state(startOnDrives);
  let visited = $state(!startOnDrives);
  let initialDirectory = $state(start?.directory);
  let browser = $state.raw<ReturnType<typeof FilesWorkspace>>();
  let directory = $state.raw<ReturnType<typeof DriveDirectory>>();
  let filter = $state(startFilter === "Available" ? "Available" : "All");
  let expanded = $state(start?.key ?? "");
  let query = $state("");
  let width = $state(0);

  // Browser bookmarks can switch tabs without remounting Files. Follow only
  // explicit tab changes, keeping the open folder and any transfers intact.
  let lastTab = startFilter;
  $effect(() => {
    if ((!app.browserWorkspace && !app.appWindow) || initialFilter === lastTab) return;
    lastTab = initialFilter;
    if (initialFilter === "Fleetfiles") void browser?.openFleetHome();
    managing = initialFilter === "Drives" || initialFilter === "Available";
    if (!managing) visited = true;
  });

  function browse(path?: string) {
    if (managing) app.openTask("files");
    managing = false;
    if (!visited) {
      initialDirectory = path;
      visited = true;
    } else if (path) void browser?.openMappedDrive(path);
  }

  function showDrives(map = false) {
    if (map) {
      remember("map");
      query = "";
      expanded = "";
      filter = "Available";
      directory?.resetList();
    } else if (managing) return;
    if (!managing) app.openTask("drives");
    managing = true;
  }
</script>

<header>
  {#if app.appWindow}<h1>Files &amp; drives</h1>{/if}
  <div role="group" aria-label="Files & drives view">
    <button aria-pressed={!managing} onclick={() => browse()}><Icon name="files" size={16}/>Browse</button>
    <button aria-pressed={managing} onclick={() => showDrives()}><Icon name="Drives" size={16}/>Drives</button>
  </div>
  <button class="settings" title="Files &amp; drives settings" aria-label="Files &amp; drives settings" onclick={() => app.openAppSettings(builtInKey("files"))}><Icon name="settings" /></button>
  {#if !app.browserWorkspace}
  <button class="map" onclick={() => showDrives(true)}><Icon name="add" size={16}/>Map a drive</button>
  {/if}
</header>

{#if visited}
  <!-- Keep the same canvas, subscriptions, zoom, search and selection when
       inspecting mappings. Hidden Files must never handle global file commands. -->
  <div class="workspace" hidden={managing} inert={managing} bind:clientWidth={width}>
    {#key app.browserWorkspace ? app.fleetNetworkId : null}
    <FilesWorkspace bind:this={browser} {initialDirectory} {storageAttention} {onDismissStorageAttention}
      active={!managing} task={{drives, places:locations, refreshPlaces, remember, showDrives, compact:width < 640}} />
    {/key}
  </div>
{/if}
{#if managing}
  <DriveDirectory bind:this={directory} {drives} {items} {remember} {browse} {onShare}
    bind:filter bind:expanded bind:query />
{/if}

<style>
  header { flex:none; display:flex; align-items:center; gap:.7em; padding:.8em 1em; flex-wrap:wrap; }
  h1 { margin:0 .42em 0 0; font-size:1.85em; letter-spacing:-.04em; line-height:1.25; }
  header div,button { display:flex; align-items:center; gap:.5em; }
  header div { padding:.2em; border:1px solid var(--line-strong); border-radius:.84em; background:var(--surface); gap:.16em; }
  button { background:none; color:var(--ink-soft); border:1px solid transparent; border-radius:.6em;
    font-size:.94em; padding:.5em .8em; font-weight:600; }
  button:hover { color:var(--ink); background:var(--surface-2); }
  [aria-pressed=true] { background:var(--accent-soft); color:var(--accent-ink); border-color:color-mix(in srgb,var(--accent) 30%,transparent); }
  .settings { margin-left:auto; padding:.55em; border-color:var(--line-strong); }
  .map { padding:.6em .9em; color:var(--accent-ink); background:var(--accent-soft); border-color:color-mix(in srgb,var(--accent) 40%,transparent); }
  .map:hover,.settings:hover { color:var(--ink); border-color:var(--accent); }
  .workspace { display:flex; flex:1; min-height:0; border-top:1px solid var(--line); overflow:hidden; }
  .workspace[hidden] { display:none; }
  @container tasks (max-width: 46em) {
    header { padding:.8em .85em; gap:.5em; }
    h1 { font-size:1.5em; }
    button { padding:.5em; }
  }
  @container tasks (max-width: 38em) {
    header:has(h1) div { order:2; width:100%; }
    header div button { justify-content:center; flex:1; }
  }
  @container tasks (max-width: 24em) {
    h1 { font-size:1.18em; }
    .map { padding:.56em; }
    .map :global(svg) { display:none; }
  }
  @container tasks (max-width:21em) {
    header div { order:2; width:100%; }
    header div button :global(svg) { display:none; }
    header div button { padding-inline:.25em; }
  }
</style>
