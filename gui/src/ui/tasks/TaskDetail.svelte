<script lang="ts">
  import { app } from "../../store.svelte";
  import { isMobile, isTauri } from "../../tauri";
  import { siteIsWeb } from "../../types";
  import ServicePreview from "./ServicePreview.svelte";
  import DeviceSites from "../DeviceSites.svelte";
  import KvmControls from "../KvmControls.svelte";
  import Displays from "./Displays.svelte";
  import Icon from "./Icon.svelte";
  import DeviceArt from "../DeviceArt.svelte";
  import DeviceCardFace from "../DeviceCardFace.svelte";
  import { deviceArt } from "../../device-appearance.svelte";
  import { consoleChannels } from "../../device-map";
  import { displayChoice, connectDisplay, runRemote, type Item } from "./catalog";
  import { matchEndpoint } from "../../catalog";

  let { item, inline = false, mini = false, source = $bindable() }: {
    item: Item; inline?: boolean; mini?: boolean; source?: string;
  } = $props();
  let name = $derived(item.filter === "Hosted" ? item.title : "");
  const node = $derived(item.node);
  const art = $derived(mini && node ? deviceArt(node) : undefined);
  const access = $derived.by(()=>{
    const current=app.consoleAccess(node);
    // Preview only endpoints the peer advertises. runRemote obtains the
    // management session and the actual launch rechecks current access.
    if (!item.manager || !node?.online || app.managedAccess(node.id)) return current;
    return {...current, remote: !app.isKvm(node) || app.kvmHasNativeScreen(node),
      control:!!matchEndpoint(app.catalog,node.id,"input","consume"),
      sites:!!app.kvmWebSite(node), terminal:app.terminalSupported(node)};
  });
  let connecting=$state(false);
  async function launch(action:(node:NonNullable<Item["node"]>)=>void) {
    if (!node || connecting) return;
    connecting=true;
    try { await runRemote(node,item.manager,action); }
    finally { connecting=false; }
  }
  const mapping = $derived(item.mapping);
  const streams = $derived.by(() => {
    if (item.page !== "remote" || !node || !access.remote) return [];
    return app.catalog.routes.flatMap(route => {
      if (route.media !== "display") return [];
      const from = app.capabilityForDisplay(route.from);
      const to = app.capabilityForDisplay(route.to);
      return from && to && app.isMe(to.node) && app.machineByAnyId(from.node)?.id === node.id ? [from.label] : [];
    });
  });
</script>

<section class="detail" class:mini class:hardware={item.kind === "KVMs"} aria-label={mini ? item.title : "Details"}
  class:tinted={!!art?.color} style:--tint={art?.color} class:offline={mini && !item.live}>
  {#if mini && node && art}
    {@const st = app.standingOf(node)}
    <DeviceCardFace label={item.title} {art} online={node.online} needsTurn={node.needsTurn}
      subtitle={item.detail} hint={item.kind === "KVMs" ? item.detail : node.summary?.cpu}
      role={st.inFleet ? st.role ?? "member" : undefined}
      fallback={item.manager ? "Managed" : st.shared ? "Shared" : st.mine ? "Yours" : ""} />
  {:else if !inline}
    <header>
      {#if item.page === "remote" && node}
        <span class="remote-art"><DeviceArt art={deviceArt(node)} /></span>
      {:else}
        <span class="symbol" data-kind={item.kind}><Icon name={item.kind} size={30} /></span>
      {/if}
      <div>
        <h2>{item.title}</h2>
        <small>{item.detail}{#if item.group?.label} · {item.group.label}{/if}</small>
      </div>
      {#if item.status}
        <small class:live={item.live}>{item.status}</small>
      {/if}
    </header>
  {/if}
  {#if item.page === "remote" && node}
    {#if item.manager && !node.online}
      <button class="btn primary" disabled={connecting} onclick={()=>launch(()=>{})}>
        {connecting ? "Connecting…" : "Connect via fleet"}</button>
    {:else if access.remote}
      {#if streams.length}<small class="live">Streaming here · {streams.join(", ")}</small>{/if}
      {@const displays = displayChoice(node, source).inputs}
      {@const channels = consoleChannels(access)}
      {#if displays.length && node.online}
        {#if !mini}<strong>Choose a display</strong>{/if}
        <div class="displays"><Displays {node} {source} choose={key => source = key} /></div>
      {:else if mini && !node.online}
        <div class="displays">
          <div class="offline-monitor"><Icon name="remote" size={25} />Offline</div>
          <small class="unavailable">Displays unavailable</small>
        </div>
      {:else if !node.online}
        <small>Reconnect this device to check available screens and controls.</small>
      {:else}
        <small>{node.summary?.os === "Browser" ? "This browser isn’t sharing its screen." : "No display is available."}
          {channels ? "Available without video · " + channels : "Open the console to check for other sources."}</small>
      {/if}
      {#if node.online && !access.control}
        <small>Mouse and keyboard control unavailable.</small>
      {/if}
      <div class="session-actions">
        <button class="btn primary control" disabled={connecting || !node.online || !access.control}
          onclick={() => launch(live=>connectDisplay(live,source,false))}>
          <Icon name="pointer" size={mini ? 15 : 19} />Control
        </button>
        <button class="btn primary view" disabled={connecting || !node.online}
          onclick={() => launch(live=>connectDisplay(live,source,true))}>
          <Icon name="eye" size={mini ? 15 : 19} />View
        </button>
      </div>
    {/if}
    {@const webOnly = mini && item.kind === "KVMs" && access.sites && !access.remote}
    {#if webOnly}
      <button class="btn small web-console" disabled={!node.online}
        onclick={() => launch(live=>app.openConsoleKind(live.id,"sites"))}><Icon name="sites" size={16} />Web console</button>
    {/if}
    {#snippet shortcuts()}
      {#if item.kind === "KVMs" && access.sites && !webOnly}
        <button class="btn small" aria-label="Web console" data-tip={mini ? "Web console" : undefined} disabled={!node.online}
          onclick={() => launch(live=>app.openConsoleKind(live.id,"sites"))}>{@render label("Web console", "sites")}</button>
      {/if}
      {#if (app.browserWorkspace || (isTauri() && !isMobile())) && access.control && node.features?.includes("toolbox-v1")}
        <button class="btn small" aria-label="Open Toolbox" data-tip={mini ? "Open Toolbox" : undefined} disabled={!node.online}
          onclick={() => launch(live=>app.openToolbox(live.id))}>{@render label("Open Toolbox", "toolbox")}</button>
      {/if}
      {#if access.terminal}
        <button class="btn small" aria-label="Terminal" data-tip={mini ? "Terminal" : undefined} disabled={!node.online}
          onclick={() => launch(live=>app.openTerminal(live.id))}>{@render label("Terminal", "terminal")}</button>
      {/if}
    {/snippet}
    {#if item.kind === "KVMs" && (app.kvmDoors(node) || (item.manager && node.online))}
      <KvmControls {node} compact={mini} children={shortcuts} prepare={item.manager ? launch : undefined}/>
    {:else}
      <div class="buttons">
        {@render shortcuts()}
        {#if !mini && !item.manager && app.hasShareGrant(node,"remote")}
          <button class="btn small" onclick={()=>app.reviewShare({peer:node.id,source:node.id,direction:"inc",choice:"console"})}>View sharing</button>
        {/if}
        <button class="btn small" aria-label="Show in Devices" data-tip={mini ? "Show in Devices" : undefined}
          onclick={() => app.focusNode(node.id)}>{@render label("Show in Devices", "devices")}</button>
      </div>
    {/if}
  {:else if item.page === "terminal" && node}
    <div class="buttons">
      <button class="btn primary" disabled={!item.open} onclick={item.open}>Open terminal</button>
      {#if app.hasShareGrant(node,"terminal")}
        <button class="btn small" onclick={()=>app.reviewShare({peer:node.id,source:node.id,direction:"inc",choice:"terminal"})}>View sharing</button>
      {/if}
      <button class="btn small" onclick={() => app.focusNode(node.id)}>Show in Devices</button>
    </div>
  {:else if item.page === "sites"}
    {#if item.site && node && app.sharedSitesFrom(node).some(s=>s.id===item.site?.id)}
      <button class="btn small" onclick={()=>app.reviewShare({peer:node.id,source:node.id,direction:"inc",choice:"site:"+item.site?.id})}>View sharing</button>
    {/if}
    {#if item.filter === "Hosted" || (item.site && node && app.isMyDevice(node.id))}
      <div class="buttons"><button class="btn small" onclick={() => app.openTask("apps", "create-service", item.key)}>Create app from service</button></div>
    {/if}
    {#if app.browserWorkspace}
      {#if node && item.site?.scheme === "http"}
        {#key item.key}<ServicePreview {node} site={item.site} />{/key}
      {/if}
      {#if node && app.canManageBrowserSites(node)}
        {@const host = node}
        <div class="buttons">
          <button class="btn small" disabled={!host.online} onclick={() => app.ensureDeviceSites(host.id)}>Refresh</button>
          <button class="btn small" onclick={() => app.focusNode(host.id)}>Show in Devices</button>
        </div>
        {#if host.online}<DeviceSites node={host} />{/if}
      {/if}
      <small>Use the desktop app to map this service to a local port.</small>
    {:else if mapping}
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
      <button class="btn primary" disabled={!node.online || connecting} onclick={() => launch(live=>{
        const current=app.visibleSitesFrom(live).find(s=>s.id===site.id);
        if (current) void app.mapSite(live.id,current);
        else app.toast("warn","This service is no longer available.");
      })}>Map service</button>
    {:else if item.portId}
      {@const portId = item.portId}
      {#if item.filter === "Hosted"}
        <form class="rename" onsubmit={event => {
          event.preventDefault();
          const next = name.trim();
          if (next && next !== item.title && app.isExposed(portId)) void app.expose(portId, next);
        }}>
          <label>Service name<input bind:value={name} placeholder={item.title} /></label>
          <button class="btn small" disabled={!name.trim() || name.trim() === item.title}>Rename</button>
        </form>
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
  {/if}
</section>

{#snippet label(text: string, icon: string)}
  <Icon name={icon} size={mini ? 17 : 15} />{#if !mini}{text}{/if}
{/snippet}

<style>
  .detail { display:grid; grid-template-columns:minmax(0,1fr); gap:1em; background:linear-gradient(145deg,var(--surface-2),var(--surface) 70%);
    border:1px solid var(--line-strong); border-radius:1.1em; padding:1.3em; overflow-wrap:anywhere; }
  header,.buttons { display:flex; align-items:center; gap:.8em; }
  header { padding-bottom:1em; border-bottom:1px solid var(--line); }
  header div { min-width:0; flex:1; }
  .remote-art { width:2.8em; flex:none; }
  .detail > .btn:disabled { color:var(--ink-soft); background:var(--bg); border:1px solid var(--line); opacity:1; box-shadow:none; cursor:not-allowed; }
  header .symbol { color:var(--tone); }
  small { color:var(--ink-soft); font-size:.9em; }
  .live { color:var(--ok); }
  .buttons { flex-wrap:wrap; }
  .displays { display:flex; flex-direction:column; gap:.65em; }
  .displays :global(.landscape) { min-height:11em; padding:1em; border-radius:.75em; border:1px solid var(--line); background-color:var(--bg); }
  .session-actions { display:grid; gap:.65em; grid-template-columns:repeat(2,minmax(0,1fr)); }
  .session-actions .btn { justify-content:center; min-height:2.55rem; }
  .control { --accent-ink:#7751dd; --accent:#5632bb; }
  .view { --accent-ink:#087b7a; --accent:#056060; }
  .session-actions .btn:enabled {
    border-color:var(--accent);
    box-shadow:var(--shadow-sm), 0 4px 12px -5px var(--accent), inset 0 1px 0 #fff4;
  }
  .session-actions .btn:enabled:active { box-shadow:inset 0 1px 3px #0005; }
  .mini {
    grid-template-columns:minmax(0,1fr) 5.6rem; gap:.5em .65em; padding:.72em;
    border-radius:12px; align-items:center; border-color:#343248; background:#191828;
  }
  .mini.offline { background:#141321; }
  .mini.tinted { background:linear-gradient(110deg,color-mix(in srgb,var(--tint) 18%,var(--surface)),var(--surface-2)); }
  .mini:hover { border-color:#686681; }
  .mini > :global(*) { grid-column:1 / -1; }
  /* Place the map beside the session buttons, with its selector and
     device shortcuts sharing the row below. Keep the same monitor controls. */
  .mini .displays { display:contents; }
  .mini .displays :global(.landscape), .mini .offline-monitor {
    grid-column:1; min-height:4rem; align-self:stretch; padding:.18rem; font-size:.83em;
  }
  .offline-monitor { display:grid; place-items:center; align-content:center; gap:.3em;
    background:var(--bg); color:var(--ink-soft); border:1px dashed var(--line-strong); border-radius:.75em; }
  .mini .displays :global(.readout) { order:1; grid-column:1; gap:.1em .5em; font-size:.86em; }
  .mini .displays :global(.readout select) { flex:1; padding:.2rem .3rem; }
  .mini .displays :global(small) { grid-column:1 / -1; order:2; }
  .mini .displays .unavailable { grid-column:1; order:1; font-size:.82em; }
  .mini .session-actions { gap:.35rem; }
  .mini:has(.displays) .session-actions { grid-column:2; grid-template-columns:minmax(0,1fr); }
  .mini:has(.displays) > small:not(.live) { order:2; }
  .mini .session-actions .btn { padding:.3em .5em; gap:.32rem; font-size:.87em; min-height:1.8rem; }
  .mini .buttons { gap:.25em; }
  .mini:has(.displays) .buttons { order:1; grid-column:2; justify-content:flex-end; }
  .mini:has(.displays) :global(.actions.compact) { order:1; grid-column:1 / -1; }
  .mini:has(.displays) :global(.actions.compact + .details) { order:2; }
  .mini.hardware .displays :global(.readout) { grid-column:1 / -1; }
  .web-console { justify-content:center; color:var(--c-fleet-ink); min-height:2.35rem; }
  .mini.hardware :global(.actions.compact) { gap:.2em; }
  .mini :global(button:is([data-tip], .power-icon)) { padding:0; justify-content:center; width:1.7rem; height:1.7rem; }
  @media (pointer:fine) {
    .mini.hardware :global(.actions.compact button) {
      width:clamp(25px, (100cqi - 2.5rem) / 7, 1.7rem);
    }
  }
  @container (max-width:310px) {
    .mini .displays :global(.readout span) { display:none; }
  }
  @media (pointer:coarse) {
    .mini { grid-template-columns:minmax(0,1fr) 6.25rem; }
    .mini :global(button:is([data-tip], .power-icon)) { width:2.4rem; height:2.4rem; }
    .mini .session-actions .btn { min-height:2.4rem; }
  }
  label { display:grid; gap:.5em; }
  .rename { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:end; gap:.65em; }
  .rename input { min-width:0; }
  input { background:var(--bg); border:1px solid var(--line-strong); border-radius:.55em; padding:.65em; font:inherit; color:var(--ink); min-width:0; }
  input:focus { outline:1px solid var(--accent-ink); }
</style>
