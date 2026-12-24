<script lang="ts">
  import type { SharedVenue } from "../../mesh-card";
  import Icon from "./Icon.svelte";

  let { mesh, venues }: {
    mesh: string;
    venues: ("public" | Pick<SharedVenue,"label" | "signaling">)[];
  } = $props();

  function host(server: string) {
    // A locally edited venue may still be incomplete. The sender validates
    // the complete snapshot before putting it in Chat.
    try { return new URL(server).host; } catch { return "Check server address"; }
  }
  const detail = $derived(venues.map(v => v === "public" ? "Public · myownmesh.com" :
    v.label + " · " + v.signaling.map(host).join(", ")).join(" / "));
</script>
<span class="summary">
  <span class="symbol"><Icon name="mesh" size={24}/></span>
  <span class="copy">
    <small>Mesh invitation</small>
    <strong>{mesh}</strong>
    <small>{detail || "Saved venues or Public"}</small>
  </span>
</span>
<style>
  .summary {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:.8em;
    color:var(--ink);text-align:left;white-space:normal;line-height:1.35}
  .symbol {display:grid;place-items:center;height:2.7em;width:2.7em;background:#9871ff29;color:#beafff;border-radius:.85em}
  .copy {display:grid;gap:.2em;overflow-wrap:anywhere}
  small {color:var(--muted)}
</style>
