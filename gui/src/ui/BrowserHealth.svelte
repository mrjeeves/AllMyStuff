<script lang="ts">
  import { app } from "../store.svelte";

  import { storage as site, refreshStorage } from "../browser/browser-health.svelte";

  const mib = (n:number) => (n/1048576).toLocaleString(undefined,{maximumFractionDigits:1}) + " MiB";
  const quota = $derived(site.available ? mib(site.used) + (site.quota ? " of " + mib(site.quota) : "") : "Unavailable");
  const retained = $derived(site.retained);
  let pending = $state<Record<string,boolean>>({});
  let result = $state<Record<string,string>>({});
  let storageStatus = $state("");
  let logging = $state(false);
  let events = $state.raw<string[]>([]);
  let previous = new Set<string>();

  async function storage() {
    try { await refreshStorage(); }
    catch { storageStatus = "Browser storage details unavailable."; }
  }
  async function retain() {
    try {
      const granted = await navigator.storage.persist();
      storageStatus = granted ? "Persistent storage enabled" : "The browser declined persistent storage.";
      await storage();
    } catch { storageStatus = "Persistence is unavailable here."; }
  }
  async function probe(peer:string) {
    if (pending[peer] || !app.webProbe) return;
    pending[peer] = true;
    try { result[peer] = (await app.webProbe(peer)) + " ms"; }
    catch { result[peer] = "No reply"; }
    finally { pending[peer] = false; }
  }
  $effect(()=>{
    const online = new Set(app.webPeers);
    const joined = [...online].filter(p=>!previous.has(p));
    const left = [...previous].filter(p=>!online.has(p));
    previous = online;
    for (const id of left) delete result[id];
    if (logging && (joined.length || left.length)) {
      const line = new Date().toLocaleTimeString() + " · " + joined.length + " connected · " + left.length + " disconnected";
      events = [line, ...events].slice(0,50);
    }
  });
</script>

<details class="health">
  <summary>Browser connections · {app.webPeers.length} online</summary>
  {#each app.webPeers as peer (peer)}
    <div><span>{app.machineByAnyId(peer)?.label || peer.slice(0,12)}</span>
      <small>{result[peer] || (app.webLatency[peer] ? app.webLatency[peer] + " ms" : "")}</small>
      <button class="btn small" disabled={pending[peer]} onclick={()=>probe(peer)}>{pending[peer] ? "Checking…" : "Check latency"}</button>
    </div>
  {:else}<p>No devices connected.</p>{/each}
  <div><label><input type="checkbox" bind:checked={logging} /> Log connection changes while viewing</label>
    {#if events.length}<button class="btn small" onclick={()=>events=[]}>Clear</button>{/if}
  </div>
  {#each events as line}<small>{line}</small>{/each}
  <div><span>Site storage · {quota}{retained ? " · persistent" : ""}</span>
    <button class="btn small" onclick={storage}>Refresh</button>
    {#if !retained && typeof navigator.storage?.persist === "function"}<button class="btn small" onclick={retain}>Keep site data</button>{/if}
  </div>
  <small role="status">{storageStatus || "Clearing site data erases this browser’s identity, even with persistent storage."}</small>
</details>
<style>
  .health { padding:.6em 0; border-top:1px solid var(--line,#343346); }
  summary { cursor:pointer; }
  div { display:flex; align-items:center; flex-wrap:wrap; gap:.45em; margin:.6em 0; }
  span,label { margin-right:auto; overflow-wrap:anywhere; }
  small { display:block; }
</style>
