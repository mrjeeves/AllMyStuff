import { isTauri } from "./tauri";

export type PreviewLimits = { count: number; mib: number; days: number };
export type PreviewUsage = { limits: PreviewLimits; count: number; bytes: number };

const folderKey = "ams.chat.downloadFolder";
const askKey = "ams.chat.askDownloadFolder";
export const downloadFolder = () => localStorage.getItem(folderKey) || "";
export const askForFolder = () => localStorage.getItem(askKey) === "1";
export function setFolder(path: string) {
  if (path) localStorage.setItem(folderKey, path);
  else localStorage.removeItem(folderKey);
}
export function setAsk(enabled: boolean) {
  localStorage.setItem(askKey, enabled ? "1" : "0");
}

export async function chooseChatFolder(title: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const result = await open({ directory:true, multiple:false, title, defaultPath:downloadFolder() || undefined });
  return typeof result === "string" ? result : null;
}

// null means the user canceled. An undefined path uses the OS default.
export async function chatDestination(): Promise<string | null | undefined> {
  return askForFolder() ? chooseChatFolder("Save attachment in…") : downloadFolder() || undefined;
}

export async function previewSettings(limits?: PreviewLimits, clear = false): Promise<PreviewUsage> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("chat_action", {payload:{action:"preview_settings", limits, clear}});
  }
  const { browserPreviewSettings } = await import("./browser/preview-cache");
  return browserPreviewSettings(limits, clear);
}
