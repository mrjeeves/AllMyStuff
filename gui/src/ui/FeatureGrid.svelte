<script lang="ts">
  import { app } from "../store.svelte";
  import type { AgentSkillIntegration } from "../agent-skills";
  import { agentSkillIntegrations, cecStatus, isMobile, isTauri, machineDisks, type CecStatus } from "../tauri";
  import type { MachineSpecs } from "../types";
  import { featurePreviewEmptyLabels, featurePreviewLimit, featurePreviewRows } from "../workspace-feature-previews";
  import { featurePreview, isFeaturePreviewCloseup, workspaceFeatures, type WorkspaceFeatureId } from "../workspace-features";
  import DriveUsageMeter from "./DriveUsageMeter.svelte";

  let { onSelect }: { onSelect: (feature: WorkspaceFeatureId) => void } = $props();
  let support = $state.raw<CecStatus | null>(null);
  let agents = $state.raw<AgentSkillIntegration[]>([]);
  let disks = $state.raw<MachineSpecs["disks"]>([]);

  $effect(() => {
    if (!app.backendConnected || !isTauri()) return;
    // A session transition invalidates the active-session snapshot kept by the node.
    const sessions = app.cecSessions;
    let current = true;
    void cecStatus().then((status) => {
      if (current && app.cecSessions === sessions && status) support = status;
    });
    return () => { current = false; };
  });

  $effect(() => {
    if (!isTauri() || isMobile()) return;
    let current = true;
    void agentSkillIntegrations().then((items) => {
      if (current) agents = items;
    }).catch(() => { /* an older desktop build can still show the preview image */ });
    return () => { current = false; };
  });

  $effect(() => {
    if (!app.backendConnected || !isTauri() || isMobile()) return;
    void app.loadServiceStatus();
    void app.loadAutostart();
  });

  $effect(() => {
    if (!isTauri() || isMobile()) return;
    let current = true;
    let reading = false;
    let timer: number | undefined;

    const refresh = async () => {
      if (document.hidden || reading) return;
      reading = true;
      window.clearTimeout(timer);
      const volumes = await machineDisks();
      reading = false;
      if (!current) return;
      if (volumes) disks = volumes;
      if (!document.hidden) timer = window.setTimeout(refresh, 30_000);
    };

    void refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      current = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  });
</script>

<div class="feature-grid">
  {#each workspaceFeatures as feature (feature.id)}
    {@const data = feature.id === "files" ? { disks }
      : feature.id === "support" ? { support } : feature.id === "agents" ? { agents } : {}}
    {@const rows = featurePreviewRows(feature.id, data).slice(0, featurePreviewLimit)}
    {@const emptyLabel = rows.length === 0 ? featurePreviewEmptyLabels[feature.id] : undefined}
    {@const labelId = "feature-tile-" + feature.id}
    {@const descriptionId = labelId + "-description"}
    {@const previewId = labelId + "-preview"}
    <button class="tile" class:live={rows.length > 0} onclick={() => onSelect(feature.id)}
      aria-labelledby={labelId} aria-describedby={rows.length || emptyLabel ? `${descriptionId} ${previewId}` : descriptionId}>
      <span class="tile-thumbnail">
        {#if rows.length}
          <span class="preview-content" id={previewId}>
            {#each rows as row (row.id)}
              <span class="preview-row" class:drive-row={feature.id === "files"} data-tone={row.tone}
                title={[row.name, row.status, row.detail].filter(Boolean).join(" · ")}>
                <span class="row-name">{row.name}</span>
                {#if row.usage}
                  <DriveUsageMeter name={row.name} used={row.usage.used} total={row.usage.total} />
                  <span class="row-status numeric drive-capacity">{row.status}</span>
                  <span class="row-status numeric drive-percentage">{Math.round(row.usage.used / row.usage.total * 100)}%</span>
                {:else}
                  <span class="row-status" class:numeric={/^[\d:]/.test(row.status)}>{row.status}</span>
                {/if}
              </span>
            {/each}
          </span>
        {:else if emptyLabel}
          <span class="preview-content preview-empty" id={previewId}>{emptyLabel}</span>
        {:else}
          <img src={featurePreview(feature.id)} alt="" loading="lazy" decoding="async"
            class:photo={feature.id === "hardware-kvm"} class:closeup={isFeaturePreviewCloseup(feature.id)} />
        {/if}
      </span>
      <span class="tile-body">
        <span class="tile-title">
          <span id={labelId}>{feature.title}</span>
          <span class="tile-meta" aria-hidden="true">
            {#if rows.length}<span class="live-mark" title="Live data"></span>{/if}
            <span class="tile-arrow">→</span>
          </span>
        </span>
        <span class="tile-description" id={descriptionId}>{feature.description}</span>
      </span>
    </button>
  {/each}
</div>

<style>
  .feature-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0.65rem; }
  .tile {
    display: flex; flex-direction: column; text-align: left; min-width: 0; color: var(--ink);
    overflow: hidden; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md);
    background: var(--surface); transition: border-color 120ms ease, background 120ms ease;
  }
  .tile:hover, .tile:focus-visible { border-color: var(--accent); background: var(--surface-2); }
  .tile-thumbnail {
    display: block; flex: none; width: 100%; height: clamp(65px, 8.2vw, 116px);
    container: tile-preview / size;
    background: var(--bg); border-bottom: 1px solid var(--line); overflow: hidden;
  }
  .tile img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: center 18%; }
  img.closeup { object-position: top center; }
  img.photo { object-fit: contain; padding: 0.4rem; }
  .tile.live .tile-thumbnail {
    background: linear-gradient(140deg, color-mix(in oklab, var(--ok) 10%, var(--surface)), var(--bg) 72%);
    box-shadow: inset 0 1px color-mix(in oklab, var(--ok) 40%, transparent);
  }
  .preview-content { display: flex; flex-direction: column; justify-content: center; gap: 2px; height: 100%; padding: 6px 0.55rem; }
  .preview-empty { align-items: center; color: var(--ink-soft); font-size: 0.8rem; font-weight: 600; text-align: center; }
  .preview-row {
    display: flex; align-items: center; flex: 0 0 18px; justify-content: space-between; gap: 0.4rem;
    min-width: 0; padding: 0 0.38rem; border-radius: 4px; background: color-mix(in oklab, var(--surface-2) 70%, transparent);
  }
  .row-name, .row-status { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .row-name { min-width: 0; font-size: 0.75rem; font-weight: 620; }
  .row-status { flex: none; max-width: 52%; color: var(--ink-soft); font-size: 0.67rem; }
  .row-status.numeric { font-family: var(--mono); font-variant-numeric: tabular-nums; }
  .drive-row { display: grid; grid-template-columns: minmax(1.55rem, 0.75fr) minmax(0, 1fr) auto; }
  .drive-row .row-status { grid-column: 3; grid-row: 1; max-width: none; }
  .drive-percentage { display: none; }
  @container tile-preview (width < 180px) {
    .drive-capacity { display: none; }
    .drive-percentage { display: block; }
  }
  .preview-row:only-child { flex-basis: 28px; padding-inline: 0.48rem; }
  .preview-row:only-child .row-name { font-size: 0.84rem; }
  .preview-row:only-child .row-status { font-size: 0.72rem; }
  .preview-row[data-tone="ready"] .row-status { color: var(--ok); }
  .preview-row[data-tone="attention"] .row-status { color: var(--warn); }
  @container tile-preview (height < 110px) { .preview-row:nth-child(n+5) { display: none; } }
  @container tile-preview (height < 90px) { .preview-row:nth-child(n+4) { display: none; } }
  @container tile-preview (height < 70px) { .preview-row:nth-child(n+3) { display: none; } }
  .tile-body { display: grid; gap: 0.32rem; width: 100%; padding: 0.66rem 0.75rem 0.76rem; }
  .tile-title { display: flex; justify-content: space-between; gap: 0.4rem; font-size: 1.03rem; font-weight: 740; line-height: 1.18; }
  .tile-meta { display: inline-flex; align-items: center; gap: 0.45rem; align-self: start; }
  .live-mark { flex: none; width: 5px; height: 5px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 0 2px var(--ok-soft); }
  .tile-arrow { color: var(--accent); font-size: 0.9rem; }
  .tile-description { color: var(--ink-soft); font-size: 0.77rem; line-height: 1.43; }
  @media (max-width: 950px) { .feature-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  @media (max-width: 640px) { .feature-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (prefers-reduced-motion: reduce) { .tile { transition: none; } }
</style>
