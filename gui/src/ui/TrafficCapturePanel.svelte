<script lang="ts">
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { performancePercent, type CapturedTransfer, type TrafficCaptureStatus } from "../performance";
  import { app } from "../store.svelte";
  import { onTrafficCapture, trafficCapture } from "../tauri";
  import { humanBytes } from "../types";

  const frameTypes = [
    ["keepalive", "Keepalives"],
    ["control", "Mesh control"],
    ["gossip", "Roster and gossip"],
    ["app", "Application channels"],
    ["other", "Other mesh frames"],
  ] as const;

  let capture = $state<TrafficCaptureStatus>({ status: "idle" });
  let ready = $state(false);
  let pending = $state(false);
  let error = $state("");
  let now = $state(Date.now());
  let events = 0;
  const expanded = new SvelteSet<string>();
  const panelId = $props.id();
  const running = $derived(capture.status === "running");
  const remaining = $derived(capture.status === "running" ? Math.ceil(Math.max(0, capture.endsAt - now) / 1000) : 0);
  const count = ({ received, sent }: CapturedTransfer) => received + sent;
  const groups = $derived(capture.status !== "idle" ? capture.meshes.map((mesh) => {
    const rows = frameTypes.map(([id, label]) => ({
      id, label, ...mesh.totals[id], bytes: count(mesh.totals[id]),
    })).sort((a, b) => b.bytes - a.bytes);
    return { mesh, rows, bytes: rows.reduce((sum, row) => sum + row.bytes, 0) };
  }).sort((a, b) => b.bytes - a.bytes) : []);

  function clock(seconds: number) {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  }

  function toggleApplication(mesh: string) {
    if (expanded.has(mesh)) expanded.delete(mesh);
    else expanded.add(mesh);
  }

  onMount(() => {
    let closed = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      const stopListening = await onTrafficCapture((status) => {
        if (closed) return;
        events += 1;
        capture = status;
      });
      if (closed) {
        stopListening();
        return;
      }
      unlisten = stopListening;
      ready = true;
      const received = events;
      const status = await trafficCapture();
      if (!closed && events === received) capture = status;
    })().catch(() => {
      if (!closed) error = "Couldn’t load the current capture.";
    });
    return () => {
      closed = true;
      unlisten?.();
    };
  });

  $effect(() => {
    if (!running) return;
    const update = () => { now = Date.now(); };
    update();
    const timer = setInterval(update, 250);
    return () => clearInterval(timer);
  });

  async function toggleCapture() {
    pending = true;
    error = "";
    const received = events;
    try {
      const status = await trafficCapture(running ? "stop" : "start");
      if (events === received) capture = status;
    } catch (failure) {
      error = String(failure || "Couldn’t update the capture.");
    } finally {
      pending = false;
    }
  }
</script>

{#snippet frameCount(bytes: number, frames: number)}
  {frames.toLocaleString()} {frames === 1 ? "frame" : "frames"}
  {#if frames > 0}<span> · {humanBytes(bytes / frames)}/frame</span>{/if}
{/snippet}

<div class="capture-panel">
  <div class="capture-toolbar">
    <p>
      {#if running}
        <span class="recording" aria-hidden="true"></span> Capturing · {clock(remaining)} remaining
      {:else if capture.status === "complete"}
        Captured for {clock(Math.floor(capture.elapsedMs / 1000))}
      {:else}
        Measure up to 2 minutes of MyOwnMesh traffic.
      {/if}
    </p>
    <button class="btn small" disabled={!ready || pending} onclick={toggleCapture}>{running ? "Stop" : "Capture"}</button>
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if capture.status !== "idle"}
    {#if capture.partial}
      <p class="partial" role="status">Partial capture. Some mesh counters were interrupted or unavailable.</p>
    {/if}
    {#if groups.length === 0}
      <p role="status">
        {capture.status === "running"
          ? "No mesh readings yet."
          : capture.partial ? "No mesh readings were collected." : "No meshes were joined during the capture."}
      </p>
    {/if}
    {#each groups as { mesh, rows, bytes }, index (mesh.config_id)}
      {@const label = app.isManagedCecMesh(mesh) ? "Support" : app.meshLabel(mesh)}
      {@const detailId = `${panelId}-app-${index}`}
      {@const open = expanded.has(mesh.config_id)}
      <section class="captured-mesh" aria-label={label}>
        <header><strong>{label}</strong><span>{humanBytes(bytes)}</span></header>
        {#if bytes > 0}
          <table aria-label={`Captured traffic for ${label}`}>
            <thead>
              <tr><th scope="col">Frame type</th><th scope="col">Share</th><th scope="col">Received</th><th scope="col">Sent</th></tr>
            </thead>
            <tbody>
              {#each rows as row (row.id)}
                <tr class:expandable={row.id === "app"}>
                  <th scope="row">
                    {#if row.id === "app"}
                      <button class="app-disclosure" aria-expanded={open} aria-controls={detailId}
                        onclick={() => toggleApplication(mesh.config_id)}>
                        <span class="chevron" aria-hidden="true">›</span>{row.label}
                      </button>
                    {:else}
                      {row.label}
                    {/if}
                  </th>
                  <td class="share">{performancePercent(100 * row.bytes / bytes)}</td>
                  <td>{humanBytes(row.received)}</td>
                  <td>{humanBytes(row.sent)}</td>
                </tr>
                {#if row.id === "app"}
                  <tr class="app-detail" id={detailId} hidden={!open}>
                    <td colspan="4">
                      <p>App messages, delivery acknowledgments, and RPC calls. AMS uses these for device updates, session setup, Rooms, and Fleetfiles.</p>
                      {#if mesh.totals.app_frames}
                        <dl>
                          <div><dt>Received</dt><dd>{@render frameCount(row.received, mesh.totals.app_frames.received)}</dd></div>
                          <div><dt>Sent</dt><dd>{@render frameCount(row.sent, mesh.totals.app_frames.sent)}</dd></div>
                        </dl>
                      {:else if row.bytes > 0}
                        <p>Frame counts are unavailable for this capture.</p>
                      {/if}
                    </td>
                  </tr>
                {/if}
              {/each}
            </tbody>
          </table>
        {:else}
          <p>{running ? "No frame bytes recorded yet." : "No frame bytes recorded."}</p>
        {/if}
        <p class="signaling">
          Signaling events · {count(mesh.totals.presence).toLocaleString()} presence ·
          {count(mesh.totals.negotiation).toLocaleString()} negotiation
        </p>
      </section>
    {/each}
    {#if groups.length > 0}
      <p>Shares use bytes sent and received within each mesh, before transport overhead. {app.browserWorkspace ? "Browser screen frames are included under Application channels." : "Live screen and audio are measured separately."}</p>
    {/if}
  {/if}
</div>

<style>
  .capture-panel { display: grid; gap: 0.55rem; padding-top: 0.55rem; }
  .capture-toolbar, header { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; }
  p, header span { margin: 0; color: var(--ink-soft); font-size: calc(0.79 * var(--performance-font-unit, 1rem)); }
  .recording { display: inline-block; width: 0.4rem; height: 0.4rem; border-radius: 50%; background: #ef8cce; vertical-align: 0.05em; }
  .partial { color: #e9be81; }
  .captured-mesh { min-width: 0; border: 1px solid var(--line); border-radius: 0.45rem; }
  header, .captured-mesh p { padding: 0.35rem 0.45rem; }
  header { font-size: calc(0.88 * var(--performance-font-unit, 1rem)); }
  header strong { overflow-wrap: anywhere; }
  table { width: 100%; border-collapse: collapse; font-size: calc(0.79 * var(--performance-font-unit, 1rem)); }
  th, td { padding: 0.27rem 0.45rem; border-top: 1px solid var(--line); text-align: right; }
  th:first-child { text-align: left; }
  thead, td { color: var(--ink-soft); }
  thead th, tbody th { font-weight: 500; }
  td { white-space: nowrap; }
  td.share { color: #65d7c2; font-weight: 650; }
  .expandable { position: relative; }
  .expandable:hover, .expandable:focus-within { background: var(--surface-raised, var(--surface)); }
  .app-disclosure { display: inline-flex; align-items: center; gap: 0.3rem; background: none; border: 0; padding: 0; color: inherit; font: inherit; cursor: pointer; text-align: left; }
  .app-disclosure::after { content: ""; position: absolute; inset: 0; }
  .app-disclosure:focus-visible::after { outline: 1px solid var(--accent); outline-offset: -1px; }
  .chevron { display: inline-block; color: var(--ink-soft); }
  .app-disclosure[aria-expanded="true"] .chevron { transform: rotate(90deg); }
  .app-detail td { padding: 0.35rem 0.55rem 0.4rem 1.2rem; text-align: left; white-space: normal; }
  .app-detail p { padding: 0; }
  .app-detail p + p, .app-detail dl { margin: 0.25rem 0 0; }
  .app-detail dl { display: flex; flex-wrap: wrap; gap: 0.2rem 1rem; }
  .app-detail dl div { display: flex; flex-wrap: wrap; column-gap: 0.3rem; }
  .app-detail dd { margin: 0; color: var(--ink); }
  .app-detail dd span { color: var(--ink-soft); }
  .signaling { border-top: 1px solid var(--line); }
</style>
