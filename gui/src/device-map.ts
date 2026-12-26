export const iconGroups = {
  PCs: { desktop: "Desktop", wide: "Ultrawide", dual: "Dual displays", tower: "PC tower", imac: "All-in-one" },
  Laptops: { laptop: "Laptop", pro: "Notebook Pro", gaming: "Gaming laptop", tent: "Convertible", book: "Netbook" },
  Servers: { server: "Server", rack: "Rack mount", nas: "Storage array", cluster: "Cluster", cloud: "Cloud server" },
  Phones: { phone: "Phone", android: "Android", fold: "Foldable", tablet: "Tablet", flip: "Flip phone" },
  KVMs: { kvm: "KVM", go: "KVM Go", cube: "KVM Cube", kvmlcd: "KVM Pro", switcher: "KVM switch" },
  Other: { pi: "Pi", browser: "Browser", camera: "Camera", router: "Router", tv: "TV" },
};
export const palette = ["#26bde5", "#9b75ef", "#ed569e", "#fe9271", "#ebbd4d", "#5ed18f", "#30cebb", "#7998ff", "#9ba7c2", "#484962"];
export type Appearance = { icon: string; color?: string; trim?: string };

export type DeviceStyles = { scope: string; items: Record<string, Appearance | null> };
export type StyleEdit = { scope: string; device: string; art: Appearance | null; import?: boolean };

export function readAppearance(raw: string | null): Appearance | undefined {
  try { return normalizeAppearance(JSON.parse(raw ?? "null")); }
  catch { return; }
}

export function normalizeAppearance(value: unknown): Appearance | undefined {
  const item = value as Partial<Appearance> | undefined;
  const icon = item?.icon;
  if (typeof icon !== "string" || !Object.values(iconGroups).some(group => Object.hasOwn(group, icon))) return;
  const color = (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined;
  const main = color(item?.color);
  return { icon, color: main, trim: main && color(item?.trim) };
}

// Advertise only the form factor, never the browser user agent or model.
export function browserProduct(client = globalThis.navigator) {
  if (!client) return "Browser";
  const ua = client.userAgent;
  if (/iPad|Tablet/i.test(ua) || (client.platform === "MacIntel" && client.maxTouchPoints > 1) ||
      (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "Tablet";
  return /iPhone|iPod|Mobile/i.test(ua) ? "Phone" : "Browser";
}

export function deviceCategory(os = "", product = "", label = "") {
  const browser = /^browser\b/i.test(os);
  if (/\b(iOS|iPadOS|Android|iPhone|iPad|phone|tablet)\b/i.test(os + " " + product)
    || (browser && !product && /phone|ipad|tablet/i.test(label))) return "Phones";
  return browser ? "Browsers" : "Computers";
}

export function consoleChannels(access: { control:boolean; audio:boolean; clipboard:boolean }) {
  return [access.control && "Mouse & keyboard", access.audio && "Audio", access.clipboard && "Clipboard"].filter(Boolean).join(" · ");
}

export function systemLabel(os = "") {
  return os.replace(/^windows\b/i, "Windows");
}

export function defaultArt(description: string, kvm: boolean): Appearance {
  if (kvm) return { icon: /\bgo\b/i.test(description) ? "go" : /pro/i.test(description) ? "kvmlcd" : "kvm" };
  for (const [match, icon] of [
    [/raspberry|\bpi\b/i, "pi"], [/android/i, "android"], [/ipad|tablet/i, "tablet"],
    [/iphone|ios\b|phone/i, "phone"], [/browser|web app/i, "browser"], [/camera|webcam/i, "camera"],
    [/laptop|notebook|macbook|thinkpad/i, "laptop"], [/\bnas\b/i, "nas"], [/server|rack/i, "server"],
    [/router/i, "router"], [/\btv\b/i, "tv"],
  ] as const) if (match.test(description)) return { icon };
  return { icon: "desktop" };
}

// One ordered definition for the card and the beginning of its gear menu.
const actions = [
  ["palette", "Icon and colors"], ["chat", "Fleet Chat"], ["share", "Manage Sharing"],
  ["remote", "Remote control"], ["power", "Power"], ["wifi", "Wi-Fi"], ["sites", "Sites"],
  ["link", "Attach"], ["terminal", "Terminal"], ["support", "Support"], ["drives", "Drives"],
  ["media", "Insert Media via KVM"], ["files", "Files"], ["meshes", "Meshes"], ["update", "Update"],
  ["refresh", "Refresh details"], ["restartApp", "Restart app"],
  ["restartDevice", "Restart device"], ["forget", "Forget this node"],
] as const;
export type DeviceAction = typeof actions[number][0];
export const actionLabels = Object.fromEntries(actions) as Record<DeviceAction, string>;
const actionOrder = actions.map(([key]) => key);

// Media and power go to the appliance even on the attached computer's
// card. The PC's Drives, Files and other actions always stay on the PC.
export function cardTargets(id: string, appliance: string | null, pc: {
  palette: boolean; chat: boolean; share: boolean;
  remote: boolean; terminal: boolean; files: boolean; sites: boolean;
  drives: boolean; support: boolean; restartApp: boolean; restartDevice: boolean;
  forget: boolean; wifi: boolean; link: boolean; meshes?: boolean; update?: boolean;
}, fallbackScreen: boolean) {
  const targets: Partial<Record<DeviceAction, string>> = { refresh: id };
  for (const [key, enabled] of Object.entries(pc)) {
    if (enabled) targets[key as DeviceAction] = id;
  }
  if (appliance) {
    targets.media = targets.power = appliance;
    if (fallbackScreen) targets.remote = appliance;
  }
  return targets;
}

// Keep the gear reachable even before the first ResizeObserver delivery.
// Dimensions are unzoomed CSS pixels, as are the card measurements.
export function actionBar(available: Partial<Record<DeviceAction, string | boolean>>, width: number, touch: boolean, expanded = false) {
  const actions = actionOrder.filter(k => available[k]);
  if (expanded) {
    const settings = (key: DeviceAction) => key === "refresh" || key === "forget";
    return { visible: actions.filter(k => !settings(k)), overflow: actions.filter(settings) };
  }
  // The gear lives in the identity row. The strip has its full width,
  // with a 2px gap between adjacent 22px buttons and no trailing gap.
  const count = touch ? 0 : Math.max(0, Math.floor((width + 2) / 24));
  return { visible: actions.slice(0, count), overflow: actions.slice(count) };
}
