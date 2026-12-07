<script lang="ts">
  import { tick } from "svelte";
  import { app } from "../store.svelte";
  import { autoHideMouse, saveAutoHideMouse } from "../auto-hide-mouse";
  import { fleetGroupForDevice, groupFleetRows } from "../fleet-groups";
  import { featureGraph } from "../workspace-feature-graph";
  import type { FeaturePreviewData } from "../workspace-feature-previews";
  import type { PerformanceMonitor } from "../performance-monitor.svelte";
  import { performanceFeature, workspaceFeatures, type WorkspaceFeatureId } from "../workspace-features";
  import { isMobile, isTauri } from "../tauri";
  import { isOlderVersion } from "../types";
  import SupportWorkspace from "./SupportWorkspace.svelte";
  import AlwaysOnSection from "./settings/AlwaysOnSection.svelte";
  import NetworkingWorkspace from "./NetworkingWorkspace.svelte";
  import AgentsWorkspace from "./AgentsWorkspace.svelte";
  import SharingConnections from "./SharingConnections.svelte";
  import RoomsTab from "./RoomsTab.svelte";
  import SitesTab from "./SitesTab.svelte";
  import KvmWorkspace from "./KvmWorkspace.svelte";
  import PerformanceWorkspace from "./PerformanceWorkspace.svelte";
  import MappedDrivesWorkspace from "./MappedDrivesWorkspace.svelte";
  import FeatureGrid from "./FeatureGrid.svelte";
  import FeatureTile from "./FeatureTile.svelte";
  import FleetRows from "./FleetRows.svelte";

  let { onSelect, previewData, performanceMonitor }: {
    onSelect: (feature: WorkspaceFeatureId) => void;
    previewData: FeaturePreviewData;
    performanceMonitor: PerformanceMonitor;
  } = $props();
  let sharingConnections = $state.raw<ReturnType<typeof SharingConnections>>();
  const selected = $derived(workspaceFeatures.find((feature) => feature.id === app.workspaceFeature));
  const graph = $derived(selected?.id === "remote-control" || selected?.id === "terminal" ? featureGraph(selected.id) : null);
  const updateLabel = $derived.by(() => {
    const status = app.updateInfo;
    const latest = app.updateOutcome?.latest ?? app.latestRelease;
    const current = status?.current_version ?? app.localNode?.version;
    if (status?.staged_version || app.updateApplied) return "Update ready";
    if (current && latest) return isOlderVersion(current, latest) ? "Update available" : "Up to date";
    return app.updateOutcome?.outcome === "up_to_date" ? "Up to date" : "Update status unavailable";
  });
  let viewport: HTMLElement;
  let network = $state<HTMLElement>();
  let wires = $state<string[]>([]);

  $effect(() => {
    const stage = network;
    const count = graph?.branches.length ?? 0;
    if (!stage || !count) {
      wires = [];
      return;
    }
    function measure() {
      const hub = stage!.querySelector(".hub")?.getBoundingClientRect();
      if (!hub) return;
      const box = stage!.getBoundingClientRect();
      const x = hub.left + hub.width / 2 - box.left;
      const y = hub.bottom - box.top;
      wires = Array.from(stage!.querySelectorAll(".branch"), (branch) => {
        const rect = branch.getBoundingClientRect();
        const targetX = rect.left + rect.width / 2 - box.left;
        const targetY = rect.top - box.top;
        return `M ${x} ${y} V ${y + 10} H ${targetX} V ${targetY}`;
      });
    }
    const resize = new ResizeObserver(measure);
    resize.observe(stage);
    measure();
    return () => resize.disconnect();
  });

  export function resetScroll() {
    viewport.scrollTop = 0;
  }

  async function showShare(personId: string, grantId: string) {
    onSelect("sharing");
    await tick();
    await sharingConnections?.showPartner(personId, grantId);
  }

  function changeAutoHideMouse(input: HTMLInputElement) {
    void saveAutoHideMouse(input.checked).catch(() => {
      input.checked = $autoHideMouse === true;
      app.toast("warn", "Couldn’t save Auto-Hide Mouse");
    });
  }
</script>

<section class="features" aria-label="Features">
  <div class="feature-viewport" bind:this={viewport}>
    <div class="content">
      <h1 class="page-title">{selected?.title ?? "Features"}</h1>
      {#if selected}
        {#if selected.id !== "performance"}
        <header class="view-head">
          <p>{selected.description}</p>
          {#if selected.id === "remote-control" && !isMobile()}
            <label class="feature-setting" title="Capture the mouse on click in any fullscreen remote display">
              <input type="checkbox" checked={$autoHideMouse === true} disabled={$autoHideMouse === null}
                onchange={(event) => changeAutoHideMouse(event.currentTarget)} />
              Auto-Hide Mouse
            </label>
          {:else if selected.id === "support" && isTauri() && !isMobile()}
            <button class="btn primary toolbox-launch" onclick={() => app.openToolbox()}>
              <span aria-hidden="true">🧰</span>
              Open Local Toolbox
              <span class="toolbox-arrow" aria-hidden="true">↗</span>
            </button>
          {:else if selected.id === "always-on" && !isMobile()}
            <div class="feature-actions">
              <span class="update-status" class:current={updateLabel === "Up to date"}>{updateLabel}</span>
              <button class="btn small" onclick={() => app.openSettings("updates")}>Updates settings</button>
            </div>
          {:else if selected.id === "rooms"}
            <div class="feature-actions">
              <button class="btn small" onclick={() => (app.roomsDialog = "join")}>Join with an ID</button>
              <button class="btn primary small" onclick={() => (app.roomsDialog = "create")}>Create room</button>
            </div>
          {:else if selected.id === "sharing"}
            <button class="btn primary small new-share" onclick={() => app.openShareFlow()}>
              <span aria-hidden="true">＋</span> New Share
            </button>
          {/if}
        </header>
        {/if}

        {#if selected.id === "support"}
          <SupportWorkspace>
            {#snippet performance()}
              <FeatureTile feature={performanceFeature} {onSelect} {previewData} compact />
            {/snippet}
          </SupportWorkspace>
        {:else if selected.id === "always-on"}
          {#if isMobile()}<p>Always On controls are available on desktop devices.</p>
          {:else}<AlwaysOnSection featureView />{/if}
        {:else if selected.id === "private-networking"}
          <NetworkingWorkspace />
        {:else if selected.id === "agents"}
          <AgentsWorkspace />
        {:else if selected.id === "sites"}
          <SitesTab workspace />
        {:else if selected.id === "sharing"}
          <SharingConnections bind:this={sharingConnections} />
        {:else if selected.id === "rooms"}
          <RoomsTab mode="directory" />
        {:else if selected.id === "performance"}
          <PerformanceWorkspace {onSelect} monitor={performanceMonitor} />
        {:else if selected.id === "mapped-drives"}
          <MappedDrivesWorkspace onShare={showShare} />
        {:else if graph}
          <div class="feature-network" aria-label={selected.title + " graph"} bind:this={network}>
            <svg class="feature-wires" aria-hidden="true">
              {#each wires as wire}<path d={wire} fill="none" />{/each}
            </svg>
            <div class="hub">
              <span class="hub-icon" aria-hidden="true">{selected.icon}</span>
              <div><small>{selected.title}</small><strong>{graph.hub}</strong></div>
            </div>

            {#if graph.branches.length}
              <div class="branches">
                {#each graph.branches as branch (branch.id)}
                  <section class="branch">
                    <h2>{branch.name}</h2>
                    {#if branch.nodes.length}
                      <FleetRows groups={groupFleetRows(branch.nodes, (row) => fleetGroupForDevice(row.device))}>
                        {#snippet children(node)}
                          {#snippet nodeContent()}
                            <span class="node-copy"><strong>{node.name}</strong><small>{node.detail}</small></span>
                            {#if node.state}<span class="state" class:live={node.live}>{node.state}</span>{/if}
                          {/snippet}
                          {#if node.open && branch.id === "desktops" && isTauri() && !isMobile()
                            && node.device.features?.includes("toolbox-v1") && app.consoleAccess(node.device).control}
                            <div class="desktop-actions">
                              <button class="feature-node" onclick={node.open}>
                                {@render nodeContent()}
                                <span class="node-arrow" aria-hidden="true">→</span>
                              </button>
                              <button class="btn small" onclick={() => app.openToolbox(node.device.id)}
                                aria-label={`Open Toolbox on ${node.name}`}>Toolbox</button>
                            </div>
                          {:else if node.open}
                            <button class="feature-node" onclick={node.open}>
                              {@render nodeContent()}
                              <span class="node-arrow" aria-hidden="true">→</span>
                            </button>
                          {:else}
                            <div class="feature-node">{@render nodeContent()}</div>
                          {/if}
                        {/snippet}
                      </FleetRows>
                    {:else}
                      <p class="empty">{branch.empty || "Nothing to show here yet."}</p>
                    {/if}
                  </section>
                {/each}
              </div>
            {/if}
          </div>
          {#if selected.id === "remote-control"}<KvmWorkspace />{/if}
        {/if}
      {:else}
        <FeatureGrid {onSelect} {previewData} />
      {/if}
    </div>
  </div>
</section>

<style>
  .desktop-actions { display: flex; align-items: center; gap: 0.4rem; }
  .desktop-actions .feature-node { flex: 1; min-width: 0; }
  .features {
    --ui-font-unit: var(--features-font-unit, 1rem);
    font-size: var(--ui-font-unit);
    position: absolute; inset: 0; display: flex; flex-direction: column; overflow: clip;
    background-color: var(--bg);
    background-image: radial-gradient(oklch(0.64 0.16 292 / 0.18) 1px, transparent 1px);
    background-size: 24px 24px;
  }
  .feature-viewport { flex: 1; min-height: 0; overflow: auto; scrollbar-gutter: stable; }
  .content { max-width: 1220px; margin: auto; padding: 0.9rem clamp(1rem, 3vw, 2.55rem) clamp(1rem, 3vw, 2.55rem); }
  .page-title {
    position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%);
    white-space: nowrap;
  }
  .view-head {
    display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
    gap: 0.5rem 0.75rem; padding-bottom: 0.8rem;
  }
  p { margin: 0.35rem 0 0; color: var(--ink-soft); font-size: calc(0.87 * var(--ui-font-unit, 1rem)); }
  .view-head p { margin: 0; }
  .feature-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; }
  .feature-setting { display: inline-flex; align-items: center; gap: 0.45rem; color: var(--ink); font-size: calc(0.83 * var(--ui-font-unit, 1rem)); }
  .feature-setting input { accent-color: var(--accent); }
  .toolbox-launch.primary {
    min-height: 2.75rem; min-width: min(100%, 14rem); justify-content: center;
    gap: 0.6rem; padding: 0.55rem 0.95rem;
    font-size: calc(0.96 * var(--ui-font-unit, 1rem)); font-weight: 720;
    border-color: var(--accent);
    background: linear-gradient(180deg, color-mix(in oklab, var(--accent) 72%, var(--bg)),
      color-mix(in oklab, var(--accent) 52%, var(--bg)));
  }
  .toolbox-launch.primary:hover { filter: brightness(1.17); }
  .toolbox-launch:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 3px; }
  .toolbox-arrow { margin-inline-start: 0.25rem; }
  .new-share.primary {
    background: linear-gradient(180deg, var(--c-share-ink), var(--c-share));
    border-color: var(--c-share);
    box-shadow: var(--shadow-sm), 0 4px 12px -4px var(--c-share), inset 0 1px 0 oklch(1 0 0 / 0.25);
  }
  .update-status { color: var(--ink-soft); font-size: calc(0.76 * var(--ui-font-unit, 1rem)); }
  .update-status.current { color: var(--ok); }

  .feature-network { display: grid; gap: 1.2rem; padding-bottom: 0.5rem; position: relative; }
  .feature-wires { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .feature-wires path { stroke: var(--accent); opacity: 0.65; }
  .hub {
    display: flex; align-items: center; justify-self: center; gap: 0.8rem; position: relative;
    border: 1px solid var(--accent); border-radius: var(--r-lg); background: var(--surface);
    padding: 0.85rem 1.15rem; min-width: min(236px, 100%);
    box-shadow: 0 0 25px var(--accent-soft);
  }
  .hub-icon { display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: 6px; background: var(--accent-soft); }
  .hub small, .hub strong { display: block; }
  .hub small { color: var(--accent); font-size: calc(0.7 * var(--ui-font-unit, 1rem)); margin-bottom: 0.2rem; }
  .branches { position: relative; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(238px, 100%), 1fr)); gap: 0.8rem; }
  .branch {
    min-width: 0; border: 1px solid var(--line); border-top-color: var(--accent);
    border-radius: var(--r-md); background: var(--surface); padding: 0.8rem;
  }
  .branch h2 { margin: 0 0 0.65rem; color: var(--ink-soft); font-size: calc(0.8 * var(--ui-font-unit, 1rem)); }
  .feature-node {
    display: flex; align-items: center; gap: 0.35rem; width: 100%; padding: 0.5rem 0.6rem;
    background: var(--bg); color: var(--ink); border: 1px solid var(--line); border-radius: var(--r-sm);
    text-align: left;
  }
  button.feature-node:hover { border-color: var(--accent); }
  .node-arrow { color: var(--accent); }
  .node-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .node-copy strong, .node-copy small { display: block; }
  .node-copy strong { font-size: calc(0.82 * var(--ui-font-unit, 1rem)); }
  .node-copy small { color: var(--ink-soft); font-size: calc(0.72 * var(--ui-font-unit, 1rem)); margin-top: 0.15rem; }
  .state { color: var(--ink-soft); font-size: calc(0.68 * var(--ui-font-unit, 1rem)); text-align: right; text-transform: capitalize; }
  .state.live { color: var(--ok); }
  .empty { font-size: calc(0.8 * var(--ui-font-unit, 1rem)); padding: 0.1rem 0 0.45rem; }

</style>
