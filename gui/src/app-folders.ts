import { app, canonicalNodeId } from "./store.svelte";
import { hostFolders } from "./app-folder-sources.svelte";
import type { FolderRef } from "./fleet-apps";

export function sharedFolders() {
  const rows = new Map<string, { key: string; ref: FolderRef; label: string }>();
  function add(host: string, id: string, label: string) {
    const ref = { host: canonicalNodeId(host), id };
    const key = ref.host + ":" + id;
    rows.set(key, { key, ref, label });
  }
  for (const { host, id, label } of hostFolders.folders) add(host, id, label);
  for (const { grant } of app.sharedDriveGrants) {
    const [host, type, id, extra] = grant.capability?.split(":") ?? [];
    if (host && type === "folder" && id && !extra && app.isMyDevice(host))
      add(host, id, app.sharedFolderLabel(grant));
  }
  for (const node of app.catalog.nodes) {
    for (const folder of app.sharedFoldersFrom(node)) add(node.id, folder.id, folder.label + " · " + node.label);
  }
  return [...rows.values()];
}
export function folderFor(ref: FolderRef) {
  const node = app.machineByAnyId(ref.host);
  if (!node || canonicalNodeId(node.id) !== ref.host) return;
  const folder = app.sharedFoldersFrom(node).find((f) => f.id === ref.id);
  return folder ? { node, folder } : undefined;
}
