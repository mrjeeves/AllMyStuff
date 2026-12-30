import { hashBlob, MiB, packAssets, splitBundle, type Content, type SourceFile } from "./app-bundle";
import { windowReader } from "./bundle-window";
import type { Opened, ReadRequest } from "./bundle-reader";
import type { BundleRef, Installation } from "./fleet-apps";
import { startActivity } from "./app-activity";
import { memberKey } from "./app-layout";
import { onBundle, sendBundle } from "./tauri";

type Row = { key: string; archive: Blob; bytes: number };
let database: Promise<IDBDatabase> | undefined;
function db() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ams.app-packages.v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("packages", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
type Fallback = (ref: BundleRef) => Promise<Blob|undefined>;
type Session = { fallback?:Fallback; scope: string; prefix: string; installed: () => Installation[] };
let session: Session = { scope: "", prefix: "local/", installed: () => [] };
let reader: ReturnType<typeof windowReader> | undefined;
async function read(s: Session, content: Content, mode: ReadRequest["mode"]) {
  check(s);
  const files = await (reader ??= windowReader()).read({
    scope: s.prefix, limit: quotaMiB() * MiB, mode,
    content: { archive: content.archive, ref: { ...content.ref } },
  });
  check(s);
  return files;
}
const key = (s: Session, ref: BundleRef) => s.prefix + ref.sha256;
const drafts = new Map<string, Blob>();
const policy = "ams.app-package-quota-mib";
export function quotaMiB() {
  const n = Number(localStorage.getItem(policy));
  return Number.isSafeInteger(n) && n > 0 && Number.isSafeInteger(n * MiB) ? n : 1024;
}
export function setQuota(mib: number) {
  if (!Number.isSafeInteger(mib) || mib < 1 || !Number.isSafeInteger(mib * MiB))
    throw Error("Enter a positive whole number of MiB.");
  localStorage.setItem(policy, String(mib));
}
function check(s: Session) {
  if (s !== session) throw Error("The fleet changed. Reopen the app.");
}
async function cached(s: Session, ref: BundleRef): Promise<Blob | undefined> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const req = database.transaction("packages").objectStore("packages").get(key(s, ref));
    req.onsuccess = () => resolve(req.result?.archive);
    req.onerror = () => reject(req.error);
  });
}
// A preview checks local availability without requesting data or saving a draft.
export async function cachedBundle(ref: BundleRef) {
  const s = session;
  const blob = await cached(s, ref);
  check(s);
  return blob?.size === ref.bytes;
}
const live = (s: Session) =>
  new Set(s.installed().flatMap((r) => (r.app.page?.bundle ? [key(s, r.app.page.bundle)] : [])));
async function audit(s: Session, add?: Content, clean = false) {
  const database = await db();
  check(s);
  return new Promise<{ used: number; reclaimable: number; quotaMiB: number }>((resolve, reject) => {
    const tx = database.transaction("packages", add || clean ? "readwrite" : "readonly");
    const store = tx.objectStore("packages"),
      request = store.openCursor();
    const keep = live(s);
    let used = 0,
      reclaimable = 0,
      problem = "";
    request.onsuccess = () => {
      const cur = request.result;
      if (cur) {
        const row = cur.value as Row;
        const unused = row.key.startsWith(s.prefix) && !keep.has(row.key);
        if (unused && clean) cur.delete();
        else if (!add || row.key !== key(s, add.ref)) {
          used += row.bytes;
          if (unused) reclaimable += row.bytes;
        }
        cur.continue();
        return;
      }
      if (s !== session) {
        problem = "Fleet changed.";
        tx.abort();
        return;
      }
      if (add) {
        used += add.archive.size;
        if (used > quotaMiB() * MiB) {
          problem = "App storage is full. Clear unused packages or raise the limit in App Library.";
          tx.abort();
          return;
        }
        store.put({ key: key(s, add.ref), archive: add.archive, bytes: add.archive.size });
      }
    };
    tx.oncomplete = () => resolve({ used, reclaimable, quotaMiB: quotaMiB() });
    tx.onabort = () => reject(Error(problem || "Couldn’t save this package. Check free space on this device."));
  });
}
export const storageReport = (clean = false) => audit(session, undefined, clean);
export async function checkSpace(bytes: number) {
  if (bytes > quotaMiB() * MiB)
    throw Error("The package exceeds the device limit. Open App Library → App storage.");
  const space = await navigator.storage?.estimate?.();
  if (space?.quota && space.quota - (space.usage ?? 0) < bytes)
    throw Error("Not enough available storage on this device.");
}
// A review can outlive the picker, but never the session. Don't commit a
// downloaded archive before confirmation, or evict a working version on failure.
async function stage(s: Session, data: Content) {
  await read(s, data, "verify");
  check(s);
  const id = key(s, data.ref);
  drafts.delete(id); // Reviewing the same package again makes it the most recent draft.
  drafts.set(id, data.archive);
  for (const [k] of drafts) if (drafts.size > 3) drafts.delete(k);
  return data.ref;
}
// Home and the App Library popout have separate in-memory drafts. The
// installation cache is shared, but must stay untouched until confirmation.
export function reviewArchive(ref: BundleRef) {
  return drafts.get(key(session, ref));
}
export async function stageReview(record: Installation, read: (offset: number) => Promise<Uint8Array<ArrayBuffer>>) {
  const ref = record.app.page?.bundle;
  if (!ref) return;
  const s = session;
  const job = startActivity(memberKey(record), "Transferring");
  try {
    await checkSpace(ref.bytes);
    check(s);
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (let offset = 0; offset < ref.bytes;) {
      const part = await read(offset);
      check(s);
      if (!part.length || offset + part.length > ref.bytes) throw Error("Invalid app transfer. Retry the download.");
      parts.push(part);
      offset += part.length;
      job.update("Transferring", offset, ref.bytes);
    }
    job.update("Verifying");
    await stage(s, { ref, archive: new Blob(parts) });
  } finally {
    job.end();
  }
}
export async function prepareFolder(files: SourceFile[]) {
  const s = session;
  const content = await packAssets(files, quotaMiB() * MiB);
  await checkSpace(content.archive.size);
  return stage(s, content);
}
export async function importPackage(
  file: Blob,
  validate: (s: string) => { app: { page?: { bundle?: BundleRef } } },
) {
  const s = session;
  const packageData = await splitBundle(file);
  if (!packageData) {
    if (file.size > 2.25 * MiB) throw Error("Choose a compressed .amsapp, or pack the source folder first.");
    const body = await file.text();
    if (validate(body).app.page?.bundle) throw Error("This file is missing its app content.");
    return body;
  }
  const { body, archive } = packageData;
  const ref = validate(body).app.page?.bundle;
  if (!ref) throw Error("Missing app package description.");
  await checkSpace(ref.bytes);
  await stage(s, { ref, archive });
  return body;
}
export async function saveBundle(ref: BundleRef) {
  const s = session,
    id = key(s, ref);
  const archive = drafts.get(id);
  if (!archive) {
    const previous = s.installed().some((r) => r.app.page?.bundle?.sha256 === ref.sha256);
    if (!previous) throw Error("Package unavailable. Choose the app file again.");
    await getBundle(ref);
    check(s);
    return;
  }
  await audit(s, { ref, archive });
  check(s);
  drafts.delete(id);
}
type Loaded = { content: Content; files?: Opened };
type Progress = (done: number) => void;
const fetching = new Map<string, Promise<unknown>>();
async function load(ref: BundleRef, opening: boolean, progress?: Progress): Promise<Loaded> {
  const s = session;
  const staged = drafts.get(key(s, ref));
  if (staged && live(s).has(key(s, ref))) {
    await read(s, { ref, archive: staged }, "verify");
    await saveBundle(ref);
    check(s);
  }
  async function fromDisk(archive: Blob) {
    const content = { archive, ref };
    // The reader checks the digest on a cold launch. Exports still verify
    // the archive itself, even if a validated copy is already in memory.
    if (opening) return { content, files: await read(s, content, "cached") };
    if (archive.size !== ref.bytes || (await hashBlob(archive)) !== ref.sha256)
      throw Error("Damaged package. Install the original file again.");
    check(s);
    return { content };
  }
  const archive = await cached(s, ref);
  check(s);
  if (archive) return fromDisk(archive);

  // A second window may have finished the same download while we waited.
  // Lock only misses, and keep the per-window guard for engines without locks.
  const id = key(s, ref);
  const pending = fetching.get(id);
  if (pending) {
    await pending;
    check(s);
    return load(ref, opening, progress);
  }
  const fetch = async () => {
    const saved = await cached(s, ref);
    check(s);
    if (saved) return fromDisk(saved);
    return fetchMissing(s, ref, opening, progress);
  };
  const job = navigator.locks ? navigator.locks.request("ams.package/" + id, fetch) : fetch();
  fetching.set(id, job);
  try {
    return await job;
  } finally {
    if (fetching.get(id) === job) fetching.delete(id);
  }
}
async function fetchMissing(s: Session, ref: BundleRef, opening: boolean, progress?: Progress): Promise<Loaded> {
  if (ref.unpacked > quotaMiB() * MiB) throw Error("Increase the limit in App Library → App storage.");
  await checkSpace(ref.bytes);
  if ((await audit(s)).used + ref.bytes > quotaMiB() * MiB)
    throw Error("App storage is full. Clear unused packages or raise the limit in App Library.");
  check(s);
  // A package can back several installed apps. Only a real cache miss starts
  // a transfer. Never flag unrelated save blocks or local cache reads.
  const jobs = s.installed().filter(r => r.app.page?.bundle?.sha256 === ref.sha256)
    .map(r => startActivity(memberKey(r), "Downloading"));
  try {
    jobs.forEach(job => job.update("Downloading", 0, ref.bytes));
    progress?.(0);
    const downloaded = await download(s, ref, done => {
      jobs.forEach(job => job.update("Downloading", done, ref.bytes));
      progress?.(done);
    }).catch(async error=>{
      check(s);
      const backup=await s.fallback?.(ref);
      if(!backup)throw error;
      return {ref,archive:backup};
    });
    jobs.forEach(job => job.update("Verifying"));
    const files = await read(s, downloaded, opening ? "download" : "verify");
    check(s);
    if (!live(s).has(key(s, ref))) throw Error("App changed during download.");
    await audit(s, downloaded);
    check(s);
    return { content: downloaded, files };
  } finally {
    jobs.forEach(job => job.end());
  }
}
export async function getBundle(ref: BundleRef, progress?: Progress) {
  return (await load(ref, false, progress)).content;
}
export async function openBundle(ref: BundleRef, progress?: Progress) {
  const { files } = await load(ref, true, progress);
  if (!files) throw Error("Couldn’t open this app.");
  return files;
}

// Only current authenticated members exchange data. Advertise a digest first,
// then request bounded slices from one replica. Unsolicited data is ignored.
// Allow room for base64 expansion and the mesh envelope under 64 KiB.
const part = 32 * 1024;
type Packet = { id: string; hash: string; index: number; data?: string; area?: string };
type Incoming = { scope: string; peer: string; packet: Packet };
const receivers = new Map<string, (msg: Incoming) => void>();
export async function fetchAppBlock(scope:string,area:string,sha256:string,bytes:number) {
  const s=session;
  if(!scope || scope!==s.scope || !area || bytes<1 || bytes>MiB) throw Error("App data unavailable.");
  const {archive}=await download(s,{sha256,bytes,unpacked:bytes,files:1},undefined,area);
  check(s);
  if(await hashBlob(archive)!==sha256)throw Error("Received damaged app data. Retry with the original device online.");
  return archive;
}
async function download(s: Session, ref: BundleRef, progress?: (n: number) => void, area?:string): Promise<Content> {
  if (!s.scope) throw Error("Reinstall the original .amsapp on this device.");
  const id = crypto.randomUUID(),
    hash = ref.sha256;
  const count = Math.ceil(ref.bytes / part);
  return new Promise((resolve, reject) => {
    let source = "",
      next = 0,
      received = 0,
      retries = 0;
    const parts: Uint8Array<ArrayBuffer>[] = [],
      pending = new Set<number>();
    let timer: ReturnType<typeof setTimeout>;
    function end(error?: string) {
      clearTimeout(timer);
      receivers.delete(id);
      if (error) reject(Error(error));
      else resolve({ ref, archive: new Blob(parts) });
    }
    function send(index: number) {
      void sendBundle(s.scope, source, { id, hash, index, area }).catch(() =>
        end("Couldn’t reach the fleet. Try again."),
      );
    }
    function wait() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (s !== session || ++retries > 2) {
          end(area ? "This file isn’t cached here. Open AMS on a device with a copy, then retry." :
            "Open AMS on a device that has this version, then retry.");
          return;
        }
        if (!source) send(-1);
        else for (const i of pending) send(i);
        wait();
      }, 5000);
    }
    receivers.set(id, ({ peer, packet }) => {
      if (s !== session) {
        end("Fleet changed.");
        return;
      }
      const { index, data } = packet;
      if (packet.hash !== hash || packet.area!==area || (source && source !== peer)) return;
      if (!source && index === -1 && data === "ready") source = peer;
      else if (source && pending.has(index) && typeof data === "string" && data.length <= 65536) {
        try {
          const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
          if (bytes.length !== Math.min(part, ref.bytes - index * part)) throw Error();
          parts[index] = bytes;
          pending.delete(index);
          received += bytes.length;
          progress?.(received);
        } catch {
          end("Invalid package response.");
          return;
        }
      } else return;
      if (received === ref.bytes) {
        end();
        return;
      }
      while (pending.size < 8 && next < count) {
        pending.add(next);
        send(next++);
      }
      retries = 0;
      wait();
    });
    send(-1);
    wait();
  });
}

export function connectBundles(scope: string, device: string, installed: () => Installation[], serve = true,
  savedBlock?:(area:string,hash:string)=>Promise<Blob|undefined>, fallback?:Fallback) {
  const s = (session = { scope, prefix: JSON.stringify([device, scope]) + "/", installed, fallback });
  // Keep the shared reader alive between popouts while Home is open.
  if (serve) reader ??= windowReader();
  drafts.clear();
  let stop: (() => void) | undefined;
  let serving = 0;
  async function incoming({ scope, peer, packet }: Incoming) {
    if (s !== session || scope !== s.scope || !scope || !peer || !packet) return;
    const { id, hash, index, data } = packet;
    if (typeof id !== "string" || id.length > 64 || !Number.isSafeInteger(index) || index < -1) return;
    if (data !== undefined) {
      receivers.get(id)?.({ scope, peer, packet });
      return;
    }
    const {area}=packet;
    if (area!==undefined) {
      if (!serve || !savedBlock || serving>=16 || typeof area!=="string" || !/^[a-f0-9]{64}$/.test(area) ||
          typeof hash!=="string" || !/^[a-f0-9]{64}$/.test(hash) || index>=MiB/part) return;
      serving++;
      try {
        const blob=await savedBlock(area,hash);
        if(!blob || index*part>=blob.size)return;
        const data=index<0 ? "ready" : btoa(String.fromCharCode(...new Uint8Array(
          await blob.slice(index*part,(index+1)*part).arrayBuffer())));
        if (s===session)await sendBundle(scope,peer,{id,hash,index,data,area});
      } finally { serving--; }
      return;
    }
    const ref = installed().find((r) => r.app.page?.bundle?.sha256 === hash)?.app.page?.bundle;
    if (!serve || !ref || serving >= 16 || index * part >= ref.bytes) return;
    serving++;
    try {
      const blob = await cached(s, ref);
      if (!blob || blob.size !== ref.bytes) return;
      const answer =
        index < 0
          ? "ready"
          : btoa(
              String.fromCharCode(
                ...new Uint8Array(await blob.slice(index * part, (index + 1) * part).arrayBuffer()),
              ),
            );
      if (s === session && live(s).has(key(s, ref)))
        await sendBundle(scope, peer, { id, hash, index, data: answer });
    } finally {
      serving--;
    }
  }
  if (scope)
    void onBundle<Incoming>((e) => {
      void incoming(e).catch(() => {});
    })
      .then((off) => {
        if (session === s) stop = off;
        else off();
      })
      .catch(() => console.warn("Package transfer listener unavailable"));
  return () => {
    stop?.();
    if (s === session) {
      reader?.close();
      reader = undefined;
      fetching.clear();
      drafts.clear();
      session = { scope: "", prefix: "local/", installed: () => [] };
    }
  };
}
