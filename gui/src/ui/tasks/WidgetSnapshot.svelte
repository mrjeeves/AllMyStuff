<script lang="ts">
  import type { Installation } from "../../fleet-apps";
  import { observeSnapshot, readSnapshot, snapshotKey } from "../../widget-snapshot";
  import Icon from "./Icon.svelte";

  let { record }: { record: Installation } = $props();
  let shot = $state.raw<Awaited<ReturnType<typeof readSnapshot>>>();
  $effect(() => {
    const item = record;
    let request = 0;
    const refresh = async () => {
      const id = ++request;
      const value = await readSnapshot(item);
      if (request === id) shot = value;
    };
    shot = undefined;
    const stop = observeSnapshot(snapshotKey(item), refresh);
    void refresh();
    return () => { request++; stop?.(); };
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
