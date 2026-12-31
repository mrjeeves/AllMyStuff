import { blockWriter, type Block } from "./bundle-blocks";
export type { Block } from "./bundle-blocks";
import { hashBlob, MiB, unpack, type Content } from "./app-bundle";
import type { Opened } from "./bundle-reader";
import type { BundleRef } from "./fleet-apps";

// Extra records share the archive transaction. Their keys can't collide with
// hex package IDs. Older clients can still read the original v1 archives.
let connection: Promise<IDBDatabase> | undefined;
export function db() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ams.app-packages.v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("packages", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
export async function lookup<T>(key: string): Promise<T | undefined> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const req = database.transaction("packages").objectStore("packages").get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export type Receipt = {
  kind: "install"; key: string; bytes: 0; ref: BundleRef;
  blocks: Block[];
  // Tiny files stay together. Large files have one body per compressed
  // identity in this device and fleet, even if names or offsets change.
  assets: Map<string, Blob>; html: string;
  external: Map<string, { key: string; size: number; type: string }>;
};
export type Asset = { kind: "asset"; key: string; bytes: 0; body: Blob };
export type Prepared = Content & { receipt: Receipt; bodies: Map<string, Blob> };
export const receiptKey = (prefix: string, ref: BundleRef) => prefix + "@" + ref.sha256;
export const matches = (a: BundleRef, b: BundleRef) =>
  a.sha256 === b.sha256 && a.bytes === b.bytes && a.files === b.files && a.unpacked === b.unpacked;

export async function prepare(prefix: string, content: Content, limit: number,
  small: () => Promise<Opened | undefined>): Promise<Prepared> {
  const { ref, archive } = content;
  const blocks: Block[] = [], bodies = new Map<string, Blob>();
  const large = new Map<string, string>();
  const through = blockWriter(archive, blocks);
  // Keep the shared worker fast path for small packages. The file boundaries
  // in a larger archive make good stable anchors even after an early edit.
  const files = Math.max(ref.bytes, ref.unpacked) < MiB ? await small() :
    await unpack(content, limit, true, async (offset, length, path, size) => {
      if (path === "index.html" || Math.max(length, size) < 65536) return;
      const pieces: Block[] = [];
      if (length >= 65536) {
        await through(offset);
        const first = blocks.length;
        await through(offset + length);
        pieces.push(...blocks.slice(first));
      } else pieces.push([length, await hashBlob(archive.slice(offset, offset + length))]);
      const digest = pieces.length === 1 ? pieces[0][1] : await hashBlob(new Blob([JSON.stringify(pieces)]));
      const key = prefix + "#" + digest;
      large.set(path, key);
      const saved = await lookup<Asset>(key);
      return saved?.kind === "asset" && saved.body?.size === size ? saved.body : undefined;
    });
  if (!files) throw Error("Couldn’t prepare the app.");
  if (ref.bytes >= MiB || blocks.length) await through(archive.size);
  const receipt: Receipt = { kind: "install", key: receiptKey(prefix, ref), bytes: 0, ref: { ...ref },
    html: files.html, assets: new Map(files.assets), external: new Map(), blocks };
  for (const [path, key] of large) {
    const body = files.assets.get(path)!;
    bodies.set(key, body);
    receipt.external.set(path, { key, size: body.size, type: body.type });
    receipt.assets.delete(path);
  }
  return { ...content, receipt, bodies };
}

export function opened(receipt: Receipt, bodies: Map<string, Blob>): Opened | undefined {
  const { ref, html, assets, external } = receipt;
  if (!html || assets.size + external.size + 1 !== ref.files) return;
  const result = new Map(assets);
  for (const [path, entry] of external) {
    const body = bodies.get(entry.key);
    if (!body || body.size !== entry.size) return;
    result.set(path, body.type === entry.type ? body : new Blob([body], { type: entry.type }));
  }
  let size = new TextEncoder().encode(html).length;
  for (const file of result.values()) size += file.size;
  if (size !== ref.unpacked) return;
  return { html, assets: result };
}

// Only read Blob handles on a cold launch. Do not hash or inflate the entire
// original package again. A missing derived record falls back to local repair.
export async function installedFiles(prefix: string, ref: BundleRef) {
  const receipt = await lookup<Receipt>(receiptKey(prefix, ref));
  if (!receipt || receipt.kind !== "install" || !matches(receipt.ref, ref)) return;
  const bodies = new Map<string, Blob>();
  const keys = new Set([...receipt.external.values()].map(e => e.key));
  if (keys.size) {
    const database = await db();
    const store = database.transaction("packages").objectStore("packages");
    await Promise.all([...keys].map(key => new Promise<void>((resolve, reject) => {
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result?.kind === "asset") bodies.set(key, request.result.body);
        resolve();
      };
      request.onerror = () => reject(request.error);
    })));
  }
  return opened(receipt, bodies);
}
