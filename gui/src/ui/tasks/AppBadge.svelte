<script lang="ts">
  import { directions, type AppDirection } from "../../app-relationships";
  import Icon from "./Icon.svelte";

  let { kind, size = 24, corner = false, caption = "" }: {
    kind?: AppDirection; size?: number; corner?: boolean; caption?: string;
  } = $props();
</script>

<span class="badge" class:corner class:offer={!kind} data-app-sharing={kind ?? "share"}
  title={kind ? directions[kind] + (caption ? " · " + caption : "") : "Share app"}
  style:--diameter={size + "px"} aria-hidden="true">
  {#if kind}
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
      <path d={kind === "both" ? "M3 8h17l-5-5 M21 16H4l5 5" :
        kind === "out" ? "M5 19 19 5M7 5h12v12" : "M19 5 5 19M17 19H5V7"}/>
    </svg>
  {:else}
    <Icon name="sharing" size={size * .62} />
  {/if}
</span>

<style>
  .badge {
    display:inline-grid; place-items:center; width:var(--diameter); height:var(--diameter);
    flex:none; border-radius:50%; background:linear-gradient(150deg,#ff77bc,#d90870);
    color:white; box-shadow:inset 0 1px 1px #fff5,0 1px 4px #08051c55;
  }
  svg { width:76%; height:76%; }
  .corner {
    position:absolute; right:-5px; bottom:-4px; z-index:1; cursor:pointer;
    outline:2px solid var(--surface);
  }
  .corner::after { content:""; position:absolute; inset:-4px; border-radius:50%; }
  .corner:hover { scale:1.08; }
  .badge[data-app-sharing=inc] { background:linear-gradient(150deg,#43c8ff,#0964ee); }
  .badge[data-app-sharing=out] { background:linear-gradient(150deg,#cd8aff,#702cfa); }
  .badge[data-app-sharing=both] { background:linear-gradient(150deg,#20d69e,#008e76); }
  @media (hover:hover) and (pointer:fine) {
    .offer.corner { opacity:0; pointer-events:none; }
    :global(button:is(:hover,:focus-visible)) .offer.corner { opacity:1; pointer-events:auto; }
  }
</style>
