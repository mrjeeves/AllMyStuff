import { appRecords, isTauri, onApps } from "./tauri";
import type { CanvasRecord } from "./files-canvas";
import { readInstallation, type Installation } from "./fleet-apps";

// The frontend receives the current fleet’s app document only.
// No app data is executed on receipt. A checklist entry is a separate
// register so checking off one item cannot overwrite a different item.
export type Entry = { id: string; text: string; done: boolean };
const localKey = "ams.apps.preview.v1";
export class AppLibrary {
  installed = $state.raw<Installation[]>([]);
  lists = $state.raw(new Map<string, Entry[]>());
  ready = $state(false);
  error = $state("");
  private generation = 0;
  private revision = 0;
  private scope = "";
  private local = false;
  private read(records: CanvasRecord[]) {
    const apps: Installation[] = [],
      lists = new Map<string, Entry[]>();
    for (const record of records) {
      if (record.kind !== "preference" || record.deleted) continue;
      const key = record.id;
      try {
        if (!key.includes(":")) {
          const entry = readInstallation(record.value);
          if (entry.app.id === key) apps.push(entry);
        } else {
          const [app, id, ...rest] = key.split(":");
          const value = record.value as Entry;
          if (
            rest.length ||
            !/^[a-f0-9-]{36}$/.test(id) ||
            typeof value?.text !== "string" ||
            value.text.length > 240 ||
            typeof value.done !== "boolean"
          )
            continue;
          const rows = lists.get(app) ?? [];
          rows.push({ id, text: value.text, done: value.done });
          lists.set(app, rows);
        }
      } catch {
        /* Unsupported records do not block unrelated apps. */
      }
    }
    this.installed = apps.sort((a, b) => a.app.name.localeCompare(b.app.name));
    this.lists = lists;
    this.ready = true;
    this.error = "";
  }
  private preview(): CanvasRecord[] {
    return JSON.parse(localStorage.getItem(localKey) ?? "[]");
  }
  connect(scope: string, browser: boolean) {
    this.scope = scope;
    this.local = !isTauri() && !browser;
    this.ready = false;
    this.installed = [];
    this.lists = new Map();
    const epoch = ++this.generation;
    let stop: (() => void) | undefined;
    const refresh = async () => {
      const token = ++this.revision;
      try {
        const records = this.local ? this.preview() : await appRecords(scope);
        if (epoch === this.generation && token === this.revision) this.read(records);
      } catch (err) {
        if (epoch === this.generation && token === this.revision) this.error = String(err);
      }
    };
    void onApps((changed) => {
      if (epoch === this.generation && changed === scope) void refresh();
    })
      .then((remove) => {
        if (epoch !== this.generation) return remove();
        stop = remove;
        void refresh();
      })
      .catch(() => void refresh());
    window.addEventListener("focus", refresh);
    return () => {
      this.generation++;
      this.installed = [];
      this.lists = new Map();
      this.ready = false;
      stop?.();
      window.removeEventListener("focus", refresh);
    };
  }
  private async write(id: string, value: unknown | null) {
    if (!this.ready) throw Error("The app library is still loading.");
    const mutation = { kind: "preference" as const, id, value, deleted: value === null };
    const epoch = this.generation;
    if (this.local) {
      const records = this.preview().filter((r) => r.id !== mutation.id);
      if (value !== null) records.push({ ...mutation, stamp: { actor: "preview", counter: Date.now() } });
      localStorage.setItem(localKey, JSON.stringify(records));
      this.read(records);
    } else {
      const token = ++this.revision;
      const records = await appRecords(this.scope, [mutation]);
      if (epoch === this.generation && token === this.revision) this.read(records);
    }
  }
  install(value: Installation) {
    if (this.installed.some((item) => item.app.id === value.app.id)) throw Error("App already installed.");
    return this.save({ ...value, instance: crypto.randomUUID() });
  }
  save(value: Installation) {
    return this.write(value.app.id, readInstallation(value));
  }
  remove(id: string) {
    return this.write(id, null);
  }
  edit(app: string, id: string, value: { text: string; done: boolean } | null) {
    return this.write(app + ":" + id, value);
  }
}
