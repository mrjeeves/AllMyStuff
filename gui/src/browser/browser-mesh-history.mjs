import { useIdentityStore } from "./browser-identity.mjs";

const historyKey = "mesh-history";
const maxRememberedPeers = 128;

export function browserMeshKey({ mesh, relay }) {
  return JSON.stringify([relay, mesh]);
}

export async function loadBrowserMeshHistory() {
  const history = await useIdentityStore("readonly", store => store.get(historyKey));
  if (history) return { ...history, enabled: enabledMeshes(history) };

  // Older previews only remembered the last address, even after an explicit leave.
  const last = await useIdentityStore("readonly", store => store.get("last-mesh"));
  return { active: null, enabled: [], last, meshes: last ? [last] : [] };
}

function enabledMeshes(history) {
  return history.enabled ?? (history.active ? [history.active] : []);
}

export async function saveBrowserMeshSelection({ mesh, label, relay, iceServers, relays, publicFallback, denylist }, active) {
  const selected = { mesh, ...(label ? {label} : {}), relay, iceServers, relays, publicFallback, denylist };
  const legacy = await loadBrowserMeshHistory();
  let history;
  await useIdentityStore("readwrite", store => {
    const request = store.get(historyKey);
    request.onsuccess = () => {
      const previous = request.result ?? legacy;
      const key = browserMeshKey(selected);
      const enabled = enabledMeshes(previous).filter(entry => browserMeshKey(entry) !== key);
      if (active) enabled.unshift(selected);
      history = {
        enabled, active: enabled[0] ?? null,
        last: selected,
        meshes: [selected, ...previous.meshes.filter(entry => browserMeshKey(entry) !== key)],
      };
      store.put(history, historyKey);
    };
    return request;
  });
  return history;
}

export async function forgetBrowserMesh(config) {
  const legacy = await loadBrowserMeshHistory();
  const key = browserMeshKey(config);
  await useIdentityStore("readwrite", store => {
    const request = store.get(historyKey);
    request.onsuccess = () => {
      const history = request.result ?? legacy;
      const meshes = history.meshes.filter(mesh => browserMeshKey(mesh) !== key);
      const enabled = enabledMeshes(history).filter(entry => browserMeshKey(entry) !== key);
      const active = enabled[0] ?? null;
      const last = history.last && browserMeshKey(history.last) !== key ? history.last : meshes[0];
      store.put({ enabled, active, last, meshes }, historyKey);
      store.delete(rosterKey(config));
    };
    return request;
  });
  return loadBrowserMeshHistory();
}

function rosterKey(config) {
  return ["mesh-roster", browserMeshKey(config)];
}

export async function loadBrowserRoster(config) {
  return (await useIdentityStore("readonly", store => store.get(rosterKey(config)))) ?? [];
}

export function mergeBrowserRoster(roster, peers) {
  const updated = [];
  for (const peer of peers) {
    if (JSON.stringify(roster.get(peer.id)) === JSON.stringify(peer)) continue;
    roster.delete(peer.id);
    roster.set(peer.id, peer);
    updated.push(peer);
  }
  for (const id of roster.keys()) {
    if (roster.size <= maxRememberedPeers) break;
    roster.delete(id);
  }
  return updated;
}

export function rememberBrowserPeers(config, peers) {
  const key = rosterKey(config);
  return useIdentityStore("readwrite", store => {
    const request = store.get(key);
    request.onsuccess = () => {
      const roster = new Map((request.result ?? []).map(peer => [peer.id, peer]));
      mergeBrowserRoster(roster, peers);
      store.put(Array.from(roster.values()), key);
    };
    return request;
  });
}

export function forgetBrowserPeer(config, peer) {
  const key = rosterKey(config);
  return useIdentityStore("readwrite", store => {
    const request = store.get(key);
    request.onsuccess = () => store.put((request.result ?? []).filter(entry => entry.id !== peer), key);
    return request;
  });
}
