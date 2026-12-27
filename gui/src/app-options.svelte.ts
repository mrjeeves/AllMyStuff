import type { Installation } from "./fleet-apps";
import { legacySubject, programScope } from "./app-setup";
import { readChatColors, type ChatColors } from "./chat-colors";

// Device preferences control launch behavior. They never create a share or
// change the fleet definition. Keys match the existing Recent shortcuts.
export const builtInKey = (id: string) => "feature:" + (id === "remote" ? "remote-control" : id);
type Option = "recent" | "attention" | "inline" | "completed" | "native" | "external" | "map" | "mount" | "launch" | "snapshot" | "webNetwork";
const key = "ams.app-options.v1";
type Preferences = Partial<Record<Option, boolean>> & { chatColors?: ChatColors; previousProgram?: string };
type Choices = Record<string, Preferences>;
function read(): Choices {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}
class Options {
  private values = $state.raw<Choices>(read());
  error = $state("");
  sync = (event: StorageEvent) => {
    if (event.key === key || event.key === null) this.values = read();
  };
  get(id: string, option: Option, fallback = true) {
    const value = this.values[id]?.[option];
    return typeof value === "boolean" ? value : fallback;
  }
  set(id: string, option: Option, value: boolean) {
    this.patch(id, { [option]: value });
  }
  setup(key:string, map:boolean, mount:boolean, launch:boolean) {
    this.patch(key,{map,mount,launch});
    if (this.error) throw Error(this.error);
  }
  programKey(record: Installation, device: string, fleet: string | null) {
    const scope = programScope(record, device, fleet);
    return this.values[scope]?.previousProgram ?? scope;
  }
  // Reuse the old OS-side executable record without moving the file or
  // importing a path from an app. Never enable automation during migration.
  upgradePrograms(records: Installation[], device: string, fleet: string | null) {
    if (!device) return;
    try {
      const old = JSON.parse(localStorage.getItem("ams.user-app-permissions.v1") ?? "null");
      if (!Array.isArray(old?.choices)) return;
      for (const record of records) {
        if (!record.instance || !record.app.client?.program) continue;
        const key = programScope(record, device, fleet);
        if (this.values[key]?.previousProgram) continue;
        const previousProgram = legacySubject(record, device, fleet);
        if (old.choices.some((c: {subject: string; permission:string}) =>
          c?.subject === previousProgram && c.permission === "binary.launch"))
          this.patch(key, {previousProgram});
      }
    } catch { /* A new selection is always possible in device setup. */ }
  }
  get chatColors() {
    return readChatColors(this.values[builtInKey("rooms")]?.chatColors);
  }
  setChatColors(colors: ChatColors) {
    this.patch(builtInKey("rooms"), { chatColors: readChatColors(colors) });
  }
  private patch(id: string, changes: Preferences) {
    const values = read();
    values[id] = { ...values[id], ...changes };
    try {
      localStorage.setItem(key, JSON.stringify(values));
      this.values = values;
      this.error = "";
    } catch {
      this.error = "Could not save this preference on this device.";
    }
  }
}
export const appOptions = new Options();
