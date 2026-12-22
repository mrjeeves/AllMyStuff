<script lang="ts">
  import AppIcon from "./tasks/AppIcon.svelte";
  let { id, size = 20 }: { id: string; size?: number } = $props();
</script>

<span class="window-icon" aria-hidden="true"><AppIcon {id} {size}/></span>

<style>
  .window-icon { display: inline-flex; flex: none; pointer-events: none; }
</style>
