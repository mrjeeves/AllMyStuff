<script lang="ts">
  import { directions, type AppDirection } from "../../app-relationships";

  let { kind, size = 24, corner = false, caption = "" }: {
    kind: AppDirection; size?: number; corner?: boolean; caption?: string;
  } = $props();
</script>

<span class="badge" class:corner data-app-sharing={kind}
  title={directions[kind] + (caption ? " · " + caption : "")}
  style:--diameter={size + "px"} aria-hidden="true">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
    <path d={kind === "both" ? "M3 8h17l-5-5 M21 16H4l5 5" :
      kind === "out" ? "M5 19 19 5M7 5h12v12" : "M19 5 5 19M17 19H5V7"}/>
  </svg>
</span>

<style>
  .badge {
    display:inline-grid; place-items:center; width:var(--diameter); height:var(--diameter);
    flex:none; border-radius:50%;
    color:white; box-shadow:inset 0 1px 1px #fff5,0 1px 4px #08051c55;
  }
  svg { width:76%; height:76%; }
  .corner {
    position:absolute; right:-5px; bottom:-4px; z-index:1;
    outline:2px solid var(--surface);
  }
  /* Keep the original touch target mounted through touchend on a long press. */
  :global(.arranging) .corner { visibility:hidden; }
  .badge[data-app-sharing=inc] { background:linear-gradient(150deg,#43c8ff,#0964ee); }
  .badge[data-app-sharing=out] { background:linear-gradient(150deg,#cd8aff,#702cfa); }
  .badge[data-app-sharing=both] { background:linear-gradient(150deg,#20d69e,#008e76); }
</style>
