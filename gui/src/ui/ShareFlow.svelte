<script lang="ts">
  import { app, canonicalNodeId, type ShareCap } from "../store.svelte";
  import { sharingDirectory } from "../fleet-groups";
  import { fleetColor } from "../fleet-grid";
  import { fleetOverview, withManagement, type ShareRow } from "../sharing-overview";
  import { sharingManagement } from "../sharing-management.svelte";
  import { resolveShare } from "../sharing-target";
  import SharingMap from "./tasks/SharingMap.svelte";
  import "./tasks/sharing.css";
  import ShareEditor from "./ShareEditor.svelte";
  import ShareSourcePicker from "./ShareSourcePicker.svelte";
  import ShareReview from "./ShareReview.svelte";
  import { addedAccess, accessDetail, type EditorChoice } from "../share-access";
  import RemoteFolderPicker from "./RemoteFolderPicker.svelte";
  import Icon from "./tasks/Icon.svelte";
  import { displayName, isAppNode } from "../types";

  const sender = $derived(app.shareFlowSender);
  const receiver = $derived(app.shareFlowReceiver);
  const fleet = $derived(app.receiverFleet(receiver));
  const sources = $derived(app.catalog.nodes.filter(n => isAppNode(n) && app.isMyDevice(n.id) && !app.isKvm(n)));
  const directory = $derived(sharingDirectory());
  const fleets = $derived(directory.recipients);
  const management = sharingManagement(()=>app.shareFlowOpen && !!receiver);
  const view = $derived.by(()=>{
    if (!app.shareFlowOpen || !receiver) return;
    const connections=withManagement(directory.connections,management());
    const c=resolveShare(connections,{peer:canonicalNodeId(receiver)});
    return c && fleetOverview(c,directory.hints.get(c.id),fleetColor(c.id,connections.indexOf(c)),false);
  });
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
    const advertised = app.availableShareSites(sender);
    const known = new Map(app.existingShareSites(sender, receiver).map(s => [s.id, s]));
    for (const site of [...app.shareFlowSites, ...advertised]) known.set(site.id,site);
    return [...known.values()].map(site => ({ ...site, live: advertised.some(s => s.id === site.id) }));
  });
  const selection = $derived(app.deviceSelection(sender,receiver));
  const folders = $derived([...new Map([
    ...app.existingShareFolders(sender, receiver), ...app.shareFlowFolders,
  ].map(f => [f.id, f])).values()]);
  const existing = $derived(selection.length > 0);
  const ready = $derived(app.shareSourceReady(sender,receiver));
  let chosen = $state<Set<ShareCap>>(new Set());
  let pickingFolder = $state(false);
  let confirmStop = $state(false);
  let reviewing = $state(false);
  let saving = $state(false);

  $effect(() => {
    if (app.shareFlowOpen) {
      chosen = new Set(app.shareFlowInitialCaps);
      confirmStop = false;
      reviewing = false;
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

  function toggle(key: string) {
    const next = new Set(chosen);
    if (key.startsWith("folder:")) {
      const id = key.slice(7);
      const folder = folders.find(f => f.id === id);
      if (!folder) return;
      if (app.shareFlowFolders.some(f => f.id === id)) app.removeShareFolder(id);
      else app.shareFlowFolders = [...app.shareFlowFolders, folder];
      if (app.shareFlowFolders.length) next.add("files");
      else next.delete("files");
    } else if (key.startsWith("site:")) {
      const site = sites.find(s => s.id === key.slice(5));
      if (!site) return;
      app.toggleShareSite(site);
      if (app.shareFlowSites.length) next.add("sites");
      else next.delete("sites");
    } else if (key === "console" || key === "terminal") {
      if (next.has(key)) next.delete(key);
      else next.add(key);
    }
    chosen = next;
  }

  const changes = $derived(app.shareFlowChanges([...chosen]));
  const changed = $derived(changes.edited.size > 0);
  const managed = $derived(!!view?.management?.out);
  const locked = $derived(saving || pickingFolder || reviewing || app.shareFlowFolderPending || confirmStop || (!managed && changed));
  function review(row?:ShareRow) {
    if (!view || locked) return;
    const fleet=view.fleet.id;
    app.closeShareFlow();
    app.reviewShare({fleet,source:row?.source,direction:row?.direction,grant:row?.item.rows[0].grant.id});
  }
  const viewOnly = $derived(selection.some(g => g.media === "display") && !selection.some(g => g.media === "input"));
  const broadSites = $derived(selection.some(g => g.capability?.endsWith(":sites")));
  const canSave = $derived(ready && changed && sender && receiver && chosen.size > 0 &&
    (!chosen.has("files") || app.shareFlowFolders.length > 0) &&
    (!chosen.has("sites") || !changes.edited.has("sites") || app.shareFlowSites.length > 0));

  const senderName = $derived(app.machineByAnyId(sender ?? "")?.label || "This device");
  const audience = $derived(fleetName || via?.name || target?.label || "Selected fleet");
  const items = $derived<EditorChoice[]>([
    ...folders.map(f => ({key:"folder:" + f.id, label:f.label, detail:f.path,
      selected:app.shareFlowFolders.some(selected => selected.id === f.id)})),
    ...sites.map(site => ({
      key:"site:" + site.id, label:site.label, detail:[site.port && "Port " + site.port, !site.live && "Offline"].filter(Boolean).join(" · "),
      selected:app.shareFlowSites.some(s => s.id === site.id),
    })),
    ...(["console","terminal"] as const).map(key => {
      const selected = chosen.has(key);
      const available = app.shareFlowCapAvailable(sender,key);
      const limited = key === "console" && viewOnly;
      return { key, selected, available, label:limited ? "Screen view" : key === "console" ? "Remote Control" : "Terminal",
        detail:limited ? "Screen viewing only. No keyboard or mouse control."
          : !selected && !available ? app.shareCapReason(sender,key) ?? undefined : accessDetail(key) };
    }),
  ]);
  const risks = $derived(addedAccess(senderName, selection,
    (["console","terminal"] as const).flatMap(cap => sender && receiver && chosen.has(cap) && changes.edited.has(cap)
      ? app.shareCapGrants("person:" + receiver, cap, sender, senderName) : [])));

  async function save(stop = false, confirmed = false) {
    if (managed || saving || (!stop && !canSave)) return;
    if (!stop && risks.length && !confirmed) { reviewing = true; return; }
    reviewing = false;
    saving = true;
    try {
      const n = await (stop ? app.stopShareFlow() : app.startShareFlow([...chosen]));
      if (n > 0) app.closeShareFlow();
    } finally { saving = false; }
  }
</script>

<svelte:window onkeydown={(e) => {
  if (!app.shareFlowOpen || e.key !== "Escape" || saving || pickingFolder || reviewing || e.defaultPrevented) return;
  if (confirmStop) confirmStop = false;
  else app.closeShareFlow();
}} />

{#if app.shareFlowOpen}
  <div class="scrim">
    <button class="backdrop" aria-label="Close" disabled={saving} onclick={() => app.closeShareFlow()}></button>
    <div class="sheet" class:split={!!view && !managed} role="dialog" aria-modal="true" aria-labelledby="share-heading" tabindex="-1">
      <header>
        <Icon name="sharing" size={22}/>
        <h2 id="share-heading">{existing ? "Manage share" : "New share"}</h2>
        <button class="x" aria-label="Close" disabled={saving} onclick={() => app.closeShareFlow()}>×</button>
      </header>
      <div class="body">
        <div class="pickers">
          <label>Share with
            <select value={link ? recipient?.nodeId ?? receiver ?? "" : receiver ?? ""} disabled={saving || app.shareFlowFolderPending || confirmStop}
              onchange={e => chooseFleet(e.currentTarget.value)}>
              <option disabled value="">Choose a fleet or Limited device</option>
              {#if receiver && fleet && (!recipient || !link && recipient.nodeId !== receiver)}
                <option value={receiver}>{fleetName} · {via?.name || target?.label}</option>
              {/if}
              {#each fleets as f (f.key)}
                <option value={f.nodeId}>{f.name} · {f.devices} {f.devices === 1 ? "device" : "devices"}</option>
              {/each}
            </select>
          </label>
          {#if app.isLimitedRecipient(receiver)}
            <p>Only this device gets access. This share stays active if you remove it from your fleet.</p>
          {/if}
          {#if view}
            <div class="summary">
              <span>{view.management?.out ? "They manage us" : view.out.length+" by you"} · {view.management?.inc ? "You manage them" : view.inc.length+" with you"}</span>
              <button class="btn small" disabled={locked} onclick={()=>review()}>Open in Sharing ↗</button>
            </div>
            {#if view.alerts.length}<strong class="risk">{view.alerts.length} high-risk {view.alerts.length===1?"share":"shares"}</strong>{/if}
            <div class="sharing-preview">
              <SharingMap views={[view]} preview dismissed={false} {locked} manage={review} inspect={()=>review()}
                open={row=>locked ? undefined : ()=>review(row)} beforeSettings={()=>app.closeShareFlow()}/>
            </div>
            {#if managed}
              <p>This fleet manages yours. Review external management to change its access.</p>
            {/if}
          {/if}
        </div>
        {#if !managed}
        <div class="editor">
          <ShareSourcePicker {sources} connections={directory.connections} value={sender}
            disabled={saving || app.shareFlowFolderPending || confirmStop}
            available={id=>app.shareSourceReady(id,receiver)}
            choose={id=>app.openShareFlow(id,receiver,[])}/>
        {#if !ready}
          <p>To edit this share, bring the source online and use a fleet owner or manager.</p>
        {:else if !fleets.length && !receiver}
          <p>Use a Connect Number or a mesh you both use to find another fleet.</p>
          <button class="btn small" onclick={()=>{app.closeShareFlow();app.openTask("sharing");}}>Open Sharing</button>
        {:else if target}
          <div class="audience">
            <Icon name="users" size={18}/>
            <div><strong>{audience}</strong> · All current and future devices
              {#if receivers.length}<small>{receivers.join(", ")}</small>{/if}
            </div>
          </div>
        {/if}
        {#if broadSites}
          <p>All services are shared. Editing the list limits access to the services you select.</p>
        {/if}
        {#key [sender,receiver].join(":")}
          <ShareEditor {items} disabled={!ready || saving || app.shareFlowFolderPending || confirmStop}
            folderReason={app.shareCapReason(sender,"files")} onfolder={addFolder} ontoggle={toggle}/>
        {/key}
        </div>
        {/if}
      </div>
      {#if !managed && changed && !confirmStop}
        <div class="changes" aria-live="polite">
          {#if changes.edited.has("sites") && broadSites}<div>Only the selected services will stay shared.</div>{/if}
          {#if changes.added.length}<div><b>Adding</b> {changes.added.join(", ")}</div>{/if}
          {#if changes.removed.length}<div><b class="remove">Removing</b> {changes.removed.join(", ")}</div>{/if}
        </div>
      {/if}
      <footer>
        {#if managed}
          <button class="btn" onclick={()=>app.closeShareFlow()}>Done</button>
        {:else if confirmStop}
          <strong>Stop this share from {app.machineByAnyId(sender ?? "")?.label} with {link ? fleetName : via?.name || fleetName}? Other shares stay in place.</strong>
          <button class="btn small" disabled={saving} onclick={() => confirmStop=false}>Cancel</button>
          <button class="btn danger" disabled={saving || !ready} onclick={() => save(true)}>Stop sharing</button>
        {:else}
          {#if existing}
            <button class="stop" disabled={saving || !ready || app.shareFlowFolderPending} onclick={() => confirmStop=true}>Stop sharing</button>
          {/if}
          <button class="btn cancel" disabled={saving} onclick={() => app.closeShareFlow()}>Cancel</button>
          {#if !existing || chosen.size}
            <button class="btn primary" disabled={saving || !canSave || app.shareFlowFolderPending}
              onclick={() => save()}>{saving ? "Saving…" : risks.length ? "Review access" : existing ? "Save changes" : "Share"}</button>
          {/if}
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

{#if app.shareFlowOpen && !managed && reviewing && risks.length}
  {#key JSON.stringify([sender,receiver,audience,risks,changes.added,changes.removed])}
    <ShareReview {audience} entries={risks} cancel={()=>reviewing=false} confirm={()=>save(false,true)}/>
  {/key}
{/if}

<style>
  .backdrop{position:absolute;inset:0;border:0;background:transparent;cursor:default}
  .sheet{position:relative;width:min(39rem,95vw);max-height:92dvh;display:flex;flex-direction:column;
    background:var(--surface);border:1px solid var(--line-strong);border-radius:var(--r-lg);box-shadow:var(--shadow-lg);overflow:hidden}
  header,footer{display:flex;align-items:center;gap:.85em;padding:.85em 1.25em}
  header{border-bottom:1px solid var(--line);color:var(--accent-ink)}
  h2{color:var(--ink);letter-spacing:-.02em;margin:0;font-size:1.35em;flex:1;overflow-wrap:anywhere}
  .audience{display:flex;align-items:center;gap:.8em;margin:1em 0;color:var(--ink-soft);font-size:.94em}
  .audience div{overflow-wrap:anywhere}
  .audience strong{color:var(--ink)}
  .audience :global(svg){color:var(--accent-ink)}
  .changes{font-size:.91em;line-height:1.55;padding:.8em 1.35em;background:var(--bg);border-top:1px solid var(--line);overflow:auto;max-height:6em;flex-shrink:0;overflow-wrap:anywhere}
  .changes b{color:var(--ok);display:inline-block;min-width:5.5em}
  .changes .remove{color:#ff96a7}
  .body{padding:1em 1.25em;overflow:auto}
  .pickers{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;color:var(--accent-ink)}
  .editor{min-width:0;margin-top:.9em}
  .summary{display:flex;align-items:center;justify-content:space-between;gap:.5em;flex-wrap:wrap;margin:.85em 0;font-size:.95em}
  .risk{color:#ffb375;font-size:.92em;margin-bottom:.5em}
  .sharing-preview{background:var(--bg);border:1px solid var(--line-strong);overflow:auto;max-height:36dvh}
  @media(min-width:960px){
    .split{width:min(72rem,95vw)}
    .split .body{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:1.3em}
    .split .editor{margin-top:0}
    .split .sharing-preview{max-height:52dvh}
  }
  label{min-width:0;font-size:.93em;font-weight:650;color:var(--ink-soft)}
  select{display:block;width:100%;margin-top:.5em;background:var(--bg);border:1px solid var(--line-strong);
    color:var(--ink);font:inherit;padding:.75em;border-radius:.7em;text-overflow:ellipsis;cursor:pointer}
  p,small{display:block;font-size:.9em;color:var(--ink-soft);line-height:1.4}
  small{margin-top:.22em}
  button.x{font:inherit;border:none;background:none;cursor:pointer;font-size:1.4em;line-height:1;padding:.2em;color:var(--ink-soft)}
  button.x:hover{color:var(--accent-ink)}
  button:disabled{opacity:.6;cursor:default}
  footer{border-top:1px solid var(--line);flex-wrap:wrap;justify-content:flex-end}
  footer strong{flex:1;min-width:12em;overflow-wrap:anywhere}
  button.stop{border:none;background:transparent;cursor:pointer;font-size:.94em;color:var(--danger,#ff8395)}
  .stop:hover{text-decoration:underline}
  .cancel{margin-left:auto}
  @media(max-width:480px){.body,header,footer{padding:.95em}}
</style>
