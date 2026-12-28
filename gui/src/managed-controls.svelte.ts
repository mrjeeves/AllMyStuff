import { untrack } from "svelte";
import { SvelteMap } from "svelte/reactivity";
import { app } from "./store.svelte";
import { canonicalNodeId } from "./device-presence";
import { fleetManagement } from "./tauri";
import { endpoint, nextDestinations, routeKey, verifySigner, visibleDestination,
  type Destination, type Contact, type Link } from "./claim-destinations";
import { verifiedControls, type FleetControl,
  type FleetRole, type VisibleFleet } from "./fleet-controls";

export interface ManagedPage {
  home: Contact;
  host_version?: string;
  managers?: { contact: Contact; include: boolean }[];
  include_managers?: boolean;
  validator?: string;
  device_access?: boolean;
  destinations: Link[];
  devices: {
    id: string; label: string; role: "owner" | "controller" | "member" | "available";
    fixed: boolean; signer: boolean; bridge_target?: boolean; device_access?: boolean; kvm_host?: string | null;
  }[];
}

export async function browseFleet(d: Destination, passive = false) {
  const page = await fleetManagement<ManagedPage>({
    kind: "manage", gateway: d.gateway, route: d.route.map(l => l.id), task: { op: passive && d.route.length ? "probe" : "browse" },
  });
  if (d.route.length) verifySigner(d, page.home);
  return page;
}

// A graph button and Settings both request the same short-lived access.
// Only the node's approved session snapshot lets the action proceed.
const connecting = new Map<string, Promise<void>>();
export async function connectManagedDevice(d: Destination, device: string, appliance = false) {
  const key = JSON.stringify([app.localId, routeKey(d), device]);
  const pending = connecting.get(key);
  if (pending) return pending;
  const request = (async () => {
    if (!app.managedAccess(device)) {
      try {
        await fleetManagement({ kind:"connect", gateway:d.gateway, route:d.route.map(l=>l.id),
          destination:endpoint(d).fleet, device });
      } catch (error) {
        if (appliance || app.isKvm(app.machineByAnyId(device))) {
          throw new Error(`Check that the KVM is online and running firmware with manager access. ${error}`);
        }
        throw error;
      }
    }
    for (let i=0; i<60; i++) {
      if (app.managedAccess(device) && app.machineByAnyId(device)?.online) return;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    throw new Error("Waiting for the device. Check that both devices are online and up to date, then try again.");
  })();
  connecting.set(key,request);
  try { await request; } finally { connecting.delete(key); }
}

// The destination is consumed once by the settings panel. Keep only routes
// the user visited, never a cached entitlement or a copy of the remote roster.
let pending: (Destination & { access?: boolean }) | null = null;
export function reviewManagement(target: Destination, access = false) {
  if (app.browserWorkspace) {
    app.openSettings("fleet","managers");
    return;
  }
  pending = { ...target, access };
  app.openSettings("fleet");
}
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

export function bridgeHosts() {
  const gateways = new Set<string>();
  if (!app.browserWorkspace && (app.myFleetRole === "owner" || app.myFleetRole === "manager")) gateways.add(canonicalNodeId(app.localId));
  for (const m of app.ownedFleet?.members ?? []) {
    if (app.isMe(m.device) || !["owner", "manager"].includes(app.fleetRoleOf(m.device) ?? "")) continue;
    const node = app.machineByAnyId(m.device);
    const online = app.browserWorkspace ? app.webFleetPeers.includes(canonicalNodeId(m.device)) : node?.online;
    if (online && !app.isKvm(node)) gateways.add(canonicalNodeId(m.device));
  }
  return [...gateways].sort();
}

export function createControls(page: "devices" | "remote", visible: () => VisibleFleet[]) {
  let controls = $state.raw<FleetControl[]>([]);
  const gateways = $derived(bridgeHosts());
  const identity = $derived.by(() => (app.backendConnected || app.browserWorkspace) && (app.ownedFleet?.key || (page==="devices" && app.browserWorkspace && app.ownedFleet?.network_id)) &&
    (app.myFleetRole === "owner" || app.myFleetRole === "manager")
    ? JSON.stringify([app.localId,app.ownedFleet?.network_id,app.myFleetRole]) : "");
  const hasOtherFleet = $derived(visible().some(g => g.key !== "mine" && g.key !== "unknown"));
  // A managed roster can be the only way to discover remote machines.
  // Don't require a pre-existing share or an open management session.
  const inScope = $derived(page==="devices" ? app.taskLocation.page==="devices"
    : ["remote","terminal","sites","files"].includes(app.taskLocation.page));
  const session = $derived(inScope && identity && !app.settingsOpen &&
    !app.refreshing && (page==="remote" || hasOtherFleet) ? JSON.stringify([identity, gateways]) : "");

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
    // Check each route once per page session, with bounded concurrency.
    $effect(() => {
      const groups = visible();
      for (const d of links) {
        const key = routeKey(d);
        const roster = page==="remote" && d.route.length===1 && d.route[0].device_access===true && !d.route[0].moving;
        if (!requested.has(key) && (roster || visibleDestination(d, groups))) {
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
        if (canonicalNodeId(page.home.peer)!==d.gateway) return;
        const direct = nextDestinations(d, page);
        const nested = [...visited.values()].filter(v => v.gateway === d.gateway &&
          direct.some(first => first.route[0].id === v.route[0].id));
        links = [...links, ...direct, ...nested];
        return;
      }
      const roles = new Map<string,FleetRole>();
      const labels = new Map<string,string>();
      const devices = new Set<string>();
      const kvmHosts = new SvelteMap<string,string>();
      for (const device of page.devices) {
        if (device.role === "available") continue;
        const id = canonicalNodeId(device.id);
        if (device.device_access===true) devices.add(id);
        labels.set(id,device.label);
        if (device.fixed) kvmHosts.set(id,device.kvm_host ? canonicalNodeId(device.kvm_host) : "");
        roles.set(id, device.role === "controller" ? "manager" : device.role);
      }
      const access = page.device_access && d.route.every(l => l.device_access !== false && !l.moving);
      const meshes = access ? async (device:string, key?:string, enabled?:boolean, edit?:import("./tauri").MeshEdit) => {
        if (!active || !devices.has(device)) throw new Error("Refresh this fleet before managing meshes.");
        return fleetManagement<import("./tauri").DeviceMesh[]>({ kind:"manage", gateway:d.gateway,
          route:d.route.map(l=>l.id), task:{op:"meshes",device,destination:endpoint(d).fleet,key,enabled,edit} });
      } : undefined;
      const connect = !app.browserWorkspace && !page.validator && access
        ? async (id:string) => {
            if (!active || !devices.has(id)) throw new Error("Refresh the managed fleet before connecting.");
            await connectManagedDevice(d,id,kvmHosts.has(id));
            if (!active) throw new Error("The fleet changed while connecting. Select the device again.");
          } : undefined;
      const attach = connect && (async (device:string, target:string) => {
        if (!active || !kvmHosts.has(device) || !devices.has(device) ||
            !devices.has(target) || kvmHosts.has(target)) throw new Error("Refresh the fleet and choose a computer in it.");
        await fleetManagement({kind:"manage",gateway:d.gateway,route:d.route.map(l=>l.id),
          task:{op:"attach",device,target,destination:endpoint(d).fleet}});
        // Wait for the appliance's own advertisement to agree before enabling its controls.
        kvmHosts.set(device,target);
      });
      found.push({ fleet: endpoint(d).fleet, name:page.home.name, labels, roles, devices, kvmHosts, connect, attach, meshes, open() {
        if (!active) return;
        pending = d;
        app.openSettings("fleet");
      }});
      controls = [...found];
    }
    return () => { active = false; };
  });
  return () => {
    const result=verifiedControls(visible(),controls);
    if (page==="remote") for (const control of controls) {
      if (!control.connect || !control.devices?.size || [...result.values()].some(c=>c.fleet===control.fleet)) continue;
      result.set("fleet:id:"+control.fleet,control);
    }
    return result;
  };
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
