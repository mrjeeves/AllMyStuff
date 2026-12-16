import type {
  CanvasMutation, LocalFileConflict, LocalFileConflictResolution, LocalFileEntry, LocalFileOperationResult,
} from "../tauri";
import { mergeCanvasRecords, type CanvasRecord } from "../files-canvas";
import { useIdentityStore } from "./browser-identity.mjs";
import type { Commands } from "./browser-backend";

type Entry = LocalFileEntry & { blob?: string };
type Disk = { entries: Entry[]; undo?: Entry[]; redo?: Entry[] };
const parent = (path: string) => path.slice(0, path.lastIndexOf("/")) || "/";
const child = (dir: string, name: string) => (dir === "/" ? "" : dir) + "/" + name;
const contains = (base: string, path: string) => base === path || path.startsWith(base + "/");
const now = () => Math.floor(Date.now() / 1000);

function nameOf(raw: unknown) {
  const name = String(raw ?? "").trim();
  if (!name || name === "." || name === ".." || /[\\/\x00-\x1f]/.test(name)) throw new Error("Enter a valid file name.");
  return name;
}

function entryAt(entries: Entry[], path: string) {
  const entry = entries.find(item => item.path === path);
  if (!entry) throw new Error("No such file or folder: " + path);
  return entry;
}

function directory(entries: Entry[], path: string) {
  if (path === "/") return "root";
  const dir = entryAt(entries, path);
  if (!dir.dir) throw new Error("Choose a folder.");
  return dir.id;
}

function available(entries: Entry[], dir: string, name: string) {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  let candidate = name;
  for (let n = 2; entries.some(e => e.path === child(dir, candidate)); n++) {
    candidate = stem + " (" + n + ")" + name.slice(stem.length);
  }
  return candidate;
}

function relocate(entries: Entry[], source: string, target: string, copy: boolean) {
  const output = copy ? [...entries] : entries.filter(item => !contains(source, item.path));
  for (const item of entries.filter(item => contains(source, item.path))) {
    const path = target + item.path.slice(source.length);
    const name = path.slice(path.lastIndexOf("/") + 1);
    output.push({ ...item, path, name, hidden: name.startsWith("."), id: copy ? crypto.randomUUID() : item.id });
  }
  return output;
}

function blobs(disk: Disk) {
  return new Set([...disk.entries, ...disk.undo ?? [], ...disk.redo ?? []].map(e => e.blob).filter(id => !!id));
}

export function createBrowserDisk(device: string) {
  const key = ["disk", device];
  const content = (id: string) => ["blob", device, id];
  const canvas = ["canvas", device];
  let clipboard: string[] = [];
  const read = async () => (await useIdentityStore("readonly", store => store.get(key)) as Disk | undefined) ?? { entries: [] };
  const state = (disk: Disk, paths: string[] = [], operation = ""): LocalFileOperationResult => ({
    paths, operation, affected: paths.length, canUndo: !!disk.undo, canRedo: !!disk.redo,
  });

  // Serialize edits across tabs. Metadata and immutable file blobs commit
  // together. Copies and the most recent undo snapshot share blob references.
  async function edit<T>(apply: (disk: Disk, store: IDBObjectStore) => T, history = false) {
    let result!: T;
    let failure: unknown;
    try {
      await useIdentityStore("readwrite", store => {
        const request = store.get(key);
        request.onsuccess = () => {
          try {
            const disk: Disk = request.result ?? { entries: [] };
            const before = blobs(disk);
            if (!history) {
              disk.undo = disk.entries;
              disk.entries = [...disk.entries];
              disk.redo = undefined;
            }
            result = apply(disk, store);
            if (result && typeof result === "object" && "conflicts" in result) return;
            for (const id of blobs(disk)) before.delete(id);
            for (const id of before) if (id) store.delete(content(id));
            store.put(disk, key);
          } catch (error) {
            failure = error;
            store.transaction.abort();
          }
        };
        return request;
      });
    } catch (error) { throw failure ?? error; }
    return result;
  }

  async function file(path: string) {
    const entry = entryAt((await read()).entries, path);
    if (!entry.blob) throw new Error("Select a file.");
    const blob = await useIdentityStore("readonly", store => store.get(content(entry.blob!)));
    if (!(blob instanceof Blob)) throw new Error("The file contents are unavailable.");
    return { blob, entry };
  }

  const commands: Commands = {
    local_file_locations: () => [{ id: "home", label: "Browser files", path: "/", kind: "favorite" }],
    fleetfiles_local_desktop: () => ({ path: "/", namespace: "browser:" + device }),
    async local_file_list({ path }) {
      const { entries } = await read();
      const dir = String(path || "/");
      return {
        id: directory(entries, dir), path: dir, platform: "browser", complete: true,
        entries: entries.filter(item => parent(item.path) === dir),
      };
    },
    local_file_mkdir: ({ parent, name, unique }) => edit(disk => {
      const dir = String(parent);
      directory(disk.entries, dir);
      const label = available(disk.entries, dir, nameOf(name));
      if (!unique && label !== nameOf(name)) throw new Error("That name is in use.");
      const entry = { id: crypto.randomUUID(), name: label, path: child(dir, label), dir: true,
        hidden: label.startsWith("."), size: 0, modified: now(), symlink: false };
      disk.entries.push(entry);
      return entry;
    }),
    local_file_rename: ({ path, name }) => edit(disk => {
      const source = String(path);
      entryAt(disk.entries, source);
      const target = child(parent(source), nameOf(name));
      if (target !== source && disk.entries.some(e => e.path === target)) throw new Error("That name is in use.");
      disk.entries = relocate(disk.entries, source, target, false);
      return entryAt(disk.entries, target);
    }),
    local_file_trash: ({ paths }) => edit(disk => {
      disk.entries = disk.entries.filter(e => !(paths as string[]).some(path => contains(path, e.path)));
    }),
    local_file_operation_state: async () => state(await read()),
    local_file_operation_undo: () => edit(disk => {
      if (disk.undo) [disk.entries, disk.redo, disk.undo] = [disk.undo, disk.entries, undefined];
      return state(disk, [], "Undone");
    }, true),
    local_file_operation_redo: () => edit(disk => {
      if (disk.redo) [disk.entries, disk.undo, disk.redo] = [disk.redo, disk.entries, undefined];
      return state(disk, [], "Redone");
    }, true),
    local_file_clipboard_set: ({ paths }) => { clipboard = [...paths as string[]]; },
    local_file_clipboard_get: () => ({ paths: clipboard, prefersMove: false }),
    local_file_operation_apply: ({ paths, destination, kind, resolutions }) => edit(disk => {
      const dir = String(destination);
      directory(disk.entries, dir);
      const conflicts: LocalFileConflict[] = [];
      const results: string[] = [];
      for (const source of paths as string[]) {
        const item = entryAt(disk.entries, source);
        if (contains(source, dir)) throw new Error("Choose a destination outside the selected folder.");
        let target = child(dir, item.name);
        if (target === source && kind === "move") continue;
        const existing = disk.entries.find(e => e.path === target);
        if (existing) {
          const resolution = (resolutions as LocalFileConflictResolution[]).find(r =>
            r.source === source && r.target === target && r.replacementVersion === existing.id);
          if (target === source || resolution?.choice === "keepBoth") {
            target = child(dir, available(disk.entries, dir, item.name));
          } else if (resolution?.choice === "replace") {
            if (contains(target, source)) throw new Error("Cannot replace a parent folder.");
            disk.entries = disk.entries.filter(e => !contains(target, e.path));
          } else {
            conflicts.push({ source, target, name: item.name, replacementVersion: existing.id });
            continue;
          }
        }
        disk.entries = relocate(disk.entries, source, target, kind === "copy");
        results.push(target);
      }
      return conflicts.length ? { conflicts } : state(disk, results, String(kind));
    }),
    async local_file_preview({ path }) {
      const { blob, entry } = await file(String(path));
      if (/^image\/(png|jpeg|gif|webp)$/.test(blob.type) && blob.size <= 8 * 1024 * 1024) {
        const reader = new FileReader();
        const data = await new Promise<string>((resolve, reject) => {
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        return { kind: "image", data, mime: blob.type };
      }
      if (blob.type.startsWith("text/") || /\.(txt|md|log|js|json|csv|xml|ts|toml|yaml)$/i.test(entry.name)) {
        return { kind: "text", text: await blob.slice(0, 65536).text() };
      }
      return { kind: "unsupported" };
    },
    async local_file_open({ path }) {
      const { blob, entry } = await file(String(path));
      const link = document.createElement("a");
      link.download = entry.name;
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    },
    files_canvas_snapshot: async () => await useIdentityStore("readonly", store => store.get(canvas)) ?? [],
    async files_canvas_apply({ mutations }) {
      let changed: CanvasRecord[] = [];
      await useIdentityStore("readwrite", store => {
        const request = store.get(canvas);
        request.onsuccess = () => {
          const records: CanvasRecord[] = request.result ?? [];
          let counter = records.reduce((highest, r) => Math.max(highest, r.stamp.counter), 0);
          changed = (mutations as CanvasMutation[]).map(m => ({ ...m, stamp: { actor: device, counter: ++counter } }));
          store.put(mergeCanvasRecords(records, changed).records, canvas);
        };
        return request;
      });
      return changed;
    },
  };

  return {
    commands,
    importFiles(dir: string, files: File[]) {
      return edit((disk, store) => {
        directory(disk.entries, dir);
        for (const file of files) {
          const id = crypto.randomUUID();
          const name = available(disk.entries, dir, nameOf(file.name));
          store.put(file, content(id));
          disk.entries.push({ id, name, path: child(dir, name), blob: id, dir: false, size: file.size,
            modified: Math.floor(file.lastModified / 1000), hidden: name.startsWith("."), symlink: false });
        }
        return state(disk);
      });
    },
  };
}
