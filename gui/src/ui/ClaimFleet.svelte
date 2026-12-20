<script lang="ts">
  import { untrack } from "svelte";
  import { app } from "../store.svelte";
  import { fleetManagement } from "../tauri";
  import { canonicalNodeId } from "../device-presence";
  import { confirmedDestination, endpoint, fleetLabel, managedRequest, nextDestinations, routeKey,
    type ClaimOptions, type Destination, type Choice } from "../claim-destinations";

  let { choice = $bindable(null), disabled = false, multiple = $bindable(false), onselect }:
    { choice?: Choice | null; disabled?: boolean; multiple?: boolean; onselect: () => void } = $props();

  let options = $state<Destination[]>([]);
  let failures = $state<Record<string, string>>({});
  let warnings = $state<string[]>([]);
  let loading = $state(false);
  let checking = $state(false);
  let generation = 0;
  const home = $derived(app.fleetName ? fleetLabel(app.fleetName) : "My fleet");
  const selected = $derived(choice && routeKey(choice));

  function add(rows: Destination[]) {
    const seen = new Set(options.map(routeKey));
    const fresh = rows.filter(d => !seen.has(routeKey(d)));
    options = [...options, ...fresh];
    multiple = options.length > 0;
  }

  // Only consult the helping fleet's eligible hosts when the claim UI is open.
  // Destination signers are contacted on selection, never in a background poll.
  async function discover() {
    const ticket = ++generation;
    warnings = [];
    const gateways = new Set<string>();
    if (app.myFleetRole === "owner" || app.myFleetRole === "manager") gateways.add(canonicalNodeId(app.localId));
    for (const m of app.ownedFleet?.members ?? []) {
      if (app.isMe(m.device) || !["owner", "manager"].includes(app.fleetRoleOf(m.device) ?? "")) continue;
      const machine = app.machineByAnyId(m.device);
      if (app.isKvm(machine)) continue;
      if (machine?.online === false) {
        warnings.push(app.deviceLabel(m.device, m.label) || m.device.slice(0, 8));
      } else gateways.add(canonicalNodeId(m.device));
    }
    loading = true;
    await Promise.all([...gateways].map(async gateway => {
      try {
        const page = await fleetManagement<Pick<ClaimOptions, "home" | "destinations">>({
          kind: "manage", gateway, route: [], task: { op: "browse" },
        });
        if (ticket === generation) add(nextDestinations({gateway, route: []}, page));
      } catch {
        if (ticket === generation) warnings.push(app.deviceLabel(gateway) || gateway.slice(0, 8));
      }
    }));
    if (ticket === generation) loading = false;
  }

  async function select(value: string) {
    if (disabled || checking) return;
    onselect();
    const d = options.find(o => routeKey(o) === value);
    if (!value) { choice = null; checking = false; return; }
    if (!d) return;
    checking = true;
    choice = { ...d, ready: false, available: [] };
    const ticket = generation;
    try {
      const page = await fleetManagement<ClaimOptions>(managedRequest(d, { op: "claim_options" }));
      if (ticket !== generation || selected !== value) return;
      const checked = confirmedDestination(d, page);
      add(nextDestinations(d, page));
      options = options.map(o => routeKey(o) === value ? checked : o);
      choice = checked;
      failures[value] = checked.error || "";
    } catch (error) {
      if (ticket !== generation || selected !== value) return;
      const message = String(error);
      failures[value] = message;
      choice = { ...d, ready: false, error: message, available: [] };
    } finally {
      if (ticket === generation && selected === value) checking = false;
    }
  }

  // The roster may finish loading after Settings opens. Read it once per
  // identity/role, without subscribing to the stream of presence updates.
  const scope = $derived(!app.browserWorkspace && app.backendConnected &&
    (app.myFleetRole === "owner" || app.myFleetRole === "manager")
      ? [app.localId, app.myFleetRole, app.fleetNetworkId].join(":") : "");
  $effect(() => {
    const active = scope;
    untrack(() => {
      // Never silently turn an external selection into a local claim.
      if (choice) {
        choice = { ...choice, ready: false, error: "Fleet access changed. Select the destination again." };
        options = [choice];
      } else {
        options = [];
        multiple = false;
      }
      failures = {};
      warnings = [];
      checking = false;
      if (active) void discover();
    });
    return () => { generation++; };
  });
</script>

{#if options.length || warnings.length || loading}
  <div class="picker">
    {#if loading && !options.length}
      <span role="status">Checking managed fleets…</span>
    {/if}
    {#if options.length}
      <label>Add device to
        <select aria-label="Add device to" value={selected || ""} disabled={disabled || checking} onchange={e => void select(e.currentTarget.value)}>
          <option value="">{home} · {app.myFleetRole === "owner" ? "Owner" : "Manager"} (this fleet)</option>
          {#each options as d (routeKey(d))}
            {@const target = endpoint(d)}
            <option value={routeKey(d)} disabled={!!failures[routeKey(d)]}>
              {fleetLabel(target.name)} · Manager · {target.fleet.slice(0,8)}{failures[routeKey(d)] ? " · Unavailable" : ""}
            </option>
          {/each}
        </select>
      </label>
    {/if}
    {#if choice}
      <div class="status">
        <span role="status">{checking ? "Checking access…" : choice.error ||
          "Via " + (app.deviceLabel(choice.gateway) || choice.gateway.slice(0,8)) +
          " · Signing device " + endpoint(choice).peer.slice(0,8)}</span>
        <button type="button" class="btn small" disabled={disabled || checking} onclick={() => void select(selected!)}>Refresh</button>
      </div>
    {/if}
    {#if !choice && Object.values(failures).some(Boolean)}
      <div class="status">
        <span>Some fleets are unavailable. Check their signing devices or access.</span>
        <button type="button" class="btn small" disabled={disabled} onclick={() => failures = {}}>Retry</button>
      </div>
    {/if}
    {#if warnings.length}
      <div class="status">
        <span>Couldn’t load managed fleets from {warnings.join(", ")}.</span>
        <button type="button" class="btn small" disabled={disabled || checking || loading} onclick={() => void discover()}>Retry</button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .picker { display:grid; gap:.4rem; margin:.6rem 0; min-width:0 }
  label { display:grid; gap:.3rem; font-size:.85rem; font-weight:650; color:var(--ink); min-width:0 }
  select { width:100%; min-width:0; padding:.55rem; font:inherit; background:var(--surface); color:var(--ink);
    border:1px solid var(--line-strong); border-radius:var(--r-sm) }
  .picker > span { color:var(--ink-soft); font-size:.8rem }
  .status .btn { flex:none; }
  .status { display:flex; gap:.5rem; align-items:center; justify-content:space-between; color:var(--ink-soft);
    font-size:.8rem; overflow-wrap:anywhere }
</style>
