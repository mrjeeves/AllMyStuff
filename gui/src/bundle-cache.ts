import { copyArchive, hasPackageHeader, hashBlob, MiB, packAssets, splitBundle, type Content, type SourceFile } from "./app-bundle";
import { windowReader } from "./bundle-window";
import type { Opened, ReadRequest } from "./bundle-reader";
import type { BundleRef, Installation } from "./fleet-apps";
import { startActivity } from "./app-activity";
import { memberKey } from "./app-layout";
import { onBundle, sendBundle } from "./tauri";

import { db, lookup, matches, prepare, opened, installedFiles, receiptKey, type Receipt,
  type Prepared, type Asset, type Block } from "./bundle-install";
import { assemble, checkpoint, expired, pageSize, type PartialRow } from "./bundle-transfer";
type Row = { key: string; archive: Blob; bytes: number; standalone?: true };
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
const drafts = new Map<string, Prepared>();
const policy = "ams.app-package-quota-mib";
export function quotaMiB() {
  const n = Number(localStorage.getItem(policy));
  return Number.isSafeInteger(n) && n > 0 && Number.isSafeInteger(n * MiB) ? n : 8192;
}
export function setQuota(mib: number) {
  if (!Number.isSafeInteger(mib) || mib < 1 || !Number.isSafeInteger(mib * MiB))
    throw Error("Enter a positive whole number of MiB.");
  localStorage.setItem(policy, String(mib));
}
function check(s: Session) {
  if (s !== session) throw Error("The fleet changed. Reopen the app.");
}
function cachedRow(s: Session, ref: BundleRef) {
  return lookup<Row>(key(s, ref));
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
// All the visible Home icons share one observer per window. Checking this
// index must never open, download, migrate or unpack a package.
const cacheEvent = "ams-package-change";
const observers = new Set<() => void>();
let changes: BroadcastChannel | undefined;
function refreshAvailability() {
  for (const refresh of observers) refresh();
}
export function watchBundle(ref: BundleRef, changed: (missing:boolean) => void) {
  let revision = 0;
  const refresh = () => {
    const mine = ++revision;
    void cachedBundle(ref).then(cached => {
      if (revision === mine) changed(!cached);
    }).catch(() => {}); // A failed lookup does not establish absence.
  };
  if (!observers.size) {
    window.addEventListener("focus", refreshAvailability);
    if (typeof BroadcastChannel === "function") {
      changes = new BroadcastChannel(cacheEvent);
      changes.onmessage = refreshAvailability;
    }
  }
  observers.add(refresh);
  refresh();
  return () => {
    revision++;
    observers.delete(refresh);
    if (!observers.size) {
      changes?.close();
      changes = undefined;
      window.removeEventListener("focus", refreshAvailability);
    }
  };
}

// A preview checks local availability without requesting data or saving a draft.
export async function cachedBundle(ref: BundleRef) {
  const s = session;
  const row = await cachedRow(s, ref);
  check(s);
  return row?.archive.size === ref.bytes;
}
export async function bundleStatus(ref: BundleRef) {
  const s = session;
  const cached = await cachedBundle(ref);
  check(s);
  const ready = cached && Math.max(ref.bytes, ref.unpacked) <= quotaMiB() * MiB && !!await installedFiles(s.prefix, ref);
  const parts = cached ? [] : await checkpoint(s.prefix, ref.sha256, ref.bytes, () => check(s)).pending();
  check(s);
  return { cached, ready, partialBytes: parts.reduce((n, p) => n + p.body.size, 0) };
}
const live = (s: Session) =>
  new Set(s.installed().flatMap((r) => (r.app.page?.bundle ? [key(s, r.app.page.bundle)] : [])));
async function audit(s: Session, add?: Prepared, clean = false) {
  const database = await db();
  check(s);
  type Report = { used: number; reclaimable: number; quotaMiB: number; expanded: number; partial: number; freeable: number };
  return new Promise<Report>((resolve, reject) => {
    const tx = database.transaction("packages", add || clean ? "readwrite" : "readonly");
    const store = tx.objectStore("packages"), request = store.openCursor();
    const keep = live(s);
    const assets = new Map<string, number>(), referenced = new Set<string>(), active = new Set<string>();
    const report = { used: 0, reclaimable: 0, quotaMiB: quotaMiB(), expanded: 0, partial: 0, freeable: 0 };
    let problem = "";
    function account(receipt: Receipt, unused: boolean) {
      let inline = receipt.ref.unpacked;
      for (const entry of receipt.external.values()) {
        inline -= entry.size;
        referenced.add(entry.key);
        if (!unused) active.add(entry.key);
      }
      report.expanded += inline;
      if (unused) report.freeable += inline;
    }
    request.onsuccess = () => {
      const cur = request.result;
      if (cur) {
        const row = cur.value as (Row & { kind?: undefined }) | Asset | Receipt | PartialRow;
        const here = row.key.startsWith(s.prefix);
        if (row.kind === "asset") {
          assets.set(row.key, row.body.size);
          if (!here) active.add(row.key);
        } else if (row.kind === "install") {
          const unused = here && !keep.has(key(s, row.ref));
          if (unused && clean) cur.delete();
          else if (row.key !== add?.receipt.key) account(row, unused);
        } else if (row.kind === "partial") {
          if (here && (clean || (add && (row.hash === add.ref.sha256 || expired(row))))) cur.delete();
          else {
            report.partial += row.body.size;
            if (here) report.freeable += row.body.size;
          }
        } else {
          const unused = here && !keep.has(row.key);
          if (unused && clean) cur.delete();
          else if (!add || row.key !== key(s, add.ref)) {
            report.used += row.bytes;
            if (unused) report.reclaimable += row.bytes;
          }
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
        report.used += add.archive.size;
        if (Math.max(add.ref.unpacked, report.used + report.partial) > quotaMiB() * MiB) {
          problem = "App storage is full. Clear unused packages or raise the limit in App Library.";
          tx.abort();
          return;
        }
        // Publish the archive, validated index and any new bodies together.
        // No transaction ever removes the prior release to make an update fit.
        account(add.receipt, false);
        try {
          for (const [key, body] of add.bodies) {
            if (assets.get(key) !== body.size) store.put({ kind: "asset", key, body, bytes: 0 });
            assets.set(key, body.size);
          }
          store.put(add.receipt);
          store.put({ key: key(s, add.ref), archive: add.archive, bytes: add.archive.size, standalone: true });
        } catch { tx.abort(); return; }
      }
      for (const [id, size] of assets) {
        if (clean && id.startsWith(s.prefix) && !referenced.has(id)) store.delete(id);
        else {
          report.expanded += size;
          if (!active.has(id)) report.freeable += size;
        }
      }
      report.freeable += report.reclaimable;
    };
    tx.oncomplete = () => {
      resolve(report);
      if ((add || clean) && typeof window !== "undefined") {
        refreshAvailability();
        if (typeof BroadcastChannel === "function") {
          const channel = changes ?? new BroadcastChannel(cacheEvent);
          channel.postMessage(null);
          if (!changes) channel.close();
        }
      }
    };
    tx.onabort = () => reject(Error(problem || "Couldn’t save this package. Check free space on this device."));
  });
}
export const storageReport = (clean = false) => audit(session, undefined, clean);
export function transferScope() {
  const s = session;
  return { prefix: s.prefix, check: () => check(s) };
}
export async function packagePlan(ref: BundleRef, file: Blob): Promise<Block[] | undefined> {
  const s = session;
  const receipt = await lookup<Receipt>(receiptKey(s.prefix, ref));
  check(s);
  if (!receipt?.blocks?.length || !matches(ref, receipt.ref)) return;
  const n = file.size - ref.bytes;
  if (n < 1 || n > MiB) return;
  return [[n, await hashBlob(file.slice(0, n))], ...receipt.blocks];
}
export async function checkSpace(bytes: number, hash?: string) {
  if (bytes > quotaMiB() * MiB)
    throw Error("The package exceeds the device limit. Open App Library → App storage.");
  if (hash && bytes >= MiB) {
    const { prefix, check } = transferScope();
    const partial = await checkpoint(prefix, hash, bytes, check).pending();
    const saved = partial.reduce((sum, p) => sum + p.body.size, 0);
    const report = await storageReport();
    check();
    if (report.used + report.partial - saved + bytes > quotaMiB() * MiB)
      throw Error("App storage is full. Clear unused packages or raise the limit in App Library.");
    bytes -= saved;
  }
  const space = await navigator.storage?.estimate?.();
  if (space?.quota && space.quota - (space.usage ?? 0) < bytes)
    throw Error("Not enough available storage on this device.");
}
// A review can outlive the picker, but never the session. Don't commit a
// downloaded archive before confirmation, or evict a working version on failure.
async function provision(s: Session, data: Content) {
  check(s);
  const prepared = await prepare(s.prefix, data, quotaMiB() * MiB, () => read(s, data, "download"));
  check(s);
  return prepared;
}
function enforceLimit(ref: BundleRef) {
  if (Math.max(ref.bytes, ref.unpacked) > quotaMiB() * MiB) throw Error("Increase App storage on this device first.");
}
async function stage(s: Session, data: Content) {
  enforceLimit(data.ref);
  const id = key(s, data.ref);
  const prior = drafts.get(id);
  let prepared: Prepared;
  if (prior && matches(prior.ref, data.ref)) {
    // Preview and confirm may parse the same file in separate commands.
    // Still authenticate the second input, then keep the prepared handles.
    if (data.archive.size !== data.ref.bytes || await hashBlob(data.archive) !== data.ref.sha256)
      throw Error("App package checksum mismatch.");
    prepared = prior;
  } else {
    prepared = await provision(s, data);
  }
  check(s);
  drafts.delete(id); // Reviewing the same package again makes it the most recent draft.
  drafts.set(id, prepared);
  for (const [k] of drafts) if (drafts.size > 3) drafts.delete(k);
  return data.ref;
}
// Home and the App Library popout have separate in-memory drafts. The
// installation cache is shared, but must stay untouched until confirmation.
export function reviewArchive(ref: BundleRef) {
  return drafts.get(key(session, ref))?.archive;
}
export async function stageReview(record: Installation, read: (offset: number) => Promise<Uint8Array<ArrayBuffer>>) {
  const ref = record.app.page?.bundle;
  if (!ref) return;
  const s = session;
  const job = startActivity(memberKey(record), "Transferring");
  try {
    await checkSpace(ref.bytes);
    check(s);
    const parts: Blob[] = [];
    for (let offset = 0; offset < ref.bytes;) {
      const part = await read(offset);
      check(s);
      if (!part.length || offset + part.length > ref.bytes) throw Error("Invalid app transfer. Retry the download.");
      parts.push(new Blob([part]));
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
  enforceLimit(ref);
  const s = session,
    id = key(s, ref);
  const prepared = drafts.get(id);
  if (!prepared) {
    const previous = s.installed().some((r) => r.app.page?.bundle?.sha256 === ref.sha256);
    if (!previous) throw Error("Package unavailable. Choose the app file again.");
    await openBundle(ref);
    check(s);
    return;
  }
  if (!matches(ref, prepared.ref)) throw Error("The app changed. Review the package again.");
  const local = await cachedRow(s, ref);
  check(s);
  // A repeat confirmation should not rewrite a working installation. Always
  // allow a verified reimport to fix a damaged or legacy archive.
  if (!local?.standalone || local.archive.size !== ref.bytes ||
      !await installedFiles(s.prefix, ref) || await hashBlob(local.archive) !== ref.sha256)
    await audit(s, prepared);
  check(s);
  if (drafts.get(id) === prepared) drafts.delete(id);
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
    await saveBundle(ref);
    check(s);
  }
  async function fromDisk(archive: Blob) {
    const content = { archive, ref };
    if (opening) {
      enforceLimit(ref);
      if (archive.size !== ref.bytes) throw Error("Damaged package. Install the original file again.");
      const files = await installedFiles(s.prefix, ref);
      check(s);
      if (files) return { content, files };
      return;
    }
    if (archive.size !== ref.bytes || (await hashBlob(archive)) !== ref.sha256)
      throw Error("Damaged package. Install the original file again.");
    check(s);
    return { content };
  }
  const archive = await cached(s, ref);
  check(s);
  if (archive) {
    const ready = await fromDisk(archive);
    if (ready) return ready;
  }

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
    if (saved) {
      const ready = await fromDisk(saved);
      if (ready) return ready;
      // Migrate a v1 archive or repair missing derived files under the same
      // per-package lock as downloads. A working local copy needs no peer.
      const prepared = await provision(s, { ref, archive: saved });
      if (live(s).has(id)) await audit(s, prepared);
      check(s);
      return { content: { ref, archive: saved }, files: opened(prepared.receipt, prepared.bodies) };
    }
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
  await checkSpace(ref.bytes, ref.sha256);
  if (ref.bytes < MiB && (await audit(s)).used + ref.bytes > quotaMiB() * MiB)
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
    const prepared = await provision(s, downloaded);
    const files = opening ? opened(prepared.receipt, prepared.bodies) : undefined;
    check(s);
    if (!live(s).has(key(s, ref))) throw Error("App changed during download.");
    await audit(s, prepared);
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
type Packet = { id: string; hash: string; index: number; data?: string; area?: string;
  checkStorage?: string[]; verified?: string[];
  wantPlan?: boolean; planned?: boolean; page?: number; more?: boolean; blocks?: Block[] };
type Incoming = { scope: string; peer: string; packet: Packet };
const receivers = new Map<string, (msg: Incoming) => void>();
// Ask other devices for verified Fleetfiles copies only. A normal "ready"
// answer may come from a temporary webview cache. Never count it as storage.
// This probe runs on inspection only, outside the app launch and save paths.
export async function checkFleetCopies(scope:string, area:string, blocks:Set<string>) {
  const s=session, ids=[...blocks], found=new Set<string>();
  if(!scope || scope!==s.scope || !ids.length)return;
  const outstanding:string[]=[];
  try {
    // Bound one inspection, including for a multi-GiB database. Never report
    // unchecked blocks as protected.
    for(let i=0;i<Math.min(ids.length,96*8);i+=96){
      const id=crypto.randomUUID(),checkStorage=ids.slice(i,i+96);
      outstanding.push(id);
      receivers.set(id,({scope:reply,packet})=>{
        if(reply!==scope || s!==session || packet.area!==area || packet.data!=="storage" ||
           !Array.isArray(packet.verified) || packet.verified.length>96)return;
        for(const key of packet.verified)if(checkStorage.includes(key))found.add(key);
      });
      void sendBundle(scope,"",{id,index:-1,area,hash:"",checkStorage}).catch(()=>{});
    }
    await new Promise(resolve=>setTimeout(resolve,950));
    return s===session ? {confirmed:found.size,total:ids.length,checked:Math.min(ids.length,96*8)} : undefined;
  } finally {
    for(const id of outstanding)receivers.delete(id);
  }
}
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
  if (!area && ref.bytes >= MiB) return downloadLarge(s, ref, progress);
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

// Negotiate the optional compressed block index with an authenticated fleet
// replica. The actual byte requests are ordinary v1 indices, including when
// resuming from an older device which knows nothing about block indexes.
async function downloadLarge(s: Session, ref: BundleRef, progress?: Progress): Promise<Content> {
  const id = crypto.randomUUID(), hash = ref.sha256;
  const offers = new Map<string, boolean>(), failed = new Set<string>();
  const pending = new Map<number, (p: Packet) => void>();
  let wake: (() => void) | undefined, source = "";
  const current = () => {
    check(s);
    if (!live(s).has(key(s, ref))) throw Error("App changed during download.");
  };
  receivers.set(id, ({ peer, packet }) => {
    if (packet.hash !== hash || packet.area !== undefined || failed.has(peer)) return;
    if (packet.index === -1 && packet.data === "ready") {
      if (offers.size < 3 && peer !== source) offers.set(peer, packet.planned === true);
      wake?.();
    } else if (peer === source) pending.get(packet.index)?.(packet);
  });
  async function request(index: number, page?: number) {
    for (let attempt = 0; attempt < 3; ++attempt) {
      current();
      const reply = await new Promise<Packet | undefined>((resolve, reject) => {
        const timer = setTimeout(resolve, 5000);
        pending.set(index, packet => {
          if (page !== packet.page) return;
          clearTimeout(timer);
          resolve(packet);
        });
        void sendBundle(s.scope, source, { id, hash, index, page }).catch(error => {
          clearTimeout(timer);
          reject(error);
        });
      });
      pending.delete(index);
      if (reply) return reply;
    }
    throw Error("Download interrupted. Reopen the app to resume.");
  }
  async function indexPages() {
    const plan: Block[] = [];
    for (let page = 0; plan.length <= 2 * Math.ceil(ref.bytes / 65536) + 4; ++page) {
      const reply = await request(-1, page);
      if (reply.data !== "blocks" || !Array.isArray(reply.blocks) || reply.blocks.length > pageSize)
        throw Error("Invalid app block list.");
      plan.push(...reply.blocks);
      if (!reply.more) return plan;
      if (reply.blocks.length !== pageSize) break;
    }
    throw Error("Invalid app block list.");
  }
  async function read(offset: number, length: number) {
    const first = Math.floor(offset / part), end = Math.ceil((offset + length) / part);
    const parts: Blob[] = [];
    for (let start = first; start < end; start += 8) {
      const results = await Promise.allSettled(Array.from({ length: Math.min(8, end - start) }, async (_, i) => {
        const index = start + i;
        for (let attempt = 0; attempt < 2; attempt++) {
          const { data } = await request(index);
          if (typeof data !== "string" || data.length > 65536) continue;
          let bytes: Uint8Array<ArrayBuffer>;
          try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); } catch { continue; }
          if (!index && hasPackageHeader(bytes)) break;
          if (bytes.length === Math.min(part, ref.bytes - index * part)) return new Blob([bytes]);
        }
        throw Error("Incomplete app download. Retry with another fleet device online.");
      }));
      for (const r of results) {
        if (r.status === "rejected") throw r.reason;
        parts.push(r.value);
      }
    }
    return copyArchive(new Blob(parts).slice(offset % part, offset % part + length));
  }
  try {
    let error: unknown;
    while (failed.size < 3) {
      current();
      for (let attempt = 0; !offers.size && attempt < (failed.size ? 1 : 3); attempt++) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, failed.size ? 750 : 5000);
          wake = () => { clearTimeout(timer); resolve(); };
          void sendBundle(s.scope, "", { id, hash, index: -1, wantPlan: true })
            .catch(e => { clearTimeout(timer); reject(e); });
        });
        wake = undefined;
      }
      const next = offers.entries().next().value;
      if (!next) break;
      source = next[0];
      offers.delete(source);
      try {
        const plan = next[1] ? await indexPages() : undefined;
        const archive = await assemble(s.prefix, hash, ref.bytes, current, read, progress, plan);
        return { ref, archive };
      } catch (e) {
        current();
        error = e;
        failed.add(source);
        pending.clear();
      }
    }
    throw error ?? Error("Open AMS on a device that has this version, then retry.");
  } finally {
    receivers.delete(id);
  }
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
    if (packet.checkStorage) return;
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
      if (index === -1 && (packet.wantPlan || packet.page !== undefined)) {
        const receipt = await lookup<Receipt>(receiptKey(s.prefix, ref));
        if (s !== session || !live(s).has(key(s, ref))) return;
        const blocks = receipt && matches(receipt.ref, ref) ? receipt.blocks : undefined;
        if (packet.page !== undefined) {
          const page = packet.page;
          if (!blocks || !Number.isSafeInteger(page) || page < 0 || page * pageSize >= blocks.length) return;
          await sendBundle(scope, peer, { id, hash, index, page, data: "blocks",
            blocks: blocks.slice(page * pageSize, (page + 1) * pageSize), more: (page + 1) * pageSize < blocks.length });
        } else await sendBundle(scope, peer, { id, hash, index, data: "ready", planned: !!blocks?.length });
        return;
      }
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
