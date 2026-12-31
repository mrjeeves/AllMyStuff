// AMSAPP2\n + one line of app/invitation JSON + the content-addressed archive.
// Only the descriptor travels with an installation. Neither machine paths nor
// archive bytes belong in the launcher, local IPC commands or chat card.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { BundleRef } from "./fleet-apps";

export const magic = "AMSAPP2\n";
export const MiB = 1024 * 1024;
const indexLimit = 8 * MiB;
const decode = (bytes: ArrayBuffer) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
type Row = [string, number, number];
export type SourceFile = { path: string; file: Blob };
export type Content = { ref: BundleRef; archive: Blob };
export const bytesLabel = (n: number) => (n < MiB ? Math.ceil(n / 1024) + " KiB" : (n / MiB).toFixed(1) + " MiB");

export function checkPath(path: string) {
  if (
    typeof path !== "string" ||
    !path ||
    path.length > 1024 ||
    /[\0-\x1f\\:?*"#%<>|]/.test(path) ||
    path.split("/").some((p) => !p || p.startsWith(".") || /[. ]$/.test(p))
  )
    throw Error("Use relative asset names without hidden files or parent paths.");
  return path.toLowerCase();
}

export async function hashBlob(blob: Blob) {
  const hash = sha256.create(),
    reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    hash.update(value);
  }
  return bytesToHex(hash.digest());
}

export async function packAssets(files: SourceFile[], limit: number): Promise<Content> {
  if (!files.length || files.length > 65535 || !files.some((f) => f.path === "index.html"))
    throw Error("Choose an app folder with index.html at the top level.");
  const seen = new Set<string>();
  let unpacked = 0;
  for (const { path, file } of files) {
    const key = checkPath(path);
    if (seen.has(key)) throw Error("Duplicate asset name: " + path);
    seen.add(key);
    unpacked += file.size;
    if (unpacked > limit) throw Error("The expanded app exceeds this device’s storage limit.");
  }
  const rows: Row[] = [],
    parts: Blob[] = [];
  for (const { path, file } of files) {
    const compressed = await new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).blob()
      .catch(() => { throw Error("Couldn’t pack the file. Check free space or try a regular browser window."); });
    rows.push([path, file.size, compressed.size]);
    parts.push(compressed);
  }
  const index = new TextEncoder().encode(JSON.stringify(rows));
  if (index.length > indexLimit) throw Error("Too many asset names.");
  const head = new DataView(new ArrayBuffer(4));
  head.setUint32(0, index.length);
  const archive = new Blob([head, index, ...parts]);
  return { archive, ref: { bytes: archive.size, unpacked, files: rows.length, sha256: await hashBlob(archive) } };
}

export function envelope(body: string, archive: Blob) {
  if (body.includes("\n") || new TextEncoder().encode(body).length > 128 * 1024)
    throw Error("Invalid app header.");
  return new Blob([magic, body, "\n", archive], { type: "application/octet-stream" });
}
// A sliced Blob can retain the entire invitation as its backing file. After
// an IndexedDB round trip, a second slice on iOS can start at byte zero of
// that file. Copy the stream into an independent Blob once, before caching.
export function copyArchive(archive: Blob) {
  return new Response(archive.stream()).blob();
}
export async function splitBundle(file: Blob) {
  const bytes = new Uint8Array(await file.slice(0, 128 * 1024 + magic.length + 1).arrayBuffer());
  if (!hasPackageHeader(bytes)) return;
  const end = bytes.indexOf(10, magic.length);
  if (end < 0) throw Error("Missing app header.");
  return { body: decode(bytes.slice(magic.length, end).buffer), archive: file.slice(end + 1) };
}
export const hasPackageHeader = (bytes: Uint8Array) => magic.split("").every((c, i) => bytes[i] === c.charCodeAt(0));

const mime: Record<string, string> = {
  html: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  ico: "image/x-icon",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
  wav: "audio/wav",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
};
// Never extract to a filesystem. Enforce both declared and actual expanded
// byte counts while streaming, before allocating the next asset.
export type ReuseAsset = (start: number, length: number, path: string, size: number) => Promise<Blob | undefined>;
export async function unpack({ archive, ref }: Content, limit: number, retain = true, reuse?: ReuseAsset) {
  if (Math.max(ref.unpacked, ref.bytes) > limit) throw Error("Increase App storage on this device first.");
  if (archive.size !== ref.bytes || (await hashBlob(archive)) !== ref.sha256)
    throw Error("App package checksum mismatch.");
  const n = new DataView(await archive.slice(0, 4).arrayBuffer()).getUint32(0);
  if (n > indexLimit || n + 4 >= archive.size) throw Error("Invalid asset index.");
  const rows: unknown = JSON.parse(decode(await archive.slice(4, n + 4).arrayBuffer()));
  if (!Array.isArray(rows) || rows.length !== ref.files || rows.length > 65535)
    throw Error("Invalid asset count.");
  const seen = new Set<string>(),
    assets = new Map<string, Blob>();
  let offset = 4 + n,
    total = 0,
    html = "";
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 3) throw Error("Invalid file entry.");
    const [path, size, compressed] = row;
    const key = checkPath(path);
    if (
      seen.has(key) ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      !Number.isSafeInteger(compressed) ||
      compressed < 1 ||
      offset + compressed > archive.size ||
      (total += size) > ref.unpacked
    )
      throw Error("Invalid or duplicate file entry.");
    seen.add(key);
    const saved = await reuse?.(offset, compressed, path, size);
    const source = archive.slice(offset, offset + compressed);
    offset += compressed;
    let body = saved;
    if (!body) {
      let actual = 0;
      const stream = source.stream().pipeThrough(new DecompressionStream("gzip"))
        .pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
          transform(value, controller) {
            if ((actual += value.byteLength) > size) throw Error("Invalid expanded file size.");
            if (retain || path === "index.html") controller.enqueue(value);
          },
        }));
      // Let the browser spool large assets instead of retaining every expanded
      // Uint8Array on the JS heap until the last byte arrives.
      body = await new Response(stream).blob();
      if (actual !== size) throw Error("Incomplete file.");
    }
    if (path === "index.html") {
      html = decode(await body.arrayBuffer());
      if (html.includes("\0")) throw Error("Invalid UTF-8 page.");
    } else if (retain) {
      const ext = key.split(".").pop()!;
      assets.set(path, new Blob([body], { type: mime[ext] || "application/octet-stream" }));
    }
  }
  if (total !== ref.unpacked || offset !== archive.size || !html.trim())
    throw Error("Incomplete package or missing index.html.");
  return { assets, html };
}
