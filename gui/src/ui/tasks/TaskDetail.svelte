<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { isMobile, isTauri } from "../../tauri";
  import { siteIsWeb } from "../../types";
  import DrivePanel from "../DrivePanel.svelte";
  import DriveUsageMeter from "../DriveUsageMeter.svelte";
  import SharingConnections from "../SharingConnections.svelte";
  import Displays from "./Displays.svelte";
  import Icon from "./Icon.svelte";
  import type { Item } from "./catalog";

  let { item }: { item: Item } = $props();
  let source = $state<string>();
  let viewOnly = $state(false);
  let name = $state("");
  let sharing = $state.raw<ReturnType<typeof SharingConnections>>();
  const node = $derived(item.node);
  const access = $derived(app.consoleAccess(node));
  const mapping = $derived(item.mapping);

  onMount(() => {
    if (item.partner) void sharing?.showPartner(item.partner, item.grant, false);
  });
</script>

<section class="detail" aria-label="Details">
  <header>
    <span class="symbol" data-kind={item.kind}><Icon name={item.kind} size={30} /></span>
    <div><h2>{item.title}</h2><small>{[item.detail, item.group].filter(Boolean).join(" · ")}</small></div>
    {#if item.status}<small class:live={item.live}>{item.status}</small>{/if}
  </header>
  {#if item.page === "remote" && node}
    {#if access.remote}
      <strong>Choose a display</strong>
      <div class="displays"><Displays {node} {source} choose={key => source = key} /></div>
      <strong>Session mode</strong>
      <div class="mode">
        <button disabled={!access.control} aria-pressed={access.control && !viewOnly} onclick={() => viewOnly = false}>Control</button>
        <button aria-pressed={viewOnly || !access.control} onclick={() => viewOnly = true}>View only</button>
      </div>
      <button class="btn primary" disabled={!node.online} onclick={() => app.openConsole(node.id, source, viewOnly || !access.control)}>Connect ↗</button>
    {/if}
    <div class="buttons">
      {#if item.kind === "KVMs" && access.sites}
        <button class="btn small" disabled={!node.online} onclick={() => app.openConsoleKind(node.id,"sites")}>Web console</button>
      {/if}
      {#if isTauri() && !isMobile() && access.control && node.features?.includes("toolbox-v1")}
        <button class="btn small" disabled={!node.online} onclick={() => app.openToolbox(node.id)}>Open Toolbox</button>
      {/if}
      {#if access.terminal}<button class="btn small" disabled={!node.online} onclick={() => app.openTerminal(node.id)}>Terminal</button>{/if}
      <button class="btn small" onclick={() => app.focusNode(node.id)}>Show in Devices</button>
    </div>
  {:else if item.page === "files"}
    {#if item.capacity}
      <DriveUsageMeter name={item.title} used={item.capacity.used} total={item.capacity.total} />
      <small>{item.capacity.summary}</small>
    {/if}
    {#if item.open}<button class="btn primary" onclick={item.open}>Open files ↗</button>{/if}
    {#if item.drive}
      {@const drive = item.drive}
      {#if drive.direction === "in"}
        <button class="btn" disabled={!app.backendConnected || app.refreshingDrives.has(drive.id) || drive.status === "connecting"}
          onclick={() => app.refreshDrive(drive.id)}>Refresh mapping</button>
      {/if}
      <DrivePanel target={drive.direction === "in" ? drive.host : drive.target} />
    {:else if node}
      <DrivePanel target={node.id} sourceOnly folderId={item.folderId} />
    {/if}
  {:else if item.page === "sites"}
    {#if mapping}
      <strong>{app.siteUrl(mapping)}</strong>
      <div class="buttons">
        {#if siteIsWeb(mapping)}
          <button class="btn primary" disabled={!item.live} onclick={() => app.openSite(mapping)}>Open ↗</button>
        {/if}
        <button class="btn" onclick={() => app.copySite(mapping)}>Copy address</button>
        <button class="btn" onclick={() => app.unmapSite(mapping.node, mapping.site)}>Unmap</button>
      </div>
    {:else if item.site && node}
      {@const site = item.site}
      <button class="btn primary" disabled={!node.online} onclick={() => app.mapSite(node.id,site)}>Map service</button>
    {:else if item.portId}
      {@const portId = item.portId}
      {#if item.filter === "Hosted"}
        <div class="buttons">
          {#if item.open}<button class="btn primary" onclick={item.open}>Open ↗</button>{/if}
          <button class="btn" onclick={() => app.unexpose(portId)}>Stop hosting</button>
        </div>
      {:else}
        <label>Service name<input placeholder={item.title} bind:value={name} /></label>
        <small>Exposing this port makes it available to your fleet.</small>
        <button class="btn primary" onclick={() => app.expose(portId, name.trim() || item.title)}>Expose to fleet</button>
      {/if}
    {/if}
  {:else if item.partner}
    <SharingConnections bind:this={sharing} partnerId={item.partner} selectedGrant={item.grant} />
  {/if}
</section>

<style>
  .detail { display:grid; grid-template-columns:minmax(0,1fr); gap:1em; background:linear-gradient(145deg,var(--surface-2),var(--surface) 70%);
    border:1px solid var(--line-strong); border-radius:1.1em; padding:1.3em; overflow-wrap:anywhere; }
  header,.buttons { display:flex; align-items:center; gap:.8em; }
  header { padding-bottom:1em; border-bottom:1px solid var(--line); }
  header div { min-width:0; flex:1; }
  header .symbol { color:var(--tone); }
  small { color:var(--ink-soft); font-size:.9em; }
  .live { color:var(--ok); }
  .buttons { flex-wrap:wrap; }
  .displays { display:flex; flex-direction:column; gap:.65em; }
  .displays :global(.landscape) { min-height:11em; padding:1em; border-radius:.75em; border:1px solid var(--line); background-color:var(--bg); }
  .mode { display:flex; gap:.2em; padding:.28em; border-radius:.6em; background:var(--bg); border:1px solid var(--line); }
  .mode button { flex:1; padding:.6em; color:var(--ink-soft); border-radius:.45em; border:1px solid transparent; background:none; }
  .mode button[aria-pressed=true],.mode button:hover:enabled { color:var(--ink); background:var(--surface-2); border-color:var(--line-strong); }
  label { display:grid; gap:.5em; }
  input { background:var(--bg); border:1px solid var(--line-strong); border-radius:.55em; padding:.65em; font:inherit; color:var(--ink); min-width:0; }
  input:focus { outline:1px solid var(--accent-ink); }
</style>
