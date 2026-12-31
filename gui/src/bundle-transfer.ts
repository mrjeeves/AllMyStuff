import { hashBlob, MiB } from "./app-bundle";
import { db, lookup, type Block, type Receipt } from "./bundle-install";

export type PartialRow = {
  kind: "partial"; key: string; bytes: 0; body: Blob; offset: number; hash: string; changed: number;
};
export const expired = (row: PartialRow) => Date.now() - row.changed > 7 * 86400000;
export const pageSize = 256;
export function checkedBlocks(value: unknown, bytes: number): Block[] {
  if (!Array.isArray(value) || !value.length || value.length > 2 * Math.ceil(bytes / 65536) + 4)
    throw Error("Invalid app block count.");
  let remaining = bytes;
  for (const b of value) {
    if (!Array.isArray(b) || b.length !== 2 || !Number.isSafeInteger(b[0]) || b[0] < 1 ||
        b[0] > MiB || (remaining -= b[0]) < 0 || typeof b[1] !== "string" || !/^[a-f0-9]{64}$/.test(b[1]))
      throw Error("Invalid app block.");
  }
  if (remaining) throw Error("Incomplete app block list.");
  return value;
}
async function all<T>(prefix: string) {
  const database = await db();
  return new Promise<T[]>((resolve, reject) => {
    const request = database.transaction("packages").objectStore("packages").getAll(range(prefix));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function range(prefix: string) {
  return IDBKeyRange.bound(prefix, prefix + "\uffff");
}
async function update(change: (store: IDBObjectStore) => void) {
  const database = await db();
  return new Promise<void>((resolve, reject) => {
    const tx = database.transaction("packages", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(Error("Couldn’t save download progress. Check free space on this device."));
    change(tx.objectStore("packages"));
  });
}

// The wire map is a hint. Never look up an arbitrary key supplied by a peer.
// Match only compressed ranges of locally committed, previously checked archives.
async function localRanges(prefix: string, wanted: Set<string>) {
  const found = new Map<string, Blob>();
  for (const manifest of await all<Receipt>(prefix + "@")) {
    let offset = 0, archive: Blob | undefined;
    for (const [size, hash] of manifest.blocks) {
      if (wanted.has(hash) && !found.has(hash)) {
        archive ??= (await lookup<{ archive: Blob }>(prefix + manifest.ref.sha256))?.archive;
        if (!archive) break;
        found.set(hash, archive.slice(offset, offset + size));
      }
      offset += size;
    }
  }
  return found;
}

export function checkpoint(prefix: string, hash: string, bytes: number, check: () => void) {
  if (!/^[a-f0-9]{64}$/.test(hash) || !Number.isSafeInteger(bytes) || bytes < 1)
    throw Error("Invalid download.");
  const base = prefix + "?" + hash + "/";
  return {
    async pending() {
      const parts = await all<PartialRow>(base);
      check();
      return parts.filter(row => !expired(row) && row.body.size <= MiB && row.offset >= 0 &&
        row.offset + row.body.size <= bytes).sort((a, b) => a.offset - b.offset);
    },
    async write(offset: number, body: Blob) {
      if (!body.size || body.size > MiB || offset < 0 || offset + body.size > bytes)
        throw Error("Invalid download range.");
      await update(store => {
        check();
        store.put({ kind: "partial", key: base + offset, bytes: 0, body, offset, hash, changed: Date.now() });
      });
    },
    clear: () => update(store => store.delete(range(base))),
  };
}

// Reads use absolute byte offsets, so a new replica or a shifted file never
// requires replaying a prefix. Only complete ranges survive an interruption.
export async function assemble(prefix: string, hash: string, bytes: number, check: () => void,
  read: (offset: number, length: number) => Promise<Blob>, progress?: (done: number) => void, plan?: Block[]) {
  const resume = checkpoint(prefix, hash, bytes, check);
  const blocks = plan ? checkedBlocks(plan, bytes) : undefined;
  const saved = new Map((await resume.pending()).map(r => [r.offset, r.body]));
  const local = blocks ? await localRanges(prefix, new Set(blocks.map(b => b[1]))) : undefined;
  const chunks: Blob[] = [];
  let offset = 0;
  while (offset < bytes) {
    check();
    const [length, digest] = blocks?.[chunks.length] ?? [Math.min(MiB, bytes - offset), ""];
    let body = saved.get(offset);
    if (body?.size !== length) body = undefined;
    if (!body && local?.has(digest)) {
      // Only keep independent ranges. Nested IDB-backed slices can
      // otherwise lose their start offset on a subsequent mobile share.
      body = await new Response(local.get(digest)!.stream()).blob();
    }
    if (body && digest && (body.size !== length || await hashBlob(body) !== digest)) body = undefined;
    if (!body) {
      body = await read(offset, length);
      check();
      if (body.size !== length || (digest && await hashBlob(body) !== digest)) throw Error("Damaged app download. Retry.");
      if (bytes >= MiB) await resume.write(offset, body);
    }
    chunks.push(body);
    offset += length;
    progress?.(offset);
  }
  check();
  const archive = new Blob(chunks);
  // Even a malicious or stale range map cannot change the pinned result.
  if (await hashBlob(archive) !== hash) {
    await resume.clear();
    throw Error("App package checksum mismatch.");
  }
  check();
  return archive;
}
