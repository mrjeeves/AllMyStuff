// A separate, disposable store. Clearing previews must never touch the
// sender's originals, the message archive or the outbound delivery queue.
import type { PreviewLimits, PreviewUsage } from "../chat-previews";

type Entry = { key: string; bytes: number; accessed: number };
let database: Promise<IDBDatabase> | undefined;
function connect() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("allmystuff-chat-previews", 1);
    request.onupgradeneeded = () => {
      for (const name of ["index", "images", "preferences"]) request.result.createObjectStore(name);
    };
    request.onerror = () => { database = undefined; reject(request.error); };
    request.onsuccess = () => resolve(request.result);
  });
}

function read<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function access(options: {key?: string; image?: Blob; limits?: PreviewLimits; clear?: boolean}) {
  const db = await connect();
  const tx = db.transaction(["index","images","preferences"], "readwrite");
  const complete = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? Error("Couldn’t save the preview cache."));
  });
  const index = tx.objectStore("index");
  const images = tx.objectStore("images");
  const preferences = tx.objectStore("preferences");
  const { key, image, clear } = options;
  const now = Date.now();
  const update = async () => {
    const limits: PreviewLimits = options.limits ?? await read(preferences.get("limits")) ?? {count:100, mib:384, days:7};
    if (options.limits) preferences.put(limits, "limits");
    if (image && key && image.size <= limits.mib * 1048576 && limits.count > 0) {
      images.put(image, key);
      index.put({key, bytes:image.size, accessed:now}, key);
    }
    // Inspect only the small metadata records. Never read the whole cache.
    const rows: Entry[] = await read(index.getAll());
    let count = 0, bytes = 0;
    let hit: Blob | undefined;
    for (const row of rows.sort((a,b) => b.accessed - a.accessed)) {
      if (clear || now - row.accessed > limits.days * 86400000 ||
          count >= limits.count || bytes + row.bytes > limits.mib * 1048576) {
        images.delete(row.key);
        index.delete(row.key);
        continue;
      }
      if (row.key === key && !image) {
        hit = await read(images.get(key));
        index.put({...row, accessed:now}, key);
      }
      count++;
      bytes += row.bytes;
    }
    return {hit, usage:{limits, count, bytes}};
  };
  const [result] = await Promise.all([update(), complete]);
  return result;
}

export async function browserPreviewSettings(limits?: PreviewLimits, clear?: boolean): Promise<PreviewUsage> {
  return (await access({limits, clear})).usage;
}

// Private mode and quota exhaustion must not break opening or saving.
export async function browserMedia(key:string, image?:Blob) {
  try { return (await access({key, image})).hit; }
  catch { return undefined; }
}
