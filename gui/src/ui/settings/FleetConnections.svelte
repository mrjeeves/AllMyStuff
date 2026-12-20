<script lang="ts">
  import { untrack } from "svelte";
  import FleetDiagram from "../FleetDiagram.svelte";
  import { app } from "../../store.svelte";
  import type { OwnedMember, OwnedRoster } from "../../types";
  import { canonicalNodeId as canon } from "../../device-presence";
  import { deviceBands } from "../../fleet-grid";
  import { deviceCategory } from "../../device-map";
  import { fleetServiceProfiles } from "../../tauri";
  import { connectionType, connectionTypes as choices, ringCapacity, hubHistoryLabel, type ConnectionMode as Mode, initialModes, hubPlan, peerPlan, recommendHubs, type HubPreferences } from "../../fleet-hubs";
  import HubCard from "./HubCard.svelte";

  let { open, topology, members, memberName, onlineIds, governedHubs, dirty = $bindable(false) }: {
    open: boolean;
    topology: OwnedRoster["topology"];
    members: OwnedMember[];
    onlineIds: string[];
    memberName: (member: OwnedMember) => string;
    governedHubs: string[];
    dirty?: boolean;
  } = $props();

  const active = $derived(connectionType(topology).id);
  const links = $derived(topology?.kind === "hubs" ? topology.spoke_redundancy ?? 2 : 2);
  const owner = $derived(app.isFleetOwner && !app.browserWorkspace);
  let exploring = $state<Mode>();
  const selected = $derived(exploring ?? active);
  const choice = $derived(choices.find(c => c.id === selected)!);
  const ids = $derived(members.map(m => canon(m.device)));
  const live = $derived(governedHubs.map(canon));
  // Preferences are advice for this owner. Only the approved hub list and
  // redundancy go into the signed fleet topology. Never store the fleet key.
  const scope = $derived(app.ownedFleet?.network_id
    ? "allmystuff.hubs.v1." + canon(app.localId) + "." + app.ownedFleet.network_id : "");
  function readPreferences(key: string) {
    try { return key ? localStorage.getItem(key) : null; } catch { return null; }
  }
  let saved = $state<string>();
  const initial = $derived(initialModes(ids, live, saved ?? readPreferences(scope)));
  let edits = $state<HubPreferences>({});
  const mode = (id: string) => edits[id] ?? initial[id];
  let requested = $state<number>();
  let history = $state.raw<Awaited<ReturnType<typeof fleetServiceProfiles>>>();
  let failed = $state(false);
  const profiles = $derived(new Map(history?.profiles.map(p => [canon(p.peer), p])));
  const reading = $derived(owner && !history && !failed);
  const missing = $derived(reading ? "Checking…" : failed ? "Unavailable" : "Not yet measured");

  const observers = $derived(history?.selfObservers);
  // The node caches on-demand observer replies across local refreshes.
  $effect(() => {
    if (!open || !owner) return;
    let stopped = false;
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      void app.loadServiceStatus();
      try {
        const snapshot = await fleetServiceProfiles();
        if (!stopped) { history = snapshot; failed = false; }
      } catch {
        if (!stopped) failed = true;
      } finally { pending = false; }
    }
    untrack(() => void refresh());
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  });

  // Coalesce presence refreshes that leave the set of online devices unchanged.
  const onlineKey = $derived([...new Set(onlineIds)].sort().join(","));
  const online = $derived(onlineKey ? onlineKey.split(",") : []);
  const full = $derived(peerPlan(online));
  const preferred = $derived(topology?.kind === "ring" ? topology.n_preferred ?? 3 : 3);
  const ring = $derived(peerPlan(online, preferred));
  const preferencesChanged = $derived(ids.some(id => mode(id) !== initial[id]));
  // A new observation must never turn a saved Hub setup into an unsaved edit.
  const hubs = $derived.by(() => {
    if (!owner) return live;
    if (active === "hubs" && !preferencesChanged && (requested ?? links) === links) return live;
    const candidates = members.map(m => {
      const id = canon(m.device);
      const self = app.isMe(m.device);
      const node = self ? app.localNode : app.machineByAnyId(m.device);
      const computer = !!node && !app.isKvm(node) &&
        deviceCategory(node.summary?.os, node.summary?.product, node.label) === "Computers";
      return { id, mode: mode(id), online: full.links.has(id), computer,
        localService: self && !!app.serviceInfo?.running,
        // Running AMS locally does not prove that a peer could reach it.
        profile: self && observers === 0 ? undefined : profiles.get(id),
        disconnectHours: history?.disconnectHours?.[id] };
    });
    const plan = new Set(recommendHubs(candidates, requested ?? links));
    return ids.filter(id => plan.has(id));
  });
  const picked = $derived(new Set(hubs));
  const count = $derived(Math.min(hubs.length, requested ?? links));
  const topologyChanged = $derived(selected !== active || (selected === "hubs" && (
    live.length !== hubs.length || live.some(id => !picked.has(id)) || count !== Math.min(links, live.length)
  )));
  const changed = $derived(topologyChanged || (selected === "hubs" && preferencesChanged));
  const approved = $derived(hubPlan(online, live, links));
  const current = $derived(active === "full_mesh" ? full : active === "ring" ? ring : approved);
  const currentName = $derived(choices.find(c => c.id === active)!.label);
  const hubPreview = $derived(!count ? null : !topologyChanged && active === "hubs" ? approved : hubPlan(online, hubs, count));
  const proposal = $derived(selected === "full_mesh" ? full : selected === "ring" ? ring : hubPreview);
  const total = $derived(proposal?.total ?? 0);
  const delta = $derived(total - current.total);
  const hubWarning = $derived.by(() => {
    if (selected !== "hubs" || !hubPreview) return "";
    if (!hubPreview.available) return "None of the selected hubs are online. Devices may need fallback connections.";
    if (hubPreview.isolated) return hubPreview.isolated === 1
      ? "One device has no assigned hub online and may need a fallback connection."
      : hubPreview.isolated + " devices have no assigned hub online and may need fallback connections.";
    if (hubPreview.available === 1 && online.length > 1) return "Only one hub is online. If it disconnects, devices may need fallback connections.";
    if (hubPreview.available < hubs.length) return "Some selected hubs are offline. Devices may open extra connections while they recover.";
    return "";
  });
  const selfId = $derived(canon(app.localId));
  const localLinks = $derived(current.links.get(selfId));
  const nextLinks = $derived(proposal?.links.get(selfId));
  const linkText = (n: number) => n.toLocaleString() + (n === 1 ? " link" : " links");
  const labels = $derived({
    full_mesh: linkText(full.total) + " total",
    ring: linkText(ring.total) + " total",
    hubs: hubPreview ? linkText(hubPreview.total) + " total" : !owner ? "No hubs configured" : reading ? "Checking…" : "Choose hubs",
  });
  const outcome = $derived(selected === "hubs" ? "The selected hubs will forward traffic for other devices."
    : selected === "ring" ? "Devices will forward traffic for their neighbors."
    : "Every pair of online devices will try to connect directly.");
  let confirmation: HTMLDialogElement;
  let busy = $state(false);
  let showDevices = $state(false);
  let expandedOffline = $state(false);
  const bands = $derived.by(() => {
    const rows = members.map(member => ({id: canon(member.device), member}))
      .filter(({id}) => selected !== "hubs" || owner || live.includes(id));
    const attached = new Map<string, string>();
    for (const node of app.catalog.nodes) {
      if (app.isKvm(node) && node.kvm?.attachedTo) attached.set(canon(node.id), canon(node.kvm.attachedTo));
    }
    const hosts = new Set(attached.values());
    return deviceBands(rows, {
      online: row => full.links.has(row.id),
      attachedTo: row => attached.get(row.id),
      hasKvm: row => hosts.has(row.id),
      expanded: expandedOffline,
    });
  });
  $effect(() => { dirty = owner && changed; });

  function cancel() {
    exploring = undefined;
    edits = {};
    requested = undefined;
  }

  // Don't silently sign a different set of Auto picks while the owner reviews.
  const planKey = $derived(JSON.stringify([selected, hubs, count]));
  let reviewed = $state("");
  $effect(() => {
    if (reviewed !== planKey && confirmation?.open && selected === "hubs") {
      confirmation.close();
      app.toast("info", "Hub choices changed. Review the updated plan before applying.");
    }
  });
  function review() {
    if (topologyChanged) { reviewed = planKey; confirmation.showModal(); }
    else void apply();
  }

  async function apply() {
    if (busy || !owner || !changed || (selected === "hubs" && (!count || reading || (topologyChanged && reviewed !== planKey)))) return;
    const key = scope;
    const prefs = selected === "hubs" ? JSON.stringify(Object.fromEntries(ids.map(id => [id, mode(id)]))) : undefined;
    const accepted = () => {
      if (prefs) {
        saved = prefs;
        try { if (key) localStorage.setItem(key, prefs); }
        catch { app.toast("warn", "Couldn’t remember hub preferences on this device."); }
      }
      cancel();
    };
    if (!topologyChanged) { accepted(); return; }
    busy = true;
    try { await app.setFleetTopology(selected, [...hubs], count, accepted); }
    finally { busy = false; }
  }
</script>

{#snippet deviceCards(configure: boolean)}
  {#each bands as band (band.label)}
    <section class="band" aria-label={band.label}>
      <div class="band-heading">
        {#if band.collapsible}
          <button aria-expanded={!band.collapsed} onclick={() => expandedOffline = !expandedOffline}>
            <span aria-hidden="true">{band.collapsed ? "▸" : "▾"}</span> {band.label} · {band.count}
          </button>
        {:else}
          {band.label} · {band.count}
        {/if}
      </div>
      {#if !band.collapsed}
        <div class="hub-list" class:paired={band.pairAcross}>
          {#each band.hosts as host (host[0].id)}
            <div class="host">
              {#each host as {id, member} (id)}
                <HubCard device={member.device} name={memberName(member)} selected={configure && picked.has(id)}
                  before={current.links.get(id)} after={proposal?.links.get(id)}
                  mode={mode(id)} disabled={busy} evidence={configure ? hubHistoryLabel(profiles.get(id), missing, app.isMe(id) && observers === 0) : undefined}
                  choose={configure && owner ? value => edits[id] = value : undefined} />
              {/each}
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/each}
{/snippet}

<div class="connections">
  <div class="choices">
    {#each choices as item}
      <button class="mode" style:--tone={item.color} aria-pressed={selected === item.id}
        onclick={() => { exploring = item.id; }} disabled={busy}>
        <div class="diagram"><FleetDiagram mode={item.id} /></div>
        <strong>{item.label}</strong>
        <span>{item.summary}</span>
        <b class="estimate">{labels[item.id]}</b>
        <small>{item.id === active ? "✓ In use" : exploring === item.id ? "Preview" : "Click to learn more"}</small>
      </button>
    {/each}
  </div>
  <div class="explanation" style:--tone={choice.color}>
    <h4>{choice.label}</h4>
    <p>{choice.detail}</p>
    <section class="impact" aria-label="Connection impact">
      <header>
        <h4>Impact on {online.length} online {online.length === 1 ? "device" : "devices"}</h4>
        {#if topologyChanged && online.length > 1 && proposal && !hubWarning}
          <b class="difference">{delta === 0 ? "Same link count" : Math.abs(delta).toLocaleString() + (delta < 0 ? " fewer" : " more")}</b>
        {/if}
      </header>
      {#if topologyChanged}
        <div class="comparison">
          <div><span>Now · {currentName}</span><strong>{linkText(current.total)} total</strong></div>
          <span aria-hidden="true">→</span>
          <div><span>Preview · {choice.label}</span><strong>{proposal ? linkText(total) + " total" : "Choose hubs"}</strong></div>
        </div>
      {:else}
        <p class="fleet-total">{linkText(current.total)} across the fleet</p>
      {/if}
      {#if online.length < 2}
        <p>At least two devices need to be online to connect.</p>
      {:else if !proposal}
        <p>Choose hubs below to see the fleet total.</p>
      {:else}
        {#if selected === "hubs"}
          <p>Each hub pair and each user-to-hub connection counts once.</p>
        {:else}
          <p>Each device connects to {proposal.links.get(online[0])}
            {online.length === 2 ? "other device" : "others"}. Each pair counts once across the fleet.</p>
          {#if selected === "ring" && ring.total === full.total}
            <p>Ring’s shortcuts reach everyone at this size. It saves links starting at {ringCapacity(preferred) + 2} online devices.</p>
          {/if}
        {/if}
        {#if localLinks !== undefined && nextLinks !== undefined}
          <p class="local-impact">This device · {topologyChanged ? localLinks + " → " : ""}{linkText(nextLinks)}
            <span>Will be: <b>{selected === "hubs" && picked.has(selfId) ? "Hub" : "User"}</b></span></p>
        {/if}
      {/if}
      {#if hubWarning}<p class="warn">{hubWarning}</p>{/if}
      <p class="note">Estimates for online devices. Active sessions and fallback routes can add links.</p>
    </section>
    {#if selected === "hubs"}
      <div class="plan">
        <div>
          <h4>{owner ? "Choose hubs" : "Current hubs"}</h4>
          <p>{hubs.length} selected · {hubPreview?.available ?? 0} online</p>
        </div>
      </div>
      {#if owner}
        <p>Auto picks reliable computers as you edit. Always pins a hub. Never excludes it.</p>
        <p class="note">
          Availability covers the last seven days.
          {#if observers}
            {observers === 1 ? "One fleet device measured this computer." : observers + " fleet devices measured this computer."}
            Overlapping hours count once.
          {:else if observers === 0}
            This computer shows local AMS runtime until another fleet device reports how often it could connect.
          {:else}
            This computer can qualify through Always On while measurements are pending.
          {/if}
        </p>
        {#if failed}<p role="status">{history ? "Showing the last available connection history." : "History unavailable. You can still pin hubs with Always."}</p>{/if}
      {/if}
      {@render deviceCards(true)}
      {#if !count}
        <p>{owner ? "No automatic picks yet. Choose Always to pin a hub." : "No hubs configured."}</p>
      {:else}
        {#if hubs.length === ids.length}
          <p class="warn">Every device is a hub. Full Mesh gives you the same connections.</p>
        {/if}
        <details class="advanced">
          <summary>Advanced · {count} {count === 1 ? "hub" : "hubs"} per device</summary>
          <label>Hubs per device
            <select disabled={!owner || busy || hubs.length === 1} value={count}
              onchange={event => requested = Number(event.currentTarget.value)}>
              {#each hubs as _, i}<option value={i+1}>{i+1}</option>{/each}
            </select>
          </label>
          <p>More links give devices additional paths if a hub goes offline.</p>
        </details>
      {/if}
    {:else}
      <details class="breakdown" bind:open={showDevices}>
        <summary>Connections by device</summary>
        {#if showDevices}{@render deviceCards(false)}{/if}
      </details>
    {/if}
    {#if app.browserWorkspace}
      <p>Use the desktop app on an owner device to change the connection type.</p>
    {:else if !owner}
      <p>Only a fleet owner can change the connection type.</p>
    {:else if changed}
      <div class="actions">
        <button class="btn small primary" disabled={busy || (selected === "hubs" && (!count || reading))} onclick={review}>{topologyChanged ? "Apply " + choice.label : "Save preferences"}</button>
        <button class="btn small" disabled={busy} onclick={cancel}>Cancel</button>
      </div>
    {/if}
  </div>
</div>

<dialog bind:this={confirmation} aria-labelledby="implications-title" aria-describedby="implications"
  onkeydown={event => event.stopPropagation()}>
  <h2 id="implications-title">Implications of this change</h2>
  <div id="implications">
    <strong>{selected === active ? "Update hub connections" : currentName + " → " + choice.label}</strong>
    <p>{online.length} online {online.length === 1 ? "device" : "devices"} · {current.total} → {linkText(total)} estimated</p>
    {#if selected === "hubs"}
      <p>{hubs.length} {hubs.length === 1 ? "hub" : "hubs"} selected · {count} per user device</p>
    {/if}
    <p>{outcome} Connections may briefly drop while devices reconnect. Roles and access stay the same.</p>
    {#if hubWarning}<p class="warn">{hubWarning}</p>{/if}
  </div>
  <footer>
    <button class="btn" onclick={() => confirmation.close()}>Cancel</button>
    <button class="btn primary" disabled={!topologyChanged || !owner || busy || (selected === "hubs" && reading) || !proposal}
      onclick={() => { confirmation.close(); void apply(); }}>Continue</button>
  </footer>
</dialog>

<style>
  .connections { container-type:inline-size; }
  .choices { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.65rem; }
  .mode { display:flex; min-width:0; flex-direction:column; align-items:center; gap:.45rem; cursor:pointer;
    color:var(--ink); border:1px solid var(--line-strong); border-radius:.95rem; padding:.95rem .6rem;
    background:radial-gradient(ellipse at top,color-mix(in srgb,var(--tone) 9%,transparent),transparent 75%),var(--surface);
    font:inherit; line-height:1.35; }
  .mode:hover, .mode[aria-pressed=true] { border-color:var(--tone); }
  .mode[aria-pressed=true] { box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--tone) 35%,transparent); }
  .diagram { width:100%; height:4.65rem; margin-bottom:.2rem; }
  span, p, label { color:var(--ink-soft); font-size:.88rem; line-height:1.45; }
  small { color:var(--tone); font-size:.8rem; margin-top:auto; font-weight:600; padding-top:.25rem; }
  .estimate { font-size:.9rem; line-height:1.25; font-variant-numeric:tabular-nums; }
  .impact { margin-top:.85rem; padding:.8rem .95rem; background:var(--surface); border:1px solid var(--line);
    border-radius:.85rem; font-variant-numeric:tabular-nums; }
  .impact header, .local-impact, footer { display:flex; align-items:center; justify-content:space-between; gap:.4rem; flex-wrap:wrap; }
  .impact h4 { font-size:.9rem; }
  .difference { font-size:.8rem; color:var(--tone); }
  .comparison { display:grid; grid-template-columns:1fr auto 1fr; gap:.8rem; align-items:center; margin:.65rem 0; }
  .comparison div { display:grid; gap:.15rem; }
  .comparison div:last-child { text-align:right; color:var(--tone); }
  .fleet-total { font-weight:700; color:var(--tone); font-size:1.35rem; }
  .comparison strong { font-size:1.35rem; line-height:1.2; }
  .comparison span, .local-impact span { font-size:.8rem; }
  .comparison > span { font-size:1.25rem; }
  .local-impact { border-top:1px solid var(--line); padding-top:.5rem; color:var(--ink); }
  .local-impact b { color:var(--tone); }
  .note { font-size:.76rem; }
  .breakdown { margin-top:.8rem; }
  dialog { color:var(--ink); background:var(--surface); width:min(26rem,calc(100vw - 2rem)); max-height:90dvh;
    padding:1.25rem; border:1px solid var(--line-strong); border-radius:1rem; box-sizing:border-box;
    box-shadow:0 24px 70px #0007; }
  dialog::backdrop { background:#050411ac; }
  dialog h2 { font-size:1.1rem; line-height:1.25; margin:0 0 1rem; }
  dialog strong { color:var(--accent-ink); }
  dialog p { margin:.55rem 0 0; }
  footer { justify-content:flex-end; gap:.55rem; margin-top:1.2rem; }
  .explanation { margin-top:1rem; padding-left:1rem; border-left:2px solid var(--tone); }
  h4, p { margin:0; }
  p { margin-top:.32rem; }
  .actions, label { margin-top:.9rem; }
  .plan, .actions, label { display:flex; align-items:center; flex-wrap:wrap; gap:.55rem; }
  .plan { margin-top:1rem; justify-content:space-between; }
  .plan p { margin-top:.15rem; }
  p[role=status] { color:var(--ink); }
  .warn { color:var(--warn); }
  .band { margin-top:.85rem; }
  .band-heading { display:flex; gap:.6rem; align-items:center; color:var(--ink-soft); font-size:.82rem; font-weight:650; }
  .band-heading::after { content:""; flex:1; height:1px; background:var(--line); }
  .band-heading button { background:none; border:0; color:inherit; font:inherit; cursor:pointer; padding:.3rem 0; }
  .band-heading button:hover { color:var(--accent-ink); }
  .host { display:contents; }
  .paired .host { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.55rem; grid-column:1/-1; }
  @container (max-width: 28rem) { .paired .host { grid-template-columns:1fr; } }
  .hub-list { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,12.3rem),1fr)); gap:.55rem; margin:.75rem 0; }
  .advanced { margin-top:.8rem; }
  summary { cursor:pointer; color:var(--ink-soft); font-size:.84rem; }
  select { font:inherit; font-size:.85rem; color:var(--ink); background:var(--surface-2); border:1px solid var(--line-strong);
    padding:.45rem .65rem; border-radius:.65rem; cursor:pointer; max-width:100%; overflow-wrap:anywhere; text-align:left; }
  @container (max-width: 28rem) {
    .choices { grid-template-columns:1fr; }
    .mode { display:grid; grid-template-columns:3.65rem 1fr; gap:.18rem .85rem; text-align:left; padding:.7rem; }
    .diagram { grid-row:1/5; height:3.4rem; }
    .impact { padding:.7rem; }
    .comparison { gap:.32rem; }
    .fleet-total, .comparison strong { font-size:1.12rem; }
    small { padding-top:0; }
  }
</style>
