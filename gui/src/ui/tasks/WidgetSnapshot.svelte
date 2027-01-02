<script lang="ts">
  import type { Installation } from "../../fleet-apps";
  import type { AppLibrary } from "../../app-library.svelte";
  import { followSnapshot, type readSnapshot } from "../../widget-snapshot";
  import Icon from "./Icon.svelte";

  let { record, library }: { record: Installation; library: AppLibrary } = $props();
  let shot = $state.raw<Awaited<ReturnType<typeof readSnapshot>>>();
  $effect(() => {
    // An unrelated fleet record refresh must not blank a visible snapshot.
    void record;
    void library.activeLayout;
    shot = undefined;
  });
  $effect(() => {
    return followSnapshot(record,library,value=>shot=value);
  });
</script>

{#if shot}
  {@const label = "Snapshot from " + new Date(shot.at).toLocaleString()}
  <span class="snapshot" title={label}>
    <img src={shot.image} alt={label} draggable="false" />
    <span class="camera"><Icon name="camera" size={14} /></span>
  </span>
{/if}

<style>
  .snapshot, img { position:absolute; inset:0; width:100%; height:100%; }
  img { object-fit:cover; object-position:50% 25%; }
  .snapshot::after { content:""; position:absolute; inset:0; background:linear-gradient(transparent calc(100% - 6em),#080916db calc(100% - 2.7em),#080916fa 100%); }
  .camera { display:grid; place-items:center; position:absolute; right:.58em; top:.58em;
    color:white; background:#090a1abf; border:1px solid #ffffff38; width:1.65em; height:1.65em; border-radius:50%; }
</style>
