export const performanceFeature = {
  id: "performance", title: "Performance", description: "See how AllMyStuff and MyOwnMesh use this device.", icon: "▥",
} as const;

// The main app grid and its navigation share this order and these previews.
export const workspaceFeatures = [
  { id: "remote-control", title: "Remote control", description: "Control desktops, pop out monitors, and manage hardware KVMs.", icon: "🖥" },
  { id: "private-networking", title: "Private networking", description: "Claim devices and manage your fleet, meshes, and venues.", icon: "⌘" },
  { id: "always-on", title: "Always On", description: "Keep this device reachable in the background.", icon: "∞" },
  { id: "support", title: "Support", description: "Give or receive remote help with a support number.", icon: "🛟" },
  { id: "sites", title: "Sites", description: "Reach services, even with mapped storage.", icon: "🌐" },
  { id: "mapped-drives", title: "Mapped drives", description: "Mount shared folders as native drives.", icon: "💾" },
  { id: "files", title: "Files", description: "Browse files and restore earlier versions.", icon: "📁" },
  { id: "terminal", title: "Terminal", description: "Run commands or join a shared shell.", icon: "⌨" },
  { id: "sharing", title: "Sharing", description: "Grant access to specific resources.", icon: "⇄" },
  { id: "rooms", title: "Rooms", description: "Share screens, cameras, sound, or files.", icon: "◉" },
  { id: "agents", title: "Agents", description: "Set up the AllMyStuff skill for your agents.", icon: "✦" },
  performanceFeature,
] as const;

export type WorkspaceFeature = typeof workspaceFeatures[number];
export type WorkspaceFeatureId = WorkspaceFeature["id"];

export function featurePreview(id: WorkspaceFeatureId): string {
  return `${import.meta.env.BASE_URL}feature-previews/${id}.webp`;
}

export function isFeaturePreviewCloseup(id: WorkspaceFeatureId): boolean {
  return id === "sites" || id === "mapped-drives" || id === "support";
}
