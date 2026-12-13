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
