<script lang="ts">
  import { onMount, tick } from "svelte";
  import { app } from "../../store.svelte";
  import { appVersion, isMobile, isTauri } from "../../tauri";
  import { displayName, humanBytes, MEDIA } from "../../types";
  import Icon from "./Icon.svelte";
  import LocalToolboxCard from "../LocalToolboxCard.svelte";
  import BrowserHealth from "../BrowserHealth.svelte";
  import NotificationHistory from "../NotificationHistory.svelte";

  let draft = $state<string | null>(null);
  let field = $state<HTMLInputElement>();
  let saving = $state(false);
  let copied = $state(false);
  let version = $state("");
  let rebootArmed = $state(false);
  let rebootTimer: ReturnType<typeof setTimeout>;
  let copyTimer: ReturnType<typeof setTimeout>;

  const hasToolbox = isTauri() && !isMobile();
  const node = $derived(app.localNode);
  const hostname = $derived(node?.hostname?.trim());
  const name = $derived(app.identity?.label?.trim() || node?.label || hostname || "This device");
  const specs = $derived(node?.summary);
  const info = $derived([
    ["Operating system", specs?.os],
    ["Model", specs?.product],
    ["Processor", specs?.cpu],
    ["Memory", specs?.ram_bytes ? humanBytes(specs.ram_bytes) : ""],
    ["AllMyStuff", version || node?.version],
  ].filter(([, value]) => !!value));
  const deviceId = $derived(app.identity?.device_id);
  const onlinePeers = $derived(
    app.catalog.nodes.filter(
      (peer) => !app.isMe(peer.id) && peer.online && !app.isCecOnlyNode(peer),
    ),
  );
  const connections = $derived.by(() => {
    if (!node) return [];
    return app.catalog.routes.flatMap((route) => {
      const from = app.capabilityForDisplay(route.from);
      const to = app.capabilityForDisplay(route.to);
      if (!from || !to) return [];
      const outgoing = app.isMe(from.node);
      const incoming = app.isMe(to.node);
      if (!outgoing && !incoming) return [];
      const peerId = outgoing ? to.node : from.node;
      const peer = app.machineByAnyId(peerId);
      if (peer && app.isCecOnlyNode(peer)) return [];
      return [{
        id: route.id,
        direction: outgoing ? "To" : "From",
        peer: peer ? displayName(peer) : peerId,
        kind: MEDIA[route.media]?.label ?? route.media,
      }];
    });
  });

  onMount(() => {
    void app.loadIdentity();
    void app.refreshNetworkLists();
    void app.loadOwnedFleet();
    void appVersion().then(v => version = v || "");
    return () => { clearTimeout(copyTimer); clearTimeout(rebootTimer); };
  });

  async function rename() {
    draft = app.identity?.label ?? (name === hostname ? "" : name);
    await tick();
    field?.select();
  }

  async function saveName() {
    if (draft === null || saving) return;
    saving = true;
    try {
      if (await app.setIdentityLabel(draft.trim())) draft = null;
    } finally { saving = false; }
  }

  async function copyId() {
    if (!deviceId) return;
    try {
      await navigator.clipboard.writeText(deviceId);
      copied = true;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => copied = false, 1600);
    } catch { app.toast("warn", "Couldn’t copy the device ID."); }
  }

  function reboot() {
    if (!node) return;
    clearTimeout(rebootTimer);
    if (!rebootArmed) {
      rebootArmed = true;
      rebootTimer = setTimeout(() => rebootArmed = false, 3500);
      return;
    }
    rebootArmed = false;
    app.restartNodeDevice(node.id);
  }
</script>

<div class="device">
  <section class="identity" aria-label="Device name">
    <svg class="machine" viewBox="0 0 108 90" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round">
      <rect x="7" y="8" width="94" height="63" rx="7" fill="var(--bg)" stroke="var(--ink-soft)"/>
      <path d="M47 71l-3 10h20l-3-10M36 81h36" stroke="var(--ink-soft)" stroke-linecap="round"/>
      <rect x="13" y="14" width="82" height="51" rx="3" fill="var(--accent-soft)" stroke="none"/>
      <path d="M37 50h34L54 27z"/>
      <g fill="currentColor"><circle cx="37" cy="50" r="3.3"/><circle cx="71" cy="50" r="3.3"/><circle cx="54" cy="27" r="3.3"/></g>
    </svg>
    <div class="name">
      <span class="status" class:live={app.backendConnected}>
        <i></i>{app.backendConnected ? "Online" : isTauri() ? "Offline" : "Preview"}
      </span>
      {#if draft !== null}
        <form onsubmit={event => { event.preventDefault(); void saveName(); }}>
          <input aria-label="Device name" placeholder={hostname || "Device name"} bind:this={field} bind:value={draft}
            maxlength={app.browserWorkspace ? 64 : undefined} required={!!app.browserWorkspace}
            disabled={saving} onkeydown={event => { if (event.key === "Escape") draft = null; }} />
          <button class="btn primary small" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
          <button type="button" class="btn small" disabled={saving} onclick={() => draft = null}>Cancel</button>
        </form>
        <p>{hostname ? "Leave blank to use " + hostname + "." : "This name appears on your other devices."}</p>
      {:else}
        <button class="rename" title="Rename this device" aria-label={"Rename " + name} onclick={rename}>
          <span>{name}</span><Icon name="edit" size={16}/>
        </button>
        <p>{[hostname && hostname !== name ? hostname : "", specs?.os].filter(Boolean).join(" · ")}</p>
      {/if}
    </div>
    {#if node && !app.browserWorkspace && draft === null}
      <div class="actions">
        <button class="btn" disabled={!app.backendConnected || app.isRefreshing(node.id)} onclick={() => void app.refreshNode(node.id)}>
          <Icon name="refresh" size={16}/>{app.isRefreshing(node.id) ? "Rescanning…" : "Rescan"}
        </button>
        <button class="btn" disabled={!app.localTerminalAllowed} onclick={() => app.openTerminal(node.id)}>
          <Icon name="terminal" size={16}/>Open Terminal
        </button>
      </div>
    {/if}
  </section>

  <div class="columns" class:paired={hasToolbox && !connections.length}>
    <section>
      <h2><Icon name="device" size={20}/>Device details</h2>
      <dl>
        {#each info as [label, value]}
          <div><dt>{label}</dt><dd>{value}</dd></div>
        {/each}
        {#if deviceId}
          <div><dt>Device ID</dt><dd class="id">
            <code title={deviceId}>{deviceId}</code>
            <button class="btn small" aria-label="Copy device ID" onclick={copyId}>{copied ? "Copied ✓" : "Copy"}</button>
          </dd></div>
        {/if}
      </dl>
      {#if app.browserWorkspace}
        <p class="empty">This browser keeps its own device identity. Clearing site data removes it.</p>
      {:else if !specs}
        <p class="empty">Hardware details will appear after a device scan.</p>
      {/if}
    </section>

    <div class="device-side">
      <section class="network">
        <h2><Icon name="mesh" size={20}/>Network</h2>
        <button class="link" onclick={() => app.openSettings("fleet")}>
          <span>Fleet</span><strong>{app.inFleet ? app.fleetName || app.fleetOwnerName() || "Joined" : "Not joined"}</strong><Icon name="next" size={15}/>
        </button>
        <div class="counts">
          <div><b>{app.activeMeshRows.length}</b>Meshes on</div>
          <div><b>{onlinePeers.length}</b>Other devices online</div>
        </div>
        <div class="connections">
          <h3>Active connections <span>{connections.length}</span></h3>
          {#each connections as connection (connection.id)}
            <div class="route"><span>{connection.kind}</span><strong>{connection.direction} {connection.peer}</strong></div>
          {:else}
            <p>No active connections.</p>
          {/each}
        </div>
      </section>
      {#if hasToolbox}
        <LocalToolboxCard />
      {:else if app.browserWorkspace}
        <section>
          <h2><Icon name="performance" size={20}/>Browser checks</h2>
          <BrowserHealth />
        </section>
      {/if}
    </div>
  </div>

  <NotificationHistory />

  {#if node && !app.browserWorkspace}
    <details ontoggle={event => { if (!event.currentTarget.open) rebootArmed = false; }}>
      <summary>Restart options</summary>
      <div class="actions">
        <button class="btn" disabled={!app.backendConnected} onclick={() => app.restartNodeApp(node.id)}>Restart AllMyStuff</button>
        <button class="btn danger" disabled={!app.backendConnected} onclick={reboot}>
          {rebootArmed ? "Confirm restart" : "Restart device"}
        </button>
      </div>
    </details>
  {/if}
</div>

<style>
  .device,.columns { display:grid; gap:1.1em; grid-template-columns:minmax(0,1fr); }
  .device-side { min-width:0; display:grid; gap:1.1em; container:device-side / inline-size; }
  .columns { grid-template-columns:minmax(0,1.2fr) minmax(0,1fr); align-items:start; }
  section { min-width:0; background:var(--surface); border:1px solid var(--line-strong); border-radius:1.1em; padding:1.35em; }
  .columns.paired { align-items:stretch; }
  .paired .device-side { grid-template-rows:1fr auto; }
  .paired .link { padding-block:.7em; }
  .paired .connections { margin-top:.85em; padding-top:.8em; }
  .identity,.actions,.rename,.status,form,.id,h2,h3,.link,.route { display:flex; align-items:center; gap:.65em; }
  .identity { gap:1.45em; padding:1.6em; flex-wrap:wrap;
    background:radial-gradient(ellipse 52% 190% at 8% 0%,var(--accent-soft),transparent),
      linear-gradient(110deg,var(--surface),var(--surface-2)); }
  .machine { width:7.5em; color:var(--accent-ink); }
  .name { min-width:0; flex:1 1 16em; }
  .status { color:var(--ink-soft); font-size:.9em; font-weight:600; }
  .status i { width:.52em; height:.52em; background:currentColor; border-radius:50%; }
  .status.live { color:var(--ok); }
  .live i { box-shadow:0 0 0 4px var(--ok-soft); }
  .rename,.link { border:none; padding:0; background:transparent; color:var(--ink); text-align:left; max-width:100%; }
  .rename { font:inherit; font-weight:750; letter-spacing:-.035em; font-size:1.7em; margin:.12em 0; gap:.45em; }
  .rename :global(svg),.link :global(svg) { color:var(--ink-soft); }
  .rename:hover,.link:hover strong,.rename:hover :global(svg),.link:hover :global(svg) { color:var(--accent-ink); }
  .actions,form { flex-wrap:wrap; }
  form { margin:.55em 0; }
  input { font:inherit; color:inherit; background:var(--bg); border:1px solid var(--line-strong); border-radius:.6em;
    padding:.58em .75em; flex:1 1 14em; min-width:0; }
  input:focus { outline:1px solid var(--accent-ink); }
  p,h3,dl,dd { margin:0; }
  p,dt,.counts,.link span,.route span,summary { color:var(--ink-soft); }
  .name,dd,strong { overflow-wrap:anywhere; }
  h2 :global(svg) { color:var(--accent-ink); }
  .network h2 :global(svg) { color:var(--m-storage); }
  dl { margin-top:.6em; }
  dl div,.link,.route { padding:.96em 0; }
  dl div { display:grid; grid-template-columns:32% minmax(0,1fr); gap:1em; align-items:baseline; }
  dl div+div,.connections,.route+.route { border-top:1px solid var(--line); }
  dl div:last-child { padding-bottom:0; }
  dd { min-width:0; font-weight:550; user-select:text; }
  .id { justify-content:space-between; }
  .id button { flex:none; white-space:nowrap; }
  code { min-width:0; font:.88em var(--mono); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .link { width:100%; font:inherit; margin:.55em 0 .15em; }
  .link strong { margin-left:auto; text-align:right; }
  .counts { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:.8em; font-size:.94em; }
  .counts div { background:var(--surface-2); padding:.78em 1em; border-radius:.75em; }
  b { display:block; color:var(--ink); font-size:1.55em; letter-spacing:-.04em; margin-bottom:.12em; }
  .connections { margin-top:1.3em; padding-top:1.1em; }
  h3 { font-size:1.03em; }
  h3 span { color:var(--ink-soft); font-weight:500; margin-left:auto; }
  .route strong { margin-left:auto; text-align:right; }
  .connections p,.empty { font-size:.94em; margin-top:.8em; }
  summary { cursor:pointer; font-weight:600; padding:.5em 0; width:fit-content; }
  summary:hover { color:var(--ink); }
  details .actions { margin-top:.6em; }
  @container tasks (max-width:51em) { .columns { grid-template-columns:minmax(0,1fr); } }
  @container tasks (max-width:32em) {
    .identity,section { padding:1em; gap:1em; }
    .machine { width:4em; }
    .name { flex-basis:9em; }
    .rename { font-size:1.3em; }
    .actions .btn { flex:auto; justify-content:center; }
    dl div { grid-template-columns:minmax(0,1fr); gap:.3em; }
  }
</style>
