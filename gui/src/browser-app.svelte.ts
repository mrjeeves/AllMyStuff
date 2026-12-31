import { retireSavedRooms } from "./chat-call";
import { appendDirectDevices } from "./device-presence";
import { listenForChatResume } from "./browser/chat-readiness";
import { browserPush, securityPush } from "./browser/browser-push.svelte";
import { refreshStorage } from "./browser/browser-health.svelte";
import { connectChat } from "./browser/browser-direct";
import { setupFor, type BrowserSetup } from "./browser/browser-workspace";
import { version as webVersion } from "../package.json";
import { checkBrowserBuild, reloadBrowserApp, runningBuild, watchBrowserBuild } from "./browser/browser-updates";
export { reloadBrowserApp };
import { observeTraffic, trafficCapture, onCapture } from "./browser/browser-traffic";
import { createBrowserControls } from "./browser/browser-controls";
import { generateNetworkPhrase } from "./network-phrase";
import { BrowserRouteTraffic } from "./browser/route-traffic";
import { createSitesClient } from "./browser/browser-sites";
import { createPublisher } from "./browser/browser-publisher";
import { createFleetMeshes, type Catalog } from "./browser/fleet-meshes";
import { useIdentityStore } from "./browser/browser-identity.mjs";
import { createBrowserApps } from "./browser/browser-apps";
import { createBrowserDisk } from "./browser/browser-disk";
import { createLedger } from "./browser/browser-ledger";
import { createToolboxClient } from "./browser/browser-toolbox";
import { registerBrowserBackend, type Commands } from "./browser/browser-backend";
import { createBrowserNetworks, meshAddress } from "./browser/browser-networks";
import { peerPaths } from "./browser/peer-paths";
import { canonicalNodeId } from "./device-presence";
import { connectionProgress } from "./browser/connection-progress";
import { notify } from "./notifications";
import { mount, tick } from "svelte";
import App from "./ui/App.svelte";
import { app } from "./store.svelte";
import { setBrowserFilesTransport, setBrowserRouteTransport } from "./tauri";
import { pages, shortcuts, type Page } from "./task-navigation";
import { createBrowserRoutes, loadBrowserRoutes } from "./browser/browser-route-transport";
import { createBrowserSupport, isSupportRoute } from "./browser/browser-support";
import { createFleetScreen } from "./browser/browser-fleet-screen";
import { createBrowserSupportReceiver } from "./browser/browser-support-receiver";
import { createBrowserFiles } from "./browser/browser-files";
import { createBrowserFleet } from "./browser/browser-fleet";
import {
  browserMeshKey, createBrowserIdentity, describeBrowserIdentity, forgetBrowserMesh,
  loadBrowserMeshHistory, renameBrowserIdentity, saveBrowserMeshSelection,
  type BrowserDevice, type BrowserIdentity, type BrowserIdentityInfo, type BrowserMeshAddress, type BrowserMeshSession,
} from "./browser/index.mjs";
import type { Capability, MeshNode, NetworkConfigFull } from "./types";
import { currentInventory } from "./mesh-catalog";
import { LOCAL_CLAIM_NETWORK_ID } from "./types";
import { saveMeshSwitches } from "./venues";
import "./app.css";

type Identity = BrowserIdentity & BrowserIdentityInfo;
function report(error: unknown) {
  app.toast("warn", error instanceof Error ? error.message : String(error));
}

function appConfig(address: BrowserMeshAddress): NetworkConfigFull {
  const ice = (address.iceServers ?? []).map(item => ({
    ...item, urls: Array.isArray(item.urls) ? item.urls : [item.urls],
  }));
  return {
    id: browserMeshKey(address),
    network_id: address.mesh,
    label: address.label || address.mesh,
    signaling: { servers: address.relays ?? [address.relay], public_fallback: address.publicFallback, denylist: address.denylist },
    stun_servers: ice.filter(item => item.urls.some(url => /^stuns?:/.test(url))).map(({ urls }) => ({ urls })),
    turn_servers: ice.filter(item => item.urls.some(url => /^turns?:/.test(url)))
      .map(({ urls, username, credential }) => ({ urls, username, credential })),
  };
}

export async function mountBrowserApp(target: HTMLElement, { downloadUrl, addToHomeScreen }: {
  downloadUrl: string;
  addToHomeScreen?: () => void;
}) {
  let history = await loadBrowserMeshHistory();
  let identity: Identity | undefined;
  let suggestedName = $state("");
  let toolbox: ReturnType<typeof createToolboxClient> | undefined;
  let controls: ReturnType<typeof createBrowserControls> | undefined;
  let fleetMeshes: ReturnType<typeof createFleetMeshes> | undefined;
  let apps: ReturnType<typeof createBrowserApps> | undefined;
  let disk: ReturnType<typeof createBrowserDisk> | undefined;
  const profiles = new Map<string, { advert: unknown; profile: NonNullable<import("./tauri").SessionSnapshot["peers"]>[number] | undefined }>();
  let fleetScreen: ReturnType<typeof createFleetScreen> | undefined;
  let display: Capability | undefined;
  const screenFor = (peer: string) => app.browserFleet?.mayControl(peer) ? display : undefined;
  function latency(peer: string, ms: number) {
    if (app.webPeers.includes(peer)) app.webLatency[peer] = ms;
  }
  let fleetReady = false;
  const networks = createBrowserNetworks({
    readinessChanged: () => recovery.update(),
    retry(reason) {
      if (!document.hidden && !recovery.quiet()) app.toast("warn", reason, { tag: "mesh-retry" });
    },
    latency,
    identity() {
      if (!identity) throw new Error("Name this browser before joining a mesh.");
      return { ...identity, capabilities: localCapabilities, screenFor };
    },
    active: address => app.isVenueActive(venueFor(address)),
    changed() { direct?.meshesChanged(); showNetworkLists(); updateCatalog(); },
    receive(peer, channel, payload, reply, source, link) {
      if (direct?.meshMessage(peer,channel,payload,link)) return;
      if (!app.browserFleet?.receiveOwnership(peer, channel, payload, reply, source)) receivePeer(peer, channel, payload, link);
    },
    error: report,
  });
  let localCapabilities: Capability[] = [];
  let remote: ReturnType<typeof createBrowserRoutes> | undefined;
  let supportDevice: BrowserDevice | undefined;
  // Support and an ordinary console can coexist for the same peer. Resolve
  // only on permission changes, outside the video/input packet hot path.
  const supportConsolePeer = $derived(app.browserSupportNode && app.usesSupportConsole(app.browserSupportNode)
    ? app.browserSupportNode : undefined);
  let fleetAddress: BrowserMeshAddress | undefined;
  const recovery = connectionProgress(() => {
    const links = networks.chatLinks();
    return {
      meshes: links.length,
      ready: links.filter(link => link.ready).length,
      fleet: fleetAddress ? fleetReady : null,
    };
  }, value => { app.browserConnectionProgress = value; });
  let direct: ReturnType<typeof connectChat> | undefined;
  let directPeers: BrowserDevice[] = [];
  let fleetPeers: BrowserDevice[] = [];

  function venueFor(address: BrowserMeshAddress) {
    const relay = new URL(address.relay);
    const known = app.venues.find(venue => venue.signaling.some(server => {
      try { return new URL(server).href === relay.href; } catch { return false; }
    }));
    if (known) return known.id;
    const id = "browser-venue:" + relay.href;
    app.venues = [...app.venues, {
      id, label: relay.host, signaling: [relay.href], stun: [], turn: [],
    }];
    return id;
  }

  function showNetworkLists() {
    const addresses = [...history.meshes, ...(fleetAddress ? [fleetAddress] : [])];
    const enabled = [...history.enabled, ...(fleetAddress ? [fleetAddress] : [])];
    const venues = { ...app.networkVenues };
    for (const address of addresses) {
      const ids = [...new Set((address.relays ?? [address.relay]).map(relay => venueFor({ ...address, relay })))];
      // The runtime only knows the active relay subset. Preserve inactive
      // assignments too, including after reconnecting or reloading the app.
      const saved = venues[address.mesh];
      const membership = address !== fleetAddress && saved?.length && ids.every(id => saved.includes(id))
        ? saved : ids;
      venues[address.mesh] = venues[browserMeshKey(address)] = membership;
    }
    app.networkVenues = venues;
    app.networkConfigs = addresses.map(appConfig);
    const joined = new Set(enabled.map(browserMeshKey));
    app.disabledNets = history.meshes.map(appConfig).filter(net => !joined.has(net.id));
    app.networks = enabled.map(address => ({
      config_id: browserMeshKey(address), network_id: address.mesh, label: address.label || address.mesh,
      phase: address === fleetAddress || networks.joined(browserMeshKey(address)) ? "active" : "connecting",
    }));
    const active = app.networks.find(net => net.phase === "active");
    app.sessionNetwork = active?.config_id ?? null;
    app.meshStatus = active ? "joined" : enabled.length ? "connecting" : "idle";
    recovery.update();
  }

  const paths = peerPaths(canonicalNodeId, peer => app.browserFleet?.mediaSession(peer),
    peer => direct?.session(peer), networks.sessions);
  const sendPeer = paths.send;

  const rooms = "allmystuff/rooms/v1";
  let roomCodec: ((value:string) => string | undefined) | undefined;
  function receivePeer(peer: string, channel: string, payload: unknown, link: BrowserMeshSession) {
    if (channel === rooms) {
      const wire = roomCodec?.(JSON.stringify(payload));
      if (!wire) return;
      const message = JSON.parse(wire);
      if (message.kind === "invite" && !app.calls.some(r => r.id === message.room) &&
        message.room.split(":")[1] !== peer) return;
      app.handleRoomMessage(peer, message);
      return;
    }
    if(direct?.chat.files.receive(peer,channel,payload))return;
    fleetScreen?.receive(peer, channel, payload, link);
    app.webApplet(peer, channel, payload, false);
    toolbox?.receive(peer, channel, payload, false);
    controls?.receive(peer, channel, payload);
    app.webSites?.receive(peer, channel, payload);
    app.webPublisher?.receive(peer, channel, payload);
    app.browserFiles?.receive(peer, channel, payload);
    if (peer === supportConsolePeer && isSupportRoute(channel, payload)) return;
    remote?.receive(peer, channel, payload, link);
  }

  function updateCatalog() {
    fleetScreen?.reconcile();
    const members = history.enabled.map(address => address.mesh);
    const devices = new Map<string, BrowserDevice>();
    const membership = new Map<string, Set<string>>();
    const online = new Set<string>();
    for (const address of history.enabled) {
      const id = browserMeshKey(address);
      for (const peer of [...networks.roster(id), ...networks.online(id)]) {
        const meshes = membership.get(peer.id) ?? new Set<string>();
        membership.set(peer.id, meshes.add(address.mesh));
        if (!online.has(peer.id)) devices.set(peer.id, peer);
      }
      for (const peer of networks.online(id)) {
        online.add(peer.id);
        if (peer.presence || !devices.get(peer.id)?.presence) devices.set(peer.id, peer);
      }
    }
    const connectedFleet = new Set(fleetPeers.map(peer => peer.id));
    const reachable = new Set([...online, ...connectedFleet, ...directPeers.map(p=>p.id)]);
    const connected = new Set(reachable);
    app.webPeers = [...connected];
    for (const peer of Object.keys(app.webLatency)) {
      if (!connected.has(peer)) delete app.webLatency[peer];
    }
    app.webPublisher?.peers(reachable);
    const fleetMembers = new Set(app.ownedFleet?.members.map(member => member.device));
    const fleetMesh = fleetAddress ? [fleetAddress.mesh] : [];
    for (const member of app.ownedFleet?.members ?? []) {
      if (!devices.has(member.device)) {
        devices.set(member.device, { id: member.device, name: member.label });
      }
    }
    for (const peer of [...directPeers, ...fleetPeers]) devices.set(peer.id, { ...devices.get(peer.id), ...peer });
    if (identity) devices.delete(identity.id);
    if (supportDevice) {
      const ordinary = devices.get(supportDevice.id);
      devices.set(supportDevice.id, {
        ...supportDevice,
        ...ordinary,
        capabilities: Array.from(new Map(
          [...(ordinary?.capabilities ?? []), ...(supportDevice.capabilities ?? [])].map(cap => [cap.id, cap]),
        ).values()),
      });
      reachable.add(supportDevice.id);
    }
    for (const id of profiles.keys()) {
      if (!devices.has(id)) { profiles.delete(id); remote?.forgetProfile(id); }
    }
    const freshProfiles: NonNullable<import("./tauri").SessionSnapshot["peers"]> = [];
    const nodes: MeshNode[] = Array.from(devices.values(), (peer) => {
      const share = direct?.incoming.snapshot()[peer.id];
      const member = fleetMembers.has(peer.id);
      const networkIds = [...(membership.get(peer.id) ?? []), ...(member ? fleetMesh : [])];
      const node: MeshNode = {
        id: peer.id,
        label: peer.name || peer.hostname || peer.id.slice(0, 12),
        hostname: peer.hostname,
        kind: "machine",
        online: reachable.has(peer.id),
        relationship: share?.grants.length ? { kind: "shared", ...share } : { kind: member ? "mine" : "unclaimed" },
        features: peer.features,
        app: Boolean(peer.app || peer.appVersion),
        version: peer.appVersion,
        summary: peer.summary,
        networks: networkIds, networkIds,
      };
      if (peer.presence && remote) {
        let cached = profiles.get(peer.id);
        if (cached?.advert !== peer.presence) {
          cached = { advert: peer.presence, profile: remote.profile(peer.id, peer.presence) };
          profiles.set(peer.id, cached);
        }
        if (cached?.profile) {
          // Saved roster adverts can outlive the display cache. Never renew
          // old membership data by replaying them, or from a Support route.
          const live = connected.has(peer.id);
          const profile = live && peer.summary
            ? { ...cached.profile, summary: currentInventory(cached.profile.summary, peer.summary) }
            : cached.profile;
          app.applyPeerDetails(node, profile, live);
          if (live) freshProfiles.push(profile);
        }
      }
      node.claimable = !member && !node.owner && !!networks.claimTarget(peer.id);
      return node;
    });
    if (identity) {
      appendDirectDevices(nodes, app.direct.links, identity.id);
      app.rememberFleetProfiles(freshProfiles);
      app.reconcileBrowserDirectory(nodes, connected);
      const networkIds = [...members, ...fleetMesh];
      nodes.unshift({
        id: identity.id, label: identity.name, kind: "this", online: true, version: webVersion,
        relationship: { kind: "mine" }, app: true, claimable: !!app.browserFleetStatus.offering,
        networks: networkIds, networkIds,
      });
    }
    app.catalog = {
      nodes,
      capabilities: [...localCapabilities, ...Array.from(devices.values()).flatMap(peer => {
        const caps = (peer.presence ? profiles.get(peer.id)?.profile?.capabilities : undefined) ?? peer.capabilities ?? [];
        if (peer.id !== supportDevice?.id) return caps;
        return Array.from(new Map([...caps, ...(supportDevice.capabilities ?? [])].map(cap => [cap.id, cap])).values());
      })],
      routes: app.catalog.routes,
    };
    app.webSites?.reconcile();
    if (app.selectedNodeId && !nodes.some(node => node.id === app.selectedNodeId)) app.selectNode(null);
    const fileAndRoutePeers = connected;
    // Release owned console routes before transport cleanup marks unrelated
    // routes rejected. This also handles a loss and return in the same turn.
    app.reconcileOpenViewers();
    remote?.keepOnlinePeers(fileAndRoutePeers, supportConsolePeer);
    app.browserFiles?.reconcile(fileAndRoutePeers);
    controls?.reconcile(fileAndRoutePeers);
    for (const peer of Object.keys(app.remoteSites)) {
      if (!fileAndRoutePeers.has(peer) || !app.browserFleet?.owns(peer)) delete app.remoteSites[peer];
    }
    if (app.rosterNetwork) app.roster = rosterRows(app.rosterNetwork);
  }

  function rosterRows(id: string) {
    const peers = networks.roster(id);
    const online = new Set(networks.online(id).map(peer => peer.id));
    return peers.map(peer => ({ device_id: peer.id, label: peer.name, online: online.has(peer.id) }));
  }

  async function initializeIdentity(saved: BrowserIdentity) {
    suggestedName = saved.suggested ? saved.name : "";
    identity = { ...saved, ...await describeBrowserIdentity(saved) };
    if (!fleetMeshes) {
      const me=identity.id;
      const catalogKey=(scope:string)=>["ams-meshes-v1",me,scope];
      fleetMeshes=createFleetMeshes(me,{
        send:(peer,name,payload)=>app.browserFleet?.send(peer,name,payload) ?? false,
        read:async scope=>(await useIdentityStore("readonly",store=>store.get(catalogKey(scope))) ?? {}) as Catalog,
        write:async (scope,records)=>{ await useIdentityStore("readwrite",store=>store.put(records,catalogKey(scope))); },
        rows:()=>history.meshes.map(m=>({key:m.mesh,label:m.label||m.mesh,on:history.enabled.some(active=>active.mesh===m.mesh)})),
        async apply(key,config) {
          if (config) await configure(meshAddress({...config,id:key}),false);
          else {
            for (const m of history.meshes.filter(m=>m.mesh===key)) await forgetSaved(m);
            app.reconcileMeshPreference(key,true);
          }
        },
        async toggle(key,enabled) {
          const address=history.meshes.find(m=>m.mesh===key);
          if (!address) throw Error("Unknown mesh.");
          await configure(address,enabled);
          app.reconcileMeshPreference(key,false,enabled);
        },
        report
      });
      const checkMeshes = () => void fleetMeshes?.probe().catch(report);
      setInterval(checkMeshes,45000);
      window.addEventListener("online",checkMeshes);
      document.addEventListener("visibilitychange",()=>{
        if (!document.hidden) checkMeshes();
      });
    }
    disk ??= createBrowserDisk(identity.id);
    apps ??= createBrowserApps(identity.id, (peer,channel,data)=>app.browserFleet?.send(peer,channel,data) ?? false);
    Object.assign(disk.commands,apps.commands);
    if (!controls) {
      disk.commands.traffic_capture = ({ action }) => trafficCapture(action);
      disk.commands.on_traffic_capture = ({ callback }) => onCapture(callback as Parameters<typeof onCapture>[0]);
      registerBrowserBackend({ ...meshCommands, ...disk.commands });
    }
    app.localId = identity.id;
    retireSavedRooms();
    try {
      const pins = JSON.parse(localStorage.getItem("ams.drivePins." + identity.id) ?? "[]");
      if (Array.isArray(pins)) app.browserDrivePins = pins.filter(pin =>
        typeof pin?.peer === "string" && typeof pin.label === "string" && (!pin.folder || typeof pin.folder === "string"));
    } catch { /* Optional device-local shortcuts. */ }
    app.identity = { device_id: identity.displayId, pubkey: identity.id, label: identity.name };
    app.backendConnected = true;
    if (!remote) {
      try {
        await initializeRoutes(identity);
      } catch (error) {
        console.warn("Couldn't initialize browser sessions", error);
      }
    }
    app.browserFleet?.updateName(identity.name);
    updateCatalog();
  }

  function reconcileSessionAccess() {
    const folder = app.browserFolder?.id;
    if (folder && app.filesNodeId && !app.sharedFoldersFrom(app.filesNodeId).some(f => f.id === folder)) {
      app.closeFiles();
      app.toast("info","The shared folder is no longer available.");
    }
    toolbox?.reconcile();
    for (const view of app.webVideos) {
      const device = app.machineByAnyId(view.peer);
      if (app.waitingPopouts[view.cap] && !view.control && !view.support && view.peer !== supportConsolePeer) continue;
      if (!device?.online || !app.consoleAccess(device).remote || (view.control && !app.webToolboxAccess(view.peer)) ||
          view.support !== (view.peer === supportConsolePeer)) view.close();
    }
    if (app.webToolbox && !app.webToolboxAccess(app.webToolbox.peer)) app.webToolbox = null;
    const terminal = app.terminalNodeId;
    if (terminal && !app.terminalAllowed(app.machineByAnyId(terminal))) remote?.revokeTerminalAccess(terminal);
    const node = app.consoleNode;
    if (app.consoleWaiting) return;
    if (node && !app.consoleAccess(node).remote) void app.closeConsole();
    else if (node) {
      const access = app.consoleAccess(node);
      if (app.consoleControl && !access.control) app.toggleConsoleControl();
      if (app.consoleAudio && !access.audio) app.toggleConsoleAudio();
    }
  }

  async function initializeRoutes(device: Identity) {
    const bindings = await loadBrowserRoutes(device.displayId);
    app.webProbe = paths.probe;
    roomCodec = bindings.roomMessage;
    localCapabilities = bindings.capabilities.filter(c => c.origin !== "call" ||
      (c.media === "display" ? typeof navigator.mediaDevices?.getDisplayMedia === "function" :
      typeof navigator.mediaDevices?.getUserMedia === "function"));
    if (typeof navigator.mediaDevices?.getDisplayMedia === "function") {
      display = bindings.supportDisplay;
      fleetScreen = createFleetScreen(display.id, bindings.createSupportScreen,
        peer => !!app.browserFleet?.mayControl(peer),
        request => app.browserScreen = request, report);
    }
    controls = createBrowserControls(bindings, {
      send: sendPeer,
      owns: peer => !!app.browserFleet?.owns(peer),
      label: peer => app.machineByAnyId(peer)?.label ?? peer.slice(0, 12),
      sites: event => app.applyNodeSites(event),
      notice: report,
    });
    toolbox = createToolboxClient(bindings.peerCommand, peer => app.webToolboxAccess(peer),
      (peer, channel, payload, support) => support
        ? app.browserSupport?.sendRoute(peer, channel, payload) ?? false
        : sendPeer(peer, channel, payload));
    // Mesh Chat routes use live, peer-bound proofs. Only signed siblings sync fleet data.
    const connections = connectChat(device, bindings.chatCore, bindings.support, {
      reviewingPhone: () => app.canClaimDevice && !!app.browserFleet?.reviewingPhone(),
      canJoin: () => !!app.browserFleet && !app.inFleet && !app.browserFleetStatus.offering &&
        !app.browserFleetStatus.joining && !app.browserFleetStatus.progress,
      approveJoin: (peer) => fleet().approveJoin(peer),
      cancelJoin: () => fleet().cancelClaim(),
      claimApproved: (peer, code) => fleet().claim(code, peer),
      latency,
      meshes: networks.chatLinks,
      grants: () => remote?.receivedShares() ?? {},
      fromLink: (id,peer,name,grants) => remote?.directShares(id,peer,name,grants),
      changed() {
        app.setBrowserShares(Object.values(connections.incoming.snapshot()));
        updateCatalog();
        reconcileSessionAccess();
      },
      fleet: (peer,channel,payload) => !!app.browserFleet?.send(peer,channel,payload),
      attestChat: (author,signature) => app.browserFleet?.attestChat(author,signature),
      styles(value) { app.deviceStyles = value; },
      inventory(value) { app.direct = value; },
      state(value,peers) {
        app.direct = value;
        directPeers = peers;
        remote?.pruneShares(value.links, app.fleetMemberIds);
        updateCatalog();
        reconcileSessionAccess();
      },
      report, receive: receivePeer,
    });
    direct = connections;
    const {chat} = connections;
    listenForChatResume(chat.resume);
    const traffic = new BrowserRouteTraffic();
    registerBrowserBackend({ ...meshCommands, ...disk!.commands, ...controls.commands, toolbox: toolbox.call,
      route_traffic: () => traffic.snapshot(),
      fleet_management: ({input}) => connections.manage(input),
      sharing_connection: ({payload}) => (payload as {action: string}).action === "create_contact"
        ? connections.createContact()
        : (payload as {action: string}).action === "device_style"
        ? connections.styles.change(payload as Parameters<typeof connections.styles.change>[0])
        : connections.action(payload as Parameters<typeof connections.action>[0]),
      chat_attachment: args=>chat.files.download(args as Parameters<typeof chat.files.download>[0]),
      chat_action: ({payload}) => chat.action(payload as Parameters<typeof chat.action>[0]) });
    remote = createBrowserRoutes(device.displayId, bindings,
      peer => peer === supportConsolePeer ? app.browserSupport?.mediaSession(peer)
        : paths.first(peer),
      (peer, channel, payload) => {
        if (peer === supportConsolePeer && isSupportRoute(channel, payload)) {
          return app.browserSupport?.sendRoute(peer, channel, payload) ?? false;
        }
        return sendPeer(peer, channel, payload);
      },
      (route, state, session) => {
        app.browserFiles?.routeState(route, state);
        app.applyBrowserRouteState(route, state, session);
      },
      connections.incoming.project, peer => !!app.browserFleet?.owns(peer), files => {
        if (disk) void runtime.importFiles("/", files).then(() => app.toast("info", "Clipboard files saved to Browser files."), report);
      }, {
        link: paths.first,
        validSource: route => {
          const cap = app.capability(route.from);
          return !!cap && cap.media === route.media && cap.flow !== "sink" && cap.origin !== "application";
        },
        route: (room, route) => app.webCallRoute(room, route),
        remove: id => app.webCallClosed(id),
        source: (room, id, on) => app.webCallSource(room, id, on),
        warn: message => app.toast("warn", message),
      }, traffic);
    app.webCalls = remote.calls;
    setBrowserRouteTransport(remote.transport);
    app.browserFiles = createBrowserFiles(device.displayId,
      sendPeer,
      (route, state) => app.applyBrowserRouteState(route, state),
      (peer, folder) => folder === undefined ? !!app.browserFleet?.owns(peer) : connections.incoming.snapshot()[peer]?.grants.some(grant =>
        grant.media === "storage" && (grant.role === "provide" || grant.role === "both") &&
        grant.capability?.split(":").slice(1).join(":") === "folder:" + folder,
      ) ?? false,
      route => remote?.transport.disconnect(route), traffic,
    );
    setBrowserFilesTransport(app.browserFiles);
    remote?.calls.close();
    fleetScreen?.close();
    app.webPublisher?.reset();
    app.webSites = createSitesClient(device.displayId, sendPeer, (peer,port,target) => {
      const node = app.machineByAnyId(peer);
      return !!node?.online && app.sitesAllowed(node) && app.visibleSitesFrom(node).some(site =>
        site.scheme === "http" && site.port === port && site.id === "tcp:" + port &&
        (target === "home" || target === "launcher" || !!node.kvm && (!node.kvm.web || node.kvm.web === site.id)));
    }, traffic);
    app.webPublisher = createPublisher(device.displayId, () => device.name || "Browser", sendPeer,
      rows => app.webShares = rows, peer => app.isFleetMember(peer));
    app.webPublisher.peers(new Set(app.webPeers));
    const ledger = createLedger((peer, channel, data) => app.browserFleet?.send(peer, channel, data) ?? false);
    app.webLedger = ledger;
    app.browserFleet = await createBrowserFleet({ ...device, capabilities: localCapabilities, screenFor }, bindings.fleet, {
      authorize:async(target,action,current,mesh)=>{
        if(!apps)throw Error("Wait for fleet security to load.");
        return apps.authorize(target,action,current,mesh);
      },
      latency,
      confirmTab,
      profile: networks.setFleetProfile,
      ready(value) { fleetReady = value; recovery.update(); },
      status(value) {
        app.browserFleetStatus = value;
        networks.offerClaim(value.meshOffer?.key ?? (!!value.code && !!value.publicClaims));
        if (app.localNode) app.localNode.claimable = !!value.offering;
      },
      devices(fleet, address, peers, meshId, pending, fleetId) {
        app.browserPendingFleet = pending;
        app.ownedFleet = fleet;
        const trusted=peers.filter(peer=>app.browserFleet?.mayControl(peer.id));
        const computers=trusted.filter(p => p.runtime !== "browser").map(p => p.id);
        for (const sender of [browserPush, securityPush]) sender.connect(fleet, computers, bindings.chatCore.browser_chat_channel(),
          (peer,channel,data)=>chat.push(peer,channel,data));
        fleetAddress = fleet ? address : undefined;
        fleetPeers = peers;
        connections.reconcile(fleet, identity?.name || device.name, peers.map(p=>p.id),meshId,fleetId,computers);
        app.webFleetPeers = computers;
        ledger.reconcile(app.webFleetPeers);
        fleetMeshes?.reconcile(fleet,peers.map(p=>p.id),computers);
        apps?.reconcile(fleet?.network_id ?? "",trusted.map(peer=>peer.id),
          fleet?.members.filter(m=>m.role==="owner" || m.role==="controller").map(m=>m.device),
          fleet?.members.filter(m=>m.role==="owner").map(m=>m.device));
        showNetworkLists();
        updateCatalog();
        reconcileSessionAccess();
      },
      channel(peer, name, payload, link) {
        if (connections.homeMessage(peer,name,payload)) return;
        if (fleetMeshes?.receive(peer,name,payload)) return;
        if (apps?.receive(peer,name,payload)) return;
        ledger.receive(peer, name, payload);
        receivePeer(peer, name, payload, link);
      },
    });
    app.browserSupport = createBrowserSupport({ ...device, capabilities: localCapabilities }, bindings.support, {
      directory(rows) { app.cecCustomers = rows; },
      session(event, code) {
        app.browserSupportCode = code ?? "";
        app.applyCecSession(event);
      },
      device(profile) {
        // Joining or ending Support must leave an independent viewer alone.
        if (supportConsolePeer && profile?.id !== supportConsolePeer && app.consoleNodeId &&
            app.isSameMachine(app.consoleNodeId, supportConsolePeer)) {
          void app.closeConsole();
        }
        supportDevice = profile;
        app.browserSupportNode = profile?.id ?? null;
        updateCatalog();
        reconcileSessionAccess();
        if (profile && app.supportChatNode === profile.id && app.webToolboxAccess(profile.id)) {
          app.openToolbox(profile.id, true);
        }
      },
      chat(peer, message) { app.applyCecChat({ peer, message }); },
      route(peer, channel, payload) {
        app.webApplet(peer, channel, payload, true);
        toolbox?.receive(peer, channel, payload, true);
        if (peer === supportConsolePeer) remote?.receive(peer, channel, payload);
      },
      notice: report,
    });
    app.browserSupportReceiver = createBrowserSupportReceiver(
      device, bindings.support, bindings.supportDisplay, bindings.createSupportScreen,
      {
        introduction: connections.introduction,
        state(value) { app.browserReceivingSupport = value; },
        chat(message) {
          if (!app.browserIncomingChat.some(line => line.id === message.id)) {
            const tech = app.browserReceivingSupport.technician;
            if (message.from === "technician" && tech) {
              notify({kind:"supportChat", id:message.id, peer:tech.tech,
                sender:tech.agent_name || "Technician", text:message.text});
            }
            app.browserIncomingChat = [...app.browserIncomingChat, message];
          }
        },
        resetChat() { app.browserIncomingChat = []; },
        newRequest() {
          const req = app.browserReceivingSupport.pending;
          if (req) notify({kind:"request",id:req.session_id,sender:req.agent_name || "A technician",control:req.want_control});
          if (app.taskLocation.page !== "support") app.toast("info", "A support request is waiting in Support.");
        },
      },
    );
  }

  async function configure(config: BrowserMeshAddress, enabled: boolean) {
    if (!identity) throw new Error("Name this browser before joining a mesh.");
    if (enabled && !globalThis.RTCPeerConnection) throw new Error("This browser does not support WebRTC.");
    history = await saveBrowserMeshSelection(config, enabled);
    if (app.browserFleetStatus.meshOffer?.key === browserMeshKey(config)) app.browserFleet?.cancelClaim();
    if (enabled) await networks.open(config);
    else await networks.stop(browserMeshKey(config));
    showNetworkLists();
    updateCatalog();
  }

  async function forgetSaved(config: BrowserMeshAddress) {
    const id = browserMeshKey(config);
    if (app.browserFleetStatus.meshOffer?.key === id) app.browserFleet?.cancelClaim();
    await networks.stop(id);
    history = await forgetBrowserMesh(config);
    networks.forget(id);
    if (app.rosterNetwork === id) {
      app.rosterNetwork = null;
      app.roster = [];
    }
    showNetworkLists();
    updateCatalog();
  }

  async function resume(reportFailure = false) {
    const results = await Promise.allSettled(history.enabled.map(config => networks.open(config)));
    showNetworkLists();
    updateCatalog();
    const failed = results.filter(result => result.status === "rejected");
    if (reportFailure && failed.length) throw failed[0].reason;
    for (const failure of failed) report(failure.reason);
  }

  function savedMesh(id: string) {
    return history.meshes.find(address => browserMeshKey(address) === id || address.mesh === id);
  }

  // Only remember the guide's place. Publishing is an explicit, transient action.
  // Installation does not turn the original browser tab into the new app.
  const standalone = window.matchMedia("(display-mode: standalone)");
  const inApp = () => standalone.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone;
  let installed = $state(inApp());
  let tabAccepted = $state(false);
  function confirmTab() {
    if (installed || tabAccepted || !addToHomeScreen) return true;
    return window.confirm("Link this browser tab? You may miss alerts when it closes. For Chat and call invites, open AllMyStuff from your Home Screen first.");
  }
  let setup = $state.raw<BrowserSetup>({ step: "done" });
  const setupKey = () => "allmystuff.browserSetup.v1." + app.localId;
  function restoreSetup(): BrowserSetup {
    let saved: unknown;
    try { saved = JSON.parse(localStorage.getItem(setupKey()) ?? "null"); }
    catch { /* IndexedDB still owns the browser identity. */ }
    return setupFor(saved, app.inFleet, !installed && !!addToHomeScreen, !!suggestedName);
  }

  const runtime = {
    updates: { current: runningBuild(), version: webVersion, check: checkBrowserBuild, reload: reloadBrowserApp },
    refreshStorage,
    async refreshDevice() {
      history = await loadBrowserMeshHistory();
      showNetworkLists();
    },
    refreshCatalog: updateCatalog,
    get installed() { return installed; },
    get tabAccepted() { return tabAccepted; },
    acceptTab() { tabAccepted = true; },
    get setup() { return setup; },
    restartSetup() { tabAccepted = false; runtime.setSetup(setupFor(null, app.inFleet, !installed && !!addToHomeScreen, true)); },
    setSetup(next: BrowserSetup) {
      if (next.step !== "link" && next.step !== "name") tabAccepted = false;
      setup = next;
      try { localStorage.setItem(setupKey(), JSON.stringify(next)); } catch { /* This visit only. */ }
    },
    get suggestedName() { return suggestedName; },
    downloadUrl,
    addToHomeScreen,
    observeTraffic,
    async importFiles(dir: string, files: File[]) {
      if (!disk) throw new Error("Name this browser first.");
      const result = await disk.importFiles(dir, files);
      app.webDiskChange = {dir};
      return result;
    },
    async rename(name: string) {
      const clean = name.trim();
      if (!clean || clean.length > 64) throw new Error("Enter a browser device name of up to 64 characters.");
      if (!identity || !app.identity) throw new Error("Browser identity is unavailable.");
      const saved = await renameBrowserIdentity(clean, { keepSuggested: clean === suggestedName });
      suggestedName = "";
      if (identity.name === saved.name) return;
      identity.name = saved.name;
      app.identity.label = saved.name;
      networks.rename(saved.name);
      app.browserFleet?.updateName(saved.name);
      app.browserSupport?.updateName(saved.name);
      app.browserSupportReceiver?.updateName(saved.name);
      updateCatalog();
    },
    async join(config: NetworkConfigFull) {
      const prior=history.meshes.find(address=>address.mesh===config.network_id);
      if (prior) return configure(prior,true);
      await fleetMeshes!.change(config.network_id,config,()=>configure(meshAddress(config),true));
    },
    async updateNetwork(config: NetworkConfigFull) {
      if (fleetAddress && config.network_id === fleetAddress.mesh && app.browserFleet) {
        return app.browserFleet.setVenues(config);
      }
      const prior = savedMesh(config.id);
      if (!prior) throw new Error("This mesh is no longer saved.");
      await configure(meshAddress(config, prior), history.enabled.some(address => browserMeshKey(address) === config.id));
    },
    async toggle(id: string, enabled: boolean) {
      if (id === LOCAL_CLAIM_NETWORK_ID) {
        app.meshSwitches[id] = { paused: !enabled, unlocked: [], off: [] };
        saveMeshSwitches(app.meshSwitches);
        return;
      }
      const config = savedMesh(id);
      if (config) await configure(config, enabled);
    },
    async forget(id: string) {
      const config = savedMesh(id);
      if (!config) return;
      await fleetMeshes!.change(config.mesh,null,()=>forgetSaved(config));
    },
    async reconnect(automatic = false) {
      if (!automatic) recovery.manual();
      app.browserFleet?.reconnect();
      await networks.stop();
      await resume(true);
    },
  };

  async function forgetPeer(config: BrowserMeshAddress, peer: string) {
    if (networks.online(browserMeshKey(config)).some(item => item.id === peer)) {
      throw new Error("Disconnect the device before removing its saved entry.");
    }
    await networks.removePeer(config, peer);
    if (!history.meshes.some(m => networks.roster(browserMeshKey(m)).some(p => p.id === peer))) {
      app.forgetFleetProfile(peer);
    }
  }

  function fleet() {
    if (!app.browserFleet) throw new Error("Name this browser before setting up a fleet.");
    return app.browserFleet;
  }

  const meshCommands: Commands = {
    room_scope_set({room, members}) {
      if (typeof room === "string" && Array.isArray(members)) remote?.calls.scope(room, members);
      return null;
    },
    room_scope_leave({room}) {
      if (typeof room === "string") remote?.calls.leave(room);
      return null;
    },
    room_send({ members, message }) {
      const wire = roomCodec?.(JSON.stringify(message));
      if (!wire || !Array.isArray(members)) return 0;
      const event = JSON.parse(wire);
      let count = 0;
      for (const peer of new Set(members)) {
        if (typeof peer === "string" && peer !== app.localId && sendPeer(peer,rooms,event)) count++;
      }
      return count;
    },
    clipboard_paste: ({ routeId }) => remote?.clip.paste(String(routeId)),
    clipboard_pull: ({ routeId }) => remote?.clip.pull(String(routeId)),
    clipboard_drop: ({ routeId, files }) => remote?.clip.upload(String(routeId), files as File[]),
    fleet_start: ({ name }) => fleet().start(String(name)),
    fleet_set_name: ({ name }) => fleet().rename(String(name)),
    fleet_kick: ({ device }) => fleet().remove(String(device).split("-")[0]),
    claim_via_code: ({ code, publicOnce }) => {
      if (publicOnce !== true) throw new Error("Confirm this remote claim before continuing.");
      return fleet().claim(String(code));
    },
    claim_node: ({ node, publicOnce }) => {
      const target = networks.claimTarget(String(node).split("-")[0]);
      if (!target) throw new Error("This device is no longer advertising a claim. Try its remote claim ID.");
      if (!target.local && publicOnce !== true) return "confirm_public";
      return fleet().claim(target);
    },
    mesh_identity: () => app.identity,
    mesh_identity_set_label: ({ label }) => runtime.rename(String(label)),
    device_meshes: ({ node,key,enabled,edit }) => {
      const id = String(node ?? app.localId);
      return fleetMeshes!.request(id,key as string|undefined,enabled as boolean|undefined,app.isKvm(app.machineByAnyId(id)),edit as import("./tauri").MeshEdit|undefined);
    },
    mesh_network_add: ({ config }) => runtime.join(config as NetworkConfigFull),
    mesh_network_update: ({ config }) => runtime.updateNetwork(config as NetworkConfigFull),
    mesh_network_remove: ({ network }) => runtime.forget(String(network)),
    network_set_enabled: ({ network, enabled }) => runtime.toggle(String(network), enabled === true),
    mesh_network_id_generate: () => ({ network_id: generateNetworkPhrase() }),
    mesh_network_reconnect: ({network}) => {
      const id = String(network);
      if (id === app.fleetNetworkId) return app.browserFleet?.reconnect();
      return runtime.toggle(id,true);
    },
    network_reconnect: ({ peer, network }) => {
      if (peer) {
        const id = String(peer).split("-")[0];
        const fleet = (!network || network === app.fleetNetworkId) && app.browserFleet?.reconnectPeer(id);
        const mesh = networks.reconnectPeer(id,network ? String(network) : undefined);
        if (!mesh && !fleet) throw new Error("There is no active connection to restart.");
        return;
      }
      if (network && network === app.fleetNetworkId) return app.browserFleet?.reconnect();
      if (network) return runtime.toggle(String(network), true);
      return runtime.reconnect();
    },
    mesh_networks: () => ({ networks: [...app.networks] }),
    mesh_config_show: () => ({ config: { networks: [...app.networkConfigs] } }),
    disabled_networks: () => [...app.disabledNets],
    owned_roster: () => app.ownedFleet,
    set_claimable: ({ claimable }) => {
      if (claimable === true) fleet().startClaim();
      else fleet().cancelClaim();
      return !!app.browserFleetStatus.offering;
    },
    set_public_claims: ({ on }) => fleet().setPublicClaims(on === true),
    fleet_leave: () => fleet().leave(),
    share_stop: ({ person }) => remote?.forgetShare(String(person)),
    mesh_roster_list: async ({ network }) => {
      const config = savedMesh(String(network));
      if (!config) return { roster: [] };
      await networks.load(config);
      return { roster: rosterRows(browserMeshKey(config)) };
    },
    mesh_peers: ({ network }) => {
      const config = savedMesh(String(network));
      const peers = config ? networks.online(browserMeshKey(config)) : [];
      return { peers: peers.map(peer => ({ device_id: peer.id, label: peer.name, status: "active" })) };
    },
    mesh_roster_remove: ({ network, deviceId }) => {
      const config = savedMesh(String(network));
      return config ? forgetPeer(config, String(deviceId)) : undefined;
    },
    forget_node: async ({ node }) => {
      const peer = String(node).split("-")[0];
      if (app.browserFleet?.owns(peer)) throw new Error("Manage fleet membership from the fleet owner.");
      if (app.machineByAnyId(peer)?.online) throw new Error("This device is still online.");
      for (const config of history.meshes) await forgetPeer(config, peer);
    },
    mesh_network_export_file: ({ path, config }) => {
      const file = new Blob([JSON.stringify(config, null, 2)], { type: "application/json" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = String(path);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      return path;
    },
  };
  registerBrowserBackend(meshCommands);

  app.browserWorkspace = runtime;
  void refreshStorage().catch(()=>{});
  app.catalog = { nodes: [], capabilities: [], routes: [] };
  // The browser is a usable device before the first task renders. IndexedDB
  // keeps the winning name and key together even if two tabs open at once.
  const words = generateNetworkPhrase(2).split("-").map(word => word[0].toUpperCase() + word.slice(1));
  await initializeIdentity(await createBrowserIdentity(words.join(" ") + " Browser", { suggested: true }));
  showNetworkLists();
  await resume();
  setup = restoreSetup();
  standalone.addEventListener("change", () => {
    installed = inApp();
    if (installed && setup.step === "install") runtime.setSetup({ step: "name" });
  });

  function followLink() {
    const id = location.hash.slice(1);
    if (!id) return;
    // Use an incoming shortcut once so it cannot override later navigation on reload.
    const target = shortcuts.find(link => link.id === id);
    if(id.startsWith("library?") && id.length<=2048)app.openTask("library","domain:ams://library/add?"+id.slice(8));
    else if (id === "devices" || id === "normal" || id === "advanced") app.openDevices();
    else if (id === "chat") app.openTask("rooms");
    else if (id === "network") app.openTask("networking");
    else if (id === "fleet") app.openSettings("fleet");
    else if (id === "agent-skill") app.openTask("agents");
    else if (id === "features" || id === "tasks" || id === "overview") app.openTask("home");
    else if (Object.hasOwn(pages, id)) app.openTask(id as Page);
    else if (target && "task" in target) app.openTask(target.task);
    else if (target && "settings" in target) app.openSettings(target.settings);
    else return;
    window.history.replaceState(window.history.state, "", location.pathname + location.search);
  }

  // Resolve navigation before rendering. A temporary Overview during startup
  // would unnecessarily subscribe a browser that opened a different task.
  // A guide can outlive a visit to another task. Resume the unfinished
  // step on a normal launch, while allowing notification links to win.
  if (setup.step === "done") app.restoreWorkspace();
  else app.openTask("home");
  if (location.hash) followLink();
  const component = mount(App, { target });
  await tick();
  watchBrowserBuild(() => void app.checkUpdates(true));

  // The venue layer already probes its sockets on foreground. Show the
  // result without restarting sessions or replaying warnings from sleep.
  let restoring = false;
  let lastCheck = -Infinity;
  function foreground(event?: Event) {
    if (document.hidden || restoring) {
      recovery.suspend();
      return;
    }
    app.toasts = app.toasts.filter(toast => toast.tag !== "mesh-retry");
    recovery.begin();
    // Coalesce online + visibilitychange. A persisted pageshow already reconnects.
    if (event && performance.now() - lastCheck > 750) {
      lastCheck = performance.now();
      direct?.checkPending();
      app.browserFleet?.checkPresence();
    }
  }
  foreground();
  document.addEventListener("visibilitychange", foreground, true);
  window.addEventListener("online", foreground, true);

  let resumeSupport = false;
  window.addEventListener("hashchange", followLink);
  window.addEventListener("pagehide", () => {
    restoring = true;
    recovery.suspend();
    for (const id of [...app.joinedRoomIds]) app.leaveRoom(id);
    remote?.calls.close();
    fleetScreen?.close();
    app.webPublisher?.reset();
    for (const viewer of app.webVideos) viewer.close(true);
    app.browserSupport?.end();
    direct?.suspend();
    app.webFleetPeers = [];
    resumeSupport = app.browserSupportReceiver?.suspend() ?? false;
    app.browserFleet?.cancelClaim();
    app.browserFleet?.close();
    void networks.stop();
  });
  window.addEventListener("pageshow", event => {
    if (!event.persisted) return;
    direct?.resume();
    if (resumeSupport) app.browserSupportReceiver?.ensureListening();
    void runtime.reconnect(true).catch(report).finally(() => {
      restoring = false;
      foreground();
    });
  });

  return component;
}
