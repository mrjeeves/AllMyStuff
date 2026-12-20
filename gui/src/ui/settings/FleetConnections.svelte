<script lang="ts">
  import { app } from "../../store.svelte";
  import type { OwnedMember, OwnedRoster } from "../../types";
  import Icon from "../tasks/Icon.svelte";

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
    { id: "hubs", label: "Hub", color: "#ff80c3", summary: "Route through chosen hubs.",
      detail: "Pick computers that stay online. Hubs connect to each other. Other devices use up to the number of hubs you choose, keeping fewer connections open." },
  ] as const;
  type Mode = typeof choices[number]["id"];
  const points = [[50,8],[86,27],[86,65],[50,84],[14,65],[14,27]];
  const active = $derived<Mode>(topology?.kind === "ring" ? "ring" : governedHubs.length ? "hubs" : "full_mesh");
  const links = $derived(topology?.kind === "hubs" ? topology.spoke_redundancy ?? 2 : 2);
  const owner = $derived(app.isFleetOwner);
  const canon = (id: string) => id.split("-")[0];
  let exploring = $state<Mode>();
  const selected = $derived(exploring ?? active);
  const choice = $derived(choices.find(c => c.id === selected)!);
  let hubDraft = $state<string[]>();
  const hubs = $derived(hubDraft ?? governedHubs);
  const hasHub = (id: string) => hubs.some(h => canon(h) === canon(id));
  let requested = $state<number>();
  const count = $derived(Math.min(hubs.length, requested ?? links));
  const changed = $derived(selected !== active || (selected === "hubs" && (
    governedHubs.length !== hubs.length || !governedHubs.every(hasHub) || count !== Math.min(links, governedHubs.length)
  )));
  let busy = $state(false);
  $effect(() => { dirty = owner && changed; });

  function toggle(id: string) {
    hubDraft = hasHub(id) ? hubs.filter(h => canon(h) !== canon(id)) : [...hubs, id];
  }
  function cancel() {
    exploring = undefined;
    hubDraft = undefined;
    requested = undefined;
  }
  async function apply() {
    if (busy || !owner || !changed || (selected === "hubs" && !count)) return;
    busy = true;
    try { await app.setFleetTopology(selected, [...hubs], count); }
    finally { busy = false; }
  }
</script>

<div class="connections">
  <div class="choices">
    {#each choices as item}
      <button class="mode" style:--tone={item.color} aria-pressed={selected === item.id}
        onclick={() => { exploring = item.id; }} disabled={busy}>
        <svg viewBox="0 0 100 92" fill="none" stroke="currentColor" stroke-width="1.65" aria-hidden="true">
          {#each points as [x,y], i}
            {#if item.id === "hubs"}
              <line x1={x} y1={y} x2="50" y2="46" />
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
            <circle cx="50" cy="46" r="12" fill="var(--surface)" />
            <circle cx="50" cy="46" r="6" fill="currentColor" />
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
      <h4>{owner ? "Choose hubs" : "Current hubs"}</h4>
      <div class="hub-list">
        {#each members.filter(m => owner || hasHub(m.device)) as m (m.device)}
          <button class="hub-toggle" disabled={!owner || busy} aria-pressed={hasHub(m.device)}
            onclick={() => toggle(m.device)} title={m.device}>
            <Icon name={hasHub(m.device) ? "mesh" : "add"} size={15} /> {memberName(m)}
          </button>
        {/each}
      </div>
      {#if hubs.length}
        <label>Hubs per device
          <select disabled={!owner || busy || hubs.length === 1} value={count}
            onchange={event => requested = Number(event.currentTarget.value)}>
            {#each hubs as _, i}<option value={i+1}>{i+1}</option>{/each}
          </select>
        </label>
      {:else}
        <p>Select at least one hub to continue.</p>
      {/if}
    {/if}
    {#if !owner}
      <p>Only a fleet owner can change the connection type.</p>
    {:else if changed}
      <div class="actions">
        <button class="btn small primary" disabled={busy || (selected === "hubs" && !count)} onclick={apply}>Apply {choice.label}</button>
        <button class="btn small" disabled={busy} onclick={cancel}>Cancel</button>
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
  p + h4, .actions, label { margin-top:.9rem; }
  .hub-list, .hub-toggle, .actions, label { display:flex; align-items:center; flex-wrap:wrap; gap:.55rem; }
  .hub-list { margin-top:.6rem; }
  .hub-toggle, select { font:inherit; font-size:.85rem; color:var(--ink); background:var(--surface-2); border:1px solid var(--line-strong);
    padding:.45rem .65rem; border-radius:.65rem; cursor:pointer; max-width:100%; overflow-wrap:anywhere; text-align:left; }
  .hub-toggle:hover, .hub-toggle[aria-pressed=true] { color:var(--accent-ink); border-color:var(--accent); background:var(--accent-soft); }
  @container (max-width: 28rem) {
    .choices { grid-template-columns:1fr; }
    .mode { display:grid; grid-template-columns:3.65rem 1fr; gap:.18rem .85rem; text-align:left; padding:.7rem; }
    svg { grid-row:1/4; height:3.4rem; }
    small { padding-top:0; }
  }
</style>
