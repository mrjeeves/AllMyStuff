<script lang="ts">
  import { app, canonicalNodeId, type ShareCap } from "../store.svelte";
  import { sharingDirectory } from "../fleet-groups";
  import RemoteHelp from "./tasks/RemoteHelp.svelte";
  import RemoteFolderPicker from "./RemoteFolderPicker.svelte";
  import Icon from "./tasks/Icon.svelte";
  import { displayName, isAppNode } from "../types";

  const options: { key: ShareCap; label: string; icon: string; note: string }[] = [
    { key: "files", label: "Folders and drives", icon: "files", note: "Choose specific folders or drives." },
    { key: "sites", label: "Sites", icon: "sites", note: "Choose which services they can use." },
    { key: "console", label: "Remote Control", icon: "remote", note: "All screens, sound, keyboard, mouse and clipboard." },
    { key: "terminal", label: "Terminal", icon: "terminal", note: "Run commands on this device." },
  ];

  const sender = $derived(app.shareFlowSender);
  const receiver = $derived(app.shareFlowReceiver);
  const fleet = $derived(app.receiverFleet(receiver));
  const sources = $derived(app.catalog.nodes.filter(n => isAppNode(n) && app.isMyDevice(n.id) && !app.isKvm(n)));
  const directory = $derived(sharingDirectory());
  const fleets = $derived(directory.recipients);
  const fleetName = $derived(fleet && directory.title(fleet.key, fleet.label));
  const link = $derived(app.directConnection(receiver));
  const target = $derived(receiver ? app.node(receiver) : undefined);
  const via = $derived(target?.relationship.kind === "shared" ? target.relationship.person : null);
  const recipient = $derived(fleets.find(f => f.key === fleet?.key));
  const bindings = $derived(via && app.sharingRecords.find(p => p.person.id === via.id)?.bound);
  const receivers = $derived.by(() => {
    if (link) return link.remote.devices.map(d => d.label);
    const names = new Map<string,string>();
    for (const id of [...(bindings ?? []), ...(target ? [target.id] : [])]) {
      const n = app.machineByAnyId(id);
      names.set(canonicalNodeId(id), n ? displayName(n) : id.slice(0,10) + "…");
    }
    return [...names.values()];
  });
  const sites = $derived.by(() => {
    const advertised = app.availableShareSites();
    const known = new Map(app.existingShareSites(sender, receiver).map(s => [s.id, s]));
    for (const site of [...app.shareFlowSites, ...advertised]) known.set(site.id,site);
    return [...known.values()].map(site => ({ ...site, live: advertised.some(s => s.id === site.id) }));
  });
  const selection = $derived(app.deviceSelection(sender,receiver));
  const existing = $derived(selection.length > 0);
  const ready = $derived(app.shareSourceReady(sender,receiver));
  let chosen = $state<Set<ShareCap>>(new Set());
  let pickingFolder = $state(false);
  let confirmStop = $state(false);
  let saving = $state(false);

  $effect(() => {
    if (app.shareFlowOpen) {
      chosen = new Set(app.shareFlowInitialCaps);
      confirmStop = false;
      pickingFolder = false;
    }
  });

  async function addFolder() {
    if (!sender) return;
    if (app.isMe(sender)) {
      if (await app.pickLocalShareFolder()) chosen = new Set([...chosen, "files"]);
    } else {
      pickingFolder = true;
    }
  }

  function chooseFleet(id: string) {
    const keep = !receiver && app.shareSourceReady(sender,id);
    const folders = app.shareFlowFolders;
    const sites = app.shareFlowSites;
    app.openShareFlow(app.shareSourceReady(sender,id) ? sender : app.localId,id, keep ? [...chosen] : []);
    if (keep) {
      app.shareFlowFolders = [...new Map([...app.shareFlowFolders,...folders].map(f => [f.id,f])).values()];
      app.shareFlowSites = [...new Map([...app.shareFlowSites,...sites].map(s => [s.id,s])).values()];
    }
  }

  function toggle(key: ShareCap) {
    const next = new Set(chosen);
    if (next.has(key)) {
      next.delete(key);
      if (key === "files") app.clearShareFolders();
      if (key === "sites") app.clearShareSites();
    } else if (key === "files") {
      void addFolder();
      return;
    } else next.add(key);
    chosen = next;
  }

  const changes = $derived(app.shareFlowChanges([...chosen]));
  const changed = $derived(changes.edited.size > 0);
  const viewOnly = $derived(selection.some(g => g.media === "display") && !selection.some(g => g.media === "input"));
  const broadSites = $derived(selection.some(g => g.capability?.endsWith(":sites")));
  const canSave = $derived(ready && changed && sender && receiver && chosen.size > 0 &&
    (!chosen.has("files") || app.shareFlowFolders.length > 0) &&
    (!chosen.has("sites") || !changes.edited.has("sites") || app.shareFlowSites.length > 0));

  async function save(stop = false) {
    if (saving) return;
    saving = true;
    try {
      const n = await (stop ? app.stopShareFlow() : app.startShareFlow([...chosen]));
      if (n > 0) app.closeShareFlow();
    } finally { saving = false; }
  }
</script>

<svelte:window onkeydown={(e) => {
  if (!app.shareFlowOpen || e.key !== "Escape" || saving || pickingFolder) return;
  if (confirmStop) confirmStop = false;
  else app.closeShareFlow();
}} />

{#if app.shareFlowOpen}
  <div class="scrim">
    <button class="backdrop" aria-label="Close" disabled={saving} onclick={() => app.closeShareFlow()}></button>
    <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="share-heading" tabindex="-1">
      <header>
        <Icon name="sharing" size={22}/>
        <h2 id="share-heading">{existing ? "Manage share" : "New share"}</h2>
        <button class="x" aria-label="Close" disabled={saving} onclick={() => app.closeShareFlow()}>×</button>
      </header>
      <div class="body">
        <div class="pickers">
          <label>Share from
            <select value={sender ?? ""} disabled={saving || app.shareFlowFolderPending}
              onchange={e => app.openShareFlow(e.currentTarget.value,receiver,[])}>
              {#each sources as n (n.id)}
                {@const available = app.shareSourceReady(n.id,receiver)}
                <option value={n.id} disabled={!available}>{displayName(n)}{app.isMe(n.id) ? " (this device)" : !available ? " (unavailable)" : ""}</option>
              {/each}
            </select>
          </label>
          <Icon name="Tasks" size={20}/>
          <label>Share with
            <select value={link ? recipient?.nodeId ?? receiver ?? "" : receiver ?? ""} disabled={saving || app.shareFlowFolderPending}
              onchange={e => chooseFleet(e.currentTarget.value)}>
              <option disabled value="">Choose a fleet</option>
              {#if receiver && fleet && (!recipient || !link && recipient.nodeId !== receiver)}
                <option value={receiver}>{fleetName} · {via?.name || target?.label}</option>
              {/if}
              {#each fleets as f (f.key)}
                <option value={f.nodeId}>{f.name} · {f.devices} {f.devices === 1 ? "device" : "devices"}</option>
              {/each}
            </select>
          </label>
        </div>
        {#if !ready}
          <p>To edit this share, bring the source online and use a fleet owner or manager.</p>
        {:else if !fleets.length && !receiver}
          <p>Join a shared mesh or connect a fleet in Sharing to get started.</p>
        {:else if target}
          <div class="audience">
            <Icon name="devices" size={19}/>
            <div><strong>Entire fleet</strong>
              <small>{receivers.join(", ")} and future devices in this fleet.</small>
            </div>
          </div>
        {/if}
        <h3>What can they use? <span>{changes.count} selected</span></h3>
        {#each options as opt (opt.key)}
          {@const selected = chosen.has(opt.key)}
          {@const available = selected || (opt.key === "sites" && sites.length > 0) || app.shareFlowCapAvailable(sender,opt.key)}
          <div class="option" class:selected>
            {#if opt.key === "console"}<div class="control-help"><RemoteHelp /></div>{/if}
            <button class="toggle" aria-pressed={selected} disabled={!available || !ready || saving || app.shareFlowFolderPending}
              onclick={() => toggle(opt.key)}>
              <Icon name={opt.icon} size={19}/>
              <span><strong>{opt.label}</strong>
                <small>{selected && viewOnly && opt.key === "console" ? "Screen viewing only. No keyboard or mouse control."
                  : broadSites && opt.key === "sites" ? "All sites are shared. Changing this list limits access to the sites you select."
                  : available ? opt.note : app.shareCapReason(sender,opt.key) || "Unavailable on this device"}</small>
              </span>
              <span class="check">{selected ? "✓" : ""}</span>
            </button>
            {#if selected && opt.key === "files"}
              <div class="children">
                {#each app.shareFlowFolders as folder (folder.id)}
                  <div class="row">
                    <Icon name="files" size={15}/>
                    <span title={folder.path}>{folder.label}</span>
                    <button class="x" aria-label={"Remove " + folder.label} disabled={saving} onclick={() => {
                      app.removeShareFolder(folder.id);
                      if (!app.shareFlowFolders.length) toggle("files");
                    }}>×</button>
                  </div>
                {/each}
                <button class="btn small" disabled={saving || app.shareFlowFolderPending} onclick={addFolder}>
                  <Icon name="add" size={14}/> Add folder or drive
                </button>
              </div>
            {:else if selected && opt.key === "sites"}
              <div class="children">
                {#each sites as site (site.id)}
                  {@const on = app.shareFlowSites.some(s => s.id === site.id)}
                  <button class="row" aria-pressed={on} disabled={saving} onclick={() => app.toggleShareSite(site)}>
                    <Icon name="sites" size={15}/><span>{site.label}{#if site.port} · {site.port}{/if}{#if !site.live} · Offline{/if}</span>
                    <span class="check">{on ? "✓" : ""}</span>
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
      {#if existing && changed && !confirmStop}
        <div class="changes" aria-live="polite">
          {#if changes.edited.has("sites") && broadSites}<div>Replacing all-sites access with your selection.</div>{/if}
          {#if changes.added.length}<div><b>Adding</b> {changes.added.join(", ")}</div>{/if}
          {#if changes.removed.length}<div><b class="remove">Removing</b> {changes.removed.join(", ")}</div>{/if}
        </div>
      {/if}
      <footer>
        {#if confirmStop}
          <strong>Stop this share from {app.machineByAnyId(sender ?? "")?.label} with {link ? fleetName : via?.name || fleetName}? Other shares stay in place.</strong>
          <button class="btn small" disabled={saving} onclick={() => confirmStop=false}>Cancel</button>
          <button class="btn danger" disabled={saving || !ready} onclick={() => save(true)}>Stop sharing</button>
        {:else}
          {#if existing}
            <button class="stop" disabled={saving || !ready} onclick={() => confirmStop=true}>Stop sharing</button>
          {/if}
          <button class="btn cancel" disabled={saving} onclick={() => app.closeShareFlow()}>Cancel</button>
          <button class="btn primary" disabled={saving || !canSave || app.shareFlowFolderPending}
            onclick={() => save()}>{saving ? "Saving…" : existing ? "Save changes" : "Share"}</button>
        {/if}
      </footer>
      {#if pickingFolder && sender}
        <RemoteFolderPicker source={sender}
          onpick={async (path, label) => {
            pickingFolder = false;
            if (await app.pickShareFolder(path, label)) chosen = new Set([...chosen, "files"]);
          }}
          oncancel={() => pickingFolder = false}/>
      {/if}
    </div>
  </div>
{/if}

<style>
  .option {position:relative}
  .control-help {position:absolute;right:3em;top:.85em;z-index:1}
  .control-help + .toggle strong {padding-right:1.3em}
  .backdrop{position:absolute;inset:0;border:0;background:transparent;cursor:default}
  .sheet{position:relative;width:min(39rem,95vw);max-height:92dvh;display:flex;flex-direction:column;
    background:var(--surface);border:1px solid var(--line-strong);border-radius:var(--r-lg);box-shadow:var(--shadow-lg);overflow:hidden}
  header,footer,.toggle,.row{display:flex;align-items:center;gap:.85em}
  header,footer{padding:.85em 1.25em}
  header{border-bottom:1px solid var(--line);color:var(--accent-ink)}
  h2,h3{color:var(--ink);letter-spacing:-.02em;margin:0}
  h2{font-size:1.35em;flex:1;overflow-wrap:anywhere}
  .audience{display:flex;align-items:center;gap:.8em;margin:1em 0;color:var(--accent-ink);font-size:.94em}
  .audience div{overflow-wrap:anywhere}
  .audience strong{color:var(--ink)}
  h3 span{float:right;font-size:.82em;font-weight:550;color:var(--ink-soft)}
  .changes{font-size:.91em;line-height:1.55;padding:.8em 1.35em;background:var(--bg);border-top:1px solid var(--line);overflow:auto;max-height:6em;flex-shrink:0;overflow-wrap:anywhere}
  .changes b{color:var(--ok);display:inline-block;min-width:5.5em}
  .changes .remove{color:#ff96a7}
  h3{font-size:1.08em;margin:1.05em 0 .65em}
  .body{padding:1em 1.25em;overflow:auto}
  .pickers{display:grid;grid-template-columns:1fr auto 1fr;gap:.8em;align-items:end;color:var(--accent-ink)}
  .pickers :global(svg){margin-bottom:.7em}
  label{min-width:0;font-size:.93em;font-weight:650;color:var(--ink-soft)}
  select{display:block;width:100%;margin-top:.5em;background:var(--bg);border:1px solid var(--line-strong);
    color:var(--ink);font:inherit;padding:.75em;border-radius:.7em;text-overflow:ellipsis;cursor:pointer}
  p,small{display:block;font-size:.9em;color:var(--ink-soft);line-height:1.4}
  small{margin-top:.22em}
  .option{border:1px solid var(--line);border-radius:.85em;background:var(--bg)}
  .option+.option{margin-top:.55em}
  .selected{border-color:color-mix(in srgb,var(--accent) 38%,var(--line));background:color-mix(in srgb,var(--accent) 5%,var(--bg))}
  button:not(.btn){color:var(--ink);border:none;background:transparent;font:inherit;cursor:pointer}
  .toggle,button.row{width:100%;text-align:left;border-radius:.8em}
  .toggle{padding:.7em .9em}
  .toggle:enabled:hover,button.row:hover{background:var(--surface-2)}
  .selected :global(svg),.x:hover{color:var(--accent-ink)}
  .check{margin-left:auto;flex:none;display:grid;place-items:center;box-sizing:border-box;height:1.35em;width:1.35em;border-radius:.4em;border:1px solid var(--line-strong);font-weight:700}
  [aria-pressed=true]>.check{color:var(--accent-ink);border-color:var(--accent);background:var(--accent-soft)}
  .children{padding:0 1.15em .65em 3em}
  .row{padding:.3em 0;overflow-wrap:anywhere}
  .row span:first-of-type{flex:1}
  button.x{font-size:1.4em;line-height:1;padding:.2em;color:var(--ink-soft)}
  button:disabled{opacity:.6;cursor:default}
  footer{border-top:1px solid var(--line);flex-wrap:wrap;justify-content:flex-end}
  footer strong{flex:1;min-width:12em;overflow-wrap:anywhere}
  button.stop{color:var(--danger,#ff8395);font-size:.94em}
  .stop:hover{text-decoration:underline}
  .cancel{margin-left:auto}
  @media(max-width:480px){.pickers{grid-template-columns:1fr}.pickers :global(svg){display:none}.body,header,footer{padding:.95em}.children{padding-left:1em}}
</style>
