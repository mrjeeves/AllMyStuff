<script lang="ts">
  // The standalone Support window boots its own store like other popouts.
  import { onMount } from "svelte";
  import { app } from "../store.svelte";
  import { setWindowTitle } from "../tauri";
  import SupportWorkspace from "./SupportWorkspace.svelte";
  import SupportModal from "./SupportModal.svelte";
  import Toasts from "./Toasts.svelte";

  onMount(() => {
    void app.init();
    void setWindowTitle("Support");
  });
</script>

<div class="cec-host">
  <SupportWorkspace />
  {#if app.supportFor}
    {#key app.supportFor}<SupportModal node={app.supportFor} />{/key}
  {/if}
  <Toasts />
</div>

<style>
  .cec-host {
    height: calc(100dvh - var(--title-inset, 0px));
    overflow-y: auto;
    background: var(--bg, #f6f6fb);
    padding: 1rem 1.2rem 1.6rem;
  }
</style>
