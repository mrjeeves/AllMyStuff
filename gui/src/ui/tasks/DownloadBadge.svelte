<script lang="ts">
  import type { BundleRef } from "../../fleet-apps";
  import { watchBundle } from "../../bundle-cache";
  let { bundle, size = 23 }: { bundle: BundleRef; size?: number } = $props();
  let missing = $state(false);
  $effect(() => {
    missing = false;
    return watchBundle(bundle, value => missing = value);
  });
</script>

{#if missing}
  <span class="cloud" style:--size={size+"px"} role="img" aria-label="Download on open" title="On your fleet · Download on open">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M6.5 16a4.8 4.8 0 0 1-.6-9.5A6.6 6.6 0 0 1 18.5 8a4.1 4.1 0 0 1-1 8M12 10v11m-4-4 4 4 4-4"/>
    </svg>
  </span>
{/if}

<style>
  .cloud {
    display:grid; place-items:center; width:var(--size); height:var(--size);
    position:absolute; bottom:-4px; left:-5px; z-index:1; border-radius:50%;
    background:#152642; color:#a3dcff; outline:2px solid var(--surface);
    box-shadow:inset 0 1px 1px #ffffff38;
  }
  svg { width:80%; height:80%; }
  :global(.arranging) .cloud { visibility:hidden; }
</style>
