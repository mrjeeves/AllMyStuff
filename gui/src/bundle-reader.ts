import { MiB, unpack, type Content } from "./app-bundle.ts";

export type Opened = Awaited<ReturnType<typeof unpack>>;
export type ReadRequest = {
  scope: string;
  content: Content;
  limit: number;
  mode: "cached" | "download" | "verify";
};

// This is disposable, never a second installation. Only keep immutable package
// contents, never an iframe, save, room, permission, or object URL.
const budget = 32 * MiB;
export function cacheable({ ref }: Content) {
  return ref.unpacked <= budget && ref.files <= 2048;
}

export function bundleReader() {
  const recent = new Map<string, { size: number; files: Promise<Opened> }>();
  let used = 0;
  return async ({ scope, content, limit, mode }: ReadRequest) => {
    const { ref, archive } = content;
    if (Math.max(ref.unpacked, ref.bytes) > limit) throw Error("Increase App storage on this device first.");
    if (archive.size !== ref.bytes) throw Error("Damaged package. Install the original file again.");
    const id = JSON.stringify([scope, ref.sha256, ref.bytes, ref.unpacked, ref.files]);
    // Imports and transfers must always verify the actual incoming bytes.
    // Only launches from the committed archive can reuse previous work.
    let entry = recent.get(id);
    if (entry) {
      recent.delete(id);
      used -= entry.size;
    }
    if (!entry || mode !== "cached") {
      entry = { size: ref.unpacked, files: unpack(content, limit, mode !== "verify" || cacheable(content)) };
    }
    if (cacheable(content)) {
      recent.set(id, entry);
      used += entry.size;
      for (const [key, item] of recent) {
        if (recent.size <= 3 && used <= budget) break;
        recent.delete(key);
        used -= item.size;
      }
    }
    try {
      const files = await entry.files;
      return mode === "verify" ? undefined : { html: files.html, assets: new Map(files.assets) };
    } catch (error) {
      if (recent.get(id) === entry) {
        recent.delete(id);
        used -= entry.size;
      }
      throw error;
    }
  };
}
