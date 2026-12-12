<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { groupFleetRows, sharingConnectionGroup } from "../fleet-groups";
  import { app, type SharePartner } from "../store.svelte";
  import { displayName, mediaColor, MEDIA } from "../types";

  let { partnerId, selectedGrant }: { partnerId?: string; selectedGrant?: string } = $props();
  const fleets = $derived(groupFleetRows(app.sharePartners
    .filter(partner => !partnerId || partner.person.id === partnerId)
    .map((partner) => ({ partner, ...sharingConnectionGroup(partner.person) }))
    .sort((a, b) => Number(a.deviceScoped) - Number(b.deviceScoped)), (row) => row.group));

  let open = $state<string[]>([]);
  function toggle(fleetKey: string) {
    open = open.includes(fleetKey) ? open.filter((key) => key !== fleetKey) : [...open, fleetKey];
  }

  function fleetHeadingId(fleetKey: string) {
    return `sharing-fleet-${encodeURIComponent(fleetKey)}`;
  }

  function partnerHeadingId(personId: string) {
    return `sharing-partner-${encodeURIComponent(personId)}`;
  }

  function outgoingGrantId(personId: string, grantId: string) {
    return `${partnerHeadingId(personId)}-grant-${encodeURIComponent(grantId)}`;
  }

  export async function showPartner(personId: string, grantId?: string, focus = true) {
    const fleet = fleets.find((group) => group.rows.some(({ partner }) => partner.person.id === personId));
    if (!fleet) return;
    if (!open.includes(fleet.key)) open = [...open, fleet.key];
    // Updating the Tasks detail pane while typing must leave focus on search.
    if (!focus) return;
    await tick();
    const grant = grantId ? document.getElementById(outgoingGrantId(personId, grantId)) : null;
    const destination = grant ?? document.getElementById(partnerHeadingId(personId))
      ?? document.getElementById(fleetHeadingId(fleet.key));
    destination?.focus({ preventScroll: true });
    destination?.scrollIntoView({ block: "nearest" });
  }

  function groupGrants(grants: SharePartner["grants"]) {
    const groups = new Map<string, { key: string; label: string; rows: SharePartner["grants"] }>();
    for (const row of grants) {
      const sourceId = row.grant.capability?.split(":", 1)[0] ?? "";
      const device = sourceId ? app.machineByAnyId(sourceId) : undefined;
      const key = device?.id ?? sourceId;
      const label = device ? displayName(device) : sourceId ? `Device ${sourceId.slice(0, 10)}` : "General grants";
      const group = groups.get(key) ?? { key, label, rows: [] };
      group.rows.push(row);
      groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
  }

  // Two-step confirm for "stop sharing" (the Fleet pattern).
  let armed = $state<string | null>(null);
  let armTimer: ReturnType<typeof setTimeout>;
  onDestroy(() => clearTimeout(armTimer));

  function stopSharing(personId: string) {
    clearTimeout(armTimer);
    if (armed === personId) {
      armed = null;
      app.stopSharingWith(personId);
    } else {
      armed = personId;
      armTimer = setTimeout(() => (armed = null), 3500);
    }
  }
</script>

{#snippet grantList(partner: SharePartner, outgoing: boolean, partnerDeviceId?: string)}
  {@const grants = outgoing ? partner.sharedByYou : partner.sharedWithYou}
  {#if grants.length === 0}
    <p class="muted">
      {outgoing ? "Nothing from your devices is shared with them." : "They aren't sharing anything from their devices with you."}
    </p>
  {:else}
    {#each groupGrants(grants) as group (group.key)}
      <div class="grant-group">
        {#if group.key !== partnerDeviceId}
          <p class="grant-source">{group.label}</p>
        {/if}
        <ul class="grants" aria-label={group.label}>
          {#each group.rows as { node: holder, grant: g } (g.id)}
            <li id={outgoing ? outgoingGrantId(partner.person.id, g.id) : undefined} class:chosen={g.id === selectedGrant} tabindex="-1">
              <span class="g-dot" style="background: {mediaColor(g.media)}"></span>
              <span class="g-label">{g.label || `${g.role} ${MEDIA[g.media].label}`}</span>
              {#if outgoing}
                <button class="revoke" title="Take this back" onclick={() => app.revokeGrant(holder.id, g.id)}>✕</button>
              {:else}
                <span class="received">available to you</span>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/each}
  {/if}
{/snippet}

<section class="connections" aria-labelledby="sharing-connections-title">
  <h2 id="sharing-connections-title">Sharing connections</h2>
  {#if fleets.length === 0}
    <p class="empty">No sharing connections yet.</p>
  {:else}
    <ul class="partners">
      {#each fleets as fleet (fleet.key)}
        {@const expanded = open.includes(fleet.key)}
        {@const standalone = fleet.key.startsWith("device:")}
        {@const devices = new Set(fleet.rows.flatMap(({ partner }) => partner.nodes.map((node) => node.id))).size}
        {@const outgoing = fleet.rows.reduce((count, { partner }) => count + partner.sharedByYou.length, 0)}
        {@const incoming = fleet.rows.reduce((count, { partner }) => count + partner.sharedWithYou.length, 0)}
        {@const headingId = fleetHeadingId(fleet.key)}
        <li class="partner" data-fleet={fleet.key}>
          <button class="p-head" id={headingId} onclick={() => toggle(fleet.key)}
            aria-expanded={expanded} aria-controls={expanded ? headingId + "-details" : undefined}>
            <span class="chev" class:open={expanded} aria-hidden="true">▸</span>
            <span class="p-avatar" aria-hidden="true">{standalone ? "💻" : "🧑"}</span>
            <span class="p-name">{fleet.label}</span>
            <span class="p-sums">
              <span class="sum">{devices} device{devices === 1 ? "" : "s"}</span>
              <span class="sum out" class:none={outgoing === 0}>
                ↑ {outgoing} shared by you
              </span>
              <span class="sum in" class:none={incoming === 0}>
                ↓ {incoming} shared with you
              </span>
            </span>
          </button>

          {#if expanded}
            <div class="p-body" id={headingId + "-details"}>
              {#each fleet.rows as { partner, device, deviceScoped } (partner.person.id)}
                {@const scopeDevice = deviceScoped ? device : undefined}
                {@const name = scopeDevice ? displayName(scopeDevice) : partner.person.name}
                {@const showScope = (deviceScoped && !standalone) || fleet.rows.length > 1}
                {@const headingLevel = showScope ? "h4" : "h3"}
                <div class="share-scope">
                  {#if showScope}
                    <h3 class="scope-heading" id={partnerHeadingId(partner.person.id)} tabindex="-1">{deviceScoped ? name : "Fleet sharing"}</h3>
                  {/if}
                  {#if !scopeDevice || partner.nodes.length > 1}
                    <div class="p-block">
                      <svelte:element this={headingLevel} class="block-heading">Their devices</svelte:element>
                      <ul class="nodes">
                        {#each partner.nodes as node (node.id)}
                          <li>
                            <span class="n-dot" class:on={node.online}></span>
                            <span class="n-name">{displayName(node)}</span>
                          </li>
                        {/each}
                      </ul>
                    </div>
                  {/if}

                  <div class="p-block">
                    <svelte:element this={headingLevel} class="block-heading"><span class="direction out">↑</span> You share with them</svelte:element>
                    {@render grantList(partner, true, scopeDevice?.id)}
                  </div>

                  <div class="p-block">
                    <svelte:element this={headingLevel} class="block-heading"><span class="direction in">↓</span> They share with you</svelte:element>
                    {@render grantList(partner, false, scopeDevice?.id)}
                  </div>

                  <div class="p-actions">
                    <button
                      class="btn small stop"
                      class:armed={armed === partner.person.id}
                      title="Rescind this sharing connection"
                      onclick={() => stopSharing(partner.person.id)}
                    >
                      {armed === partner.person.id ? "Stop sharing: sure?" : `Stop sharing with ${name}`}
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .connections h2 { margin: 0 0 0.6rem; font-size: calc(1 * var(--ui-font-unit, 1rem)); }
  .empty {
    margin: 0;
    color: var(--ink-soft);
    font-size: calc(0.86 * var(--ui-font-unit, 1rem));
  }
  .partners {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .partner {
    border: 1px solid var(--line);
    border-radius: var(--r-md, 10px);
    overflow: hidden;
  }
  .p-head {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    width: 100%;
    border: none;
    background: var(--surface);
    padding: 0.65rem 0.8rem;
    text-align: left;
    cursor: pointer;
  }
  .p-head:hover {
    background: var(--surface-2);
  }
  .p-head:focus-visible, .grants li:focus, .grants li.chosen, .scope-heading:focus {
    outline: 2px solid var(--c-share-ink);
    outline-offset: -2px;
  }
  .chev {
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
    color: var(--ink-faint);
    transition: transform 0.12s ease;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .p-avatar {
    font-size: calc(1.15 * var(--ui-font-unit, 1rem));
  }
  .p-name {
    font-weight: 700;
    font-size: calc(0.92 * var(--ui-font-unit, 1rem));
  }
  .p-sums {
    margin-left: auto;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.35rem;
  }
  .sum {
    font-size: calc(0.68 * var(--ui-font-unit, 1rem));
    font-weight: 650;
    background: var(--surface-2);
    color: var(--ink-soft);
    border-radius: var(--r-pill);
    padding: 0.12rem 0.5rem;
  }
  .sum.none {
    color: var(--ink-faint);
  }
  .sum.out:not(.none) {
    color: var(--c-share-ink);
    background: var(--c-share-soft);
  }
  .sum.in:not(.none) {
    color: var(--ok);
    background: var(--ok-soft);
  }
  .p-body {
    border-top: 1px solid var(--line);
    padding: 0.7rem 0.9rem 0.8rem;
    background: var(--surface);
  }
  .p-block + .p-block {
    margin-top: 0.7rem;
  }
  .share-scope + .share-scope {
    border-top: 1px solid var(--line);
    margin-top: 0.8rem;
    padding-top: 0.8rem;
  }
  .scope-heading {
    margin: 0 0 0.55rem;
    font-size: calc(0.88 * var(--ui-font-unit, 1rem));
  }
  .block-heading {
    margin: 0 0 0.4rem;
    font-size: calc(0.74 * var(--ui-font-unit, 1rem));
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-faint);
    font-weight: 700;
  }
  .grant-group + .grant-group { margin-top: 0.4rem; }
  .grant-source {
    margin: 0 0 0.2rem;
    color: var(--ink-soft);
    font-size: calc(0.75 * var(--ui-font-unit, 1rem));
    font-weight: 650;
    overflow-wrap: anywhere;
  }
  .direction {
    display: inline-grid;
    place-items: center;
    width: 1.15rem;
    height: 1.15rem;
    margin-right: 0.18rem;
    border-radius: 50%;
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
  }
  .direction.out {
    color: var(--c-share-ink);
    background: var(--c-share-soft);
  }
  .direction.in {
    color: var(--ok);
    background: var(--ok-soft);
  }
  .nodes,
  .grants {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .nodes li,
  .grants li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    background: var(--surface-2);
    border-radius: var(--r-sm);
    padding: 0.38rem 0.55rem;
    font-size: calc(0.82 * var(--ui-font-unit, 1rem));
  }
  .n-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--line-strong);
    flex-shrink: 0;
  }
  .n-dot.on {
    background: var(--ok);
  }
  .n-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .g-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .g-label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .received {
    flex-shrink: 0;
    color: var(--ok);
    font-size: calc(0.66 * var(--ui-font-unit, 1rem));
    font-weight: 700;
  }
  .revoke {
    border: none;
    background: transparent;
    color: var(--ink-faint);
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    font-size: calc(0.72 * var(--ui-font-unit, 1rem));
  }
  .revoke:hover {
    background: var(--danger-soft);
    color: var(--danger);
  }
  .muted {
    color: var(--ink-faint);
    font-size: calc(0.8 * var(--ui-font-unit, 1rem));
    margin: 0.2rem 0 0.3rem;
    line-height: 1.45;
  }
  .p-actions {
    margin-top: 0.8rem;
    display: flex;
    justify-content: flex-end;
  }
  .stop {
    color: var(--danger);
    border-color: oklch(0.7 0.19 14 / 0.4);
  }
  .stop:hover,
  .stop.armed {
    background: var(--danger-soft);
  }
</style>
