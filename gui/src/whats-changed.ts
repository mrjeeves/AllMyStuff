import { version } from "../package.json";
import release from "../changes/current.json";

export const releaseVersion = version;
export const releaseKey = "allmystuff.whatsChanged." + version;

// The archive also contains summaries from before PRs contributed icons.
export type TimelineRelease = {
  version: string;
  date: string;
  milestone?: boolean;
  items: { title: string; detail: string; platform?: string }[];
};
export const currentRelease: TimelineRelease = release;
export const releasesUrl = "https://github.com/mrjeeves/AllMyStuff/releases";

type Note = { icon: string; title: string; detail: string; platform?: string };

export function releaseItems(platform: "desktop" | "mobile" | "web"): Note[] {
  if (release.version !== version) return [];
  return (release.items as Note[]).filter(item =>
    !item.platform || item.platform === "all" || item.platform === platform);
}

// Keep a local receipt per release. Reloading a web build, switching fleets
// or opening an older version must not bring a dismissed popup back.
export function shouldShowChanges(inSetup: boolean): boolean {
  try {
    if (localStorage.getItem(releaseKey)) return false;
    if (inSetup) localStorage.setItem(releaseKey, "setup");
    return !inSetup;
  } catch {
    // Storage is unavailable. Leave the manual entry in Settings usable
    // rather than opening a dialog the user cannot permanently dismiss.
    return false;
  }
}
