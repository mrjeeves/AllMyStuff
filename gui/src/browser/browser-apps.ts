import { policyId, failurePrefix } from "../security";
import { useIdentityStore } from "./browser-identity.mjs";
import { mergeCanvasRecords, compareStamp, type CanvasStamp, type CanvasRecord } from "../files-canvas";
import type { CanvasMutation } from "../tauri";
import type { Commands } from "./browser-backend";

const channel = "allmystuff/apps/v1";
const bytes = (value: string) => new TextEncoder().encode(value).length;

function valid(r: CanvasRecord) {
  return (
    r?.kind === "preference" &&
    typeof r.id === "string" &&
    !!r.id &&
    bytes(r.id) <= 1024 &&
    typeof r.stamp?.actor === "string" &&
    !!r.stamp.actor &&
    bytes(r.stamp.actor) <= 512 &&
    Number.isSafeInteger(r.stamp.counter) &&
    r.stamp.counter > 0 &&
    typeof r.deleted === "boolean" &&
    (r.deleted
      ? r.value === null
      : r.value != null &&
        typeof r.value === "object" &&
        !Array.isArray(r.value) &&
        bytes(JSON.stringify(r.value)) <= 8192)
  );
}

const zero: CanvasStamp = { counter: 0, actor: "" };
type Document = { epoch: CanvasStamp; records: CanvasRecord[] };
function unpack(value: Document | CanvasRecord[] | undefined): Document {
  return !value || Array.isArray(value) ? { epoch: zero, records: value ?? [] } : value;
}
function validEpoch(value: CanvasStamp) {
  return (
    Number.isSafeInteger(value?.counter) &&
    typeof value.actor === "string" &&
    (value.counter === 0 ? !value.actor : value.counter > 0 && !!value.actor && bytes(value.actor) <= 512)
  );
}

// Peer and authority lists come exclusively from the verified fleet roster.
export function createBrowserApps(
  device: string,
  send: (peer: string, name: string, message: unknown) => boolean
) {
  let network = "",
    peers = new Set<string>(),
    managers = new Set<string>();
  const retry = new Set<string>();
  const digests = new Map<string, string>();
  const key = (scope: string) => ["apps-v1", device, scope];
  const notify = (scope: string) =>
    window.dispatchEvent(new CustomEvent("ams-apps-changed", { detail: scope }));
  // Other open tabs read the committed document locally. Never send app
  // definitions or access decisions over the tab notification channel.
  let tabs: BroadcastChannel | undefined;
  try {
    if (typeof BroadcastChannel !== "undefined") tabs = new BroadcastChannel("ams-apps-v1:" + device);
  } catch {
    /* A restricted WebView may only support local events. */
  }
  if (tabs)
    tabs.onmessage = (e) => {
      if (e.data === network) notify(network);
    };

  async function read(scope: string) {
    return unpack(
      (await useIdentityStore("readonly", (store) => store.get(key(scope)))) as
        | Document
        | CanvasRecord[]
        | undefined
    );
  }
  function transmit(peer: string, payload: unknown) {
    if (send(peer, channel, payload)) return true;
    retry.add(peer);
    return false;
  }
  function push(scope: string, peer: string, doc: Document, live = false) {
    if (!scope || network !== scope || !peers.has(peer)) return;
    const { epoch, records } = doc;
    if (!live && epoch.counter && !transmit(peer, { kind: "barrier", epoch })) return;
    for (let i = 0; i < records.length; i += 16) {
      if (!transmit(peer, { kind: "patch", epoch, live, records: records.slice(i, i + 16) })) break;
    }
  }
  function snapshot(scope: string, peer: string) {
    void read(scope)
      .then((doc) => push(scope, peer, doc))
      .catch(console.warn);
  }

  async function update(
    scope: string,
    changes?: CanvasMutation[],
    incoming?: Document & { peer: string; live: boolean },
    purge = false
  ) {
    let result: Document = { epoch: zero, records: [] },
      patch: CanvasRecord[] = [],
      changed = false,
      error = "",
      purged = 0;
    // Compare the epoch, advance the Lamport clock and persist the records
    // in one transaction, including when two browser tabs edit together.
    await useIdentityStore("readwrite", (store) => {
      const request = store.get(key(scope));
      request.onsuccess = () => {
        if (scope !== network) {
          error = "Fleet changed. Reopen Apps to continue.";
          return;
        }
        const previous = unpack(request.result);
        let { epoch, records } = previous;
        let counter = records.reduce((n, r) => Math.max(n, r.stamp.counter), epoch.counter);
        if (purge) {
          if (!scope || !managers.has(device)) {
            error = "Only a fleet owner or manager can purge Apps tombstones.";
            return;
          }
          const retained = records.filter((r) => !r.deleted);
          purged = records.length - retained.length;
          if (!purged) return;
          result = { epoch: { actor: device, counter: counter + 1 }, records: retained };
          changed = true;
        } else {
          if (incoming) {
            const cmp = compareStamp(incoming.epoch, epoch);
            if (!peers.has(incoming.peer) || cmp < 0) return;
            if (cmp > 0) {
              if (!managers.has(incoming.peer)) return;
              if (incoming.live) {
                transmit(incoming.peer, { kind: "pull" });
                return;
              }
              epoch = incoming.epoch;
              records = [];
              changed = true;
            }
          }
          patch =
            incoming?.records ??
            (changes ?? []).map((m) => ({ ...m, stamp: { actor: device, counter: ++counter } }));
          if (!patch.every(valid)) {
            error = "Invalid app record.";
            return;
          }
          // Match native checks at the authenticated sender boundary.
          const sender = incoming?.peer ?? device;
          const manager = !scope || managers.has(sender);
          const allowed = patch.filter(r => {
            if (r.id === policyId) return manager;
            if (!r.id.startsWith(failurePrefix)) return true;
            const [source, slot, ...extra] = r.id.slice(failurePrefix.length).split("/");
            return !extra.length && /^(?:[0-9]|1[0-5])$/.test(slot) && source === r.stamp.actor &&
              (manager || source === sender);
          });
          if (!incoming && allowed.length !== patch.length) {
            error = "Only a fleet owner or manager can change the fleet PIN.";
            return;
          }
          patch = allowed;
          const merged = mergeCanvasRecords(records, patch);
          result = { epoch, records: merged.records };
          changed ||= merged.changed;
          // A hub can learn about edits from a returning offline device.
          // Forward only new winners to the rest of the connected fleet.
          if (incoming && merged.changed) {
            const winners = new Set(merged.records);
            patch = patch.filter((record) => winners.has(record));
          }
        }
        if (result.records.length > 20000 || !validEpoch(result.epoch)) {
          error = "The fleet app library is full.";
          return;
        }
        if (changed) store.put(result.epoch.counter ? result : result.records, key(scope));
      };
      return request;
    });
    if (error) throw Error(error);
    if (changed && network === scope) {
      notify(scope);
      tabs?.postMessage(scope);
      if (purge || patch.length) {
        for (const peer of peers)
          if (peer !== incoming?.peer)
            push(scope, peer, purge ? result : { epoch: result.epoch, records: patch }, !purge);
      }
    }
    return { records: result.records, purged };
  }
  const commands: Commands = {
    app_bundle_send: async ({scope,peer,packet})=>{
      if(!network || scope!==network || typeof peer!=="string" || !packet || bytes(JSON.stringify(packet))>70000 ||
        (peer && !peers.has(peer)) || (!peer && ((packet as {index:number}).index!==-1 || "data" in Object(packet))))
        throw Error("Invalid fleet package request.");
      for(const target of peer?[peer]:peers) send(target,channel,{kind:"bundle",packet});
    },
    app_library_snapshot: async ({ scope }) => {
      if (scope !== network) throw Error("Fleet changed. Reopen Apps to continue.");
      return (await read(network)).records;
    },
    app_library_apply: async ({ scope, mutations }) => {
      if (scope !== network || !Array.isArray(mutations) || mutations.length > 512)
        throw Error("Invalid Apps edit or fleet changed.");
      return (await update(network, mutations)).records;
    },
    app_library_purge_tombstones: async ({ scope }) => {
      if (scope !== network) throw Error("Fleet changed. Reopen Apps to continue.");
      return (await update(network, undefined, undefined, true)).purged;
    },
  };
  return {
    commands,
    reconcile(scope: string, online: string[], authorities: string[] = []) {
      const before = network === scope ? peers : new Set<string>();
      if (scope !== network) {
        digests.clear();
        retry.clear();
      }
      network = scope;
      peers = new Set(scope ? online : []);
      managers = new Set(scope ? authorities : []);
      for (const peer of digests.keys()) if (!before.has(peer) || !peers.has(peer)) digests.delete(peer);
      for (const peer of retry) if (!peers.has(peer)) retry.delete(peer);
      for (const peer of peers)
        if (retry.delete(peer) || !before.has(peer)) {
          transmit(peer, { kind: "pull" });
          snapshot(scope, peer);
        }
    },
    receive(peer: string, name: string, data: unknown) {
      if (name !== channel) return false;
      const scope = network;
      if (!scope || !peers.has(peer)) return true;
      const msg = data as {
        packet?: unknown;
        kind?: string;
        records?: CanvasRecord[];
        digest?: string;
        epoch?: CanvasStamp;
        live?: boolean;
      };
      if(msg?.kind==="bundle") {
        if(msg.packet && bytes(JSON.stringify(msg.packet))<=70000)
          window.dispatchEvent(new CustomEvent("ams-app-bundle",{detail:{scope,peer,packet:msg.packet}}));
        return true;
      }
      const epoch = msg?.epoch === undefined ? zero : msg.epoch;
      if (!validEpoch(epoch)) return true;
      if (msg?.kind === "pull") snapshot(scope, peer);
      else if (msg?.kind === "digest" && typeof msg.digest === "string" && msg.digest.length === 16) {
        const token = JSON.stringify([epoch.counter, epoch.actor, msg.digest]);
        if (digests.get(peer) !== token) {
          if (transmit(peer, { kind: "pull" })) digests.set(peer, token);
          snapshot(scope, peer);
        }
      } else if (msg?.kind === "barrier" && managers.has(peer)) {
        void update(scope, undefined, { peer, epoch, records: [], live: false }).catch(console.warn);
      } else if (
        msg?.kind === "patch" &&
        Array.isArray(msg.records) &&
        msg.records.length <= 16 &&
        msg.records.every(valid)
      ) {
        void update(scope, undefined, { peer, epoch, records: msg.records, live: msg.live === true }).catch(
          console.warn
        );
      }
      return true;
    },
  };
}
