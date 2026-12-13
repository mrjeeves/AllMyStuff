<script lang="ts">
  import { frame } from "../window-frame.svelte";
  import WindowControls from "./WindowControls.svelte";
</script>

{#if frame.visible}
  <header class="titlebar" data-tauri-drag-region style:height={frame.height + "px"}>
    <span data-tauri-drag-region="deep">{frame.title}</span>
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
    padding-inline: var(--traffic-lights) clamp(10px, 25vw - 50px, var(--traffic-lights));
  }
  :global(html.mac-titlebar) span::before { display: none; }
  span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: clamp(12px, .77rem, 16px);
    font-weight: 650;
  }
  span::before {
    display: inline-block;
    content: "";
    margin-right: 9px;
    width: 6px;
    height: 6px;
    vertical-align: 2px;
    border-radius: 50%;
    background: var(--accent);
  }
</style>
