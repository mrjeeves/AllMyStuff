<script lang="ts">
  import { storageReport, quotaMiB, setQuota } from "../../bundle-cache";
  import { humanBytes } from "../../types";
  import { onMount } from "svelte";

  let limit = $state(quotaMiB());
  let info = $state<Awaited<ReturnType<typeof storageReport>>>();
  let busy = $state(false), message = $state(""), confirm = $state(false);
  async function refresh(action: "read" | "set" | "clean" = "read") {
    if (busy) return;
    busy = true;
    message = "";
    try {
      if (action === "set") setQuota(limit);
      info = await storageReport(action === "clean");
      if (action === "clean") message = "Unused packages and partial downloads cleared.";
      if (action === "set") message = "Device limit saved.";
    } catch (e) { message = String(e); }
    finally { busy = confirm = false; }
  }
  onMount(() => { void refresh(); });
</script>

<div class="packages">
  {#if info}
    <dl>
      <div><dt>Packages</dt><dd>{humanBytes(info.used)}</dd></div>
      <div><dt>Installed files</dt><dd>{humanBytes(info.expanded)}</dd></div>
      <div><dt>Partial downloads</dt><dd>{humanBytes(info.partial)}</dd></div>
      <div><dt>Removable in this fleet</dt><dd>{humanBytes(info.freeable)}</dd></div>
    </dl>
  {/if}
  <p>This device limit covers packages and downloads together, and each expanded app.</p>
  <form onsubmit={e=>{e.preventDefault();void refresh("set")}}>
    <label>Device limit in MiB <input type="number" min="1" step="1" required bind:value={limit}/></label>
    <button class="btn small" disabled={busy}>Save limit</button>
  </form>
  <p>Clear old versions and partial downloads for this fleet. Installed apps and saves stay here.</p>
  {#if confirm}
    <div>
      <button class="btn small" disabled={busy} onclick={()=>confirm=false}>Cancel</button>
      <button class="btn small" disabled={busy} onclick={()=>refresh("clean")}>Confirm cleanup</button>
    </div>
  {:else}
    <button class="btn small" disabled={busy || !info?.freeable} onclick={()=>confirm=true}>Clear unused packages</button>
  {/if}
  {#if busy || message}<p role="status">{busy ? "Checking storage…" : message}</p>{/if}
</div>
<style>
  .packages { display:grid; gap:.8em; margin-top:.65em; color:var(--ink-soft) }
  dl,p,dd {margin:0}
  dl div,form,label {display:flex;align-items:center;gap:.55em;flex-wrap:wrap}
  dl div {justify-content:space-between;padding:.65em 0;border-bottom:1px solid var(--line)}
  dd {color:var(--ink);font-variant-numeric:tabular-nums}
  input {width:7em;padding:.45em .65em;color:var(--ink);background:var(--surface-2);border:1px solid var(--line);border-radius:.6em}
  .packages>button {justify-self:start}
</style>
