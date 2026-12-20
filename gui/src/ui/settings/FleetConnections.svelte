<script lang="ts">
  import { app } from "../../store.svelte";
  import type { OwnedMember, OwnedRoster } from "../../types";
  import { canonicalNodeId as canon } from "../../device-presence";
  import { deviceBands } from "../../fleet-grid";
  import { deviceCategory } from "../../device-map";
  import { fleetServiceProfiles } from "../../tauri";
  import { initialModes, hubPlan, peerPlan, recommendHubs, type HubMode, type HubPreferences } from "../../fleet-hubs";
  import HubCard from "./HubCard.svelte";

  let { topology, members, memberName, onlineIds, governedHubs, dirty = $bindable(false) }: {
    topology: OwnedRoster["topology"];
    members: OwnedMember[];
    onlineIds: string[];
    memberName: (member: OwnedMember) => string;
    governedHubs: string[];
    dirty?: boolean;
  } = $props();

  const choices = [
    { id: "full_mesh", label: "Full Mesh", color: "#66dbc4", summary: "Every device connects directly.",
      detail: "Each device keeps a direct link to every other device. This gives small fleets short paths, but adds more connections as the fleet grows." },
    { id: "ring", label: "Ring", color: "#b9a2ff", summary: "Neighbors pass traffic along.",
      detail: "Devices connect to their neighbors and take shortcuts across the ring. Each device helps pass messages along, so growing fleets can keep fewer links open." },
    { id: "hubs", label: "Hub", color: "#ff80c3", summary: "Hubs form a full mesh.",
      detail: "For larger fleets with dependable computers. Hubs connect to each other and forward traffic. Each user device connects to two hubs by default." },
  ] as const;
  type Mode = typeof choices[number]["id"];
  const points = [[50,8],[86,27],[86,65],[50,84],[14,65],[14,27]];
  const active = $derived<Mode>(topology?.kind === "ring" ? "ring" : governedHubs.length ? "hubs" : "full_mesh");
  const links = $derived(topology?.kind === "hubs" ? topology.spoke_redundancy ?? 2 : 2);
  const owner = $derived(app.isFleetOwner);
  const core = [[50,28],[68,57],[32,57]];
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
  let suggested = $state<string[]>();
  // Unpinning an active hub leaves it in service until explicitly excluded
  // or replaced by a recommendation. Editing a preference alone needs no rebuild.
  const auto = $derived(new Set(suggested ?? live));
  const hubs = $derived(ids.filter(id => mode(id) === "always" || (mode(id) === "auto" && auto.has(id))));
  const picked = $derived(new Set(hubs));
  let requested = $state<number>();
  const count = $derived(Math.min(hubs.length, requested ?? links));
  const topologyChanged = $derived(selected !== active || (selected === "hubs" && (
    live.length !== hubs.length || live.some(id => !picked.has(id)) || count !== Math.min(links, live.length)
  )));
  const changed = $derived(topologyChanged || (selected === "hubs" && ids.some(id => mode(id) !== initial[id])));
  // Coalesce presence refreshes that leave the set of online devices unchanged.
  const onlineKey = $derived([...new Set(onlineIds)].sort().join(","));
  const online = $derived(onlineKey ? onlineKey.split(",") : []);
  const full = $derived(peerPlan(online));
  const ring = $derived(peerPlan(online, topology?.kind === "ring" ? topology.n_preferred ?? 3 : 3));
  const approved = $derived(hubPlan(online, live, links));
  const current = $derived(active === "full_mesh" ? full : active === "ring" ? ring : approved);
  const currentName = $derived(choices.find(c => c.id === active)!.label);
  const hubPreview = $derived(!count ? null : !topologyChanged && active === "hubs" ? approved : hubPlan(online, hubs, count));
  const proposal = $derived(selected === "full_mesh" ? full : selected === "ring" ? ring : hubPreview);
  const exampleHubs = $derived(Math.min(2, online.length));
  const exampleTotal = $derived(exampleHubs === 2 ? 1 + 2 * (online.length - 2) : 0);
  const total = $derived(proposal?.total ?? exampleTotal);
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
    full_mesh: linkText(full.total),
    ring: linkText(ring.total),
    hubs: hubPreview ? linkText(hubPreview.total) : "Example · " + linkText(exampleTotal),
  });
  const outcome = $derived(selected === "hubs" ? "The selected hubs will forward traffic for other devices."
    : selected === "ring" ? "Devices will forward traffic for their neighbors."
    : "Every pair of online devices will try to connect directly.");
  let confirmation: HTMLDialogElement;
  let busy = $state(false);
  let reading = $state(false);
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
  let notice = $state("");
  let evidence = $state<Record<string, string>>({});
  $effect(() => { dirty = owner && changed; });

  function choose(id: string, value: HubMode) {
    edits[id] = value;
    notice = "";
  }
  async function recommend() {
    if (!owner || busy || reading) return;
    reading = true;
    notice = "";
    try {
      const [{profiles, disconnectHours}] = await Promise.all([fleetServiceProfiles(), app.loadAlwaysOn(false)]);
      if (!owner) return;
      const history = new Map(profiles.map(p => [canon(p.peer), p]));
      const details: Record<string, string> = {};
      const candidates = members.map(m => {
        const id = canon(m.device);
        const self = app.isMe(m.device);
        const node = self ? app.localNode : app.machineByAnyId(m.device);
        const online = self ? app.backendConnected : !!node?.online;
        const computer = !!node && !app.isKvm(node) &&
          deviceCategory(node.summary?.os, node.summary?.product, node.label) === "Computers";
        const profile = history.get(id);
        const localService = self && !!app.serviceInfo?.running;
        details[id] = !online ? "Offline" : !computer ? "Manual selection only" :
          localService ? "Always On running" : !profile || profile.observedHours < 6 ? "Limited history" :
          Math.round(profile.availability * 100) + "% available · " + Math.round(profile.observedHours) + " h observed";
        return { id, mode: mode(id), online, computer, localService, profile, disconnectHours: disconnectHours?.[id] };
      });
      evidence = details;
      const plan = recommendHubs(candidates, requested ?? links);
      if (!plan.some(id => mode(id) === "auto")) {
        notice = "No additional hubs to suggest yet. Your choices are unchanged.";
        return;
      }
      suggested = plan.filter(id => mode(id) === "auto");
      notice = "Preview based on local history and Always On status. Review the highlighted hubs before applying.";
    } catch {
      notice = "Couldn’t load connection history. You can still choose hubs with Always.";
    } finally { reading = false; }
  }
  function cancel() {
    exploring = undefined;
    edits = {};
    suggested = undefined;
    requested = undefined;
    notice = "";
    evidence = {};
  }
  function review() {
    if (topologyChanged) confirmation.showModal();
    else void apply();
  }

  async function apply() {
    if (busy || reading || !owner || !changed || (selected === "hubs" && !count)) return;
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
                  mode={mode(id)} disabled={busy || reading} evidence={configure && owner ? evidence[id] : undefined}
                  choose={configure && owner ? value => choose(id, value) : undefined} />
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
        onclick={() => { exploring = item.id; }} disabled={busy || reading}>
        <svg viewBox="0 0 100 92" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true">
          {#each points as [x,y], i}
            {#if item.id === "hubs"}
              {@const pair = Math.floor(i/2)}
              {#each [core[pair],core[(pair+1)%3]] as [a,b]}
                <line x1={x} y1={y} x2={a} y2={b} opacity=".52"/>
              {/each}
            {:else if item.id === "ring"}
              {@const other = points[(i+1)%points.length]}
              <line x1={x} y1={y} x2={other[0]} y2={other[1]} />
            {:else}
              {#each points.slice(i+1) as [a,b]}
                <line x1={x} y1={y} x2={a} y2={b} opacity=".65" />
              {/each}
            {/if}
          {/each}
          {#if item.id === "hubs"}
            <polygon points="50,28 68,57 32,57" fill="currentColor" fill-opacity=".14" stroke-width="3"/>
            {#each core as [x,y]}<circle cx={x} cy={y} r="6" fill="currentColor" />{/each}
          {:else if item.id === "ring"}
            <path d="M14 27L86 65" stroke-dasharray="4 4" opacity=".75"/>
          {/if}
          {#each points as [x,y]}
            <circle cx={x} cy={y} r="5.5" stroke-width="2.6" fill="var(--surface)" />
          {/each}
        </svg>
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
        {#if online.length > 1 && proposal && !hubWarning}
          <b class="difference">{delta === 0 ? "Same link count" : Math.abs(delta).toLocaleString() + (delta < 0 ? " fewer" : " more")}</b>
        {/if}
      </header>
      <div class="comparison">
        <div><span>Now · {currentName}</span><strong>{linkText(current.total)}</strong></div>
        <span aria-hidden="true">→</span>
        <div><span>{proposal ? "Preview · " + choice.label : "Example · " + exampleHubs + (exampleHubs === 1 ? " hub" : " hubs")}</span><strong>{linkText(total)}</strong></div>
      </div>
      {#if online.length < 2}
        <p>At least two devices need to be online to connect.</p>
      {:else if !proposal}
        <p>Choose hubs below to replace this two-hub example with your plan.</p>
      {:else if localLinks !== undefined && nextLinks !== undefined}
        <p class="local-impact">This device · {localLinks} → {linkText(nextLinks)}
          <span>Will be: <b>{selected === "hubs" && picked.has(selfId) ? "Hub" : "User"}</b></span></p>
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
        {#if owner}
          <button class="btn small" disabled={busy || reading} onclick={recommend}>
            {reading ? "Checking history…" : "Use recommended hubs"}
          </button>
        {/if}
      </div>
      {#if owner}
        <p>Choose Auto for recommendations, Always to pin a hub, or Never to exclude it.</p>
        {#if notice}<p role="status">{notice}</p>{/if}
      {/if}
      {@render deviceCards(true)}
      {#if !count}
        <p>{owner ? "Select Always on a device or use recommended hubs to start." : "No hubs configured."}</p>
      {:else}
        {#if hubs.length === ids.length}
          <p class="warn">Every device is a hub. Full Mesh gives you the same connections.</p>
        {/if}
        <details class="advanced">
          <summary>Advanced · {count} {count === 1 ? "hub" : "hubs"} per device</summary>
          <label>Hubs per device
            <select disabled={!owner || busy || reading || hubs.length === 1} value={count}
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
    {#if !owner}
      <p>Only a fleet owner can change the connection type.</p>
    {:else if changed}
      <div class="actions">
        <button class="btn small primary" disabled={busy || reading || (selected === "hubs" && !count)} onclick={review}>{topologyChanged ? "Apply " + choice.label : "Save preferences"}</button>
        <button class="btn small" disabled={busy || reading} onclick={cancel}>Cancel</button>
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
    <button class="btn primary" disabled={!topologyChanged || !owner || busy || reading || !proposal}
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
  svg { width:100%; height:4.65rem; color:var(--tone); margin-bottom:.2rem; }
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
  .plan .btn { min-height:2.2rem; padding-inline:.8rem; }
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
    svg { grid-row:1/5; height:3.4rem; }
    .impact { padding:.7rem; }
    .comparison { gap:.32rem; }
    .comparison strong { font-size:1.12rem; }
    small { padding-top:0; }
  }
</style>
