<script lang="ts">
  import { mappedDrivePath } from "../files-mapped-drives";
  import { compareFleetDevices, fleetGroupForDevice, fleetGroupForDeviceId, fleetGroupForPerson, groupFleetRows } from "../fleet-groups";
  import { app } from "../store.svelte";
  import { displayName } from "../types";
  import DrivePanel from "./DrivePanel.svelte";
  import FleetRows from "./FleetRows.svelte";

  let { onShare }: { onShare: (personId: string, grantId: string) => void } = $props();
  let expanded = $state<string | null>(null);
  const mappings = $derived(app.driveMappings);
  const incoming = $derived(groupFleetRows(mappings.filter((drive) => drive.direction === "in"),
    (drive) => fleetGroupForDeviceId(drive.host)));
  const shared = $derived(groupFleetRows([
    ...app.sharedDriveGrants.map(({ person, grant }) => ({
      id: JSON.stringify([person.id, grant.id]), kind: "grant" as const, person, grant,
    })),
    ...mappings.filter((drive) => drive.direction === "out").map((drive) => ({
      id: "mapping:" + drive.id, kind: "mapping" as const, drive,
    })),
  ], (row) => row.kind === "grant" ? fleetGroupForPerson(row.person) : fleetGroupForDeviceId(row.drive.target)));
  const sources = $derived(groupFleetRows(app.driveSources.sort(compareFleetDevices), (node) => fleetGroupForDevice(node)));
  const statuses = { mounted: "Mounted", connecting: "Connecting", shared: "Shared", unavailable: "Unavailable" };

  function toggle(id: string) {
    expanded = expanded === id ? null : id;
  }
</script>

{#snippet row(label: string, detail: string, action: string, status?: string, live = false)}
  <span class="copy"><strong>{label}</strong><small>{detail}</small></span>
  {#if status}<span class="status" class:live>{status}</span>{/if}
  <span class="action">{action} <span aria-hidden="true">→</span></span>
{/snippet}

<div class="drives" aria-label="Mapped drive controls">
  <section>
    <h2>Mounted here</h2>
    {#if incoming.length}
      <FleetRows groups={incoming}>
        {#snippet children(drive)}
          {@const mount = drive.status === "mounted" ? mappedDrivePath(drive.mount) : undefined}
          {@const detail = drive.machine + (drive.mount ? " · " + drive.mount : "")}
          {@const key = "incoming:" + drive.id}
          {@const refreshing = app.refreshingDrives.has(drive.id)}
          {@const status = drive.status === "unavailable" ? "Disconnected" : statuses[drive.status]}
          <div class="entry">
            <div class="row-line">
              {#if mount}
                <button class="drive-row" onclick={() => app.openFilesWorkspace(mount)}>
                  {@render row(drive.drive, detail, "Open files", status, true)}
                </button>
              {:else}
                <button class="drive-row" aria-expanded={expanded === key} onclick={() => toggle(key)}>
                  {@render row(drive.drive, detail, "Manage", status)}
                </button>
              {/if}
              <button type="button" class="btn small refresh-drive" title="Refresh drive mapping"
                aria-label={`Refresh ${drive.drive}`} aria-busy={refreshing}
                disabled={refreshing || drive.status === "connecting" || !app.backendConnected}
                onclick={() => app.refreshDrive(drive.id)}>
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            </div>
            {#if !mount && expanded === key}
              <div class="panel"><DrivePanel target={drive.host} /></div>
            {/if}
          </div>
        {/snippet}
      </FleetRows>
    {:else}
      <p>No drives mapped here.</p>
    {/if}
  </section>

  <section>
    <header class="section-heading">
      <h2>Shared by you</h2>
      <button type="button" class="btn primary small" onclick={() => app.openShareFlow(null, null)}>
        Share <span aria-hidden="true">+</span>
      </button>
    </header>
    {#if shared.length}
      <FleetRows groups={shared}>
        {#snippet children(item)}
          {#if item.kind === "grant"}
            {@const { person, grant } = item}
            <div class="entry">
              <button class="drive-row" onclick={() => onShare(person.id, grant.id)}>
                {@render row(grant.label || "Shared folder", person.name, "View share", "Granted", true)}
              </button>
            </div>
          {:else}
            {@const drive = item.drive}
            {@const key = "outgoing:" + drive.id}
            <div class="entry">
              <button class="drive-row" aria-expanded={expanded === key} onclick={() => toggle(key)}>
                {@render row(drive.drive, drive.machine, "Manage", statuses[drive.status], drive.status === "mounted" || drive.status === "shared")}
              </button>
              {#if expanded === key}
                <div class="panel"><DrivePanel target={drive.target} /></div>
              {/if}
            </div>
          {/if}
        {/snippet}
      </FleetRows>
    {:else}
      <p>No drives or folders shared from your devices.</p>
    {/if}
  </section>

  <section>
    <h2>Available sources</h2>
    {#if sources.length}
      <FleetRows groups={sources}>
        {#snippet children(device)}
          {@const key = "source:" + device.id}
          {@const count = app.sharedFoldersFrom(device).length}
          {@const detail = count ? count + (count === 1 ? " shared folder" : " shared folders") : "Browse folders and drives"}
          <div class="entry">
            <button class="drive-row" aria-expanded={expanded === key} onclick={() => toggle(key)}>
              {@render row(displayName(device), detail, "Mount")}
            </button>
            {#if expanded === key}
              <div class="panel"><DrivePanel target={device.id} sourceOnly /></div>
            {/if}
          </div>
        {/snippet}
      </FleetRows>
    {:else}
      <p>Online devices that grant you access to folders appear here.</p>
    {/if}
  </section>
</div>

<style>
  .drives { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); align-items: start; gap: 0.8rem; }
  section { display: grid; gap: 0.45rem; min-width: 0; padding: 0.8rem; border: 1px solid var(--line); border-top-color: var(--accent); border-radius: var(--r-md); background: var(--surface); }
  .section-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.4rem; }
  h2 { margin: 0 0 0.12rem; font-size: calc(0.86 * var(--ui-font-unit, 1rem)); }
  p { color: var(--ink-soft); font-size: calc(0.78 * var(--ui-font-unit, 1rem)); margin: 0; }
  .entry { min-width: 0; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  .entry:has(.drive-row:hover), .entry:has(.drive-row[aria-expanded="true"]) { border-color: var(--accent); }
  .row-line { display: flex; align-items: center; }
  .row-line .drive-row { flex: 1; min-width: 0; }
  .refresh-drive { flex: none; margin-right: 0.45rem; }
  .drive-row { display: flex; align-items: center; flex-wrap: wrap; gap: 0.3rem 0.55rem; width: 100%; padding: 0.53rem 0.6rem; text-align: left; background: transparent; color: var(--ink); border: 0; border-radius: var(--r-sm); }
  .copy { flex: 1 1 6rem; min-width: 0; overflow-wrap: anywhere; }
  .copy strong, .copy small { display: block; }
  .copy strong { font-size: calc(0.82 * var(--ui-font-unit, 1rem)); }
  .copy small, .status, .action { font-size: calc(0.71 * var(--ui-font-unit, 1rem)); color: var(--ink-soft); }
  .status.live { color: var(--ok); }
  .action { color: var(--accent-ink); white-space: nowrap; }
  .panel { border-top: 1px solid var(--line); }
</style>
