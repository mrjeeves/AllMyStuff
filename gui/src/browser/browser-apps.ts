import { useIdentityStore } from "./browser-identity.mjs";
import { mergeCanvasRecords, type CanvasRecord } from "../files-canvas";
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

// Called only by browserFleet, after signed roster verification. Never
// forward to a public, direct or support link when a fleet send fails.
export function createBrowserApps(
  device: string,
  send: (peer: string, name: string, message: unknown) => boolean
) {
  let network = "",
    peers = new Set<string>();
  const digests = new Map<string, string>();
  const key = (scope: string) => ["apps-v1", device, scope];
  async function read(scope: string): Promise<CanvasRecord[]> {
    return (
      ((await useIdentityStore("readonly", (store) => store.get(key(scope)))) as CanvasRecord[] | undefined) ?? []
    );
  }
  function push(scope: string, peer: string, records: CanvasRecord[]) {
    if (!scope || network !== scope || !peers.has(peer)) return;
    for (let i = 0; i < records.length; i += 16) {
      if (!send(peer, channel, { kind: "patch", records: records.slice(i, i + 16) })) break;
    }
  }
  async function update(scope: string, changes?: CanvasMutation[], incoming?: CanvasRecord[]) {
    let result: CanvasRecord[] = [],
      patch: CanvasRecord[] = [],
      changed = false,
      full = false;
    await useIdentityStore("readwrite", (store) => {
      const request = store.get(key(scope));
      request.onsuccess = () => {
        const previous: CanvasRecord[] = request.result ?? [];
        let counter = previous.reduce((n, r) => Math.max(n, r.stamp.counter), 0);
        patch = incoming ?? (changes ?? []).map((m) => ({ ...m, stamp: { actor: device, counter: ++counter } }));
        const merged = mergeCanvasRecords(previous, patch);
        result = merged.records;
        full = result.length > 20000 || !patch.every(valid);
        if (!full && merged.changed) {
          store.put(result, key(scope));
          changed = true;
        }
      };
      return request;
    });
    if (full) throw Error("App data is invalid or the fleet library is full.");
    if (changed && network === scope) {
      if (changes) for (const peer of peers) push(scope, peer, patch);
      window.dispatchEvent(new CustomEvent("ams-apps-changed", { detail: scope }));
    }
    return result;
  }
  const commands: Commands = {
    app_library_snapshot: ({ scope }) => {
      if (scope !== network) throw Error("Fleet changed. Reopen Apps to continue.");
      return read(network);
    },
    app_library_apply: ({ scope, mutations }) => {
      if (scope !== network || !Array.isArray(mutations)) throw Error("Fleet changed. Reopen Apps to continue.");
      return update(network, mutations);
    },
  };
  return {
    commands,
    reconcile(scope: string, online: string[]) {
      const before = network === scope ? peers : new Set<string>();
      network = scope;
      peers = new Set(scope ? online : []);
      for (const peer of digests.keys()) if (!before.has(peer) || !peers.has(peer)) digests.delete(peer);
      for (const peer of peers)
        if (!before.has(peer)) {
          send(peer, channel, { kind: "pull" });
          void read(scope)
            .then((records) => push(scope, peer, records))
            .catch(console.warn);
        }
    },
    receive(peer: string, name: string, data: unknown) {
      if (name !== channel) return false;
      const scope = network;
      if (!scope || !peers.has(peer)) return true;
      const msg = data as { kind?: string; records?: CanvasRecord[]; digest?: string };
      if (msg?.kind === "pull") {
        void read(scope)
          .then((records) => push(scope, peer, records))
          .catch(console.warn);
      } else if (
        msg?.kind === "digest" &&
        typeof msg.digest === "string" &&
        msg.digest.length === 16 &&
        digests.get(peer) !== msg.digest
      ) {
        if (send(peer, channel, { kind: "pull" })) digests.set(peer, msg.digest);
        void read(scope)
          .then((records) => push(scope, peer, records))
          .catch(console.warn);
      } else if (
        msg?.kind === "patch" &&
        Array.isArray(msg.records) &&
        msg.records.length <= 16 &&
        msg.records.every(valid)
      ) {
        void update(scope, undefined, msg.records).catch(console.warn);
      }
      return true;
    },
  };
}
