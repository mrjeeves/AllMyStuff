<script lang="ts">
  import { frame } from "../window-frame.svelte";
  import WindowControls from "./WindowControls.svelte";
  import WindowIcon from "./WindowIcon.svelte";
  let { icon }: { icon?: string } = $props();
</script>

{#if frame.popoutBar}
  <header class="titlebar" data-pull-refresh data-tauri-drag-region={frame.drag} style:height={frame.height + "px"}>
    <div class="caption" data-tauri-drag-region={frame.deepDrag}>
      {#if icon}<WindowIcon id={icon} />{/if}
      {#if frame.visible}<span data-tauri-drag-region={frame.deepDrag}>{frame.title}</span>{/if}
    </div>
    <WindowControls />
  </header>
{/if}

<style>
  .titlebar {
    position: relative;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex: none;
    padding-left: 12px;
    user-select: none;
    background: var(--surface);
    color: var(--ink);
    box-shadow: inset 0 -1px var(--line);
  }
  :global(html.mac-titlebar) .titlebar {
    justify-content: center;
    padding-inline: var(--traffic-lights) max(44px, min(25vw - 50px, var(--traffic-lights)));
  }
  :global(html.mac-titlebar) .titlebar :global(.window-controls) {
    position: absolute;
    inset: 0 0 0 auto;
  }
  .caption { display: flex; align-items: center; min-width: 0; gap: 8px; }
  span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: clamp(12px, .77rem, 16px);
    font-weight: 650;
  }
</style>
