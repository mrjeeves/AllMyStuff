<script lang="ts">
  import { app } from "../store.svelte";
  import { mappedDriveLabel } from "../drive-label";
  import { driveSourceLabel } from "../files-canvas";
  import RemoteFolderPicker from "./RemoteFolderPicker.svelte";
  import KvmMediaPanel from "./KvmMediaPanel.svelte";

  let { target, supportSession = false, sourceOnly = false, folderId }: {
    target: string; supportSession?: boolean; sourceOnly?: boolean; folderId?: string;
  } = $props();
  const panelId = $props.id();
  const driveLetterList = `${panelId}-drive-letters`;
  let pending = $state<{ root: string; label: string; mount: string; source?: string } | null>(null);
  let pendingShared = $state<{ source: string; folder: { id: string; label: string; path: string }; mount: string; target: string } | null>(null);
  let choosingSource = $state(false);
  let choosingDirection = $state(false);
  let remoteSource = $state<string | null>(null);
  let saving = $state(false);
  let formEl = $state<HTMLFormElement | null>(null);

  const targetNode = $derived(app.machineByAnyId(target));
  const targetLabel = $derived(targetNode?.label || "that computer");
  const sharedFolders = $derived(app.sharedFoldersFrom(targetNode).filter(folder => !folderId || folder.id === folderId));
  const sharedDestinations = $derived(app.driveTargets.filter((node) =>
    app.isFleetMember(node.id) && !app.isSameMachine(node.id, pendingShared?.source ?? target),
  ));
  const destination = $derived(pendingShared?.target ?? (pending?.source ? app.localId : target));
  const destinationOs = $derived(app.machineByAnyId(destination)?.summary?.os ?? "");
  const windowsDestination = $derived(/\bWindows\b/i.test(destinationOs) ||
    (app.isMe(destination) && !destinationOs && /^Win/i.test(navigator.platform)));
  const driveLetters = Array.from("ZYXWVUTSRQPONMLKJIHGFEDCBA", (letter) => `${letter}:`);
  const mappings = $derived(
    app.driveMappings.filter(
      (mapping) =>
        app.isSameMachine(mapping.host, target) || app.isSameMachine(mapping.target, target),
    ),
  );

  async function choose() {
    if (app.isMe(target)) {
      choosingSource = true;
      return;
    }
    choosingDirection = true;
  }

  async function chooseLocalForTarget() {
    choosingDirection = false;
    const root = await app.pickDriveSource();
    if (!root) return;
    pending = {
      root,
      label: driveSourceLabel(root),
      mount: "",
    };
    requestAnimationFrame(() => formEl?.querySelector<HTMLInputElement>("input")?.focus());
  }

  function chooseShared(source: string, folder: { id: string; label: string; path: string }) {
    pendingShared = { source, folder, mount: "", target: app.localId };
    remoteSource = null;
    requestAnimationFrame(() => formEl?.querySelector("select")?.focus());
  }

  function mountRequest(value: string): string {
    if (!windowsDestination || !value) return value;
    return `${value.toUpperCase().replace(/:$/, "")}:`;
  }

  async function saveShared() {
    if (!pendingShared || saving) return;
    saving = true;
    const draft = pendingShared;
    const done = await app.mountSharedFolderFrom(draft.source, draft.folder, mountRequest(draft.mount), draft.target);
    if (done) {
      pendingShared = null;
      choosingSource = false;
      choosingDirection = false;
      remoteSource = null;
    }
    saving = false;
  }

  async function save() {
    if (!pending || saving) return;
    saving = true;
    const draft = pending;
    const mount = mountRequest(draft.mount);
    const done = draft.source
      ? await app.mapFolderFromNode(draft.source, draft.root, draft.label, mount, supportSession)
      : await app.mapFolderToNode(target, draft.root, draft.label, mount, supportSession);
    if (done) {
      pending = null;
      choosingSource = false;
      choosingDirection = false;
      remoteSource = null;
    }
    saving = false;
  }

</script>

{#snippet mountField(draft: { mount: string })}
  {#if windowsDestination}
    <label>
      Drive letter
      <input
        bind:value={draft.mount}
        list={driveLetterList}
        placeholder="Auto if blank"
        pattern="[A-Za-z]:?"
        title="Enter one letter, such as D or D:, or leave blank for Auto"
        autocomplete="off"
        spellcheck={false}
        disabled={saving}
      />
    </label>
    <datalist id={driveLetterList}>
      {#each driveLetters as letter (letter)}
        <option value={letter}></option>
      {/each}
    </datalist>
  {:else}
    <label>
      Mount location
      <input bind:value={draft.mount} placeholder={destinationOs ? "Auto or an absolute path" : "Auto, drive letter, or absolute path"} disabled={saving} />
    </label>
  {/if}
{/snippet}

{#if app.isKvm(app.machineByAnyId(target))}
  <KvmMediaPanel kvm={target} />
{:else}
<div class="drive-panel">
  {#if !sourceOnly && mappings.length}
    <div class="drive-list">
      {#each mappings as mapping (mapping.id)}
        {@const failure = app.routeStates[mapping.route.id]?.reason}
        <div class="drive-row">
          <span class="drive-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 5.5h14l2 5.5H3z" /><rect x="3" y="11" width="18" height="7.5" rx="2" /><circle cx="17.5" cy="14.8" r=".8" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <div class="drive-copy">
            <strong title={mapping.drive}>{mapping.drive}</strong>
            <span>
              {#if mapping.direction === "out"}
                {#if mapping.status === "mounted"}
                  Mapped to {mapping.machine} as {mapping.mount}
                {:else if mapping.status === "unavailable"}
                  To {mapping.machine}{mapping.mount ? ` · ${mapping.mount}` : ""} · Unavailable
                {:else}
                  Mapping to {mapping.machine}…
                {/if}
              {:else if mapping.status === "mounted"}
                From {mapping.machine} · Mounted as {mapping.mount}
              {:else if mapping.status === "unavailable"}
                From {mapping.machine}{mapping.mount ? ` · ${mapping.mount}` : ""} · Unavailable
              {:else}
                From {mapping.machine} · Connecting…
              {/if}
            </span>
            {#if mapping.status === "unavailable" && failure}
              <small class="mount-error">{failure}</small>
            {/if}
          </div>
          <button class="remove" title="Remove mapped drive from both machines" onclick={() => app.unmapDrive(mapping.id)}>×</button>
        </div>
      {/each}
    </div>
  {:else if !sourceOnly}
    <div class="empty">No drives mapped with this machine.</div>
  {/if}

  {#if pendingShared}
    <form bind:this={formEl} class="map-form" onsubmit={(event) => { event.preventDefault(); void saveShared(); }}>
      <span class="path">Shared by {app.machineByAnyId(pendingShared.source)?.label || "the other machine"} · source path private</span>
      <div class="readonly-field">
        <span>Name</span>
        <strong class="shared-name">{mappedDriveLabel(pendingShared.folder.label, app.machineByAnyId(pendingShared.source)?.label || "Device")}</strong>
      </div>
      <label>
        Mount on
        <select bind:value={pendingShared.target} onchange={() => { if (pendingShared) pendingShared.mount = ""; }} disabled={saving} aria-label="Fleet machine to receive this drive">
          <option value={app.localId}>{app.machineByAnyId(app.localId)?.label || "This device"} (this device)</option>
          {#each sharedDestinations as destination (destination.id)}
            <option value={destination.id}>{destination.label}</option>
          {/each}
        </select>
      </label>
      {@render mountField(pendingShared)}
      <div class="form-actions">
        <button type="button" class="quiet" disabled={saving} onclick={() => (pendingShared = null)}>Cancel</button>
        <button type="submit" class="save" disabled={saving}>{saving ? "Mounting…" : "Mount drive"}</button>
      </div>
    </form>
  {:else if remoteSource && !pending}
    {@const remoteMounts = app.sharedFoldersFrom(remoteSource)}
    {#if remoteMounts.length > 0 && !app.filesAllowed(app.machineByAnyId(remoteSource) ?? undefined) && !supportSession}
      <div class="source-list">
        <div class="source-head">Shared drives from {app.machineByAnyId(remoteSource)?.label || "this machine"}</div>
        {#each remoteMounts as folder (folder.id)}
          <button disabled={saving} onclick={() => chooseShared(remoteSource!, folder)}>
            <span aria-hidden="true">🗂</span>
            <span><strong>{folder.label}</strong><small>Mount on this computer · source path private</small></span>
            <b>＋</b>
          </button>
        {/each}
        <button class="source-cancel" onclick={() => (remoteSource = null)}>Back</button>
      </div>
    {:else}
      <RemoteFolderPicker
        source={remoteSource}
        oncancel={() => (remoteSource = null)}
        onpick={(root, label) => {
          pending = { root, label, mount: "", source: remoteSource ?? undefined };
          remoteSource = null;
          requestAnimationFrame(() => formEl?.querySelector<HTMLInputElement>("input")?.focus());
        }}
      />
    {/if}
  {:else if (choosingDirection || sourceOnly) && !pending}
    <div class="direction-list">
      {#each sharedFolders as folder (folder.id)}
        <button disabled={saving} onclick={() => chooseShared(target, folder)}>
          <span aria-hidden="true">🗂</span>
          <span><strong>Mount {folder.label}</strong><small>Shared by {targetLabel} · source path private</small></span>
        </button>
      {/each}
      {#if app.filesAllowed(app.machineByAnyId(target) ?? undefined) || supportSession}
        <button onclick={() => { choosingDirection = false; remoteSource = target; }}>
          <span aria-hidden="true">⇣</span>
          <span><strong>Use a folder from {targetLabel}</strong><small>It will appear as a drive on this computer</small></span>
        </button>
      {/if}
      {#if !sourceOnly && (app.isFleetMember(target) || supportSession)}
        <button onclick={() => void chooseLocalForTarget()}>
          <span aria-hidden="true">⇡</span>
          <span><strong>Map a folder onto {targetLabel}</strong><small>Choose a folder from this computer · {supportSession ? "live support session" : "fleet only"}</small></span>
        </button>
      {/if}
      {#if sharedFolders.length === 0 && !app.filesAllowed(app.machineByAnyId(target) ?? undefined) && !app.isFleetMember(target) && !supportSession}
        <div class="empty">No folder or drive has been shared from {targetLabel}.</div>
      {/if}
      {#if !sourceOnly}<button class="source-cancel" onclick={() => (choosingDirection = false)}>Cancel</button>{/if}
    </div>
  {:else if choosingSource && !pending}
    <div class="source-list">
      <div class="source-head">Choose where the drive comes from</div>
      {#each app.driveSources as source (source.id)}
        <button onclick={() => (remoteSource = source.id)}>
          <span aria-hidden="true">🖥</span>
          <span><strong>{source.label}</strong><small>{app.sharedFoldersFrom(source).length > 0 && !app.isFleetMember(source.id) ? `${app.sharedFoldersFrom(source).length} shared mount${app.sharedFoldersFrom(source).length === 1 ? "" : "s"}` : "Fleet / support access"}</small></span>
          <b>›</b>
        </button>
      {/each}
      {#if app.driveSources.length === 0}
        <div class="empty">No online fleet, shared, or support machine has granted Files access.</div>
      {/if}
      <button class="source-cancel" onclick={() => (choosingSource = false)}>Cancel</button>
    </div>
  {:else if pending}
    <form bind:this={formEl} class="map-form" onsubmit={(event) => { event.preventDefault(); void save(); }}>
      <span class="path" title={pending.root}>{pending.root}</span>
      <label>
        Name
        <input bind:value={pending.label} required disabled={saving} aria-label="Mapped drive name" />
      </label>
      <span class="path">{mappedDriveLabel(pending.label, app.machineByAnyId(pending.source || app.localId)?.label || "Device")}</span>
      {@render mountField(pending)}
      <div class="form-actions">
        <button type="button" class="quiet" disabled={saving} onclick={() => (pending = null)}>Cancel</button>
        <button type="submit" class="save" disabled={saving}>{saving ? "Mapping…" : "Map drive"}</button>
      </div>
    </form>
  {:else}
    <button class="map-new" onclick={() => void choose()}>
      <span aria-hidden="true">＋</span> Map new Drive
    </button>
  {/if}
</div>
{/if}

<style>
  .drive-panel { box-sizing: border-box; width: 100%; min-width: 0; padding: 8px; color: var(--text, #eef0fa); }
  .drive-list { display: grid; gap: 6px; margin-bottom: 8px; }
  .drive-row { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 10px; background: rgba(255,255,255,.045); }
  .drive-icon { display: grid; place-items: center; width: 28px; height: 28px; flex: 0 0 auto; border: 1px solid rgba(86,210,139,.2); border-radius: 8px; color: #63d99b; background: rgba(86,210,139,.08); font-size: 13px; }
  .drive-icon svg { width: 16px; height: 16px; }
  .drive-copy { min-width: 0; display: grid; gap: 2px; flex: 1; }
  .drive-copy strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
  .drive-copy > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mount-error { color: #ff9caf; overflow-wrap: anywhere; }
  .drive-copy span, .empty, .path { color: var(--muted, #9297aa); font-size: 11px; }
  .remove { width: 27px; height: 27px; border: 0; border-radius: 8px; color: #ff9caf; background: rgba(255,83,119,.1); font-size: 18px; cursor: pointer; }
  .empty { padding: 9px 7px 12px; }
  .map-new, .save, .quiet { border: 1px solid rgba(255,255,255,.12); border-radius: 10px; cursor: pointer; font: inherit; }
  .map-new { width: 100%; padding: 10px 12px; color: #eef0fa; background: linear-gradient(180deg, rgba(86,210,139,.24), rgba(49,144,91,.16)); border-color: rgba(86,210,139,.38); font-weight: 750; }
  .map-form { display: grid; gap: 8px; padding: 8px; border: 1px solid rgba(86,210,139,.3); border-radius: 11px; background: rgba(10,11,21,.7); }
  .source-list, .direction-list { display: grid; gap: 3px; }
  .source-head { padding: 4px 6px 7px; color: #a5a9b9; font-size: 11px; font-weight: 700; }
  .source-list > button:not(.source-cancel) { display: grid; grid-template-columns: 25px minmax(0,1fr) 12px; align-items: center; gap: 7px; padding: 8px; border: 0; border-radius: 8px; color: #e9eaf2; background: rgba(255,255,255,.035); text-align: left; cursor: pointer; }
  .source-list > button:not(.source-cancel):hover { background: rgba(255,255,255,.07); }
  .source-list button span:nth-child(2) { display: grid; min-width: 0; }
  .source-list strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
  .source-list small { color: #8f94a7; font-size: 10px; }
  .source-list b { color: #74798d; }
  .direction-list > button:not(.source-cancel) { display: grid; grid-template-columns: 28px minmax(0,1fr); align-items: center; gap: 8px; padding: 10px 8px; border: 0; border-radius: 8px; color: #e9eaf2; background: rgba(255,255,255,.04); text-align: left; cursor: pointer; }
  .direction-list > button:not(.source-cancel):hover { background: rgba(255,255,255,.075); }
  .direction-list > button > span:first-child { color: #61d99a; font-size: 18px; text-align: center; }
  .direction-list > button > span:nth-child(2) { display: grid; gap: 2px; }
  .direction-list strong { font-size: 12px; }
  .direction-list small { color: #8f94a7; font-size: 10px; }
  .source-cancel { margin-top: 4px; padding: 7px; border: 0; color: #9da2b5; background: transparent; cursor: pointer; }
  .path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .shared-name { color: #eef0fa; font-size: 12px; text-transform: none; letter-spacing: normal; }
  .readonly-field { display: grid; gap: 4px; color: var(--muted, #9297aa); font-size: 10px; font-weight: 750; text-transform: uppercase; letter-spacing: .06em; }
  label { display: grid; gap: 4px; color: var(--muted, #9297aa); font-size: 10px; font-weight: 750; text-transform: uppercase; letter-spacing: .06em; }
  input, select { min-width: 0; padding: 8px 9px; border: 1px solid rgba(255,255,255,.13); border-radius: 8px; outline: none; color: #eef0fa; background: #171925; font: 12px inherit; text-transform: none; letter-spacing: normal; }
  input:focus, select:focus { border-color: rgba(86,210,139,.62); box-shadow: 0 0 0 2px rgba(86,210,139,.1); }
  .form-actions { display: flex; justify-content: flex-end; gap: 6px; }
  .save, .quiet { padding: 7px 10px; color: #eef0fa; background: rgba(255,255,255,.06); }
  .save { background: rgba(58,178,108,.25); border-color: rgba(86,210,139,.38); }
  button:disabled { opacity: .55; cursor: wait; }
</style>
