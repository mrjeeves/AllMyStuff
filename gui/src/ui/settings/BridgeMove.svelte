<script lang="ts">
  import { onMount } from "svelte";
  import { app } from "../../store.svelte";
  import { browseFleet, connectManagedDevice } from "../../managed-controls.svelte";
  import { fleetLabel, type Link } from "../../claim-destinations";
  import { bridgeSigner, bridgeStatus, bridgeVersion, canConfirmMove, MOVE_VERSION, type BridgeHost } from "../../bridge-readiness";
  import { canonicalNodeId } from "../../device-presence";
  import { deviceCategory } from "../../device-map";
  import { componentStatus, upgradeNode } from "../../tauri";
  import Icon from "../tasks/Icon.svelte";

  let { source, targets, link, grant, busy, move, cancel }: {
    source: BridgeHost; targets: BridgeHost[]; link: Link; grant: boolean;
    busy: boolean; move: (id: string) => void; cancel: () => void;
  } = $props();

  let destination = $state("");
  let signer = $state<ReturnType<typeof bridgeSigner>>();
  let localVersion = $state<string>();
  let checking = $state(true);
  let updating = $state("");
  let message = $state("");
  let error = $state("");
  let active = true;
  const route = $derived({gateway: source.id, route: [link]});
  const locked = $derived(busy || checking || !!updating);

  function version(id: string) {
    if (app.isMe(id)) return localVersion;
    const node = app.machineByAnyId(id);
    return node?.online ? bridgeVersion(node.version) : undefined;
  }
  function host(row: BridgeHost) {
    return {...row, version: bridgeVersion(row.version) ?? version(row.id)};
  }
  const current = $derived(host(source));
  const choices = $derived(targets.map(host));
  const selected = $derived(choices.find(h => h.id === destination));
  const other = $derived.by(() => {
    const id = link.contact.peer;
    const node = app.machineByAnyId(id);
    return {
      id, label: app.deviceLabel(id, signer?.label, node?.label) || id.slice(0,10),
      // A dedicated bridge works even when the other device isn't on our meshes.
      online: true, version: signer?.version ?? version(id),
    };
  });
  const ready = $derived((grant || !!signer || !!link.pin?.manager) &&
    canConfirmMove(current, other, selected, !link.pin, !!signer?.legacy));

  async function check() {
    checking = true;
    error = message = "";
    signer = undefined;
    await Promise.all([
      ![source, ...targets].some(h => app.isMe(h.id) && h.version) &&
      componentStatus().then(s => localVersion = s?.rows.find(r => r.id === "serve")?.current ?? undefined)
        .catch(() => { localVersion = undefined; }),
      // Only the helping fleet can browse the other end. Never create a
      // device session just to check compatibility.
      !grant && browseFleet(route).then(page => signer = bridgeSigner(link, page))
        .catch(e => { error = "Couldn’t verify " + other.label + ". " + String(e); }),
    ]);
    checking = false;
  }
  onMount(() => {
    void check();
    return () => { active = false; };
  });

  function canUpdate(row: BridgeHost) {
    if (!app.backendConnected || app.browserWorkspace || app.myFleetRole !== "owner") return false;
    if (app.isMe(row.id)) return true;
    const node = app.machineByAnyId(row.id);
    if (app.isKvm(node) || deviceCategory(node?.summary?.os, node?.summary?.product) !== "Computers") return false;
    return (!!node?.online && app.canRestartApp(node)) ||
      (!grant && row.id === other.id && signer?.canConnect === true);
  }

  async function update(row: BridgeHost) {
    if (locked || !canUpdate(row)) return;
    if (app.isMe(row.id)) { app.openSettings("updates"); return; }
    updating = row.id;
    message = error = "";
    try {
      if (row.id === other.id && !grant && !app.canRestartApp(app.machineByAnyId(row.id))) {
        // Revalidate the exact pinned endpoint before requesting short-lived
        // access. A roster, a display name or a shared mesh is not permission.
        const verified = bridgeSigner(link, await browseFleet(route));
        if (!active) return;
        signer = verified;
        if (!verified.canConnect) throw Error("This bridge does not grant device access.");
        if (bridgeStatus(other, verified.legacy) !== "update") return;
        await connectManagedDevice(route, row.id);
      }
      if (!active) return;
      const node = app.machineByAnyId(row.id);
      if (!node?.online || canonicalNodeId(node.id) !== row.id || !app.canRestartApp(node) || !canUpdate(row))
        throw Error("Check that the device is online and you still have access.");
      if (bridgeStatus({ ...row, version: node.version }) === "ready") {
        await check();
        return;
      }
      await upgradeNode(node.id);
      message = "Update requested on " + row.label + ". Check again after AllMyStuff restarts.";
    } catch (e) {
      error = "Couldn’t update " + row.label + ". " + String(e);
    } finally { updating = ""; }
  }
</script>

{#snippet device(row: BridgeHost, title: string, legacy = false, option = false)}
  {@const state = bridgeStatus(row, legacy)}
  {@const needsUpdate = state === "update"}
  <div class="row" class:warning={needsUpdate}>
    <div class="identity">
      {#if option}
        <button class="option" disabled={locked || !row.online || needsUpdate}
          aria-pressed={destination===row.id} onclick={()=>destination=row.id}>
          <Icon name="remote" size={16}/>{row.label}{app.isMe(row.id) ? " (here)" : ""}
        </button>
      {:else}
        <strong>{row.label}</strong>
      {/if}
      <small>{title}{row.version ? " · " + row.version : ""}</small>
    </div>
    {#if needsUpdate}
      <div class="issue">
        <strong>Needs {MOVE_VERSION} or later</strong>
        {#if canUpdate(row)}
          <button class="action" disabled={locked} aria-label={"Update " + row.label}
            onclick={()=>update(row)}>{updating===row.id ? "Requesting…" : "Update"}</button>
        {:else if !checking}
          <small>Ask its owner to update AllMyStuff.</small>
        {/if}
      </div>
    {:else if state==="offline"}
      <small>Offline</small>
    {:else if state==="unknown"}
      <small>{checking ? "Checking…" : "Version unknown"}</small>
    {:else}
      <span class="ok">✓ Compatible</span>
    {/if}
  </div>
{/snippet}

<div class="choose">
  <div class="tools">
    <strong>Bridge compatibility</strong>
    <button disabled={locked} onclick={check}>{checking ? "Checking…" : "Check again"}</button>
  </div>
  {@render device(current, "Current host", !link.pin)}
  {@render device(other, fleetLabel(link.contact.name), !!signer?.legacy)}
  <strong>Move this bridge to</strong>
  {#each choices as target (target.id)}
    {@render device(target, target.role==="manager" ? "Manager" : "Owner", false, true)}
  {:else}
    <small>No other eligible hosts. Choose another owner or enable managers on the grant.</small>
  {/each}
  <div aria-live="polite">
    {#if error}<small class="problem" role="alert">{error}</small>{/if}
    {#if message}<small>{message}</small>{/if}
  </div>
  {#if choices.some(t=>t.role==="manager")}
    <small>Manager hosts need “Include their managers” enabled on the granting fleet.</small>
  {/if}
  <small>Updating restarts AllMyStuff on that device. Keep all three devices online for the move. Permissions stay the same. Reconnect open sessions afterward.</small>
  <div class="tools end">
    <button disabled={busy || !!updating} onclick={cancel}>Cancel</button>
    <button class="action" disabled={locked || !ready} onclick={()=>{if (ready && !locked) move(destination);}}>Confirm move</button>
  </div>
</div>

<style>
  .choose{display:grid;gap:9px;background:var(--surface);border-radius:12px;padding:12px;min-width:0}
  .tools,.row,.issue{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0}
  .row{padding:9px 10px;background:var(--surface-2);border-radius:9px}
  .identity{display:grid;justify-items:start;gap:2px;min-width:0;overflow-wrap:anywhere}
  small{display:block;color:var(--ink-dim,#c6bed6);font-size:.92em;line-height:1.45;overflow-wrap:anywhere}
  .warning{background:color-mix(in srgb,#ffc057 9%,var(--surface-2))}
  .issue{color:#ffcb80;font-size:.94em}
  .ok{color:#51e6ad;font-size:.92em}
  .problem{color:#ffb599}
  .end{justify-content:flex-end}
  button{display:inline-flex;align-items:center;gap:6px;font:inherit;font-weight:600;color:inherit;border:1px solid var(--line-strong);border-radius:9px;padding:6px 10px;background:var(--surface-2);cursor:pointer}
  .action,.option[aria-pressed=true]{border-color:#984077;color:var(--accent-ink);background:var(--accent-soft)}
  .option{text-align:left;min-width:0;max-width:100%;overflow-wrap:anywhere}
  button:hover:not(:disabled){border-color:var(--accent)}
  button:disabled{opacity:.55;cursor:default}
</style>
