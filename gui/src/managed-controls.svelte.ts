import { setContext, untrack } from "svelte";
import { app } from "./store.svelte";
import { canonicalNodeId } from "./device-presence";
import { fleetManagement } from "./tauri";
import { endpoint, nextDestinations, routeKey, verifySigner, visibleDestination,
  type Destination, type Contact, type Link } from "./claim-destinations";
import { fleetControlsKey, verifiedControls, type FleetControl, type FleetControls,
  type FleetRole, type VisibleFleet } from "./fleet-controls";

export interface ManagedPage {
  home: Contact;
  destinations: Link[];
  devices: {
    id: string; label: string; role: "owner" | "controller" | "member" | "available";
    fixed: boolean; signer: boolean;
  }[];
}

export async function browseFleet(d: Destination) {
  const page = await fleetManagement<ManagedPage>({
    kind: "manage", gateway: d.gateway, route: d.route.map(l => l.id), task: { op: "browse" },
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

function owners() {
  const gateways = new Set<string>();
  if (app.myFleetRole === "owner") gateways.add(canonicalNodeId(app.localId));
  for (const m of app.ownedFleet?.members ?? []) {
    if (app.fleetRoleOf(m.device) !== "owner" || app.isMe(m.device)) continue;
    const node = app.machineByAnyId(m.device);
    if (node?.online && !app.isKvm(node)) gateways.add(canonicalNodeId(m.device));
  }
  return [...gateways].sort();
}

function createControls(visible: () => VisibleFleet[]) {
  let controls = $state.raw<FleetControl[]>([]);
  const gateways = $derived(owners());
  const identity = $derived.by(() => app.backendConnected && !app.browserWorkspace && app.ownedFleet?.key &&
    (app.myFleetRole === "owner" || app.myFleetRole === "manager")
    ? JSON.stringify([app.localId,app.ownedFleet.key,app.myFleetRole]) : "");
  const lookup = $derived.by(() => {
    if (!identity || app.taskLocation.page !== "devices" || app.settingsOpen || app.refreshing) return "";
    const groups = visible().filter(g => g.key !== "mine" && g.key !== "unknown");
    if (!groups.length) return "";
    return JSON.stringify([identity,gateways,groups.map(g =>
      g.key.startsWith("fleet:id:") ? g.key : g.key + ":" + [...g.ids].sort().join(",")).sort()]);
  });

  $effect(() => {
    if (!lookup) {
      if (!identity || !app.settingsOpen) controls = [];
      return;
    }
    let active = true;
    const groups = untrack(visible);
    const queue: Destination[] = untrack(() => gateways.map(gateway => ({ gateway, route: [] })));
    const found: FleetControl[] = [];
    controls = [];
    // One pass when entering the graph or refreshing it. No timer or recursive
    // discovery. The node rechecks the entire chain on every management action.
    async function worker() {
      while (active && queue.length) {
        const d = queue.shift()!;
        try {
          const page = await browseFleet(d);
          if (!active) return;
          if (!d.route.length) {
            const direct = nextDestinations(d, page);
            const nested = [...visited.values()].filter(v => v.gateway === d.gateway &&
              direct.some(first => first.route[0].id === v.route[0].id));
            queue.unshift(...[...direct, ...nested].filter(v => visibleDestination(v, groups)));
            continue;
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
        } catch {
          // Unreachable, revoked or unsupported routes must never grant a gear.
          // Manual selection under Fleet settings exposes the exact error.
        }
      }
    }
    for (let i = 0; i < 3; i++) void worker();
    return () => { active = false; };
  });
  return () => verifiedControls(visible(), controls);
}

export function provideFleetControls() {
  setContext<FleetControls>(fleetControlsKey, createControls);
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
