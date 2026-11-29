<script lang="ts">
  import { mappedDrivePath } from "../files-mapped-drives";
  import { app } from "../store.svelte";
  import { displayName } from "../types";
  import DrivePanel from "./DrivePanel.svelte";

  let { onShare }: { onShare: (personId: string, grantId: string) => void } = $props();
  let expanded = $state<string | null>(null);
  const incoming = $derived(app.driveMappings.filter((drive) => drive.direction === "in"));
  const outgoing = $derived(app.driveMappings.filter((drive) => drive.direction === "out"));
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
    {#each incoming as drive (drive.id)}
      {@const mount = drive.status === "mounted" ? mappedDrivePath(drive.mount) : undefined}
      {@const detail = drive.machine + (drive.mount ? " · " + drive.mount : "")}
      {@const key = "incoming:" + drive.id}
      <div class="entry">
        {#if mount}
          <button class="drive-row" onclick={() => app.openFilesWorkspace(true, mount)}>
            {@render row(drive.drive, detail, "Open files", statuses[drive.status], true)}
          </button>
        {:else}
          <button class="drive-row" aria-expanded={expanded === key} onclick={() => toggle(key)}>
            {@render row(drive.drive, detail, "Manage", statuses[drive.status])}
          </button>
          {#if expanded === key}
            <div class="panel"><DrivePanel target={drive.host} /></div>
          {/if}
        {/if}
      </div>
    {:else}
      <p>No drives mapped here.</p>
    {/each}
  </section>

  <section>
    <h2>Shared by you</h2>
    {#each app.sharedDriveGrants as { person, grant } (JSON.stringify([person.id, grant.id]))}
      <div class="entry">
        <button class="drive-row" onclick={() => onShare(person.id, grant.id)}>
          {@render row(grant.label || "Shared folder", person.name, "View share", "Granted", true)}
        </button>
      </div>
    {/each}
    {#each outgoing as drive (drive.id)}
      {@const key = "outgoing:" + drive.id}
      <div class="entry">
        <button class="drive-row" aria-expanded={expanded === key} onclick={() => toggle(key)}>
          {@render row(drive.drive, drive.machine, "Manage", statuses[drive.status], drive.status === "mounted" || drive.status === "shared")}
        </button>
        {#if expanded === key}
          <div class="panel"><DrivePanel target={drive.target} /></div>
        {/if}
      </div>
    {/each}
    {#if !app.sharedDriveGrants.length && !outgoing.length}<p>No drives or folders shared from your devices.</p>{/if}
  </section>

  <section>
    <h2>Available sources</h2>
    {#each app.driveSources as device (device.id)}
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
    {:else}
      <p>Online devices that grant you access to folders appear here.</p>
    {/each}
  </section>
</div>

<style>
  .drives { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr)); align-items: start; gap: 0.8rem; }
  section { display: grid; gap: 0.45rem; min-width: 0; padding: 0.8rem; border: 1px solid var(--line); border-top-color: var(--accent); border-radius: var(--r-md); background: var(--surface); }
  h2 { margin: 0 0 0.12rem; font-size: 0.86rem; }
  p { color: var(--ink-soft); font-size: 0.78rem; margin: 0; }
  .entry { min-width: 0; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); }
  .entry:has(.drive-row:hover), .entry:has(.drive-row[aria-expanded="true"]) { border-color: var(--accent); }
  .drive-row { display: flex; align-items: center; flex-wrap: wrap; gap: 0.3rem 0.55rem; width: 100%; padding: 0.53rem 0.6rem; text-align: left; background: transparent; color: var(--ink); border: 0; border-radius: var(--r-sm); }
  .copy { flex: 1 1 6rem; min-width: 0; overflow-wrap: anywhere; }
  .copy strong, .copy small { display: block; }
  .copy strong { font-size: 0.82rem; }
  .copy small, .status, .action { font-size: 0.71rem; color: var(--ink-soft); }
  .status.live { color: var(--ok); }
  .action { color: var(--accent-ink); white-space: nowrap; }
  .panel { border-top: 1px solid var(--line); }
</style>
