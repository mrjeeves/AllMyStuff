<script lang="ts">
  import { app } from "../../store.svelte";
  import type { OwnedMember, OwnedRoster } from "../../types";
  import { canonicalNodeId as canon } from "../../device-presence";
  import { deviceCategory } from "../../device-map";
  import { fleetServiceProfiles } from "../../tauri";
  import { initialModes, plannedLinks, recommendHubs, type HubMode, type HubPreferences } from "../../fleet-hubs";
  import HubCard from "./HubCard.svelte";

  let { topology, members, memberName, governedHubs, dirty = $bindable(false) }: {
    topology: OwnedRoster["topology"];
    members: OwnedMember[];
    memberName: (member: OwnedMember) => string;
    governedHubs: string[];
    dirty?: boolean;
  } = $props();

  const choices = [
    { id: "full_mesh", label: "Full Mesh", color: "#66dbc4", summary: "Every device connects directly.",
      detail: "Best for small fleets. Each pair keeps its own connection, so traffic takes the shortest path. More devices mean more open connections." },
    { id: "ring", label: "Ring", color: "#b9a2ff", summary: "Neighbors pass traffic along.",
      detail: "A middle ground for growing fleets. Each device connects to nearby members in the ring and can take shortcuts. Messages may travel through another device." },
    { id: "hubs", label: "Hub", color: "#ff80c3", summary: "Hubs form a full mesh.",
      detail: "For larger fleets with computers that stay online. The hubs all connect to each other. Every other device connects to two hubs by default, and AMS spreads those connections across the hubs." },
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
  let busy = $state(false);
  let reading = $state(false);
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
        <small>{item.id === active ? "✓ In use" : exploring === item.id ? "Preview" : "Click to learn more"}</small>
      </button>
    {/each}
  </div>
  <div class="explanation" style:--tone={choice.color}>
    <h4>{choice.label}</h4>
    <p>{choice.detail}</p>
    {#if selected !== "full_mesh"}
      <p>When a preferred connection fails, devices can try more peers until the usual path recovers. Access permissions stay the same.</p>
    {/if}
    {#if selected === "hubs"}
      <div class="plan">
        <div>
          <h4>{owner ? "Choose hubs" : "Current hubs"}</h4>
          <p>{hubs.length} of {ids.length} devices{#if count} · {plannedLinks(ids.length, hubs.length, count)} planned connections{/if}</p>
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
      <div class="hub-list">
        {#each members.filter(m => owner || live.includes(canon(m.device))) as m (m.device)}
          {@const id = canon(m.device)}
          <HubCard device={m.device} name={memberName(m)} selected={picked.has(id)}
            mode={mode(id)} disabled={busy || reading} evidence={owner ? evidence[id] : undefined}
            choose={owner ? value => choose(id, value) : undefined} />
        {/each}
      </div>
      {#if !count}
        <p>{owner ? "Select Always on a device or use recommended hubs to start." : "No hubs configured."}</p>
      {:else}
        {#if hubs.length === 1}
          <p class="warn">Only one hub selected. Choose another for a backup.</p>
        {:else if hubs.length === ids.length}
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
    {/if}
    {#if !owner}
      <p>Only a fleet owner can change the connection type.</p>
    {:else if changed}
      <div class="actions">
        <button class="btn small primary" disabled={busy || reading || (selected === "hubs" && !count)} onclick={apply}>{topologyChanged ? "Apply " + choice.label : "Save preferences"}</button>
        <button class="btn small" disabled={busy || reading} onclick={cancel}>Cancel</button>
      </div>
    {/if}
  </div>
</div>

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
  .hub-list { display:grid; grid-template-columns:repeat(auto-fill,minmax(min(100%,12.3rem),1fr)); gap:.55rem; margin:.75rem 0; }
  .advanced { margin-top:.8rem; }
  summary { cursor:pointer; color:var(--ink-soft); font-size:.84rem; }
  select { font:inherit; font-size:.85rem; color:var(--ink); background:var(--surface-2); border:1px solid var(--line-strong);
    padding:.45rem .65rem; border-radius:.65rem; cursor:pointer; max-width:100%; overflow-wrap:anywhere; text-align:left; }
  @container (max-width: 28rem) {
    .choices { grid-template-columns:1fr; }
    .mode { display:grid; grid-template-columns:3.65rem 1fr; gap:.18rem .85rem; text-align:left; padding:.7rem; }
    svg { grid-row:1/4; height:3.4rem; }
    small { padding-top:0; }
  }
</style>
