import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

import { PRESENCE_GRACE_MS } from "./device-presence.ts";
import { directoryNodes } from "./device-directory.ts";
import { currentInventory, reconcileMeshCapabilities } from "./mesh-catalog.ts";

function endpoint(node, name) {
  return { id: `${node}:display:${name}`, node, label: name, media: "display", flow: "source", origin: "screen" };
}

test("display position changes reach the viewer even with unchanged monitor ids and names", () => {
  const screen = endpoint("host", "Primary");
  const second = endpoint("host", "Second");
  const poll = (previous, bounds) => reconcileMeshCapabilities(previous, new Map([
    ["host", [{ ...screen }, { ...second, screen_bounds: bounds }]],
  ]));
  const initial = poll([screen, second], [1920, 0, 1920, 1080]);
  assert.deepEqual(initial[1].screen_bounds, [1920, 0, 1920, 1080]);
  assert.equal(poll(initial, [1920, 0, 1920, 1080]), initial);
  const moved = poll(initial, [0, -1080, 1920, 1080]);
  assert.equal(moved[0], screen);
  assert.deepEqual(moved[1].screen_bounds, [0, -1080, 1920, 1080]);
  assert.equal(poll(moved, undefined)[1].screen_bounds, undefined);
});

test("Networking protects Local and Fleet, hides support and keeps one live or parked row per mesh", async (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalWindow = globalThis.window;
  const commands = [];
  let server;
  t.after(async () => {
    await server?.close();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null }, configurable: true });
  globalThis.window = {
    location: { search: "" },
    __TAURI_INTERNALS__: { invoke: async (command) => {
      commands.push(command);
      if (command === "mesh_roster_list") return { roster: [{ device_id: "device" }] };
      throw new Error("Unexpected bridge command " + command);
    } },
  };
  server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null } });
  const { app } = await server.ssrLoadModule("/src/store.svelte.ts");
  app.toast = () => {};
  app.ownedFleet = { in_fleet: true, network_id: "private", members: [] };
  app.networks = [
    { config_id: "fleet-config", network_id: "private" },
    { config_id: "lan", network_id: "allmystuff-local-claim-v1" },
    { config_id: "live", network_id: "studio" },
    { config_id: "support", network_id: "cecsupport-clients" },
  ];
  app.disabledNets = [
    { id: "parked", network_id: "studio" },
    { id: "offline", network_id: "home" },
    { id: "room", network_id: "cec-123456789" },
  ];
  assert.deepEqual(app.meshRows.map(m => m.configId), ["lan", "fleet-config", "offline", "live"]);
  assert.equal(app.activeMeshRows.length, 3);
  assert.equal(app.offMeshCount, 1);
  assert.equal(app.meshRows.find(m => m.local).configId, "lan");
  assert.equal(app.meshRows.find(m => m.fleet).configId, "fleet-config");
  assert.equal(app.meshRows.find(m => m.key === "home").on, false);
  for (const id of ["lan", "fleet-config", "private", "support", "room"]) await app.leaveNetwork(id);
  await app.toggleNetworkEnabled("fleet-config", false);
  app.networks = [];
  app.disabledNets = [{ id: "parked-fleet", network_id: "private" }];
  await app.leaveNetwork("parked-fleet");
  assert.deepEqual(commands, []);

  // With no fleet, Local still leads even when it is switched off.
  app.ownedFleet = null;
  app.networks = [{ config_id: "live", network_id: "studio" }];
  app.disabledNets = [
    { id: "offline", network_id: "home" },
    { id: "lan", network_id: "allmystuff-local-claim-v1" },
  ];
  assert.deepEqual(app.meshRows.map(m => m.configId), ["lan", "offline", "live"]);

  const pending = app.refreshRoster("live");
  app.closeRoster("live");
  await pending;
  assert.equal(app.rosterNetwork, null);
  assert.deepEqual(app.roster, []);
  assert.deepEqual(commands, ["mesh_roster_list"]);
});

function peer(deviceId, label, endpoints) {
  return {
    device_id: deviceId,
    label,
    status: "active",
    capabilities: {
      tags: ["allmystuff", "remote"],
      extra: {
        summary: {
          os: "Windows",
          cpu: "Test CPU",
          ram_bytes: 8 * 1024 ** 3,
          device_count: 3,
          storage: [{
            id: "system", name: "System", kind: "ssd", removable: false,
            total_bytes: 512 * 1024 ** 3, available_bytes: 264 * 1024 ** 3,
          }],
        },
        endpoints,
      },
    },
  };
}

test("local requests leave member privileges and remote claims restricted", async (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null }, configurable: true });
  const originalWindow = globalThis.window;
  const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null } });
  t.after(async () => {
    await server.close();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  globalThis.window = { location: { search: "" }, __TAURI_INTERNALS__: {} };
  const { app } = await server.ssrLoadModule("/src/store.svelte.ts");
  const request = { id: "invite", requester: "assistant", approver: "owner", device: "target", label: "Computer" };
  app.localId = "assistant-12345";
  app.backendConnected = true;
  app.ownedFleet = { in_fleet: true, network_id: "closed", members: [
    { device: "assistant", role: "member" }, { device: "owner", role: "owner" },
    { device: "manager", role: "controller" }, { device: "offline", role: "controller" },
    { device: "other", role: "member" },
  ], claim_requests: [request] };
  app.catalog.nodes = app.ownedFleet.members.map(({device}) => ({
    id: device, online: device !== "offline", app: true, relationship: { kind: "none" },
  }));
  assert.deepEqual(app.claimApprovers.map(m => m.device), ["owner", "manager"]);
  assert.equal(app.canRequestLocalClaim, true);
  app.applySessionSnapshot({ready:true, local_claim_offers:["target"]});
  assert.equal(app.canReviewClaim("target-12345"), true);
  assert.equal(app.canReviewClaim("public"), false);
  app.applySessionSnapshot({ready:true, local_claim_offers:[]});
  assert.equal(app.canReviewClaim("target"), false);
  assert.equal(app.nearbyClaimBlockReason, null);
  assert.equal(app.canClaimDevice, false);
  assert.equal(app.canManageFleet, false);
  assert.equal(app.outgoingClaim.id, "invite");
  assert.equal(app.claimStatus, "Awaiting approval");
  assert.deepEqual(app.incomingClaims, []);
  app.localId = "owner";
  assert.equal(app.incomingClaims[0].id, "invite");
  assert.equal(app.claimStatus, "1 to review");
  app.ownedFleet.claim_requests[0].approver = "manager";
  assert.deepEqual(app.incomingClaims, []);
  app.localId = "manager";
  assert.equal(app.incomingClaims[0].id, "invite");
  assert.equal(app.canRequestLocalClaim, false);
  assert.equal(app.canClaimDevice, true);
  app.localId = "assistant";
  app.ownedFleet.members[0].role = "controller";
  assert.equal(app.canClaimDevice, true);
  assert.equal(app.canRequestLocalClaim, false);
  app.backendConnected = false;
  assert.ok(app.nearbyClaimBlockReason);
});

test("offline fleet names survive sparse profiles and restart, while pending keys stay separate", async (t) => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalWindow = globalThis.window;
  const saved = new Map();
  let server;
  t.after(async () => {
    await server?.close();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value),
  } });
  let now = 1700000000000;
  t.mock.method(Date, "now", () => now);
  const key = "fixture-workstation";
  const pending = {device_id:"visitor-AB123", label:"Family PC", status:"pending_approval"};
  const fleet = {in_fleet:true, network_id:"private", members:[
    {device:key, label:""}, {device:"editor", label:"Editing PC"}, {device:"studio", label:"Studio"},
  ]};
  const peers = {lan:[{...pending, device_id:"unrelated"}], closed:[peer(key+"-AB123", "Work PC", []), pending]};
  const lan = [{device_id:"editor", label:"Old name"}, {device_id:"visitor", label:"Family PC"}];
  globalThis.window = {location:{search:""}, __TAURI_INTERNALS__:{invoke:async (command, args) => {
    if (command === "mesh_peers") return {peers:structuredClone(peers[args.network])};
    if (command === "mesh_roster_list") return {roster:args.network === "lan" ? structuredClone(lan) : []};
    if (command === "owned_roster") return structuredClone(fleet);
    if (command === "fleet_mfa_status") return {enrolled:false};
    throw new Error(command);
  }}};
  server = await createServer({server:{middlewareMode:true, hmr:false, watch:null}});
  const {app, canonicalNodeId} = await server.ssrLoadModule("/src/store.svelte.ts");
  const {graphFleetDevices} = await server.ssrLoadModule("/src/fleet-groups.ts");
  app.localId = "local";
  app.networks = [{config_id:"lan",network_id:"local-mesh"}, {config_id:"closed",network_id:"private"}];
  await app.syncMeshGraph();
  assert.equal(app.machineByAnyId("editor").label, "Editing PC");
  assert.equal(app.machineByAnyId("studio").online, false);
  assert.equal(app.machineByAnyId(key).label, "Work PC");
  app.applySessionSnapshot({ready:true, peers:[{node:key+"-AB123",label:"Renamed PC"}]});
  app.applySessionSnapshot({ready:true, peers:[{node:key+"-XY123",label:key}]});
  assert.equal(app.machineByAnyId(key).label, "Renamed PC");
  peers.closed = [pending];
  now += PRESENCE_GRACE_MS + 1;
  await app.syncMeshGraph();
  assert.equal(app.machineByAnyId(key).online, false);
  assert.equal(app.machineByAnyId(key).label, "Renamed PC");
  assert.equal(app.deviceNotes.get(key).seen, 1700000000000);
  assert.deepEqual([...app.pendingFleetDevices], [["visitor","Family PC"]]);
  assert.equal(app.isFleetMember("visitor"), false);
  assert.equal(graphFleetDevices().some(n => n.label === "Family PC"), false);
  const directory = () => directoryNodes(app.catalog.nodes, fleet.members, [], app.deviceNotes,
    canonicalNodeId, app.pendingFleetDevices);
  assert.equal(directory().filter(n => canonicalNodeId(n.id) === "visitor").length, 1);
  lan.splice(1);
  now += 31 * 86400000;
  const restarted = new app.constructor();
  restarted.localId = "local";
  restarted.networks = app.networks;
  await restarted.syncMeshGraph();
  assert.equal(restarted.machineByAnyId(key).label, "Renamed PC");
  assert.equal(restarted.machineByAnyId(key).online, false);
  assert.equal(restarted.deviceNotes.get(key).seen, 1700000000000);
  await app.syncMeshGraph();
  assert.equal(directory().find(n => n.id === "visitor")?.label, "Family PC");
  fleet.members.push({device:"visitor",label:"Family PC"});
  await app.syncMeshGraph();
  assert.equal(app.pendingFleetDevices.size, 0);
  assert.equal(app.isFleetMember("visitor"), true);
  assert.equal(graphFleetDevices().filter(n => n.id === "visitor").length, 1);
  fleet.members.pop();
  peers.closed = [];
  await app.syncMeshGraph();
  assert.equal(directory().some(n => n.id === "visitor"), false);
});

test("mesh polling reuses unchanged catalog state and applies real changes on the next poll", async (t) => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const fleetId = "fixture-member-A0000";
  const guestId = "fixture-guest-B0000";
  const fleetPeer = peer(fleetId, "Workstation", [endpoint(fleetId, "Main"), endpoint(fleetId, "Aux"), endpoint(fleetId, "Spare")]);
  const guestPeer = peer(guestId, "Guest", [endpoint(guestId, "Main")]);
  const joining = { device_id: "fixture-joining-C0000", label: "Joining", status: "pending_approval" };
  const rows = { main: [fleetPeer, guestPeer, joining], other: [structuredClone(guestPeer)] };
  const roster = {
    key: "fixture", version: 42, in_fleet: true,
    members: [{ device: "fixture-member", label: "Workstation", role: "member" }],
  };
  const unexpectedCommands = [];
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const originalWindow = globalThis.window;
  Object.defineProperty(globalThis, "localStorage", {
    value: { getItem: () => null },
    configurable: true,
  });
  globalThis.window = {
    location: { search: "" },
    __TAURI_INTERNALS__: {
      invoke: async (command, args) => {
        switch (command) {
          case "mesh_peers": return { peers: structuredClone(rows[args.network]) };
          case "mesh_roster_list":
            return { roster: args.network === "main" ? [{ device_id: "fixture-member", label: "Workstation" }] : [] };
          case "owned_roster": return structuredClone(roster);
          case "fleet_mfa_status": return { enrolled: false };
          default:
            unexpectedCommands.push(command);
            throw new Error(`Unexpected bridge command ${command}`);
        }
      },
    },
  };

  let server;
  try {
    server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null } });
    const { app } = await server.ssrLoadModule("/src/store.svelte.ts");
    app.networks = [
      { config_id: "main", network_id: "primary-mesh", label: "Main" },
      { config_id: "other", network_id: "alternate-mesh", label: "Alternate" },
    ];
    await app.syncMeshGraph();
    const { nodes, capabilities } = app.catalog;
    const [station, guest] = nodes;
    assert.equal(station.id, fleetId);
    assert.equal(guest.id, guestId);
    assert.equal(station.relationship.kind, "mine");
    assert.deepEqual(guest.networks, ["Alternate", "Main"]);
    assert.equal(capabilities.length, 4);
    assert.equal(app.pendingJoins.length, 1);
    const { summary, networks } = station;
    const { ownedFleet, pendingJoins } = app;

    await app.syncMeshGraph();
    assert.strictEqual(app.catalog.nodes, nodes);
    assert.strictEqual(app.catalog.capabilities, capabilities);
    assert.strictEqual(app.ownedFleet, ownedFleet);
    assert.strictEqual(app.pendingJoins, pendingJoins);
    assert.strictEqual(station.summary, summary);
    assert.strictEqual(station.networks, networks);

    const [main, aux, spare, guestDisplay] = capabilities;
    const extra = fleetPeer.capabilities.extra;
    extra.summary.storage[0].available_bytes -= 1024 ** 3;
    extra.endpoints = [{ ...extra.endpoints[0], default: true }, extra.endpoints[2], endpoint(fleetId, "Projector")];
    const alternateDisplay = { ...guestDisplay, label: "Alternate display" };
    rows.main[1] = { ...guestPeer, status: "offline", capabilities: undefined };
    rows.other[0].capabilities.extra.endpoints = [alternateDisplay];
    roster.members[0].role = "controller";
    await app.syncMeshGraph();

    assert.strictEqual(app.catalog.nodes, nodes);
    assert.strictEqual(app.catalog.nodes[0], station);
    assert.equal(station.summary.storage[0].available_bytes, extra.summary.storage[0].available_bytes);
    assert.equal(app.ownedFleet.members[0].role, "controller");
    assert.equal(guest.online, true);
    assert.equal(app.catalog.capabilities.find(({ id }) => id === main.id).default, true);
    assert.equal(app.catalog.capabilities.some(({ id }) => id === aux.id), false);
    assert.strictEqual(app.catalog.capabilities.find(({ id }) => id === spare.id), spare);
    assert.equal(app.catalog.capabilities.some(({ label }) => label === "Projector"), true);
    assert.equal(app.catalog.capabilities.find(({ id }) => id === guestDisplay.id).label, "Alternate display");

    const freshCapabilities = app.catalog.capabilities;
    const projector = freshCapabilities.find(({ label }) => label === "Projector");
    rows.other = [];
    rows.main.pop(); // Pending join approved or gone.
    await app.syncMeshGraph();
    assert.equal(guest.online, false);
    assert.equal(guest.recentlyConnected, true);
    assert.equal(app.pendingJoins.length, 0);
    assert.strictEqual(app.catalog.capabilities, freshCapabilities);

    rows.main = [fleetPeer];
    now += PRESENCE_GRACE_MS + 1;
    await app.syncMeshGraph();
    assert.deepEqual(app.catalog.nodes.map(({ id }) => id), [fleetId]);
    assert.deepEqual(app.catalog.capabilities.map(({ node }) => node), [fleetId, fleetId, fleetId]);
    assert.strictEqual(app.catalog.capabilities.find(({ id }) => id === projector.id), projector);

    // An idle mesh waiting for its first announce is not a pending device.
    rows.other = [];
    app.networks[1].phase = "joining";
    const progress = { report() {}, connecting: false };
    await app.syncMeshGraph(progress);
    assert.equal(progress.connecting, false);
    rows.other = [{ ...guestPeer, status: "reconnecting" }];
    await app.syncMeshGraph(progress);
    assert.equal(progress.connecting, true);
    assert.deepEqual(unexpectedCommands, []);
  } finally {
    await server?.close();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
    else delete globalThis.localStorage;
  }
});

test("a newer inventory count survives replay of the browser's cached presence", () => {
  const advert = {os:"windows 11", product:"Studio", cpu:"test", ram_bytes:1024, device_count:21, storage:[{name:"C"}]};
  const update = {os:"windows 11", product:"", cpu:"test", ram_bytes:1024, device_count:19};
  assert.deepEqual(currentInventory(advert, update), {...advert, device_count:19});
  assert.equal(advert.device_count, 21);
  assert.equal(currentInventory(advert), advert);
  assert.equal(currentInventory(advert, {...update, device_count:0}).device_count, 0);
});
