<script lang="ts">
  import { app } from "../store.svelte";
  import { featureGraph } from "../workspace-feature-graph";
  import { featurePreview, workspaceFeatures, type WorkspaceFeature } from "../workspace-features";
  import { isMobile, isTauri, openCecWindow } from "../tauri";
  import { isOlderVersion } from "../types";
  import SupportWorkspace from "./SupportWorkspace.svelte";
  import AlwaysOnSection from "./settings/AlwaysOnSection.svelte";
  import NetworkingWorkspace from "./NetworkingWorkspace.svelte";

  const selected = $derived(workspaceFeatures.find((feature) => feature.id === app.workspaceFeature));
  const graph = $derived(selected ? featureGraph(selected.id) : null);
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

  function choose(feature: WorkspaceFeature | null) {
    app.openFeature(feature?.id ?? null);
    viewport.scrollTop = 0;
    if (feature?.id === "always-on" && !isMobile()) {
      void app.loadUpdateStatus();
      void app.loadLatestRelease();
    }
  }

  function isCloseup(feature: WorkspaceFeature) {
    return ["sites", "mapped-drives", "support"].includes(feature.id);
  }
</script>

<section class="features" aria-label="Features">
  <nav class="feature-subnav" aria-label="All features">
    <button class="features-home" aria-current={selected ? undefined : "page"} onclick={() => choose(null)}>Features</button>
    {#each workspaceFeatures as feature (feature.id)}
      <button class="feature-jump" aria-current={feature.id === selected?.id ? "page" : undefined}
        onclick={() => choose(feature)}>
        {feature.title}
        <img class="feature-preview" src={featurePreview(feature.id)} alt="" loading="lazy" decoding="async"
          class:photo={feature.id === "hardware-kvm"} class:closeup={isCloseup(feature)} />
      </button>
    {/each}
  </nav>
  <div class="feature-viewport" bind:this={viewport}>
    <div class="content">
      <h1 class="page-title">{selected?.title ?? "Features"}</h1>
      {#if selected}
        <header class="view-head">
          <p>{selected.description}</p>
          {#if selected.id === "support" && isTauri() && !isMobile()}
            <button class="btn small" onclick={() => void openCecWindow()}>Open in new window</button>
          {:else if selected.id === "always-on" && !isMobile()}
            <div class="feature-actions">
              <span class="update-status" class:current={updateLabel === "Up to date"}>{updateLabel}</span>
              <button class="btn small" onclick={() => app.openSettings("always_on")}>Always On settings</button>
            </div>
          {:else if selected.id === "rooms"}
            <div class="feature-actions">
              <button class="btn small" onclick={() => (app.roomsDialog = "join")}>Join with an ID</button>
              <button class="btn primary small" onclick={() => (app.roomsDialog = "create")}>Create room</button>
            </div>
          {:else if graph?.action}
            <button class="btn small" onclick={graph.action.run}>{graph.action.label}</button>
          {/if}
        </header>

        {#if selected.id === "support"}
          <SupportWorkspace />
        {:else if selected.id === "always-on"}
          {#if isMobile()}<p>Always On controls are available on desktop devices.</p>
          {:else}<AlwaysOnSection featureView />{/if}
        {:else if selected.id === "private-networking"}
          <NetworkingWorkspace />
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
              {#each graph.branches as branch}
                <section class="branch">
                  <h2>{branch.name}</h2>
                  {#if branch.nodes.length}
                    <ul>
                      {#each branch.nodes as node (node.id)}
                        <li>
                          {#snippet nodeContent()}
                            <span class="node-copy"><strong>{node.name}</strong><small>{node.detail}</small></span>
                            {#if node.state}<span class="state" class:live={node.live}>{node.state}</span>{/if}
                          {/snippet}
                          {#if node.open}
                            <button class="feature-node" onclick={node.open}>
                              {@render nodeContent()}
                              <span class="node-arrow" aria-hidden="true">→</span>
                            </button>
                          {:else}
                            <div class="feature-node">{@render nodeContent()}</div>
                          {/if}
                        </li>
                      {/each}
                    </ul>
                  {:else}
                    <p class="empty">{branch.empty || "Nothing to show here yet."}</p>
                  {/if}
                </section>
              {/each}
            </div>
          {:else}
            <p class="no-branches">Create a room or join one to see it here.</p>
          {/if}
        </div>
        {/if}
      {:else}
        <div class="feature-grid">
          {#each workspaceFeatures as feature (feature.id)}
            <button class="tile" onclick={() => choose(feature)}>
              <img src={featurePreview(feature.id)} alt="" loading="lazy" decoding="async"
                class:photo={feature.id === "hardware-kvm"}
                class:closeup={isCloseup(feature)} />
              <span class="tile-body">
                <span class="tile-title">{feature.title}<span aria-hidden="true">→</span></span>
                <span class="tile-description">{feature.description}</span>
              </span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</section>

<style>
  .features {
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
  .feature-subnav {
    position: relative; z-index: 2; flex: none; display: flex; flex-wrap: wrap; align-items: center;
    gap: 0.2rem; padding: 0.4rem; border-bottom: 1px solid var(--line); background: var(--surface);
  }
  .features-home {
    flex: none; padding: 0.35rem 0.4rem; margin-inline-end: 0.25rem; border: 0; border-radius: var(--r-sm);
    background: transparent; color: var(--ink); font: inherit; font-size: 1.05rem; font-weight: 700;
  }
  .features-home:hover, .features-home:focus-visible { background: var(--surface-2); }
  .feature-jump {
    position: relative; padding: 0.38rem 0.56rem; white-space: nowrap; color: var(--ink-soft);
    font: inherit; font-size: 0.8rem; border: 1px solid transparent; border-radius: var(--r-sm); background: transparent;
  }
  .feature-jump[aria-current="page"] { border-color: var(--accent); color: var(--ink); background: var(--accent-soft); }
  .feature-jump:hover, .feature-jump:focus-visible { z-index: 1; color: var(--ink); background: var(--surface-2); }
  .feature-preview {
    position: absolute; top: calc(100% + 4px); left: 50%; transform: translateX(-50%);
    width: clamp(94px, 14vw, 156px); aspect-ratio: 16 / 9; object-fit: cover; object-position: center 18%;
    border: 1px solid var(--line-strong); border-radius: var(--r-sm); box-shadow: var(--shadow-lg);
    background: var(--bg); pointer-events: none; opacity: 0; visibility: hidden;
    transition: opacity 120ms ease-out, visibility 120ms;
  }
  .feature-jump:focus-visible .feature-preview { opacity: 1; visibility: visible; }
  @media (hover: hover) {
    .feature-jump:hover .feature-preview { opacity: 1; visibility: visible; }
  }
  .view-head {
    display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
    gap: 0.5rem 0.75rem; padding-bottom: 0.8rem;
  }
  p { margin: 0.35rem 0 0; color: var(--ink-soft); font-size: 0.87rem; }
  .view-head p { margin: 0; }
  .feature-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; }
  .update-status { color: var(--ink-soft); font-size: 0.76rem; }
  .update-status.current { color: var(--ok); }
  .feature-grid {
    display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.65rem;
  }
  .tile {
    display: flex; flex-direction: column; text-align: left; min-width: 0; color: var(--ink);
    overflow: hidden; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md);
    background: var(--surface); transition: border-color 120ms ease, background 120ms ease;
  }
  .tile:hover, .tile:focus-visible { border-color: var(--accent); background: var(--surface-2); }
  .tile img {
    width: 100%; height: clamp(65px, 8.2vw, 116px); object-fit: cover; object-position: center 18%;
    display: block; background: var(--bg); border-bottom: 1px solid var(--line);
  }
  img.closeup { object-position: top center; }
  img.photo { object-fit: contain; padding: 0.4rem; }
  .tile-body { display: grid; gap: 0.27rem; width: 100%; padding: 0.62rem 0.75rem 0.72rem; }
  .tile-title { display: flex; justify-content: space-between; gap: 0.25rem; font-weight: 700; font-size: 0.93rem; }
  .tile-title span, .node-arrow { color: var(--accent); }
  .tile-description { color: var(--ink-soft); font-size: 0.77rem; line-height: 1.36; }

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
  .hub small { color: var(--accent); font-size: 0.7rem; margin-bottom: 0.2rem; }
  .branches { position: relative; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(238px, 100%), 1fr)); gap: 0.8rem; }
  .branch {
    min-width: 0; border: 1px solid var(--line); border-top-color: var(--accent);
    border-radius: var(--r-md); background: var(--surface); padding: 0.8rem;
  }
  .branch h2 { margin: 0 0 0.65rem; color: var(--ink-soft); font-size: 0.8rem; }
  .branch ul { display: grid; gap: 0.45rem; margin: 0; padding: 0 0 0 0.55rem; border-left: 1px solid var(--line); list-style: none; }
  .branch li { position: relative; min-width: 0; }
  .branch li::before {
    content: ""; position: absolute; width: 0.55rem; height: 1px; right: 100%; top: 50%; background: var(--line);
  }
  .feature-node {
    display: flex; align-items: center; gap: 0.35rem; width: 100%; padding: 0.5rem 0.6rem;
    background: var(--bg); color: var(--ink); border: 1px solid var(--line); border-radius: var(--r-sm);
    text-align: left;
  }
  button.feature-node:hover { border-color: var(--accent); }
  .node-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .node-copy strong, .node-copy small { display: block; }
  .node-copy strong { font-size: 0.82rem; }
  .node-copy small { color: var(--ink-soft); font-size: 0.72rem; margin-top: 0.15rem; }
  .state { color: var(--ink-soft); font-size: 0.68rem; text-align: right; text-transform: capitalize; }
  .state.live { color: var(--ok); }
  .empty { font-size: 0.8rem; padding: 0.1rem 0 0.45rem; }
  .no-branches { text-align: center; }

  @media (max-width: 950px) { .feature-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  @media (max-width: 640px) { .feature-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (prefers-reduced-motion: reduce) { .tile, .feature-preview { transition: none; } }
</style>
