// Match the order, labels, and preview images on the allmystuff.works feature grid.
export const workspaceFeatures = [
  { id: "remote-control", title: "Remote control", description: "Control a desktop and pop out its monitors.", icon: "🖥" },
  { id: "device-setup", title: "Device setup", description: "Connect and manage your computers.", icon: "＋" },
  { id: "always-on", title: "Always On", description: "Keep devices reachable after a reboot.", icon: "∞" },
  { id: "support", title: "Support", description: "Give or receive remote help with a support number.", icon: "🛟" },
  { id: "sites", title: "Sites", description: "Reach services, even with mapped storage.", icon: "🌐" },
  { id: "mapped-drives", title: "Mapped drives", description: "Mount shared folders as native drives.", icon: "💾" },
  { id: "files", title: "Files", description: "Browse files and restore earlier versions.", icon: "📁" },
  { id: "terminal", title: "Terminal", description: "Run commands or join a shared shell.", icon: "⌨" },
  { id: "sharing", title: "Sharing", description: "Grant access to specific resources.", icon: "⇄" },
  { id: "rooms", title: "Rooms", description: "Share screens, cameras, sound, or files.", icon: "◉" },
  { id: "private-networking", title: "Private networking", description: "Connect devices over encrypted meshes.", icon: "⌘" },
  { id: "hardware-kvm", title: "Hardware KVM", description: "Control power and BIOS. Boot from remote media.", icon: "▣" },
] as const;

export type WorkspaceFeature = typeof workspaceFeatures[number];
export type WorkspaceFeatureId = WorkspaceFeature["id"];

export function featurePreview(id: WorkspaceFeatureId): string {
  return `${import.meta.env.BASE_URL}feature-previews/${id === "hardware-kvm" ? "kvm-angled.png" : id + ".webp"}`;
}

export function isFeaturePreviewCloseup(id: WorkspaceFeatureId): boolean {
  return id === "sites" || id === "mapped-drives" || id === "support";
}
