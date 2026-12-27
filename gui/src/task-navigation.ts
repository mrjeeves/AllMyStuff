const windowApps = {
  rooms: "Chat", files: "Files & drives", sites: "Services", browser: "Browser", support: "Support",
  terminal: "Terminal", performance: "Performance", remote: "Remote control", devices: "Devices",
};
const builtIns = { ...windowApps, agents: "Agents", security: "Security", sharing: "Sharing", settings: "Settings", library: "App Library" };
export type BuiltIn = keyof typeof builtIns;
export const appIds = Object.keys(builtIns) as BuiltIn[];
export function isBuiltIn(page: string): page is BuiltIn { return Object.hasOwn(builtIns, page); }
export function windowApp(page: Page) { return Object.hasOwn(windowApps, page) || page === "userApp"; }
export function isHome(page: Page) { return page === "home" || page === "apps"; }

// Older workspaces and Chat links still use the Apps destination.
export const pages = { home: "Home", apps: "Apps", ...builtIns, userApp: "User app", device: "This Device", networking: "Networking" };
export type Page = keyof typeof pages;
export type TaskDestination = Page | "drives";
export type UiMode = "tasks" | "devices";
export type TaskLocation = { page: Page; filter?: string; selected?: string };

// An AMS shortcut is only a local navigation target. Labels and icons come
// from this client. Never interpret a sender's arguments as a device, command,
// service, executable, permission, or external URL.
export const shortcutPanels = {
  device: "This Device", fleet: "Fleet", networking: "Networking", apps: "Apps", devices: "Devices", files: "Files",
  notifications: "Notifications", font_size: "Font Size", updates: "Updates", always_on: "Always On"
} as const;
export type ShortcutPanel = keyof typeof shortcutPanels;
export type AppShortcut = { page: BuiltIn | "home" | "networking"; panel?: ShortcutPanel; settingsFor?: BuiltIn };
export function shortcutTitle({page,panel,settingsFor}: AppShortcut) {
  return [pages[page], panel && shortcutPanels[panel], settingsFor && pages[settingsFor]].filter(Boolean).join(" › ");
}
export function chatShortcut(target: AppShortcut) {
  const path = [target.page,target.panel,target.settingsFor].filter(Boolean).join("/");
  return "AMS shortcut · " + shortcutTitle(target) + "\nams://open/" + path;
}
export function readShortcut(text: string): AppShortcut | undefined {
  if (!text.startsWith("AMS shortcut · ") && !text.startsWith("ams://open/")) return;
  if (text.length > 240) return;
  const url = text.split("\n").at(-1)!;
  if (!url.startsWith("ams://open/")) return;
  const [page, panel, settingsFor] = url.slice("ams://open/".length).split("/");
  if (!isBuiltIn(page) && page !== "home" && page !== "networking") return;
  if (panel && (page !== "settings" || !Object.hasOwn(shortcutPanels, panel))) return;
  if (settingsFor && (panel !== "apps" || !isBuiltIn(settingsFor))) return;
  const target: AppShortcut = {page, panel: panel as ShortcutPanel|undefined, settingsFor:settingsFor as BuiltIn|undefined};
  const canonical = chatShortcut(target);
  return text === canonical || text === canonical.split("\n")[1] ? target : undefined;
}

export function shortcutPreview(text: string) {
  if (text.startsWith("AMS mesh · ")) return text.split("\n",1)[0].slice(0,80);
  const shortcut = readShortcut(text);
  return shortcut && shortcutTitle(shortcut);
}

// The picker, Recent and search share the same persisted shortcut IDs.
export const shortcuts = [
  { id: "apps", title: pages.home, detail: "Launch and manage fleet apps", task: "home" },
  { id: "library", title: pages.library, detail: "Find, edit and manage installed apps", task: "library" },
  { id: "devices", title: pages.devices, detail: "View your fleet", task: "devices" },
  { id: "settings", title: pages.settings, detail: "Manage AllMyStuff", task: "settings" },
  { id: "remote-control", title: pages.remote, detail: "Connect to a computer or KVM", task: "remote" },
  { id: "always-on", title: "Always On", detail: "Service and app startup", settings: "always_on" },
  { id: "support", title: pages.support, detail: "Get help or help someone", task: "support" },
  { id: "sites", title: pages.sites, detail: "Host or use a service", task: "sites" },
  { id: "browser", title: pages.browser, detail: "Browse the web and continue on another device", task: "browser" },
  { id: "mapped-drives", title: "Mapped drives", detail: "Manage drive mappings", task: "drives" },
  { id: "files", title: pages.files, detail: "Browse folders and drives", task: "files" },
  { id: "terminal", title: pages.terminal, detail: "Open or join a shell", task: "terminal" },
  { id: "sharing", title: pages.sharing, detail: "Review access and grants", task: "sharing" },
  { id: "rooms", title: pages.rooms, detail: "Message fleets and groups, or start a call", task: "rooms" },
  { id: "performance", title: pages.performance, detail: "Inspect resource usage", task: "performance" },
  { id: "security", title: pages.security, detail: "Fleet PIN and unlock activity", task: "security" },
  { id: "agents", title: pages.agents, detail: "Set up the AllMyStuff skill", task: "agents" },
  { id: "this-device", title: pages.device, detail: "Device name, hardware and connections", task: "device" },
  { id: "private-networking", title: pages.networking, detail: "Manage venues and meshes", task: "networking" },
] as const;
export type ShortcutTarget = typeof shortcuts[number];
export type Workspace = { mode: UiMode; task: TaskDestination; filter?: string };

export const browserTaskFilters: Partial<Record<Page, string[]>> = {
  remote: ["Computers", "Phones", "Browsers", "KVMs"], sites: ["Available", "Fleet devices"], sharing: ["With you"],
};

function validFilter(task: TaskDestination, filter?: string | null) {
  if (!filter || task === "drives") return undefined;
  if (task === "files") return filter === "Fleetfiles" ? filter : undefined;
  return browserTaskFilters[task]?.includes(filter) ? filter : undefined;
}

// 0.4.2 starts every existing profile on Home once. Only a mode saved
// after this reset can restore a task, even if a previous task is still stored.
const modeKey = "allmystuff.uiMode.v2";
const taskKey = "allmystuff.task.v1";
const filterKey = "allmystuff.taskFilter.v1";
const oldFeatureKey = "allmystuff.workspaceFeature.v1";
type Preferences = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function saveWorkspace(storage: Preferences, mode: UiMode, task: TaskDestination, filter?: string) {
  const tab = validFilter(task, filter);
  if (tab) storage.setItem(filterKey, tab);
  else storage.removeItem(filterKey);
  storage.setItem(taskKey, task);
  storage.setItem(modeKey, mode);
  storage.removeItem("allmystuff.uiMode.v1");
  storage.removeItem(oldFeatureKey);
}

export function readWorkspace(storage: Preferences): Workspace {
  const mode = storage.getItem(modeKey);
  if (mode !== "tasks" && mode !== "devices") return { mode: "tasks", task: "home" };
  const saved = storage.getItem(taskKey);
  const task = saved && (saved === "drives" || Object.hasOwn(pages, saved)) ? saved as TaskDestination : "home";
  const filter = validFilter(task, storage.getItem(filterKey));
  return filter ? { mode, task, filter } : { mode, task };
}

export function taskLocation(task: TaskDestination, filter?: string, selected?: string): TaskLocation {
  return task === "drives" ? { page: "files", filter: "Drives", selected } : { page: task === "apps" ? "home" : task, filter, selected };
}
