import { app, canonicalNodeId } from "./store.svelte";
import { isMobile, isTauri, pickDriveFolder, shareFolderFrom } from "./tauri";
import type { FolderRef } from "./fleet-apps";

// The host's Files registry owns the path. Keep a local index of folders
// this user picked, including ones with no recipients yet. A received app,
// another fleet's library and incoming grants cannot populate this index.
type Picked = FolderRef & { label: string };
function valid(row: Picked) {
  return (
    typeof row?.host === "string" &&
    /^[a-zA-Z0-9_-]{1,256}$/.test(row.host) &&
    typeof row.id === "string" &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(row.id) &&
    typeof row.label === "string" &&
    row.label.trim() &&
    !/[/\\\p{Cc}\p{Cf}]/u.test(row.label)
  );
}
function read(scope: string): Picked[] {
  try {
    const list = JSON.parse(localStorage.getItem(scope) ?? "[]");
    return Array.isArray(list) ? list.filter(valid) : [];
  } catch {
    return [];
  }
}
class HostFolders {
  desktop = isTauri() && !isMobile();
  pick = pickDriveFolder;
  register = shareFolderFrom;
  private get scope() {
    return "ams.app-folders.v1:" + canonicalNodeId(app.localId) + ":" + (app.fleetNetworkId ?? "");
  }
  private revision = $state(0);
  sync = (event: StorageEvent) => {
    if (event.key === this.scope || event.key === null) this.revision++;
  };
  private entries = $derived.by(() => {
    void this.revision;
    return read(this.scope);
  });
  get folders() {
    return this.desktop && !app.browserWorkspace ? this.entries.filter((r) => app.isMyDevice(r.host)) : [];
  }
  get hosts() {
    if (!this.desktop || app.browserWorkspace) return [];
    return app.catalog.nodes
      .filter(
        (n) =>
          app.isMyDevice(n.id) &&
          !app.isKvm(n) &&
          app.shareFlowCapAvailable(n.id, "files") &&
          (app.isMe(n.id) || (n.online && app.canManageFleet && app.filesAllowed(n)))
      )
      .sort((a, b) => Number(app.isMe(b.id)) - Number(app.isMe(a.id)) || a.label.localeCompare(b.label));
  }
  async choose(source: string, current: () => boolean, remotePath?: string) {
    const scope = this.scope,
      local = app.isMe(source);
    const check = () => {
      if (
        !current() ||
        scope !== this.scope ||
        local !== app.isMe(source) ||
        !this.hosts.some((n) => n.id === source)
      )
        throw Error("The host changed. Choose the folder again.");
    };
    check();
    const path = local ? await this.pick("Choose a folder for this app") : remotePath;
    if (!path) return;
    check();
    // An empty label preserves a pre-existing alias. For a new directory
    // the host uses its basename. This step never creates a grant or mount.
    const result = await this.register(source, path, "");
    check();
    if (!result) throw Error("Couldn’t register this folder on the host.");
    const entry = { host: canonicalNodeId(source), id: result.id, label: result.label };
    if (!valid(entry)) throw Error("Choose a folder with a usable name.");
    const others = read(scope).filter((r) => r.host !== entry.host || r.id !== entry.id);
    localStorage.setItem(scope, JSON.stringify([entry, ...others]));
    this.revision++;
    return entry.host + ":" + entry.id;
  }
}
export const hostFolders = new HostFolders();
