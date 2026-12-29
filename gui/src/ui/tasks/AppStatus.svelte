<script lang="ts">
  import { app } from "../../store.svelte";
  import { notifications } from "../../notifications.svelte";
  import Icon from "./Icon.svelte";
  import { graphFleetDevices } from "../../fleet-groups";
  let { big, warning }: { big: boolean; warning: string | null } = $props();
  type Status = { label: string; icon: string; detail: string; open: () => void };

  const rows = $derived.by(() => {
    const result: Status[] = [];
    const claims = app.claimables.length;
    if (claims)
      result.push({
        label: claims + " ready to claim",
        icon: "claim",
        detail: claims === 1 ? "Review this device" : "Review devices before adding them",
        open: () => app.openClaim(),
      });
    const update = app.localUpdate;
    if (update)
      result.push({
        label: app.restartUpdate ? "Restart to update" : app.stagedUpdate ? "Update ready" : "Update available",
        icon: "download",
        detail: "Review the AllMyStuff update",
        open: () => app.openSettings("updates"),
      });
    if (graphFleetDevices().some(node => app.fleetUpdateTarget(node)))
      result.push({
        label: "Fleet updates",
        icon: "monitorPhone",
        detail: "Review updates in Devices",
        open: () => app.openTask("devices", "fleet-updates"),
      });
    if (warning)
      result.push({
        label: "Set up Always On",
        icon: "always",
        detail: warning,
        open: () => app.openSettings("always_on"),
      });
    if (!notifications.prefs.enabled)
      result.push({
        label: "Set up notifications",
        icon: "bell",
        detail: "Get alerts outside AMS",
        open: () => app.openSettings("notifications"),
      });
    if (!warning)
      result.push({
        label: "Agents",
        icon: "agents",
        detail: "Set up the AllMyStuff skill",
        open: () => app.openTask("agents"),
      });
    return big ? result : result.slice(0, 2);
  });
</script>

<div class="status" class:big class:single={rows.length === 1}>
  <strong><Icon name="performance" size={18} />App Status</strong>
  {#each rows as row}
    <button onclick={row.open} aria-label={row.label === "Agents" ? "Open Agents" : row.label} title={row.detail}>
      <Icon name={row.icon} size={17} />
      <span
        >{row.label}{#if big || rows.length === 1}<small>{row.detail}</small>{/if}</span
      >
      <Icon name="next" size={13} />
    </button>
  {/each}
</div>

<style>
  .status {
    display: flex;
    flex-direction: column;
    height: 100%;
    padding: 0.65em 0.85em 0.32em;
    gap: 0.25em;
  }
  .status.single { justify-content: center; padding-block: .4em; }
  .single button { flex: 0 1 auto; }
  strong,
  button {
    display: flex;
    align-items: center;
    gap: 0.5em;
  }
  strong {
    font-size: 1.05em;
    letter-spacing: -0.02em;
  }
  strong :global(svg),
  button :global(svg:first-child) {
    color: var(--accent-ink);
  }
  button {
    flex: 1;
    min-height: 0;
    background: none;
    border: 0;
    border-radius: 0.55em;
    padding: 0.32em;
    margin: 0 -0.32em;
    font: inherit;
    font-weight: 600;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  button:hover,
  button:focus-visible {
    background: var(--surface-2);
  }
  button + button {
    border-top: 1px solid var(--line);
  }
  button :global(svg) {
    flex: none;
  }
  span {
    min-width: 0;
    flex: 1;
    overflow-wrap: anywhere;
    line-height: 1.18;
  }
  small {
    display: block;
    margin-top: 0.22em;
    font-weight: 400;
    color: var(--ink-soft);
    line-height: 1.25;
  }
  @container widget (max-width: 13em) {
    .status {
      padding: 0.55em 0.65em 0.28em;
      font-size: 0.94em;
    }
    button :global(svg:last-child) {
      display: none;
    }
  }
  @container widget (max-height: 7.2em) {
    .status {
      gap: 0;
      padding: 0.35em 0.65em 0.2em;
      font-size: 0.85em;
    }
    small {
      display: none;
    }
  }
  @container widget (max-height: 13em) {
    .big:not(.single) small {
      display: none;
    }
  }
</style>
