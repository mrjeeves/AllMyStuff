<script lang="ts">
  import { tick } from "svelte";
  import { systemLabel } from "../../device-map";
  import { app, canonicalNodeId } from "../../store.svelte";
  import { shortId } from "../../device-presence";
  import { directoryNodes } from "../../device-directory";
  import { fleetGroupForDevice, groupFleetRows, ownFleet } from "../../fleet-groups";
  import { sharingFleetHints } from "../../device-shares";
  import { displayName, isAppNode } from "../../types";
  import { deviceArt } from "../../device-appearance.svelte";
  import DeviceArt from "../DeviceArt.svelte";
  import Icon from "../tasks/Icon.svelte";

  let { addDevice }: { addDevice: () => void } = $props();
  type View = "mine" | "linked" | "saved" | "discovered";
  let view = $state<View>();
  type Presence = "online" | "offline" | "pending";
  let presence = $state<Presence>();
  let search = $state("");
  let expanded = $state("");
  let folded = $state<string[]>([]);
  let confirmation = $state<{ ids: string[]; bulk: boolean } | null>(null);
  let busy = $state(false);
  const fleetMesh = $derived(app.meshLabel(app.networks.find(net => app.isFleetMesh(net))));
  const devices = $derived(directoryNodes(app.catalog.nodes, app.ownedFleet?.members ?? [],
    app.rememberedDevices, app.deviceNotes, canonicalNodeId, app.pendingFleetDevices).filter(n => !app.isCecOnlyNode(n)));
  const offers = $derived(new Set(app.nearbyClaimables.map(n => n.id)));
  const rows = $derived.by(() => devices.map(node => {
    const id = canonicalNodeId(node.id);
    const saved = app.deviceNotes.get(id);
    const local = node.kind === "this" || app.isMe(node.id);
    const member = app.isFleetMember(node.id);
    const kept = app.rememberedDevices.includes(id);
    const reason = app.deviceRetention(node);
    const pending = app.pendingFleetDevices.has(id);
    const fleet = local || member ? ownFleet() : fleetGroupForDevice(node, devices);
    const mine = fleet.key === "mine";
    const ready = !pending && !mine && offers.has(node.id) && app.canReviewClaim(node.id) && !app.nearbyClaimBlockReason;
    const group = pending ? {key:"pending", label:"Waiting for approval"}
      : ready ? {key:"offers", label:"Ready to claim"} : fleet;
    const label = app.deviceLabel(node.id, node.label) || app.pendingFleetDevices.get(id) || shortId(id);
    const hostname = node.hostname || saved?.hostname;
    const name = displayName({ label, hostname });
    const nets = node.networks?.length ? node.networks : saved?.networks ?? [];
    const os = systemLabel(node.summary?.os || saved?.os);
    const model = node.summary?.product || saved?.model;
    const version = node.version || saved?.version;
    const kvm = app.isKvm(node);
    const online = local ? app.backendConnected : !!node.online;
    const detail = os || model || (kvm ? "Hardware KVM" : isAppNode(node) ? "AllMyStuff"
      : member || kept ? "No system details yet" : "Mesh discovery");
    // These are directory filters only. Retention, claiming and access all use
    // the original store checks, including while the directory is open.
    const link = reason === "Ready to claim" || reason === "Saved by you" ? null : reason;
    const linked = !mine && (pending || !!link);
    const discovered = !mine && !kept && !linked;
    const role = member && app.fleetRoleOf(node.id);
    const why = pending ? "Pending approval" : local ? "This device" : role ? role[0].toUpperCase() + role.slice(1)
      : ready ? "Ready to claim" : link || (kept ? "Saved by you" : "Discovered");
    const subtitle = pending ? fleetMesh || "Fleet request" : ready ? detail
      : discovered && nets.length ? [detail, nets[0]].join(" · ") : [why, detail].join(" · ");
    return { node, id, name, group, fleet, local, member, pending, kept, reason, online, nets, saved, os, model, version, subtitle,
      mine, linked, discovered, ready, why };
  }).sort((a,b) => Number(b.local) - Number(a.local) || Number(b.online) - Number(a.online)
    || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)));
  const groups = $derived(groupFleetRows(rows, row => row.group));
  const hints = $derived(sharingFleetHints(groups.map(g => ({
    key: g.key, name: g.label, labels: g.rows.map(r => r.name),
  }))));
  const matched = $derived.by(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(r => !q || [r.name, r.id, r.fleet.label, r.why, r.os, r.model, r.version, r.pending ? fleetMesh : "", ...r.nets]
      .some(v => v?.toLowerCase().includes(q)));
  });
  const scopes = $derived([
    {id:"mine", label:app.inFleet ? "Your fleet" : "Your devices", icon:"monitorPhone", color:"#009eaa", items:matched.filter(r => r.mine)},
    {id:"linked", label:"Connections", icon:"users", color:"#8052de", items:matched.filter(r => r.linked)},
    {id:"saved", label:"Saved", icon:"pin", color:"#c2730b", items:matched.filter(r => r.kept)},
    {id:"discovered", label:"Discovered", icon:"wifi", color:"#207ded", items:matched.filter(r => r.discovered)},
  ] as const);
  const selected = $derived(scopes.find(s => s.id === view));
  const scope = $derived(selected?.items ?? matched);
  const byPresence = $derived({
    online: scope.filter(r => r.online && !r.pending),
    pending: scope.filter(r => r.pending),
    offline: scope.filter(r => !r.online && !r.pending),
  });
  const statuses: Presence[] = ["online", "pending", "offline"];
  const results = $derived(presence ? byPresence[presence] : scope);
  const visible = $derived(groupFleetRows(results, row => row.group,
    group => group.key === "offers" ? 0 : group.key === "pending" ? 1 : group.key === "mine" ? 2 : group.key === "unknown" ? 4 : 3));
  const removable = $derived(results.filter(r => !r.online && !r.pending && !r.reason && !r.node.recentlyConnected));
  const seenTime = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle:"medium", timeStyle:"short" });

  function reset() { expanded = ""; confirmation = null; folded = []; }
  function choose(id?: View) { view = id; presence = undefined; reset(); }
  async function toggleDevice(id: string, button: HTMLButtonElement) {
    expanded = expanded === id ? "" : id;
    confirmation = null;
    if (!expanded) return;
    await tick();
    const row = button.closest("article");
    if (row && expanded === id) {
      const viewport = row.closest(".content")?.clientHeight ?? innerHeight;
      row.scrollIntoView({block:row.clientHeight > viewport ? "start" : "nearest"});
    }
  }
  function startAdding() { if (app.appWindow !== "settings") app.settingsOpen = false; addDevice(); }
  function review(id: string) {
    if (app.nearbyClaimBlockReason || !app.canReviewClaim(id) || !offers.has(id) || app.isSendingClaim(id)) return;
    if (!app.inFleet && !app.browserWorkspace) return startAdding();
    app.openClaim(id);
    if (app.claimSheet && app.appWindow !== "settings") app.settingsOpen = false;
  }
  async function forget() {
    const pending = confirmation;
    confirmation = null;
    if (!pending || busy) return;
    busy = true;
    try {
      if (pending.bulk) {
        const stillOffline = new Set(removable.map(r => r.id));
        await app.forgetDiscoveredDevices(pending.ids.filter(id => stillOffline.has(id)));
      } else {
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
    <h3>Device directory</h3>
    <button class="btn primary add" onclick={startAdding}><Icon name="add" size={17}/> Add device</button>
  </header>
  <label class="search">
    <Icon name="search" size={18}/>
    <input type="search" placeholder="Find a device, fleet, mesh or ID" aria-label="Find a device, fleet, mesh or ID"
      bind:value={search} oninput={reset} />
  </label>
  <div class="filters" role="group" aria-label="Filter devices">
    {#each scopes as item}
      <button style:--tone={item.color} aria-pressed={view === item.id}
        onclick={() => choose(view === item.id ? undefined : item.id)}>
        <span class="symbol"><Icon name={item.icon} size={19}/></span>
        <span>{item.label}</span><b>{item.items.length}</b>
      </button>
    {/each}
  </div>
  <div class="overview">
    <h4>{selected?.label ?? (search.trim() ? "Results" : "All devices")}</h4>
    {#if selected || presence}<button class="clear" onclick={() => choose()}>Show all</button>{/if}
    <div class="counts" role="group" aria-label="Filter by status">
      {#each statuses as status}
        {#if status !== "pending" || byPresence.pending.length || presence === status}
          <button class:live={status === "online"} class:pending={status === "pending"}
            aria-pressed={presence === status} onclick={() => { presence = presence === status ? undefined : status; reset(); }}>
            {byPresence[status].length} {status}
          </button>
        {/if}
      {/each}
    </div>
  </div>
  {#if view === "discovered"}
    <div class="note">
      {#if confirmation?.bulk}
        <p>Forget {confirmation.ids.length} offline {confirmation.ids.length === 1 ? "device" : "devices"}? They can appear again on a shared mesh.</p>
        <div class="actions">
          <button onclick={() => confirmation = null}>Cancel</button>
          <button class="danger" onclick={forget}>Forget offline</button>
        </div>
      {:else}
        <p>Save a device to remember it here without giving it access.</p>
        {#if removable.length}
          <button disabled={busy} onclick={() => confirmation = { ids: removable.map(r => r.id), bulk: true }}>
            <Icon name="trash" size={15}/> Forget offline ({removable.length})
          </button>
        {/if}
      {/if}
    </div>
  {:else if view === "saved"}
    <p class="caption">Devices you’ve saved here. Removing one from this list keeps its access unchanged.</p>
  {:else if view === "linked"}
    <p class="caption">Devices linked through sharing, Support or a session, and pending fleet requests.</p>
  {/if}
  {#each visible as fleet (fleet.key)}
    {@const collapsed = folded.includes(fleet.key)}
    {@const offerGroup = fleet.key === "offers"}
    {@const pending = fleet.key === "pending"}
    {@const other = fleet.key === "unknown"}
    <section class="fleet" class:mine={fleet.key === "mine"} class:offers={offerGroup} class:pending class:other>
      <h5>
        <button aria-expanded={!collapsed} onclick={() => {
          folded = collapsed ? folded.filter(key => key !== fleet.key) : [...folded, fleet.key];
          if (fleet.rows.some(r => r.id === expanded)) { expanded = ""; confirmation = null; }
        }}>
          <Icon name={offerGroup ? "claim" : pending ? "recent" : other ? "wifi" : "devices"} size={18}/>
          <span>{other ? "Other devices" : fleet.label}{#if hints.has(fleet.key)} · {hints.get(fleet.key)}{/if}</span>
          <b>{fleet.rows.length}</b>
          <span class="arrow"><Icon name="next" size={16}/></span>
        </button>
      </h5>
      {#each collapsed ? [] : fleet.rows as r (r.id)}
        {@const open = expanded === r.id}
        <article class:open class:offline={!r.online && !r.pending}>
          <div class="line">
            <button class="summary" aria-expanded={open} onclick={e => toggleDevice(r.id, e.currentTarget)}>
              <span class="art">
                <DeviceArt art={deviceArt(r.node)}/>
                <i class:live={r.online && !r.pending} class:pending={r.pending}></i>
              </span>
              <span class="identity">
                <strong title={r.name}>{r.name}</strong>
                <span>{r.subtitle}</span>
              </span>
              {#if !r.pending && !r.online && r.saved?.seen}
                <span class="context">Last seen {seenTime(r.saved.seen)}</span>
              {:else if r.online && !r.discovered && r.node.networks?.length}
                <span class="context">{r.node.networks.join(" · ")}</span>
              {/if}
              <span class="status" class:live={r.online && !r.pending} class:pending={r.pending}>
                {r.pending ? "Pending" : r.online ? "Online" : "Offline"}
              </span>
              <span class="arrow"><Icon name="next" size={16}/></span>
            </button>
            {#if r.ready}
              <button class="review" disabled={app.isSendingClaim(r.node.id)} aria-label="Review {r.name}"
                onclick={() => review(r.node.id)}>Review</button>
            {:else if !r.reason && !r.pending}
              <button class="save" title="Remember this device without granting access" aria-label="Save {r.name}"
                onclick={() => { app.rememberDevice(r.id); reset(); }}><Icon name="pin" size={14}/> Save</button>
            {/if}
          </div>
          {#if open}
            <div class="details">
              {#if r.pending}
                <p>Your private mesh sees this device. Its ID is waiting for approval before it can join your fleet.</p>
              {/if}
              <dl>
                {#if (r.ready || r.pending) && r.fleet.key !== "unknown"}
                  <dt>Fleet</dt><dd>{r.fleet.label}</dd>
                {/if}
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
                  {#if r.local}
                    <button onclick={() => app.openSettings("device")}><Icon name="settings" size={15}/> This Device</button>
                  {:else if r.online && !r.pending && !r.ready}
                    <button onclick={() => app.focusNode(r.node.id)}><Icon name="devices" size={15}/> View in Devices</button>
                  {/if}
                  {#if r.online && (isAppNode(r.node) || r.local)}
                    <button disabled={app.isRefreshing(r.node.id)} onclick={() => app.refreshNode(r.node.id)}>
                      <Icon name="refresh" size={14}/>{app.isRefreshing(r.node.id) ? "Refreshing…" : "Refresh details"}
                    </button>
                  {/if}
                  {#if r.member || r.local}
                    <button onclick={() => app.openSettings("fleet")}><Icon name="mesh" size={15}/> Manage fleet</button>
                  {/if}
                  {#if r.kept}
                    <button onclick={() => { app.unrememberDevice(r.id); reset(); }}>Remove from saved</button>
                  {/if}
                  {#if !r.member && !r.local && !r.pending && !app.directConnection(r.id)}
                    <button class="danger" disabled={busy} onclick={() => confirmation = { ids: [r.id], bulk: false }}>Forget…</button>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        </article>
      {/each}
    </section>
  {:else}
    <div class="empty">
      <Icon name={search.trim() ? "search" : selected?.icon ?? "monitorPhone"} size={30}/>
      <strong>{search.trim() ? "No matching devices." : presence ? "No " + presence + " devices here." : view === "discovered" ? "No new devices on your meshes." : view === "saved" ? "No saved devices yet." : "No devices here yet."}</strong>
      {#if search.trim() || presence || view}
        <button class="clear" onclick={() => { search = ""; choose(); }}>Show all devices</button>
      {/if}
    </div>
  {/each}
</section>

<style>
  .directory { container-type:inline-size; color:var(--ink); font-size:.9rem; }
  h3,h4,h5,p { margin:0; }
  h3 { font-size:1.5rem; letter-spacing:-.035em; }
  h4 { font-size:1.12rem; letter-spacing:-.02em; }
  header,.search,.overview,.counts,.note,.actions,.line,button { display:flex; align-items:center; gap:.6rem; }
  header,.overview,.actions,.note { flex-wrap:wrap; }
  header,.note { justify-content:space-between; }
  :where(button:not(.btn)) { background:transparent; color:inherit; border:none; padding:0; font:inherit; text-align:start; cursor:pointer; }
  button:disabled { opacity:.6; cursor:wait; }
  button:focus-visible,.search:focus-within { outline:2px solid var(--accent); outline-offset:-2px; }
  .add { gap:.35rem; font-size:.87rem; min-height:44px; }
  .search { padding:0 .9rem; margin:.9rem 0 .65rem; background:var(--bg); border-radius:.8rem; border:1px solid var(--line-strong); color:var(--ink-soft); }
  input { flex:1; min-width:0; border:0; background:none; color:var(--ink); padding:.7rem 0; font:inherit; outline:none; }
  input::placeholder { color:var(--ink-soft); }
  .filters { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:.55rem; }
  .filters button {
    display:grid; grid-template-columns:auto 1fr; gap:.38rem; border-radius:.95rem; padding:.8rem .9rem;
    font-size:.9rem; font-weight:600; background:var(--surface); border:1px solid var(--line-strong);
  }
  .symbol { width:1.95rem; height:1.95rem; display:grid; place-items:center; border-radius:.6rem;
    color:white; background:linear-gradient(#ffffff22,transparent 85%),var(--tone); box-shadow:inset 0 1px #ffffff33; }
  .filters b { grid-area:1 / 2; justify-self:end; font-size:1.45rem; font-variant-numeric:tabular-nums; }
  .filters span:nth-child(2) { grid-column:1/-1; }
  .filters button:hover { background:var(--surface-2); }
  .filters button[aria-pressed=true] { border-color:var(--tone); background:color-mix(in srgb,var(--tone) 25%,var(--surface)); box-shadow:inset 0 0 0 1px var(--tone); }
  .overview { margin:1rem .1rem .55rem; gap:.3rem .8rem; }
  .counts { margin-left:auto; gap:.35rem; flex-wrap:wrap; font-size:.8rem; font-variant-numeric:tabular-nums; font-weight:600; color:var(--ink-soft); }
  .counts button { gap:.3rem; border-radius:1rem; padding:.32rem .55rem; border:1px solid var(--line-strong); background:var(--surface); }
  .counts button[aria-pressed=true],.counts button:hover { background:var(--accent-soft); border-color:var(--accent); color:var(--accent-ink); }
  .live { color:var(--ok); }
  .counts .pending,.status.pending,.art .pending { color:var(--warn); }
  button.clear,button.copy { color:var(--accent-ink); font-size:.83rem; font-weight:600; padding:.4rem .2rem; }
  .caption,.note,.details p,.empty { font-size:.84rem; line-height:1.45; color:var(--ink-soft); margin:.4rem 0 .75rem; }
  .note { border-radius:.8rem; padding:.65rem .85rem; background:var(--surface); }
  .empty { display:grid; justify-items:center; gap:.6rem; padding:2rem .7rem; }
  .fleet { --hue:#bbabff; overflow:clip; margin-bottom:1rem; background:var(--bg); border:1px solid var(--line-strong); border-radius:1rem; }
  .fleet.mine { --hue:#69d7ed; }
  .fleet.other { --hue:var(--ink-soft); }
  .fleet.pending { --hue:var(--warn); }
  .fleet.offers { --hue:var(--ok); border-color:color-mix(in srgb,var(--ok) 38%,var(--line)); }
  h5 { background:linear-gradient(105deg,color-mix(in srgb,var(--hue) 14%,transparent),transparent),var(--surface); font-size:.91rem; }
  h5 button { color:var(--hue); padding:.64rem 1rem; width:100%; min-height:44px; font-weight:650; overflow-wrap:anywhere; }
  h5 b { padding:.08rem .5rem; background:var(--bg); font-size:.76rem; border-radius:1rem; }
  h5 .arrow { margin-left:auto; }
  .summary:hover,h5 button:hover { background:color-mix(in srgb,var(--hue) 6%,transparent); }
  article { border-top:1px solid var(--line); }
  article.open { background:var(--surface); }
  .line { gap:0; }
  .summary { flex:1; gap:.9rem; padding:.7rem 1rem; min-width:0; }
  article { scroll-margin-block:.6rem; }
  .art { position:relative; flex:none; width:2.62rem; height:2.25rem; }
  .art i { position:absolute; bottom:-2px; right:-3px; width:.69rem; height:.69rem; border-radius:50%; background:currentColor; box-shadow:0 0 0 2px var(--bg); }
  .offline .art { color:var(--ink-faint); }
  .offline .art :global(svg) { filter:grayscale(.85); opacity:.7; }
  .identity { flex:1; min-width:0; }
  .identity > * { display:block; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
  .open .identity > * { white-space:normal; overflow-wrap:anywhere; }
  .identity strong { font-size:.95rem; font-weight:650; }
  .identity span { color:var(--ink-soft); font-size:.8rem; margin-top:.16rem; }
  .status { font-size:.8rem; font-weight:550; }
  .context { max-width:32%; color:var(--ink-soft); font-size:.79rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  @container (max-width: 42rem) { .context { display:none; } }
  .offline .status,.arrow { color:var(--ink-soft); }
  .arrow { display:flex; }
  [aria-expanded=true] .arrow { transform:rotate(90deg); }
  .details { border-top:1px solid var(--line); margin:0 1rem; padding:.85rem 0; overflow-wrap:anywhere; }
  dl { display:grid; grid-template-columns:max-content minmax(0,1fr); gap:.5rem 1.1rem; margin:0; font-size:.86rem; align-items:baseline; }
  dt { color:var(--ink-soft); }
  dd { margin:0; user-select:text; }
  code { font-size:.94em; }
  button.copy { display:inline-flex; }
  .tag { display:inline-block; border:1px solid var(--line-strong); padding:.1rem .44rem; border-radius:.4rem; margin:0 .25rem .1rem 0; background:var(--surface-2); }
  .actions { gap:.4rem; margin-top:.7rem; }
  .actions:empty { display:none; }
  .actions button,.line .save,.line .review,.note button { border:1px solid var(--line-strong); border-radius:1.2rem; font-size:.83rem;
    font-weight:600; gap:.35rem; background:var(--surface-2); padding:.48rem .75rem; }
  .line .save,.line .review { color:var(--accent-ink); margin-right:.8rem; }
  .line .review { background:var(--accent-soft); border-color:var(--accent); }
  .actions .danger { color:var(--danger); margin-left:auto; }
  .actions button:hover,.line .save:hover,.line .review:hover,.note button:hover { background:var(--accent-soft); border-color:var(--accent); }
  @container (max-width: 31rem) {
    h3 { font-size:1.22rem; }
    .add { font-size:.82rem; padding:.55rem .7rem; }
    .search { margin-top:.65rem; }
    input { font-size:16px; }
    .filters { grid-template-columns:repeat(2,minmax(0,1fr)); gap:.46rem; }
    .filters button { grid-template-columns:auto 1fr auto; gap:.4rem; padding:.62rem; border-radius:.8rem; font-size:.8rem; }
    .filters .symbol { width:1.65rem; height:1.65rem; border-radius:.45rem; }
    .filters span:nth-child(2),.filters b { grid-area:auto; }
    .filters b { font-size:1rem; }
    h5 button { padding:.55rem .8rem; }
    .overview { margin-top:.68rem; }
    .summary { padding:.74rem .8rem; gap:.7rem; }
    .art { width:2.2rem; height:2rem; }
    .line .status { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
    .offline .status,.pending .status { position:static; width:auto; height:auto; clip-path:none; }
    .line .save,.line .review { margin-right:.6rem; padding:.55rem .65rem; }
    .line .save :global(svg) { display:none; }
    dl { grid-template-columns:minmax(0,1fr); gap:.17rem; }
    dt:not(:first-child) { margin-top:.35rem; }
  }
  @container (max-width: 20rem) {
    .filters button { grid-template-columns:auto 1fr; }
    .filters span:nth-child(2) { grid-column:1/-1; }
    .filters b { grid-area:1 / 2; }
    .summary { padding:.7rem .55rem; gap:.45rem; }
  }
</style>
