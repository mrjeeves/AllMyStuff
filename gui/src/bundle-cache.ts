import { copyArchive, hasPackageHeader, hashBlob, MiB, packAssets, splitBundle, type Content, type SourceFile } from "./app-bundle";
import { windowReader } from "./bundle-window";
import type { Opened, ReadRequest } from "./bundle-reader";
import type { BundleRef, Installation } from "./fleet-apps";
import { startActivity } from "./app-activity";
import { memberKey } from "./app-layout";
import { onBundle, sendBundle } from "./tauri";

type Row = { key: string; archive: Blob; bytes: number; standalone?: true };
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
async function cachedRow(s: Session, ref: BundleRef): Promise<Row | undefined> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const req = database.transaction("packages").objectStore("packages").get(key(s, ref));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
// Repair old slice-backed rows once, before serving even the first chunk.
// Only replace a still-present row. A concurrent clean or install wins.
const copying = new Map<string, Promise<Blob | undefined>>();
async function cached(s: Session, ref: BundleRef): Promise<Blob | undefined> {
  const row = await cachedRow(s, ref);
  check(s);
  if (!row || row.standalone) return row?.archive;
  const pending = copying.get(row.key);
  if (pending) return pending;
  const migrate = async () => {
    let archive = await copyArchive(row.archive);
    // A store may expose the complete backing file even on a whole read.
    if (archive.size > ref.bytes) {
      const parcel = await splitBundle(archive);
      if (!parcel || parcel.archive.size !== ref.bytes) return;
      archive = await copyArchive(parcel.archive);
    }
    if (archive.size !== ref.bytes || await hashBlob(archive) !== ref.sha256) return;
    const database = await db();
    check(s);
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction("packages", "readwrite");
      const store = tx.objectStore("packages");
      const request = store.get(row.key);
      request.onsuccess = () => {
        if (s === session && request.result && !request.result.standalone)
          store.put({ key: row.key, archive, bytes: archive.size, standalone: true });
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(Error("Couldn’t refresh the cached package. Check free space on this device."));
    });
    check(s);
    return archive;
  };
  const task = migrate();
  copying.set(row.key, task);
  try { return await task; }
  finally { copying.delete(row.key); }
}
// A preview checks local availability without requesting data or saving a draft.
export async function cachedBundle(ref: BundleRef) {
  const s = session;
  const row = await cachedRow(s, ref);
  check(s);
  return row?.archive.size === ref.bytes;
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
        store.put({ key: key(s, add.ref), archive: add.archive, bytes: add.archive.size, standalone: true });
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
  if (archive.size !== ref.bytes) throw Error("The app package has the wrong size.");
  await checkSpace(ref.bytes);
  check(s);
  await stage(s, { ref, archive: await copyArchive(archive) });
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
  if (drafts.get(id) === archive) drafts.delete(id);
}

// A matching installation may have arrived via fleet sync without its bytes.
// The verified review belongs to this window. Commit it before handing off to
// another window, without reinstalling or changing the save namespace.
export async function cacheReviewedBundle(record: Installation) {
  const ref = record.app.page?.bundle;
  if (!ref || !reviewArchive(ref)) return;
  const s = session, hash = ref.sha256;
  function current() {
    check(s);
    if (!s.installed().some(r => r.app.id === record.app.id && r.instance === record.instance &&
      r.app.page?.bundle?.sha256 === hash))
      throw Error("The app changed. Review the package again.");
  }
  current();
  await saveBundle(ref);
  current();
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
      // A Chat window can repair this cache while a fleet request is pending.
      const repaired = await cached(s, ref);
      if (repaired) return { ref, archive: repaired };
      const backup = await s.fallback?.(ref);
      if (!backup) throw error;
      return { ref, archive: await copyArchive(backup) };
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
      pending = new Set<number>(),
      retried = new Set<number>(),
      offers = new Set<string>(),
      failed = new Set<string>();
    let timer: ReturnType<typeof setTimeout>;
    const incomplete = area ? "Incomplete app data. Retry with the original device online." :
      "Incomplete app download. Update AMS on the device that installed it or reopen the original Chat card here.";
    function end(error?: string) {
      if (!receivers.delete(id)) return;
      clearTimeout(timer);
      if (error) reject(Error(error));
      else resolve({ ref, archive: new Blob(parts) });
    }
    function send(index: number) {
      const peer = source;
      void sendBundle(s.scope, peer, { id, hash, index, area }).catch(() => {
        if (receivers.has(id) && peer === source && s === session) {
          if (peer && offers.size) changeSource();
          else end("Couldn’t reach the fleet. Try again.");
        }
      });
    }
    function fill() {
      while (pending.size < 8 && next < count) {
        pending.add(next);
        send(next++);
      }
      retries = 0;
      wait();
    }
    function changeSource() {
      // Start over with one other authenticated replica. Never mix partial
      // archives or accept late replies from the previous source.
      failed.add(source);
      if (failed.size >= 3) return end(incomplete);
      parts.length = 0;
      pending.clear();
      retried.clear();
      next = received = retries = 0;
      source = offers.values().next().value ?? "";
      if (source) {
        offers.delete(source);
        fill();
      } else {
        // A fast bad response may have beaten a second device's offer.
        send(-1);
        wait();
      }
    }
    function wait() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (s !== session) return end("Fleet changed.");
        if (!source && failed.size) return end(incomplete);
        if (++retries > 2) {
          if (source && offers.size) return changeSource();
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
      if (packet.hash !== hash || packet.area !== area || failed.has(peer)) return;
      if (index === -1 && data === "ready") {
        if (source) {
          if (peer !== source && offers.size < 2) offers.add(peer);
          return;
        }
        source = peer;
        return fill();
      }
      if (source !== peer || !pending.has(index) || typeof data !== "string") return;
      const expected = Math.min(part, ref.bytes - index * part);
      let bytes: Uint8Array<ArrayBuffer> | undefined;
      if (data.length <= 65536) {
        try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); }
        catch { /* Retry malformed base64 just like a short read. */ }
      }
      // Older clients can send the outer invitation instead of the archive.
      // Don't download the rest of a known-bad file. Save blocks are opaque.
      if (!area && index === 0 && bytes && hasPackageHeader(bytes)) return changeSource();
      if (bytes?.length !== expected) {
        if (retried.has(index)) return changeSource();
        retried.add(index);
        send(index);
        return;
      }
      parts[index] = bytes;
      pending.delete(index);
      retried.delete(index);
      received += bytes.length;
      try { progress?.(received); }
      catch { end("Couldn’t update download progress. Reopen the app."); return; }
      if (received === ref.bytes) return end();
      fill();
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
      let answer = "ready";
      if (index >= 0) {
        const start = index * part;
        const bytes = new Uint8Array(await blob.slice(start, start + part).arrayBuffer());
        if (bytes.length !== Math.min(part, ref.bytes - start) || (index === 0 && hasPackageHeader(bytes))) return;
        answer = btoa(String.fromCharCode(...bytes));
      }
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
