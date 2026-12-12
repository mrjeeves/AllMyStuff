export const pages = {
  home: "Overview", remote: "Remote control", files: "Files & drives",
  sites: "Services", sharing: "Sharing", rooms: "Rooms", support: "Support",
  terminal: "Terminal", performance: "Performance",
};
export type Page = keyof typeof pages;
export type TaskDestination = Page | "drives";
export type UiMode = "tasks" | "devices";
export type TaskLocation = { page: Page; filter?: string; selected?: string };

// Keep the persisted shortcut IDs. The picker, Recent, search and pre-Tasks
// workspace restoration must all agree on where a saved entry leads.
export const shortcuts = [
  { id: "remote-control", title: pages.remote, detail: "Connect to a computer or KVM", task: "remote" },
  { id: "always-on", title: "Always On", detail: "Manage the background service", settings: "always_on" },
  { id: "support", title: pages.support, detail: "Get help or help someone", task: "support" },
  { id: "sites", title: pages.sites, detail: "Host or use a service", task: "sites" },
  { id: "mapped-drives", title: "Mapped drives", detail: "Manage drive mappings", task: "drives" },
  { id: "files", title: pages.files, detail: "Browse folders and drives", task: "files" },
  { id: "terminal", title: pages.terminal, detail: "Open or join a shell", task: "terminal" },
  { id: "sharing", title: pages.sharing, detail: "Review access and grants", task: "sharing" },
  { id: "rooms", title: pages.rooms, detail: "Join or create a room", task: "rooms" },
  { id: "performance", title: pages.performance, detail: "Inspect resource usage", task: "performance" },
  { id: "agents", title: "Agents", detail: "Set up the AllMyStuff skill", settings: "agents" },
  { id: "private-networking", title: "Networking", detail: "Manage venues and meshes", settings: "networks" },
] as const;
export type ShortcutTarget = typeof shortcuts[number];
type SettingsTarget = Extract<ShortcutTarget, { settings: string }>["settings"];
export type Workspace = { mode: UiMode; task: TaskDestination; settings?: SettingsTarget };

const modeKey = "allmystuff.uiMode.v1";
const taskKey = "allmystuff.task.v1";
const oldFeatureKey = "allmystuff.workspaceFeature.v1";
type Preferences = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function saveWorkspace(storage: Preferences, mode: UiMode, task: TaskDestination) {
  storage.setItem(taskKey, task);
  storage.setItem(modeKey, mode);
  storage.removeItem(oldFeatureKey);
}

export function readWorkspace(storage: Preferences): Workspace {
  const mode = storage.getItem(modeKey);
  const previous = storage.getItem(oldFeatureKey);
  const saved = storage.getItem(taskKey);
  const task = saved && (saved === "drives" || Object.hasOwn(pages, saved)) ? saved as TaskDestination : "home";
  // Files used to overlay the graph, even with Devices saved as the mode.
  if (previous === "files") return { mode: "tasks", task: "files" };
  if (mode === "features") {
    const target = shortcuts.find(link => link.id === previous);
    if (target && "settings" in target) return { mode: "tasks", task: "home", settings: target.settings };
    return { mode: "tasks", task: target?.task ?? "home" };
  }
  return { mode: mode === "advanced" || mode === "devices" ? "devices" : "tasks", task };
}

export function taskLocation(task: TaskDestination, filter?: string, selected?: string): TaskLocation {
  return task === "drives" ? { page: "files", filter: "Drives", selected } : { page: task, filter, selected };
}
