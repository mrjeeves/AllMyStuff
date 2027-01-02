import { useIdentityStore } from "./identity-store.mjs";
import { openRecord, sealRecord } from "./credential-vault.ts";

const historyKey = "mesh-history";
const maxRememberedPeers = 128;

export function browserMeshKey({ mesh, relay }) {
  return JSON.stringify([relay, mesh]);
}

function binding(entry) {
  return JSON.stringify(["ams-ice/1",entry.mesh,entry.relay,entry.relays]);
}

function needsProtection(entry) {
  return entry?.iceServers?.some(server => server.credential);
}

async function protectAddress(entry) {
  if (!needsProtection(entry)) return entry;
  const { iceServers, ...address } = entry;
  return { ...address, protectedIce:await sealRecord(binding(entry),iceServers) };
}

async function openAddress(entry) {
  if (!entry?.protectedIce) return entry;
  const { protectedIce, ...address } = entry;
  return { ...address, iceServers:await openRecord(binding(entry),protectedIce) };
}

function mapHistory(history, transform) {
  return {
    ...history, active:transform(history.active), last:transform(history.last),
    enabled:enabledMeshes(history).map(transform), meshes:history.meshes.map(transform),
  };
}

// A selection can be referenced by several lists. Preserve those references
// and keep async WebCrypto calls outside the readwrite transaction.
async function openHistory(history) {
  const entries = new Set([history.active, history.last, ...enabledMeshes(history), ...history.meshes]);
  const values = new Map(await Promise.all(Array.from(entries,async e => [e,await openAddress(e)])));
  return mapHistory(history,entry => values.get(entry));
}

async function migrateHistory(history) {
  const plain = new Set([history.active, history.last, ...enabledMeshes(history), ...history.meshes].filter(needsProtection));
  if (!plain.size) return;
  const key = e => JSON.stringify([binding(e),e.iceServers]);
  const replacements = new Map(await Promise.all(Array.from(plain,async e => [key(e),(await protectAddress(e)).protectedIce])));
  await useIdentityStore("readwrite",store => {
    const request = store.get(historyKey);
    request.onsuccess = () => {
      if (!request.result) return;
      // Only convert exact matches still present. A concurrent rename,
      // removal or credential update must win.
      const updated = mapHistory(request.result, entry => {
        const protectedIce = needsProtection(entry) && replacements.get(key(entry));
        if (!protectedIce) return entry;
        const { iceServers, ...rest } = entry;
        return {...rest, protectedIce};
      });
      store.put(updated,historyKey);
    };
    return request;
  });
}

export async function loadBrowserMeshHistory() {
  const history = await useIdentityStore("readonly", store => store.get(historyKey));
  if (history) {
    await migrateHistory(history);
    return openHistory(history);
  }

  // Older previews only remembered the last address, even after an explicit leave.
  const last = await useIdentityStore("readonly", store => store.get("last-mesh"));
  return { active: null, enabled: [], last, meshes: last ? [last] : [] };
}

function enabledMeshes(history) {
  return history.enabled ?? (history.active ? [history.active] : []);
}

export async function saveBrowserMeshSelection({ mesh, label, relay, iceServers, relays, publicFallback, denylist }, active) {
  const selected = await protectAddress({ mesh, ...(label ? {label} : {}), relay, iceServers, relays, publicFallback, denylist });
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
  return openHistory(history);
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
