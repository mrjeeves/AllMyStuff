<script lang="ts">
  import SettingsSwitch from "./SecuritySwitch.svelte";
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { filesCanvasStatus, type FilesCanvasStatus } from "../../tauri";
  import { FILE_TILE_SIZES, fileTileSizeLabel } from "../../files-canvas";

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
  <h3>Browsing</h3>

  <section class="block">
    <div class="title">Default view</div>
    <div class="segmented" role="group" aria-label="Default Files view">
      <button aria-pressed={app.filesSettings.defaultView === "canvas"} onclick={() => app.updateFilesSettings({ defaultView: "canvas" })}>Canvas</button>
      <button aria-pressed={app.filesSettings.defaultView === "details"} onclick={() => app.updateFilesSettings({ defaultView: "details" })}>Details</button>
    </div>

    <div class="preference">
      <b>Icon size</b>
      <div class="segmented" role="group" aria-label="Default icon size">
        {#each FILE_TILE_SIZES as size}<button aria-pressed={app.filesSettings.thumbnailSize === size} onclick={() => app.updateFilesSettings({ thumbnailSize: size })}>{fileTileSizeLabel(size)}</button>{/each}
      </div>
    </div>

    <div class="switches">
      <SettingsSwitch title="Preview sidebar" checked={app.filesSettings.showPreview}
        hint={app.browserWorkspace ? "Allow a preview when there’s room beside the folder." : "Show previews and metadata beside the current folder."}
        change={showPreview => app.updateFilesSettings({ showPreview })} />
      <SettingsSwitch title="Show hidden files" checked={app.filesSettings.showHidden}
        hint={app.browserWorkspace ? "Include names that start with a dot." : "Use this device’s hidden-file attributes."}
        change={showHidden => app.updateFilesSettings({ showHidden })} />
    </div>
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
  .section { container-type: inline-size; width: 100%; display: flex; flex-direction: column; gap: .9rem; }
  h3 { margin: 0; font-size: 1rem; }
  p { margin: 0; color: var(--ink-soft); font-size: .82rem; line-height: 1.5; }
  .block { display: flex; flex-direction: column; gap: .8rem; padding: .9rem; border: 1px solid var(--line); border-radius: 1rem; background: var(--surface); }
  .title { font-size: .96rem; font-weight: 700; color: var(--ink); }
  .segmented { display: grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:3px; background:var(--surface-2); padding: 2px; border: 1px solid var(--line); border-radius: 8px; }
  .preference .segmented { grid-template-columns: repeat(3,minmax(0,1fr)); }
  @container (min-width:39rem) {
    .preference .segmented { grid-template-columns: repeat(6,minmax(0,1fr)); }
  }
  .segmented button { border: 0; border-radius: 6px; padding: .6rem .15rem; font-size:.87rem; cursor:pointer; background: transparent; color: var(--ink-soft); }
  .segmented button[aria-pressed=true] { background: var(--accent-soft); color: var(--accent-ink); }
  .preference { display: grid;min-width:0; gap: .65rem; font-size: .96rem; }
  .switches :global(label) {border-top:1px solid var(--line)}
  .muted { color: var(--ink-faint); font-size: .74rem; }
  .stats { display: flex; flex-wrap: wrap; gap: .45rem; }
  .stats span { padding: .3rem .5rem; border-radius: 6px; background: var(--bg); color: var(--ink-soft); font-size: .72rem; }
  .danger-link { align-self: flex-start; border: 0; background: none; color: var(--danger); padding: 0; text-decoration: underline; cursor: pointer; font-size: .76rem; }
</style>
