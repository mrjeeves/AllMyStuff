import { hashBlob, MiB } from "./app-bundle";
export type Block = [length: number, digest: string];
export function blockWriter(archive: Blob, blocks: Block[]) {
  let cursor = 0;
  async function through(end: number) {
    while (cursor < end) {
      const length = Math.min(MiB, end - cursor);
      blocks.push([length, await hashBlob(archive.slice(cursor, cursor + length))]);
      cursor += length;
    }
  }
  return through;
}

// Publishing may start with a file instead of an installed app. Produce the
// identical compressed boundaries without extracting anything. The first
// block carries the .amsapp envelope, which is absent from fleet sync.
export async function publicationBlocks(file: Blob, archive: Blob): Promise<Block[]> {
  const n = new DataView(await archive.slice(0, 4).arrayBuffer()).getUint32(0);
  if (n > 8 * MiB || n + 4 >= archive.size) throw Error("Invalid asset index.");
  const rows = JSON.parse(await archive.slice(4, 4 + n).text());
  if (!Array.isArray(rows) || rows.length > 65535) throw Error("Invalid asset count.");
  const header = file.size - archive.size;
  const blocks: Block[] = [[header, await hashBlob(file.slice(0, header))]];
  const through = blockWriter(archive, blocks);
  let offset = 4 + n;
  for (const [path, , length] of rows) {
    if (!Number.isSafeInteger(length) || length < 1 || offset + length > archive.size)
      throw Error("Invalid package length.");
    if (path !== "index.html" && length >= 65536) {
      await through(offset);
      await through(offset + length);
    }
    offset += length;
  }
  if (offset !== archive.size) throw Error("Invalid package index.");
  await through(offset);
  return blocks;
}
