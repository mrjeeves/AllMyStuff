<script lang="ts">
  import { browserCommand } from "../../browser/browser-backend";
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { humanBytes } from "../../types";
  import { fleetStorageSetPolicy, fleetStorageStatus, onFleetStorage } from "../../tauri";

  const MiB = 1024 ** 2;
  type Storage={attachmentUsedBytes?:number;protectedCapacityBytes?:number;logicalUsedBytes?:number;plan:{policy:{value:{attachmentLimitBytes?:number|null}}}};
  let status = $state<Storage>();
  async function browserStorage(limit?:number|null) {
    const action=browserCommand("chat_action");
    if(!action)throw Error("Chat is starting.");
    const info=await action({payload:{action:"attachment_space",limit}}) as {used:number;limit?:number};
    const estimate=await navigator.storage?.estimate?.().catch(()=>undefined);
    status={attachmentUsedBytes:info.used,logicalUsedBytes:estimate?.usage,protectedCapacityBytes:estimate?.quota,
      plan:{policy:{value:{attachmentLimitBytes:info.limit}}}};
  }
  let busy = $state(false);
  let editing = $state(false);
  let amount = $state<number>();
  let error = $state("");
  const editable = $derived(app.browserWorkspace || !app.inFleet || app.isFleetOwner || ["owner","manager","controller"].includes(app.myFleetRole ?? ""));
  const limit = $derived(status?.plan.policy.value.attachmentLimitBytes);
  const used = $derived(status?.attachmentUsedBytes ?? 0);
  const available = $derived(status?.protectedCapacityBytes == null || status.logicalUsedBytes == null
    ? undefined : Math.max(0,Math.min(status.protectedCapacityBytes - status.logicalUsedBytes, (limit ?? Infinity) - used)));

  async function refresh() {
    try { if(app.browserWorkspace)return await browserStorage(); status = await fleetStorageStatus(); } catch(e) { error=String(e); }
  }
  onMount(() => {
    void refresh();
    if(app.browserWorkspace)return undefined;
    const off=onFleetStorage(() => void refresh());
    return () => { void off.then(stop => stop()); };
  });

  async function setLimit(bytes:number|null) {
    if (!editable || busy) return;
    busy=true;
    error="";
    try {
      if(app.browserWorkspace){await browserStorage(bytes);editing=false;return;}
      const current = await fleetStorageStatus();
      await fleetStorageSetPolicy({...current.plan.policy.value, attachmentLimitBytes:bytes});
      editing=false;
      await refresh();
    } catch(e) { error=String(e); } finally { busy=false; }
  }
</script>

<div class="limits">
  <div class="line">
    <strong>Attachment storage</strong>
    {#if status}<span>{humanBytes(used)} used{#if available != null} · {humanBytes(available)} available{/if}</span>{/if}
  </div>
  <p>{app.browserWorkspace?"Sent files use this browser’s storage. Clearing site data removes those copies.":"Files you send are stored in Fleetfiles → Attachments."} Lowering the limit keeps files you’ve already sent.</p>
  {#if status}
    <div class="line">
      <select aria-label="Attachment storage" disabled={!editable || busy} value={editing || limit != null ? "limit":"all"}
        onchange={e=>{
          if(e.currentTarget.value==="all"){editing=false;void setLimit(null);}
          else { amount=limit == null ? undefined : limit/MiB; editing=true; }
        }}>
        <option value="all">All available space</option>
        <option value="limit">Set a limit</option>
      </select>
      {#if editing || limit != null}
        <form onsubmit={e=>{e.preventDefault(); if(amount!=null)void setLimit(Math.floor(amount*MiB));}}>
          <label><input type="number" aria-label="Attachment limit in MiB" min="0" max="8589934591" step="any" required
            value={editing ? amount : (limit ?? 0)/MiB} placeholder="Size" disabled={busy || !editable}
            oninput={e=>{editing=true;amount=e.currentTarget.value ? e.currentTarget.valueAsNumber : undefined;}} /> MiB</label>
          {#if editing}<button class="btn small" disabled={busy || amount==null}>Apply</button>{/if}
        </form>
      {/if}
    </div>
    {#if !editable}<p>A fleet owner or controller can change this limit.</p>{/if}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
  .limits{display:grid;gap:.65em;padding:1em 1.1em;border:1px solid var(--line);border-radius:1em;background:var(--surface)}
  .line,form,label{display:flex;align-items:center;gap:.65em;flex-wrap:wrap}
  strong{margin-right:auto}
  span{font-size:.88em;color:var(--good,#66e5bc);font-variant-numeric:tabular-nums}
  p{margin:0;color:var(--ink-soft);line-height:1.5;font-size:.93em}
  input,select{font:inherit;color:var(--ink);background:var(--surface-2);padding:.4em .7em;border:1px solid var(--line-strong);border-radius:.65em}
  input{max-width:9em}
  [role=alert]{color:var(--accent-ink)}
</style>
