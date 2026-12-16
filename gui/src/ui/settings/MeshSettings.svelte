<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { app } from "../../store.svelte";
  import { isMobile } from "../../tauri";
  import NetworkServers from "./NetworkServers.svelte";

  let { mesh }: { mesh: (typeof app.meshRows)[number] } = $props();
  let copied = $state(false);
  let exported = $state(false);
  let expanded = $state(false);
  let loading = $state(false);
  let removing = $state("");

  onMount(() => {
    if (mesh.on && !app.networkConfig(mesh.configId)) void app.loadNetworkConfigs();
  });

  $effect(() => {
    if (!expanded || !mesh.on) return;
    const id = mesh.configId;
    let active = true;
    loading = true;
    void untrack(() => app.refreshRoster(id)).finally(() => { if (active) loading = false; });
    return () => {
      active = false;
      removing = "";
      app.closeRoster(id);
    };
  });

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(app.meshInvite(mesh.key));
      copied = true;
      setTimeout(() => copied = false, 1500);
    } catch { app.toast("warn", "Couldn't copy the invite"); }
  }

  async function exportMesh() {
    exported = await app.exportNetwork(mesh.configId);
    if (exported) setTimeout(() => exported = false, 1500);
  }
</script>

<div class="settings">
  <div class="actions">
    <code>{mesh.key}{mesh.phase ? " · " + mesh.phase : ""}</code>
    <button class="btn small" onclick={copyInvite}>{copied ? "Copied ✓" : "Copy invite"}</button>
    {#if !isMobile()}<button class="btn small" onclick={exportMesh}>{exported ? "Exported ✓" : "Export"}</button>{/if}
  </div>
  {#if mesh.on}
    <NetworkServers configId={mesh.configId} />
    <details bind:open={expanded}>
      <summary>Members{app.rosterNetwork === mesh.configId && !loading ? " · " + app.roster.length : ""}</summary>
      {#if loading || app.rosterNetwork !== mesh.configId}
        <p>Loading members…</p>
      {:else}
        {#each app.roster as member (member.device_id)}
          <div class="actions">
            <span>{member.label || member.device_id.slice(0, 12)} <small>{member.device_id.slice(0, 12)}…</small></span>
            {#if removing === member.device_id}
              <button class="btn small" onclick={() => removing = ""}>Cancel</button>
              <button class="btn small danger" onclick={() => {
                removing = "";
                void app.removeDevice(mesh.configId, member.device_id);
              }}>Confirm removal</button>
            {:else}
              <button class="btn small danger" disabled={!!app.browserWorkspace && member.online}
                onclick={() => removing = member.device_id}>{app.browserWorkspace ? "Forget" : "Remove"}</button>
            {/if}
          </div>
        {:else}
          <p>No devices have joined this mesh.</p>
        {/each}
      {/if}
    </details>
  {:else}
    <p>Turn this mesh on to edit its servers or view members.</p>
  {/if}
</div>

<style>
  .settings { display:grid; gap:.75rem; font-size:.82rem; }
  .actions { display:flex; align-items:center; gap:.45rem; flex-wrap:wrap; }
  code,.actions span { flex:1 1 8rem; overflow-wrap:anywhere; }
  code,small { color:var(--ink-soft); font: .75rem var(--mono); user-select:text; }
  details { border-top:1px solid var(--line); padding-top:.65rem; }
  details .actions { padding-top:.55rem; }
  summary { cursor:pointer; font-weight:650; }
  p { color:var(--ink-soft); margin:.35rem 0; }
</style>
