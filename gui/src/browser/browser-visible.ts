import type { BrowserDevice, BrowserMeshSession } from "./index.mjs";
import type { RouteModule } from "./browser-route-transport";
import type { ChatBook } from "./browser-chat";

export type ChatLink = { config: { mesh: string }; session?: BrowserMeshSession; peers: BrowserDevice[] };
export function ordinaryMesh(id: string, home?: string) {
  return !!id && id !== home && !/^(?:ams-direct-|amsclaim-|ams-(?:mgr|use)-|cecsupport-(?:asking|clients)$|cec-\d{9}$)/.test(id);
}

type Route = { thread:string; name:string; sessions:Set<BrowserMeshSession>; networks:Set<string> };

// Only a live authenticated presence can establish a chat route. Neither a
// cached roster nor a matching fleet label authorizes message delivery.
export function meshChat(core:RouteModule) {
  let mine = "";
  const peers = new Map<string, Route>();
  let checked = new WeakMap<object, {peer:string; thread?:string}>();
  const networks=new WeakMap<BrowserMeshSession,string>();
  function update(book:ChatBook, links:ChatLink[], home?:string) {
    if (mine !== book.mesh_id) {
      peers.clear();
      checked = new WeakMap();
      mine = book.mesh_id ?? "";
    }
    if (!mine) return;
    const joined = new Set(links.map(link=>link.config.mesh).filter(id=>ordinaryMesh(id,home)));
    for (const [peer, route] of peers) {
      route.sessions.clear();
      for (const id of route.networks) if (!joined.has(id)) route.networks.delete(id);
      if (!route.networks.size) peers.delete(peer);
    }
    for (const {config,session,peers:devices} of links) {
      if (!joined.has(config.mesh) || !session) continue;
      for (const device of devices) {
        const peer = device.id;
        if (peer===book.me || !/^[a-z2-7]{52}$/.test(peer)) continue;
        const profile = device.presence as {node?:string; kvm?:unknown; chat_fleet?:unknown} | undefined;
        if (!profile) continue;
        let cached = checked.get(profile);
        if (cached?.peer !== peer) {
          const cert = profile.chat_fleet;
          const thread = !profile.kvm && profile.node?.split("-")[0]===peer && cert
            ? core.browser_chat_thread(mine,peer,JSON.stringify(cert)) : undefined;
          cached = {peer,thread};
          checked.set(profile,cached);
        }
        const {thread} = cached;
        if (!thread) { peers.delete(peer); continue; }
        const name = [device.fleetOwner,device.fleetName,device.name].find(s=>s?.trim())?.trim().slice(0,96) || "Fleet";
        let route = peers.get(peer);
        if (!route || route.thread!==thread) {
          route={thread,name,networks:new Set(),sessions:new Set()};
          peers.set(peer,route);
        }
        route.name=name;
        route.networks.add(config.mesh);
        route.sessions.add(session);
        networks.set(session,config.mesh);
      }
    }
    // Keep home membership and live direct sessions authoritative. A saved
    // offline link must not hide a verified peer on a different, live mesh.
    // Use the actual mesh conversation, never the old link's audience.
    for (const [peer,r] of peers) {
      const current = book.peers[peer];
      const online = r.sessions.size>0;
      if (current && (current.thread==="own" || current.online || !online)) continue;
      book.peers[peer] = {thread:r.thread,name:r.name,online,
        ...(current ? {insteadOf:current.thread} : {})};
    }
  }
  return {update,network:(link:BrowserMeshSession)=>networks.get(link),
    receive(peer:string,link:BrowserMeshSession) {
      const r=peers.get(peer);
      return r?.sessions.has(link) ? r.thread : undefined;
    },
    send(peer:string,thread:string,channel:string,wire:unknown) {
      const r=peers.get(peer);
      if (!r || thread!==r.thread) return false;
      for (const link of r.sessions) if (link.sendChannel(peer,channel,typeof wire==="function"?wire(networks.get(link)):wire)) return true;
      return false;
    },
  };
}
