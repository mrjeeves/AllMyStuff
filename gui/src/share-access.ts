import type { Grant } from "./types";

export type EditorChoice = {
  key: string;
  label: string;
  detail?: string;
  selected: boolean;
  available?: boolean;
};

type Permission = Pick<Grant, "media" | "role" | "capability">;
export type AccessChange = { device: string; access: string[] };

export function accessDetail(key: string) {
  return key === "terminal"
    ? "Run commands that can read, change or delete files without a visible session."
    : "See all screens, hear audio, control the keyboard and mouse, and use the clipboard.";
}

export function sensitiveAccess(grant: Permission) {
  const cap = grant.capability ?? "";
  const scope = cap.slice(cap.indexOf(":") + 1);
  if (scope === "terminal") return "Terminal";
  if (grant.media === "display") return "Screens";
  if (grant.media === "input") return "Keyboard and mouse";
  if (grant.media === "clipboard") return "Clipboard";
  if (grant.media === "audio" && scope === "system-audio") return "System audio";
  return null;
}

// Compare actual permissions, including legacy partial consoles. Reissuing
// a display label or removing access must never prompt for an unrelated grant.
export function addedAccess(device: string, before: Permission[], next: Permission[]): AccessChange[] {
  const added = new Set<string>();
  for (const grant of next) {
    const kind = sensitiveAccess(grant);
    if (kind && !before.some(g => g.media === grant.media && g.role === grant.role && g.capability === grant.capability)) {
      added.add(kind);
    }
  }
  if (!added.size) return [];
  return [{ device, access: [...added] }];
}
