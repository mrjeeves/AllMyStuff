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

export const actionLabels = {
  remote: "Remote control", media: "Insert media via KVM", power: "Power", wifi: "Wi-Fi",
  sites: "Sites", link: "Attach", drives: "Drives", support: "Support", terminal: "Terminal",
  files: "Files", refresh: "Refresh details", restartApp: "Restart app",
  restartDevice: "Restart device", forget: "Forget this node",
};
export type DeviceAction = keyof typeof actionLabels;

// Keep the gear reachable even before the first ResizeObserver delivery.
// Dimensions are unzoomed CSS pixels, as are the card measurements.
export function actionBar(available: Record<DeviceAction, boolean>, width: number, touch: boolean) {
  const actions = (Object.keys(actionLabels) as DeviceAction[]).filter(k => available[k]);
  const gear = touch ? 32 : 22;
  const cell = touch ? 36 : 24; // Includes the gap preceding the next button.
  const count = Math.max(0, Math.floor((width - gear) / cell));
  return { visible: actions.slice(0, count), overflow: actions.slice(count), gear };
}
