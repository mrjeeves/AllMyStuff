type Entry = {
  id: string;
  path: string;
  computerNode?: boolean;
  virtualItem?: boolean;
  logicalPath?: string;
  logicalMaterialized?: boolean;
  binding: { kind: string };
};

// Logical metadata is enough to draw an icon, but not to invoke the OS Shell
// or a preview reader. Opening it first resolves its on-demand content.
export function nativeEntryPath(entry: Entry): string | null {
  return entry.binding.kind === "local" && !entry.computerNode && !entry.virtualItem
    && (!entry.logicalPath || entry.logicalMaterialized === true)
    ? entry.path : null;
}

// The shell adapter operates on one local item. Never hand it a guessed
// Fleetfiles path or let a shortcut silently start a download.
export function nativeAction(entry: Entry & { dir?: boolean }, selectionSize: number) {
  if (selectionSize !== 1 || entry.computerNode || entry.binding.kind !== "local") return null;
  if (nativeEntryPath(entry)) return "direct";
  if (!entry.logicalPath) return null;
  return entry.dir ? "folder" : "download";
}

type RemovalEntry = Entry & {
  binding: { kind: "local" | "remote"; deviceId: string; nativeId: string; routeId?: string };
  namespaceVersion?: number;
  modified?: number | null;
};

// The directory can refresh under an open menu. Pin the identities, paths and
// remote route we showed, and reject the entire request if any have changed.
export function planRemoval(items: RemovalEntry[]) {
  const source = items[0]?.binding;
  if (!source || items.some(item => item.computerNode || item.virtualItem || !item.path ||
    item.binding.kind !== source.kind || item.binding.deviceId !== source.deviceId ||
    item.binding.routeId !== source.routeId)) return null;
  const { kind, deviceId, routeId } = source;
  const targets = items.map(({ id, path, binding, namespaceVersion, modified }) =>
    ({ id, path, nativeId: binding.nativeId, namespaceVersion, modified }));
  return {
    kind, deviceId, routeId, targets,
    isCurrent(visible: RemovalEntry[]) {
      const byId = new Map(visible.map(entry => [entry.id, entry]));
      return targets.every(target => {
        const entry = byId.get(target.id);
        return entry && !entry.virtualItem && !entry.computerNode && entry.path === target.path &&
          entry.binding.kind === kind && entry.binding.deviceId === deviceId && entry.binding.routeId === routeId &&
          entry.binding.nativeId === target.nativeId && entry.namespaceVersion === target.namespaceVersion &&
          entry.modified === target.modified;
      });
    },
  };
}

export async function prepareFleetfile(
  entry: Entry,
  materialize: (path: string) => Promise<{ path: string | null }>,
): Promise<string> {
  if (!entry.logicalPath || entry.binding.kind !== "local" || entry.computerNode) {
    throw new Error("Choose a Fleetfiles item on this device.");
  }
  const local = await materialize(entry.logicalPath);
  if (!local?.path) throw new Error("The requested version isn't available on this device.");
  entry.path = local.path;
  entry.logicalMaterialized = true;
  entry.virtualItem = false;
  return local.path;
}

export function createFileOpener<T extends Entry>(
  busy: (id: string, value: boolean) => void,
  failed: (entry: T, error: unknown) => void,
) {
  const pending = new Map<string, Promise<void>>();
  return (entry: T, action: () => Promise<void>): Promise<void> => {
    const existing = pending.get(entry.id);
    if (existing) return existing;
    busy(entry.id, true);
    const operation = Promise.resolve().then(action)
      .catch((error) => { failed(entry, error); })
      .finally(() => { pending.delete(entry.id); busy(entry.id, false); });
    pending.set(entry.id, operation);
    return operation;
  };
}
