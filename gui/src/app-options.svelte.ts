// Presentation preferences are local. They cannot grant permissions or
// change the fleet definition. Keys match the existing Recent shortcuts.
export const builtInKey = (id: string) => "feature:" + (id === "remote" ? "remote-control" : id);
type Option = "recent" | "attention" | "inline" | "completed" | "native" | "external" | "map" | "mount";
const key = "ams.app-options.v1";
type Choices = Record<string, Partial<Record<Option, boolean>>>;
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
    const values = read();
    values[id] = { ...values[id], [option]: value };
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
