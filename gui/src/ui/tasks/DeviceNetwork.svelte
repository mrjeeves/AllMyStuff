<script lang="ts">
  import { app } from "../../store.svelte";
  import { canonicalNodeId, shortId } from "../../device-presence";
  import { displayName, MEDIA, type Route } from "../../types";
  import { fleetLabel } from "../../claim-destinations";
  import { connectionType } from "../../fleet-hubs";
  import type { PerformanceReading } from "../../performance";
  import type { FleetServiceProfile } from "../../tauri";
  import FleetDiagram from "../FleetDiagram.svelte";
  import Icon from "./Icon.svelte";
  import NetworkTraffic from "./NetworkTraffic.svelte";

  let { history, peerProfiles }: {
    history: readonly PerformanceReading[];
    peerProfiles: readonly FleetServiceProfile[];
  } = $props();

  const fleet = $derived(app.ownedFleet);
  const topology = $derived(connectionType(fleet?.topology));
  const online = $derived(app.onlineFleetIds.length);
  const total = $derived(fleet?.members.length ?? 0);
  const peers = $derived(app.catalog.nodes.filter(n => n.online && !app.isMe(n.id) && !app.isCecOnlyNode(n)).length);
  const profiles = $derived(new Map(peerProfiles.map(p => [canonicalNodeId(p.peer), p])));

  // Drive and Site endpoints exist only for the session. They must not be
  // added to the advertised capability catalog or offered in a wiring picker.
  function connection(route: Route) {
    const state = app.routeStates[route.id];
    if (state && state.state !== "active") return;
    const from = app.capabilityForDisplay(route.from);
    const to = app.capabilityForDisplay(route.to);
    const drive = route.media === "storage" && route.to.endsWith(":storage-in");
    const site = route.media === "generic" && route.to.includes(":site-view:")
      ? route.from.match(/:site:tcp:(\d+)$/) : null;
    if ((!from || !to) && !drive && !site) return;
    const source = from?.node ?? route.from.split(":", 1)[0];
    const sink = to?.node ?? route.to.split(":", 1)[0];
    const outgoing = app.isMe(source);
    if (!source || !sink || outgoing === app.isMe(sink)) return;
    const id = canonicalNodeId(outgoing ? sink : source);
    const peer = app.machineByAnyId(id);
    if (peer && app.isCecOnlyNode(peer)) return;
    const name = peer ? displayName(peer) : shortId(id);
    const direction = outgoing ? "To" : "From";
    let label = MEDIA[route.media]?.label ?? route.media;
    let icon = "remote";
    if (drive) {
      icon = "Drives";
      const mount = app.driveMounts[route.id]?.mount || route.drive?.mount;
      label = outgoing ? "Shared drive" : "Mapped drive";
      if (mount) label += " · " + mount;
    } else if (site) {
      icon = "sites";
      const port = Number(site[1]);
      const mapping = !outgoing && app.siteMappings.find(m =>
        m.active !== false && canonicalNodeId(m.node) === id && m.port === port);
      label = mapping ? "Site · localhost:" + mapping.localPort
        : (outgoing ? "Exposed site" : "Site") + " · Port " + port;
    } else {
      if (from?.origin === "terminal") { label = "Terminal"; icon = "terminal"; }
      if (from?.origin === "files") { label = "Files"; icon = "files"; }
      label += outgoing ? " · Sending" : " · Receiving";
    }
    return { key:route.id, id, name, label, icon, direction };
  }

  const connections = $derived(app.catalog.routes.map(connection).filter(row => row !== undefined));
  const showHistory = $derived(!app.browserWorkspace || profiles.size > 0);
</script>

<section aria-label="Network" class="network">
  <header>
    <h2><Icon name="mesh" size={20}/> Network</h2>
    <button class="counts" title="Manage networking" onclick={() => app.openTask("networking")}>
      <span><i class:live={app.activeMeshRows.length > 0}></i><b>{app.activeMeshRows.length}</b> {app.activeMeshRows.length === 1 ? "mesh" : "meshes"} on</span>
      <span><b>{peers}</b> other {peers === 1 ? "device" : "devices"} online</span>
    </button>
  </header>

  {#if fleet?.in_fleet}
    <button class="fleet" style:--tone={topology.color} onclick={() => app.openSettings("fleet","connections")}>
      <span class="diagram"><FleetDiagram mode={topology.id} /></span>
      <span class="name"><strong>{fleetLabel(app.fleetName)}</strong><b>{topology.label}</b></span>
      <span class="reach">
        <strong>{online}</strong> of <strong>{total}</strong> online
        {#if total}
          <span class="meter" class:divided={total <= 24} style:--count={total} aria-hidden="true"><i style:width={online / total * 100 + "%"}></i></span>
        {/if}
      </span>
      <Icon name="next" size={15}/>
    </button>
  {:else}
    <button class="fleet" onclick={() => app.openSettings("fleet")}>
      <Icon name="users" size={20}/><strong>Fleet settings</strong><span class="reach">Not joined</span><Icon name="next" size={15}/>
    </button>
  {/if}

  <NetworkTraffic {history} />

  <div class="heading">
    <h3>Active connections <span>{connections.length}</span></h3>
    {#if connections.length && showHistory}<small>Peer availability · 7 days</small>{/if}
  </div>
  {#each connections as row (row.key)}
    {@const p = profiles.get(row.id)}
    {@const measured = p && p.observedHours > 0 && Number.isFinite(p.availability)}
    <details>
      <summary>
        <span class="tile" class:site={row.icon === "sites"}><Icon name={row.icon} size={20}/></span>
        <span class="name"><strong>{row.name}</strong><small>{row.label}</small></span>
        {#if measured}
          <span class="meter signal" aria-hidden="true"><i style:width={p.availability * 100 + "%"}></i></span>
          <span class="score"><b>{(100 * p.availability).toFixed(1)}%</b>
            <small>{p.observedHours < .1 ? "<0.1" : +p.observedHours.toFixed(1)} h observed</small>
          </span>
        {:else if showHistory}
          <small class="score">Not yet measured</small>
        {/if}
        <span class="arrow"><Icon name="next" size={15}/></span>
      </summary>
      <div class="report">
        <strong>{row.direction} {row.name}</strong>
        {#if measured}
          <p>Availability measures how often this device could reach {row.name} during observed time in the last seven days.</p>
        {:else}
          <p>{app.browserWorkspace ? "Peer history is available in the desktop app." : "No observation time recorded for this peer yet."}</p>
        {/if}
        {#if p}
          <dl>
            <dt>Recorded disconnects</dt><dd>{p.disconnects}</dd>
            {#if p.averageLatencyMs != null}<dt>Average file request</dt><dd>{Math.round(p.averageLatencyMs)} ms</dd>{/if}
            {#if p.throughputMbps != null}<dt>Average transfer</dt><dd>{p.throughputMbps.toFixed(1)} Mbps</dd>{/if}
            {#if p.successes + p.failures > 0}<dt>Successful operations</dt><dd>{p.successes} of {p.successes + p.failures}</dd>{/if}
          </dl>
        {/if}
      </div>
    </details>
  {:else}
    <p>No active connections.</p>
  {/each}
</section>

<style>
  .network { --tone:#5fddc7; min-width:0; background:var(--surface); border:1px solid var(--line-strong);
    border-radius:1.1em; padding:.9em 1.25em .5em; font-variant-numeric:tabular-nums; }
  header,.counts,h2,.fleet,.heading,summary { display:flex; align-items:center; gap:.65em; }
  header,.heading { justify-content:space-between; flex-wrap:wrap; row-gap:.2em; }
  header { margin-bottom:.55em; }
  h2,h3,p,dl,dd { margin:0; }
  h2 { font-size:1.18em; letter-spacing:-.035em; }
  h2 :global(svg) { color:var(--m-storage); }
  button { background:none; border:0; padding:0; font:inherit; color:var(--ink); text-align:left; }
  .counts,small,.reach,p,.report { font-size:.84em; color:var(--ink-soft); }
  .counts { display:flex; flex-wrap:wrap; row-gap:.15em; min-height:2.35em; }
  .counts b,.reach strong,.report strong,dd { color:var(--ink); }
  .counts span + span { border-left:1px solid var(--line-strong); padding-left:.7em; }
  .counts i { display:inline-block; width:.5em; height:.5em; margin-right:.6em; border-radius:50%; background:var(--ink-faint); }
  .counts i.live { background:var(--ok); box-shadow:0 0 0 3px var(--ok-soft); }
  .counts:hover,summary:hover strong,.fleet:hover :global(svg) { color:var(--accent-ink); }
  .fleet { width:100%; min-height:3em; border-radius:.8em; border:1px solid color-mix(in srgb,var(--tone) 26%,var(--line));
    background:linear-gradient(115deg,color-mix(in srgb,var(--tone) 12%,var(--surface)),var(--surface) 88%); padding:.48em .78em; }
  .fleet:hover { border-color:var(--tone); }
  .diagram { width:3.35em; flex:none; }
  .fleet b { display:block; font-size:.94em; color:var(--tone); }
  .name { flex:1; min-width:0; overflow-wrap:anywhere; }
  .reach,.score { text-align:right; }
  .reach { margin-left:auto; }
  .reach strong { font-size:1.2em; }
  .meter { display:block; border-radius:4px; background:var(--line-strong); overflow:hidden; height:.36em; }
  .reach .meter { margin-top:.45em; height:.48em; width:10.4em; }
  .divided { mask:repeating-linear-gradient(90deg,#000 0 calc(100% / var(--count) - 2px),transparent 0 calc(100% / var(--count))); }
  .meter i { display:block; height:100%; background:var(--tone); }
  .heading { border-top:1px solid var(--line-strong); padding-top:.75em; margin-bottom:.25em; }
  h3 { font-size:1em; letter-spacing:-.02em; }
  h3 span { padding:.08em .5em; margin-left:.2em; border-radius:.45em; background:var(--surface-2); font-size:.85em; }
  .heading small { padding-right:1.8em; }
  summary { list-style:none; cursor:pointer; padding:.4em 0; min-height:3.35em; }
  summary::-webkit-details-marker { display:none; }
  details+details { border-top:1px solid var(--line); }
  .tile { flex:none; border-radius:.68em; width:2.2em; height:2.2em; background:#112b31; color:var(--tone); display:grid; place-items:center; }
  .site { background:var(--violet-soft); color:#cbb3ff; }
  .name small,.score small { display:block; }
  .signal { width:4.4em; margin-right:.2em; }
  .score { min-width:6.4em; max-width:38%; }
  .arrow { display:flex; color:var(--ink-soft); }
  details[open] .arrow { transform:rotate(90deg); color:var(--accent-ink); }
  .report { overflow-wrap:anywhere; padding:.85em 1em; margin-bottom:.65em; background:var(--surface-2); border-radius:.7em; }
  p { margin:.65em 0; }
  .report p { font-size:1em; }
  dl { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.25em; }
  dd { text-align:right; }
  @container device-side (max-width:32em) {
    .network { padding:.8em .9em .5em; }
    .diagram { width:2.5em; }
    .fleet,summary { gap:.45em; }
    .reach .meter { width:100%; }
    .heading small { padding-right:0; }
    .signal { display:none; }
    .tile { width:1.9em; height:1.9em; }
    .name,.score { font-size:.92em; }
  }
  @container device-side (max-width:22em) {
    .diagram,.tile { display:none; }
    .fleet { padding:.55em; }
    .score { min-width:0; }
    .counts span + span { border:0; padding:0; }
    .counts { column-gap:.8em; }
    .score small { font-size:.8em; }
    summary { gap:.35em; }
    .name { min-width:0; }
    .reach { max-width:45%; }
  }
</style>
