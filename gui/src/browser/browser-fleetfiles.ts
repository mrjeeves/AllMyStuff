import { useIdentityStore } from "./browser-identity.mjs";
import { fleetIndex, validPath, type createLedger, type Entry } from "./browser-ledger";

// One snapshot per mounted Files workspace. The viewer reads cached metadata
// immediately. Peer changes and explicit refreshes reconcile the snapshot.
export function webFleetFiles(
  ledger: ReturnType<typeof createLedger>, device: string, network: string,
  hosts: () => string[], changed: () => void, warn: (message: string) => void,
  checked: (responded: number | null) => void,
) {
  const key = ["ledger-v1", device, network];
  const life = new AbortController();
  const {signal} = life;
  let all = new Map<string,Entry>();
  let index = fleetIndex([]);
  // A page confirms which versions were listed, never which bodies are stored.
  let reported = new Set<string>();
  let preferred = "";
  let writing = false;
  let pending: Promise<void> | undefined;
  let again = false;
  const ready = useIdentityStore("readonly", store => store.get(key)).then(saved => {
    if (Array.isArray(saved) && !signal.aborted) {
      all = new Map(saved.map((e:Entry) => [e.operation,e]));
      index = fleetIndex([...all.values()]);
    }
  }).catch(() => warn("Couldn’t load the saved Fleetfiles list."));

  async function sync() {
    await ready;
    const peers = hosts();
    if (signal.aborted || !peers.length) return;
    checked(null);
    const replies = await Promise.allSettled(peers.map(peer => ledger.index(peer,signal)));
    if (signal.aborted) return;
    const live = hosts();
    const before = all.size;
    const available: string[] = [];
    reported = new Set();
    replies.forEach((reply,i) => {
      if (reply.status !== "fulfilled" || !live.includes(peers[i])) return;
      available.push(peers[i]);
      for (const entry of reply.value) {
        reported.add(entry.operation);
        all.set(entry.operation,entry);
      }
    });
    checked(available.length);
    if (!available.includes(preferred)) preferred = available[0] ?? "";
    if (!available.length && live.length && !again) warn("Couldn’t refresh Fleetfiles. Showing the saved list.");
    if (all.size === before) return;
    const snapshot = [...all.values()];
    index = fleetIndex(snapshot);
    changed();
    await useIdentityStore("readwrite",store => store.put(snapshot,key))
      .catch(() => warn("Couldn’t save the Fleetfiles list for offline browsing."));
  }

  function refresh() {
    if (pending) { again = true; return pending; }
    pending = (async () => {
      do { again = false; await sync(); } while (again && !signal.aborted);
    })().finally(() => { pending = undefined; });
    return pending;
  }
  async function read(entry: Entry) {
    if (!entry || entry.kind !== "file" || entry.tombstone) throw new Error("File no longer available.");
    let failure: unknown = new Error("Bring a fleet computer online to download this file.");
    for (const peer of hosts()) {
      signal.throwIfAborted();
      try {
        const blob = await ledger.read(peer,entry,signal);
        signal.throwIfAborted();
        return blob;
      } catch (e) { failure = e; }
    }
    throw failure;
  }
  async function publish(path: string, file: File | "directory" | Entry, expected?:string) {
    if (writing) throw new Error("Wait for the current transfer to finish.");
    if (!path.startsWith("Desktop/") || !validPath(path)) throw new Error("Choose a valid file or folder name.");
    writing = true;
    try {
      await ready;
      if (pending) await pending;
      signal.throwIfAborted();
      const peers = hosts();
      if (!peers.includes(preferred) && peers.length) await refresh();
      const peer = hosts().includes(preferred) ? preferred : "";
      if (!peer) throw new Error("Bring a fleet computer online to save files.");
      const restore = file !== "directory" && !(file instanceof File);
      const old=index.get(path);
      if (!restore && old && !(expected && file instanceof File && old.kind==="file" &&
        old.sha256===expected && reported.has(old.operation))) throw new Error("That name is already in use.");
      const content = restore ? await read(file) : file;
      signal.throwIfAborted();
      await ledger.write(peer,device.split("-")[0],path,index.counter + 1,content,signal);
      await refresh();
    } finally { writing = false; }
  }

  return {
    ready, refresh, publish, read,
    get index() { return index; },
    listed(path: string) {
      const entry = index.get(path);
      return !!entry && reported.has(entry.operation);
    },
    close() { life.abort(); },
    async list(parent: string, cursor?: string) { await ready; return index.list(parent,cursor); },
    async search(term: string, cursor?: string) { await ready; return index.search(term,cursor); },
    version(path: string, stamp: Entry["version"]) {
      const e = index.versions(path).find(v => v.version.counter === stamp.counter && v.version.actor === stamp.actor);
      if (!e) throw new Error("Version no longer available.");
      return e;
    },
    async history(path: string, cursor = "", limit = 128) {
      await ready;
      const list = index.versions(path);
      const offset = Number(cursor), next = offset + limit;
      const entries = list.slice(offset,next).map(e => ({ ...e, path, sha256: e.sha256 ?? undefined, recordedAt: 0, contentAvailable:false }));
      return { path, entries, nextCursor: next < list.length ? String(next) : undefined };
    },
  };
}
