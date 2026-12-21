import { allRefs, mayShare, readInstallation, type Installation } from "./fleet-apps";
import { widgetKey } from "./widget-grid";

// A local recovery group is never an app-library record. It has no
// installation instance, remembered access, app data or runnable target.
export type RecoveryGroup = { scope: string; name: string; entries: Installation[] };
export type HomeDevice = { id: string; name: () => string; belongs: (host: string) => boolean };
export class FleetRecovery {
  private key: string;
  private active?: string;
  private groups: RecoveryGroup[] = [];
  private device: HomeDevice;
  private last = "";
  constructor(device: HomeDevice) {
    this.device = device;
    this.key = "ams.home.recovery.v1:" + device.id;
    try {
      const state = JSON.parse(localStorage.getItem(this.key) ?? "null");
      if (typeof state?.active !== "string" || !Array.isArray(state.groups)) return;
      this.active = state.active;
      for (const group of state.groups) {
        if (
          typeof group?.scope !== "string" ||
          !group.scope ||
          typeof group.name !== "string" ||
          !Array.isArray(group.entries)
        )
          continue;
        const entries: Installation[] = [];
        for (const raw of group.entries) {
          try {
            entries.push(readInstallation(raw));
          } catch {
            /* Unsupported old definition. */
          }
        }
        if (entries.length) this.groups.push({ scope: group.scope, name: group.name, entries });
      }
    } catch {
      /* Local storage may be disabled. */
    }
  }
  get resetStandalone() {
    return !!this.active;
  }
  get previous() {
    return this.groups.filter((g) => g.scope !== this.active);
  }
  // Call only after a successful, scope-checked snapshot. Observing a
  // dropped transport or an empty roster during boot isn't a departure.
  observe(scope: string, installed: Installation[]) {
    if (this.active !== undefined && this.active !== scope) {
      try {
        localStorage.removeItem(widgetKey + ":");
        localStorage.removeItem(widgetKey + ":" + this.active);
        localStorage.setItem(widgetKey + ":migrated", "retired");
      } catch {
        /* Storage unavailable. */
      }
    }
    this.active = scope;
    if (scope) {
      const prior = this.groups.find((g) => g.scope === scope);
      const entries: Installation[] = [];
      for (const value of installed) {
        const refs = allRefs(value);
        if (
          !refs.some((ref) => this.device.belongs(ref.host)) &&
          !prior?.entries.some(
            (r) => r.app.id === value.app.id && JSON.stringify(allRefs(r)) === JSON.stringify(refs)
          )
        )
          continue;
        const { instance: _, ...record } = value;
        // A received private app needs a fresh invitation in a new fleet.
        // Keep its name only, without endpoints or program configuration.
        entries.push(
          mayShare(value)
            ? record
            : readInstallation({
                source: "copy",
                mode: "hubs",
                app: {
                  format: "ams.app/v1",
                  id: value.app.id,
                  name: value.app.name,
                  view: "service",
                  visibility: "private",
                },
              })
        );
      }
      this.groups = this.groups.filter((g) => g.scope !== scope);
      if (entries.length)
        this.groups.push({ scope, name: this.device.name() || prior?.name || "Unnamed fleet", entries });
    }
    this.persist();
  }
  forget(scope: string, id: string) {
    this.groups = this.groups
      .map((g) => (g.scope === scope ? { ...g, entries: g.entries.filter((r) => r.app.id !== id) } : g))
      .filter((g) => g.entries.length);
    this.persist();
  }
  private persist() {
    const next = JSON.stringify({ active: this.active, groups: this.groups });
    if (this.last === next) return;
    try {
      localStorage.setItem(this.key, next);
      this.last = next;
    } catch {
      console.warn("Could not save device-only fleet shortcuts.");
    }
  }
}
