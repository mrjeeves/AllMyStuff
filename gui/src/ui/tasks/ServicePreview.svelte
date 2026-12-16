<script lang="ts">
  import { onDestroy } from "svelte";
  import { app } from "../../store.svelte";
  import type { MeshNode, SiteAdvert } from "../../types";
  let { node, site }: {node:MeshNode;site:SiteAdvert} = $props();
  let status = $state("");
  let text = $state("");
  let request = $state.raw<AbortController>();
  async function check(target:"home"|"power"|"version") {
    if (!app.webSites || request) return;
    const controller = new AbortController();
    request = controller;
    status = "Connecting…";
    text = "";
    try {
      const result = await app.webSites.read(node.id.split("-")[0],site,target,controller.signal);
      status = result.status + " · " + result.bytes.toLocaleString() + " bytes";
      text = result.preview;
    } catch(e) { status = e instanceof Error ? e.message : String(e); }
    finally { request = undefined; }
  }
  onDestroy(()=>request?.abort());
</script>
<div>
  {#if request}
    <button class="btn small" onclick={()=>request?.abort()}>Cancel</button>
  {:else}
    <button class="btn small" disabled={!node.online} onclick={()=>check("home")}>Check HTTP service</button>
    {#if node.kvm && (!node.kvm.web || node.kvm.web === site.id)}
      <button class="btn small" disabled={!node.online} onclick={()=>check("version")}>KVM version</button>
      {#if node.features?.includes("kvm_host_power")}
        <button class="btn small" disabled={!node.online} onclick={()=>check("power")}>Power status</button>
      {/if}
    {/if}
  {/if}
  <span role="status">{status}</span>
</div>
{#if text}<pre>{text}</pre>{/if}
<style>
  div { display:flex; flex-wrap:wrap; gap:.5em; align-items:center; }
  pre { white-space:pre-wrap; overflow-wrap:anywhere; max-height:18em; overflow:auto; }
</style>
