<script lang="ts">
  import { systemLabel } from "../../device-map";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { shortId } from "../../device-presence";
  import { directoryNodes } from "../../device-directory";
  import { fleetGroupForDevice, groupFleetRows, ownFleet } from "../../fleet-groups";
  import { sharingFleetHints } from "../../device-shares";
  import { displayName, isAppNode } from "../../types";
  import Icon from "../tasks/Icon.svelte";

  type View = "All" | "Known" | "Discovered";
  let view = $state<View>("All");
  let search = $state("");
  let expanded = $state("");
  let confirmation = $state<{ ids: string[]; bulk: boolean } | null>(null);
  let busy = $state(false);
  const fleetMesh = $derived(app.meshLabel(app.networks.find(net => app.isFleetMesh(net))));
  const devices = $derived(directoryNodes(app.catalog.nodes, app.ownedFleet?.members ?? [],
    app.rememberedDevices, app.deviceNotes, canonicalNodeId, app.pendingFleetDevices).filter(n => !app.isCecOnlyNode(n)));
  const rows = $derived.by(() => devices.map(node => {
    const id = canonicalNodeId(node.id);
    const saved = app.deviceNotes.get(id);
    const local = node.kind === "this" || app.isMe(node.id);
    const member = app.isFleetMember(node.id);
    const kept = app.rememberedDevices.includes(id);
    const reason = app.deviceRetention(node);
    const pending = app.pendingFleetDevices.has(id);
    const fleet = local || member ? ownFleet() : fleetGroupForDevice(node, devices);
    const group = pending && fleet.key === "unknown" ? {key:"pending", label:"Pending fleet connections"} : fleet;
    const label = app.deviceLabel(node.id, node.label) || app.pendingFleetDevices.get(id) || shortId(id);
    const hostname = node.hostname || saved?.hostname;
    const name = displayName({ label, hostname });
    const nets = node.networks?.length ? node.networks : saved?.networks ?? [];
    const os = systemLabel(node.summary?.os || saved?.os);
    const model = node.summary?.product || saved?.model;
    const version = node.version || saved?.version;
    const kvm = app.isKvm(node);
    const online = local || node.online;
    const detail = os || model || (kvm ? "Hardware KVM" : isAppNode(node) ? "AllMyStuff"
      : member || kept ? "No system details yet" : "Mesh discovery");
    return { node, id, name, group, local, member, pending, kept, reason, online, nets, saved, os, model, version, kvm, detail };
  }).sort((a,b) => Number(b.local) - Number(a.local) || Number(b.online) - Number(a.online)
    || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)));
  const groups = $derived(groupFleetRows(rows, row => row.group));
  const hints = $derived(sharingFleetHints(groups.map(g => ({
    key: g.key, name: g.label, labels: g.rows.map(r => r.name),
  }))));
  const matched = $derived.by(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => !q || [r.name, r.id, r.group.label, r.os, r.model, r.pending ? fleetMesh : "", ...r.nets]
      .some(v => v?.toLowerCase().includes(q)));
  });
  const tabs = $derived({ All: matched, Known: matched.filter(r => r.reason), Discovered: matched.filter(r => !r.reason) });
  const visible = $derived(groupFleetRows(tabs[view], row => row.group));
  const offline = $derived(tabs.Discovered.filter(r => !r.pending && !r.online && !r.node.recentlyConnected));
  const online = $derived(rows.filter(r => r.online).length);
  const waiting = $derived(rows.filter(r => r.pending && !r.online).length);
  const seenTime = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle:"medium", timeStyle:"short" });

  function reset() { expanded = ""; confirmation = null; }
  async function forget() {
    const pending = confirmation;
    confirmation = null;
    if (!pending || busy) return;
    busy = true;
    try {
      if (pending.bulk) await app.forgetDiscoveredDevices(pending.ids);
      else {
        const row = rows.find(r => r.id === pending.ids[0]);
        if (row && !row.local && !row.member && !row.pending && !app.directConnection(row.id)) {
          await app.forgetNode(row.node.id);
        }
      }
    } finally { busy = false; }
  }
  async function copyId(id: string) {
    try { await navigator.clipboard.writeText(id); app.toast("ok", "Device ID copied"); }
    catch { app.toast("warn", "Select the device ID to copy it manually."); }
  }
</script>

<section class="directory" aria-label="Device directory">
  <header>
    <h3>Devices</h3>
    <span class="status live">{online} online</span><span>·</span><span>{rows.length - online - waiting} offline</span>
    {#if waiting}<span>·</span><span class="pending">{waiting} pending</span>{/if}
  </header>
  <input type="search" placeholder="Find a device, fleet, mesh or ID" aria-label="Find a device, fleet, mesh or ID"
    bind:value={search} oninput={reset} />
  <div class="filters">
    {#each ["All", "Known", "Discovered"] as tab}
      <button aria-pressed={view === tab} onclick={() => { view = tab as View; reset(); }}>
        {tab} <span>{tabs[tab as View].length}</span>
      </button>
    {/each}
  </div>
  {#if view === "Discovered"}
    <div class="note">
      <p>These devices share a mesh with you. Save one to remember it here without granting access.</p>
      {#if confirmation?.bulk}
        <p>Forget {confirmation.ids.length} offline {confirmation.ids.length === 1 ? "device" : "devices"}? They can appear again on a shared mesh.</p>
        <div class="actions">
          <button onclick={() => confirmation = null}>Cancel</button>
          <button class="danger" onclick={forget}>Forget offline</button>
        </div>
      {:else if offline.length}
        <button disabled={busy} onclick={() => confirmation = { ids: offline.map(r => r.id), bulk: true }}>
          Forget offline ({offline.length})
        </button>
      {/if}
    </div>
  {:else if view === "Known"}
    <p class="caption">Your devices, saved discoveries and devices linked through sharing, Chat or Support.</p>
  {/if}
  {#each visible as fleet (fleet.key)}
    <section class="fleet" class:mine={fleet.key === "mine"} class:unknown={fleet.key === "unknown"}>
      <h4>
        <Icon name={fleet.key === "unknown" ? "host" : "devices"} size={16}/>
        {fleet.label}{#if hints.has(fleet.key)} · {hints.get(fleet.key)}{/if}
        <span>{fleet.rows.length}</span>
      </h4>
      {#each fleet.rows as r (r.id)}
        {@const open = expanded === r.id}
        <article class:open>
          <div class="line">
            <button class="summary" aria-expanded={open} onclick={() => { expanded = open ? "" : r.id; confirmation = null; }}>
              <span class="icon" class:kvm={r.kvm}><Icon name={r.kvm ? "KVMs" : isAppNode(r.node) || r.member || r.saved ? "remote" : "host"} size={19}/></span>
              <span class="identity">
                <strong title={r.name}>{r.name}</strong>
                <span>{r.pending ? fleetMesh : r.reason || "Discovered"} · {r.detail}</span>
              </span>
              <span class="status" class:live={r.online} class:pending={r.pending && !r.online}>{r.online ? "Online" : r.pending ? "Pending" : "Offline"}</span>
              <span class="arrow"><Icon name="next" size={15}/></span>
            </button>
            {#if !r.reason && !r.pending}
              <button class="save" title="Remember this device without granting access" onclick={() => { app.rememberDevice(r.id); reset(); }}>Save</button>
            {/if}
          </div>
          {#if open}
            <div class="details">
              {#if r.pending}
                <p>Your private mesh sees this device. Its ID is waiting for approval before it can join your fleet.</p>
              {/if}
              <dl>
                {#if !r.pending || r.nets.length}
                  <dt>{r.online ? "Meshes" : "Last known meshes"}</dt>
                  <dd>{#each r.nets as net}<span class="tag">{net}</span>{:else}None reported{/each}</dd>
                {/if}
                {#if !r.online && (!r.pending || r.saved?.seen)}
                  <dt>Last seen</dt>
                  <dd>{r.saved?.seen ? seenTime(r.saved.seen) : "No recorded connection"}</dd>
                {/if}
                {#if r.os || r.model}
                  <dt>System</dt><dd>{[r.os, r.model].filter(Boolean).join(" · ")}</dd>
                {/if}
                {#if r.version}<dt>AllMyStuff</dt><dd>{r.version}</dd>{/if}
                <dt>Device ID</dt><dd><code>{r.id}</code> <button class="copy" onclick={() => copyId(r.id)}>Copy</button></dd>
              </dl>
              {#if confirmation && !confirmation.bulk && confirmation.ids[0] === r.id}
                <p>Forget {r.name}? This ends its sessions and removes its local record{app.isCecCustomer(r.id) || app.cecGrantList.some(g => app.isSameMachine(g.technician, r.id)) ? " and Support access" : ""}. It can appear again on a shared mesh.</p>
                <div class="actions">
                  <button onclick={() => confirmation = null}>Cancel</button>
                  <button class="danger" onclick={forget}>Forget device</button>
                </div>
              {:else}
                <div class="actions">
                  {#if r.online && (isAppNode(r.node) || r.local)}
                    <button disabled={app.isRefreshing(r.node.id)} onclick={() => app.refreshNode(r.node.id)}>
                      <Icon name="refresh" size={14}/>{app.isRefreshing(r.node.id) ? "Refreshing…" : "Refresh details"}
                    </button>
                  {/if}
                  {#if r.member || r.local}
                    <button onclick={() => app.openSettings("fleet")}>Manage fleet</button>
                  {:else}
                    {#if r.kept}
                      <button onclick={() => { app.unrememberDevice(r.id); reset(); }}>Remove from saved</button>
                    {/if}
                    {#if !r.pending && !app.directConnection(r.id)}
                      <button class="danger" disabled={busy} onclick={() => confirmation = { ids: [r.id], bulk: false }}>Forget…</button>
                    {/if}
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        </article>
      {/each}
    </section>
  {:else}
    <p class="empty">{search.trim() ? "No matching devices." : view === "Discovered" ? "No new devices on your meshes." : "No devices here yet."}</p>
  {/each}
</section>

<style>
  .directory {container-type:inline-size;color:var(--ink);font-size:.84rem}
  header,.filters,.line,.summary,.actions,h4,.status,.icon,.arrow {display:flex;align-items:center}
  header {gap:.45rem;padding-right:2rem;color:var(--ink-soft);font-size:.92em;flex-wrap:wrap}
  h3 {margin:0 auto 0 0;color:var(--ink);font-size:1.3rem}
  input {width:100%;box-sizing:border-box;border:1px solid var(--line-strong);border-radius:9px;
    padding:.62rem .8rem;margin:1rem 0 .6rem;background:var(--bg);color:inherit;font:inherit}
  button {background:transparent;color:inherit;border:none;font:inherit;cursor:pointer}
  input:focus,button:focus-visible {outline:2px solid var(--accent);outline-offset:1px}
  button:disabled {opacity:.6;cursor:wait}
  .filters {gap:1.05rem;border-bottom:1px solid var(--line);flex-wrap:wrap}
  .filters button {padding:.35rem .15rem .5rem;border-bottom:2px solid transparent;color:var(--ink-soft);font-weight:600}
  .filters button[aria-pressed=true] {border-color:var(--accent);color:var(--accent-ink)}
  .filters button:hover,.summary:hover strong {color:var(--accent-ink)}
  .filters span,h4 span {font-size:.88em;margin-left:.18rem;color:var(--ink-soft);font-weight:500}
  .note,.caption,.empty,.details p {font-size:.94em;color:var(--ink-soft);line-height:1.5;margin:.75rem 0}
  .note {border-radius:9px;padding:.7rem .8rem;background:var(--surface-2)}
  .note p {margin:0}
  .note p + * {margin-top:.5rem}
  h4 {gap:.45rem;color:var(--lavender, #c2adff);font-size:1em;overflow-wrap:anywhere;margin:1.05rem .3rem .45rem}
  .mine h4 {color:var(--ok)}
  .unknown h4 {color:var(--ink-soft)}
  article {background:var(--surface-2);border:1px solid var(--line);border-radius:11px;margin-bottom:.32rem}
  article:hover {border-color:var(--line-strong)}
  .open {border-color:var(--line-strong);box-shadow:inset 3px 0 var(--accent)}
  .summary {flex:1;text-align:left;gap:.7rem;padding:.65rem .8rem;min-width:0;border-radius:10px}
  .icon {width:2.1rem;height:2.1rem;border-radius:9px;justify-content:center;flex:none;
    background:var(--surface);color:var(--ink-soft);border:1px solid var(--line)}
  .mine .icon {color:var(--accent-ink);background:var(--accent-soft)}
  article .summary .kvm {color:var(--bronze);background:var(--bronze-soft)}
  .identity {flex:1;min-width:0}
  .identity > * {display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
  .open .identity > * {white-space:normal;overflow-wrap:anywhere}
  .identity strong {font-size:1.08em}
  .identity span {color:var(--ink-soft);font-size:.9em;margin-top:.12rem}
  .status {gap:.35rem;color:var(--ink-soft);font-size:.9em;font-variant-numeric:tabular-nums}
  .status::before {content:"";display:block;border-radius:50%;width:.44rem;height:.44rem;background:currentColor}
  .live {color:var(--ok)}
  .pending {color:var(--warn)}
  .arrow {color:var(--ink-soft)}
  .open .arrow {transform:rotate(90deg)}
  .details {border-top:1px solid var(--line);margin:0 .85rem;padding:.75rem 0;overflow-wrap:anywhere}
  dl {display:grid;grid-template-columns:max-content minmax(0,1fr);gap:.45rem 1rem;margin:0;font-size:.95em}
  dt {color:var(--ink-soft)}
  dd {margin:0;user-select:text}
  code {font-size:.93em}
  .copy {color:var(--accent-ink);padding:0 .25rem;font-weight:650}
  .tag {display:inline-block;border:1px solid var(--line-strong);padding:.1rem .44rem;
    border-radius:6px;margin:0 .25rem .1rem 0;background:var(--surface)}
  .actions {flex-wrap:wrap;gap:.4rem;margin-top:.7rem}
  .actions:empty {display:none}
  .actions button,.save,.note button {border:1px solid var(--line-strong);border-radius:8px;font-size:.95em;
    font-weight:600;display:inline-flex;align-items:center;gap:.3rem;background:var(--surface);padding:.38rem .65rem}
  .save {color:var(--accent-ink);margin-right:.6rem}
  .actions .danger {color:var(--danger);margin-left:auto}
  .actions button:hover,.save:hover,.note button:hover {background:var(--accent-soft);border-color:var(--accent)}
  @container (max-width: 390px) {
    .filters {gap:.45rem;font-size:.94em}
    .summary {padding:.55rem;gap:.4rem}
    .icon {display:none}
    dl {grid-template-columns:minmax(0,1fr);gap:.17rem}
    dt:not(:first-child) {margin-top:.35rem}
  }
</style>
