<script lang="ts">
  import { tick } from "svelte";
  import { app } from "../store.svelte";
  import { isMobile } from "../tauri";
  import NetworkMenu from "./NetworkMenu.svelte";
  import Icon from "./tasks/Icon.svelte";

  let host: HTMLDivElement;
  let meshButton = $state<HTMLButtonElement>();
  let meshHover = $state(false);
  $effect(() => {
    if (!meshHover) return;
    // Give a direct click time to navigate without flashing the switches.
    const timer = setTimeout(() => (app.netMenuOpen = true), 220);
    return () => clearTimeout(timer);
  });

  function closeMeshes() {
    meshHover = false;
    app.netMenuOpen = false;
  }

  function openNetworking() {
    closeMeshes();
    app.openTask("networking");
  }

  function pressNetworking() {
    meshHover = false;
    if (isMobile() && !app.netMenuOpen) app.netMenuOpen = true;
    else openNetworking();
  }

  async function meshKey(event: KeyboardEvent) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    meshHover = false;
    app.netMenuOpen = true;
    await tick();
    meshButton?.parentElement?.querySelector<HTMLButtonElement>(".net-menu button")?.focus();
  }

  function outside(event: Event) {
    if (!event.composedPath().includes(host)) closeMeshes();
  }
  function keyboard(e: KeyboardEvent) {
    if (e.key === "Escape" && (app.netMenuOpen || meshHover)) {
      if (e.target instanceof Element && e.target.closest(".net-menu")) meshButton?.focus();
      closeMeshes();
      e.preventDefault();
      return;
    }
  }
</script>

<svelte:window onblur={closeMeshes} onkeydown={keyboard} onpointerdown={outside} onfocusin={outside} />

<div
  class="meshes"
  bind:this={host}
  role="group"
  aria-label="Mesh controls"
  onpointerenter={(e) => {
    if (e.pointerType !== "touch" && !e.buttons) meshHover = true;
  }}
  onpointerleave={(e) => {
    // Touch sends pointerleave at the end of each tap, including inside the picker.
    if (e.pointerType === "touch") return;
    meshHover = false;
    if (!e.currentTarget.querySelector(".net-menu :focus-visible")) app.netMenuOpen = false;
  }}
  onfocusout={(e) => {
    if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) closeMeshes();
  }}
>
  <button
    bind:this={meshButton}
    class="btn net"
    aria-label="Networking"
    title={"Networking · " + app.activeMeshRows.length + " on · " + app.offMeshCount + " off"}
    aria-current={app.settingsOpen && !app.settingsIndex && app.settingsTab === "networking" ? "page" : undefined}
    aria-expanded={app.netMenuOpen}
    aria-haspopup="menu"
    aria-keyshortcuts="ArrowUp ArrowDown"
    onkeydown={meshKey}
    onclick={pressNetworking}
  >
    <Icon name="mesh" size={19} />
  </button>
  {#if app.netMenuOpen}
    <div class="mesh-preview"><NetworkMenu onManage={openNetworking} /></div>
  {/if}
</div>

<style>
  .meshes {
    display: flex;
  }
  .net {
    padding: 0.5rem 0.62rem;
    min-height: 2.35rem;
    justify-content: center;
    color: var(--accent-ink);
  }
  .net:is([aria-current], [aria-expanded="true"]) {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .mesh-preview {
    position: absolute;
    right: 0.7rem;
    top: 100%;
    padding-top: 0.45rem;
    z-index: 2;
  }
  /* Keep the path from the button to the menu inside the hover target. */
  .meshes:has(.mesh-preview)::after {
    content: "";
    position: absolute;
    top: calc(100% - 1rem);
    height: 1rem;
    width: 2.6rem;
  }
  @media (hover: none) {
    .net {
      padding: 0.7rem 0.8rem;
    }
  }
  @media (max-width: 700px) {
    :global(.topbar:not(.framed)) .net {
      width: var(--tap);
      height: var(--tap);
      min-height: 0;
      padding: 0;
    }
  }
  @container toolbar (width < 39rem) {
    :global(.framed) .net {
      width: 32px;
      height: 32px;
      min-height: 0;
      padding: 0;
    }
  }
</style>
