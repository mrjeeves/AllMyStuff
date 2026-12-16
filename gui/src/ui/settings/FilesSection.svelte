<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { filesCanvasStatus, type FilesCanvasStatus } from "../../tauri";
  import { FILE_TILE_SIZES, fileTileSizeLabel } from "../../files-canvas";
  import StorageSection from "./StorageSection.svelte";

  let status = $state<FilesCanvasStatus | null>(null);
  let statusError = $state(false);

  onMount(() => {
    if (app.browserWorkspace) return;
    void filesCanvasStatus()
      .then((value) => (status = value))
      .catch(() => (statusError = true));
  });
</script>

<div class="section">
  <h3>Files</h3>
  <p class="lead">Choose how Files looks on this device.</p>

  {#if !app.browserWorkspace}<StorageSection />{/if}

  <section class="block">
    <div class="title">Default view</div>
    <div class="segmented" role="group" aria-label="Default Files view">
      <button class:active={app.filesSettings.defaultView === "canvas"} onclick={() => app.updateFilesSettings({ defaultView: "canvas" })}>Canvas</button>
      <button class:active={app.filesSettings.defaultView === "details"} onclick={() => app.updateFilesSettings({ defaultView: "details" })}>Details</button>
    </div>

    <div class="preference">
      <b>Icon size</b>
      <div class="segmented" role="group" aria-label="Default icon size">
        {#each FILE_TILE_SIZES as size}<button class:active={app.filesSettings.thumbnailSize === size} onclick={() => app.updateFilesSettings({ thumbnailSize: size })}>{fileTileSizeLabel(size)}</button>{/each}
      </div>
    </div>

    <label class="toggle">
      <input type="checkbox" checked={app.filesSettings.showPreview} onchange={(event) => app.updateFilesSettings({ showPreview: event.currentTarget.checked })} />
      <span><b>Preview sidebar</b><small>{app.browserWorkspace ? "Allow a preview sidebar when there is room beside the folder." : "Show previews and metadata beside the current folder."}</small></span>
    </label>
    <label class="toggle">
      <input type="checkbox" checked={app.filesSettings.showHidden} onchange={(event) => app.updateFilesSettings({ showHidden: event.currentTarget.checked })} />
      <span><b>Show hidden files</b><small>{app.browserWorkspace ? "Include names that start with a dot." : "Follow this device's native hidden-file attributes."}</small></span>
    </label>
  </section>

  {#if !app.browserWorkspace}
  <section class="block">
    <div class="title">Fleet canvas</div>
    <p>Frames, nesting, item positions, and the sharing map sync across the fleet. View preferences above stay private to this device.</p>
    {#if status}
      <div class="stats"><span><b>{status.liveRecords}</b> live records</span><span><b>{status.tombstones}</b> tombstones</span><span>epoch <b>{status.epoch}</b></span></div>
    {:else if statusError}
      <p class="muted">Canvas status is unavailable while the local node is offline.</p>
    {:else}
      <p class="muted">Reading canvas status…</p>
    {/if}
    <button class="danger-link" onclick={() => (app.settingsTab = "danger")}>Manage tombstones in Danger Zone</button>
  </section>
  {/if}
</div>

<style>
  .section { display: flex; flex-direction: column; gap: .9rem; }
  h3 { margin: 0; font-size: 1.2rem; }
  .lead, p { margin: 0; color: var(--ink-soft); font-size: .82rem; line-height: 1.5; }
  .block { display: flex; flex-direction: column; gap: .8rem; padding: .9rem; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-2); }
  .title { font-size: .82rem; font-weight: 750; color: var(--ink); }
  .segmented { display: inline-flex; flex-wrap: wrap; align-self: flex-start; padding: 2px; border: 1px solid var(--line); border-radius: 8px; }
  .segmented button { border: 0; border-radius: 6px; padding: .38rem .8rem; background: transparent; color: var(--ink-soft); }
  .segmented button.active { background: var(--accent-soft); color: var(--accent-ink); }
  .preference { display: grid; gap: .45rem; font-size: .8rem; }
  .toggle { display: flex; align-items: flex-start; gap: .65rem; font-size: .82rem; }
  .toggle input { margin-top: .15rem; }
  .toggle span { display: grid; gap: .16rem; }
  .toggle small, .muted { color: var(--ink-faint); font-size: .74rem; }
  .stats { display: flex; flex-wrap: wrap; gap: .45rem; }
  .stats span { padding: .3rem .5rem; border-radius: 6px; background: var(--bg); color: var(--ink-soft); font-size: .72rem; }
  .danger-link { align-self: flex-start; border: 0; background: none; color: var(--danger); padding: 0; text-decoration: underline; cursor: pointer; font-size: .76rem; }
</style>
