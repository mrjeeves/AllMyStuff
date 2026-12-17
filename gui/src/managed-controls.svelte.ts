import { untrack } from "svelte";
import { app } from "./store.svelte";
import { canonicalNodeId } from "./device-presence";
import { fleetManagement } from "./tauri";
import { endpoint, nextDestinations, routeKey, verifySigner, visibleDestination,
  type Destination, type Contact, type Link } from "./claim-destinations";
import { verifiedControls, type FleetControl,
  type FleetRole, type VisibleFleet } from "./fleet-controls";

export interface ManagedPage {
  home: Contact;
  destinations: Link[];
  devices: {
    id: string; label: string; role: "owner" | "controller" | "member" | "available";
    fixed: boolean; signer: boolean;
  }[];
}

export async function browseFleet(d: Destination, passive = false) {
  const page = await fleetManagement<ManagedPage>({
    kind: "manage", gateway: d.gateway, route: d.route.map(l => l.id), task: { op: passive && d.route.length ? "probe" : "browse" },
  });
  if (d.route.length) verifySigner(d, page.home);
  return page;
}

// The destination is consumed once by the settings panel. Keep only routes
// the user visited, never a cached entitlement or a copy of the remote roster.
let pending: Destination | null = null;
const visited = new Map<string, Destination>();
export function takeManagedTarget() {
  const target = pending;
  pending = null;
  return target;
}
export function rememberRoute(d: Destination) {
  if (d.route.length < 2) return;
  if (visited.size >= 100) visited.delete(visited.keys().next().value!);
  visited.set(routeKey(d), $state.snapshot(d));
}

function bridgeHosts() {
  const gateways = new Set<string>();
  if (app.myFleetRole === "owner" || app.myFleetRole === "manager") gateways.add(canonicalNodeId(app.localId));
  for (const m of app.ownedFleet?.members ?? []) {
    if (app.isMe(m.device) || !["owner", "manager"].includes(app.fleetRoleOf(m.device) ?? "")) continue;
    const node = app.machineByAnyId(m.device);
    if (node?.online && !app.isKvm(node)) gateways.add(canonicalNodeId(m.device));
  }
  return [...gateways].sort();
}

export function createControls(visible: () => VisibleFleet[]) {
  let controls = $state.raw<FleetControl[]>([]);
  const gateways = $derived(bridgeHosts());
  const identity = $derived.by(() => app.backendConnected && !app.browserWorkspace && app.ownedFleet?.key &&
    (app.myFleetRole === "owner" || app.myFleetRole === "manager")
    ? JSON.stringify([app.localId,app.ownedFleet.key,app.myFleetRole]) : "");
  const hasOtherFleet = $derived(visible().some(g => g.key !== "mine" && g.key !== "unknown"));
  const session = $derived(identity && app.taskLocation.page === "devices" && !app.settingsOpen &&
    !app.refreshing && hasOtherFleet ? JSON.stringify([identity, gateways]) : "");

  $effect(() => {
    if (!session) {
      if (!identity || !app.settingsOpen) controls = [];
      return;
    }
    let active = true;
    let running = 0;
    const queue: Destination[] = untrack(() => gateways.map(gateway => ({ gateway, route: [] })));
    const found: FleetControl[] = [];
    const requested = new Set<string>();
    let links = $state.raw<Destination[]>([]);
    controls = [];

    // A peer joining or leaving must not cause new probes of existing routes.
    // Check each route once per graph session, with bounded concurrency.
    $effect(() => {
      const groups = visible();
      for (const d of links) {
        const key = routeKey(d);
        if (!requested.has(key) && visibleDestination(d, groups)) {
          requested.add(key);
          queue.push(d);
        }
      }
      untrack(pump);
    });

    function pump() {
      while (active && running < 3 && queue.length) {
        running++;
        void check(queue.shift()!).finally(() => { running--; pump(); });
      }
    }
    async function check(d: Destination) {
      let page: ManagedPage;
      try { page = await browseFleet(d, true); }
      catch {
        // A revoked or unsupported route must never grant a gear. Selecting
        // it explicitly in Fleet settings exposes the exact error.
        return;
      }
      if (!active) return;
      if (!d.route.length) {
        const direct = nextDestinations(d, page);
        const nested = [...visited.values()].filter(v => v.gateway === d.gateway &&
          direct.some(first => first.route[0].id === v.route[0].id));
        links = [...links, ...direct, ...nested];
        return;
      }
      const roles = new Map<string,FleetRole>();
      for (const device of page.devices) {
        if (device.role === "available") continue;
        roles.set(canonicalNodeId(device.id), device.role === "controller" ? "manager" : device.role);
      }
      found.push({ fleet: endpoint(d).fleet, roles, open() {
        if (!active) return;
        pending = d;
        app.openSettings("fleet");
      }});
      controls = [...found];
    }
    return () => { active = false; };
  });
  return () => verifiedControls(visible(), controls);
}

export function watchManagementIdentity() {
  $effect(() => {
    if (!app.settingsOpen || app.settingsTab !== "fleet") pending = null;
  });
  $effect(() => {
    void app.localId;
    void app.ownedFleet?.key;
    void app.myFleetRole;
    visited.clear();
    pending = null;
  });
}
