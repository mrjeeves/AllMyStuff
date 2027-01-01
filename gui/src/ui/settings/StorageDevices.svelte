<script lang="ts">
  import { app } from "../../store.svelte";
  import { coalesceLatestBy } from "../../files-canvas";
  import { humanBytes, type MeshNode, type StorageSummary } from "../../types";
  import { fleetStorageSetAllocation, fleetStorageSetDeviceRole, type FleetDeviceRole,
    type FleetStorageVolume, type FleetStorageStatus } from "../../tauri";
  import SettingsSwitch from "./SecuritySwitch.svelte";
  import Icon from "../tasks/Icon.svelte";

  let {status,localVolumes,save,saving,editable}: {
    status:FleetStorageStatus;localVolumes:FleetStorageVolume[];saving:boolean;editable:boolean;
    save:(run:()=>Promise<unknown>)=>Promise<void>;
  } = $props();
  const allocations = $derived(status.plan.allocations);
  const nodes = $derived.by(() => {
    const distinct: MeshNode[] = [];
    for (const node of app.catalog.nodes) {
      if (!app.isMe(node.id) && !app.isFleetMember(node.id)) continue;
      const index = distinct.findIndex((candidate) => app.isSameMachine(candidate.id, node.id));
      if (index < 0) {
        distinct.push(node);
        continue;
      }
      const current = distinct[index]!;
      const score = Number(app.isMe(node.id)) * 8
        + Number(node.online) * 4
        + Number(Boolean(node.summary)) * 2;
      const currentScore = Number(app.isMe(current.id)) * 8
        + Number(current.online) * 4
        + Number(Boolean(current.summary)) * 2;
      if (score >= currentScore) distinct[index] = node;
    }
    return distinct;
  });
  function volumesFor(node: MeshNode): StorageSummary[] {
    if (app.isMe(node.id) && localVolumes.length) {
      return coalesceLatestBy(localVolumes.map((volume) => ({
        id: volume.id,
        name: volume.name,
        total_bytes: volume.totalBytes,
        available_bytes: volume.availableBytes,
        removable: volume.removable,
        kind: volume.kind,
      })), (volume) => volume.id);
    }
    return coalesceLatestBy(node.summary?.storage ?? [], (volume) => volume.id);
  }

  function allocationFor(node: MeshNode, volume: StorageSummary) {
    return allocations.find((allocation) => app.isSameMachine(allocation.device,node.id) && allocation.volume === volume.id);
  }

  function roleFor(node: MeshNode): FleetDeviceRole {
    return status?.plan.deviceIntents.find(
      (intent) => app.isSameMachine(intent.device,node.id),
    )?.role ?? "automatic";
  }

  function roleDescription(role: FleetDeviceRole): string {
    if (role === "alwaysOn") {
      return "Fleetfiles may rely on this device for coordination and background maintenance.";
    }
    if (role === "personal") {
      return "This device may sleep or travel and is never required to keep Fleetfiles available.";
    }
    return "AllMyStuff decides from this device's observed availability.";
  }


  function setRole(node:MeshNode,role:FleetDeviceRole){
    void save(()=>fleetStorageSetDeviceRole(node.id,role));
  }
  function setAllocation(node: MeshNode, volume: StorageSummary, enabled: boolean, quotaBytes?: number) {
    const current = allocationFor(node, volume);
    const quota = Math.max(1, Math.min(volume.total_bytes, quotaBytes ?? current?.quotaBytes ?? 1_073_741_824));
    void save(() => fleetStorageSetAllocation(node.id, volume.id, quota, enabled));
  }
</script>

<p>Eligible computers contribute 1 GB automatically. Lowering a limit or switching off a drive reduces space for copies.</p>
{#each nodes as node (node.id)}
  {@const volumes = volumesFor(node)}
  {@const role = roleFor(node)}
  {@const quota = allocations.filter(a => a.enabled && app.isSameMachine(a.device,node.id)).reduce((n,a)=>n+a.quotaBytes,0)}
  {@const locked = saving || (!editable && !app.isMe(node.id))}
  <details class="device">
    <summary>
      <Icon name="device" size={20}/>
      <span><b>{node.label}</b><small>{app.isMe(node.id) ? "This device" : node.online ? "Online" : "Offline"} · {role === "automatic" ? "Automatic" : role === "personal" ? "Personal" : "Always available"}</small></span>
      <span>{quota ? humanBytes(quota) : "Off"}</span>
      <Icon name="next" size={16}/>
    </summary>
    <div class="body">
      <label class="device-role">
        <span>Use as</span>
        <select value={role} disabled={locked} onchange={(event) => setRole(node, event.currentTarget.value as FleetDeviceRole)}>
          <option value="automatic">Automatic</option>
          <option value="alwaysOn">Always available</option>
          <option value="personal">Personal device</option>
        </select>
      </label>

    <p class="role-note">{roleDescription(role)}</p>
    {#if volumes.length === 0}
      <p class="muted">Capacity has not been advertised by this device yet.</p>
    {:else}
      {#each volumes as volume (volume.id)}
        {@const allocation = allocationFor(node, volume)}

        <div class="volume">
          <div class="enable">
            <SettingsSwitch title={volume.name || volume.id}
              hint={volume.kind.toUpperCase()+(volume.removable ? " · removable" : "")}
              checked={allocation?.enabled ?? false} disabled={locked}
              change={enabled=>setAllocation(node,volume,enabled)} />
          </div>
          <div class="space"><span>{humanBytes(volume.available_bytes)} free of {humanBytes(volume.total_bytes)}</span><progress max={Math.max(1, volume.total_bytes)} value={Math.max(0, volume.total_bytes - volume.available_bytes)}></progress></div>
          {#if allocation?.enabled}
            <label class="quota">
              <span>Contribute {humanBytes(allocation.quotaBytes)} ({Math.round(allocation.quotaBytes / Math.max(1, volume.total_bytes) * 100)}%)</span>
              <input type="range" min={Math.min(1_073_741_824, volume.total_bytes)} max={Math.max(1, volume.total_bytes)} step={Math.max(1, Math.floor(volume.total_bytes / 100))} value={allocation.quotaBytes} disabled={locked} onchange={(event) => setAllocation(node, volume, true, event.currentTarget.valueAsNumber)} />
            </label>
          {/if}
        </div>
      {/each}
    {/if}
    </div>
  </details>
{/each}

<style>
  p {margin:0}
  p,small,.space,.quota {color:var(--ink-soft);font-size:.88em;line-height:1.5}
  .device {background:var(--surface);border:1px solid var(--line);border-radius:1em;margin:0}
  summary,.volume,.device-role {display:flex;align-items:center;gap:.7em}
  summary {cursor:pointer;padding:1em;list-style:none}
  summary::-webkit-details-marker {display:none}
  summary span:first-of-type {flex:1;min-width:0;overflow-wrap:anywhere}
  summary span:last-of-type {font-variant-numeric:tabular-nums;color:var(--ink-soft)}
  summary :global(svg:first-child) {color:var(--link,#78bdff)}
  details[open] summary :global(svg:last-child) {transform:rotate(90deg)}
  .body {padding:0 1em 1em}
  .device-role {justify-content:space-between;flex-wrap:wrap;margin-bottom:.5em}
  select {font:inherit;background:var(--surface-2);color:var(--ink);border:1px solid var(--line);border-radius:.65em;padding:.5em}
  .volume {margin-top:.6em;border-top:1px solid var(--line);padding:.8em 0;flex-wrap:wrap;justify-content:space-between}
  small {display:block}
  .enable {flex:1 1 13rem;overflow-wrap:anywhere}
  .space,.quota {display:grid;gap:.2em}
  .space {flex:1 1 14rem}
  progress,.quota input {width:100%;accent-color:var(--link)}
  .quota {flex-basis:100%}
</style>
