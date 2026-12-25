<script lang="ts">
  import { meshFootprints, type MeshFilter } from "../device-mesh-filter";
  let { filter, sections, highlight }: {
    filter: MeshFilter; sections: { key:string; x:number; y:number; w:number; h:number }[]; highlight: string;
  } = $props();
  const uid = $props.id();
  const outlines = $derived(meshFootprints(sections, filter));
</script>

<!-- The mask cuts away internal seams. All parts of a single mesh share a
     single tinted fill, even when its boundary bends around other cards. -->
{#each outlines as {mesh, boxes}, i (mesh.key)}
  {@const shape = uid + "-shape-" + i}
  {@const mask = uid + "-mask-" + i}
  {@const lit = highlight === mesh.key || filter.regions.get(highlight)?.meshes.includes(mesh)}
  <g color={mesh.color} opacity={highlight && !lit ? .38 : 1} data-mesh-area={mesh.label}>
    <defs>
      <g id={shape}>
        {#each boxes as box}
          <rect x={box.x} y={box.y} width={box.w} height={box.h} rx="23"/>
        {/each}
      </g>
      <mask id={mask} x="-5%" y="-5%" width="110%" height="110%">
        <rect x="-5%" y="-5%" width="110%" height="110%" fill="white"/>
        <use href={"#" + shape} fill="black"/>
      </mask>
    </defs>
    <use href={"#" + shape} fill="currentColor" opacity={lit ? .18 : .09}/>
    <use href={"#" + shape} fill="none" stroke="currentColor" stroke-width={lit ? 5 : 3}
      opacity={lit ? .98 : .68} mask={"url(#" + mask + ")"}/>
  </g>
{/each}
