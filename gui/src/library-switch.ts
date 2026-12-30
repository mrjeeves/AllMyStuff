import type { AppLibrary } from "./app-library.svelte";
import type { Installation } from "./fleet-apps";
import type { CanvasRecord } from "./files-canvas";
import type { CanvasMutation } from "./tauri";
import { change, memberKey } from "./app-layout";
import { sourceOf, host, type Release } from "./domain-library";

export type SwitchReview = {
  previous: Installation;
  receipt: string | undefined;
  from: string;
  to: string;
};
export type SwitchData = "keep" | "clear";
export type LibraryInstaller = (entry: Installation, release?: Release, review?: SwitchReview) => void;

export function installedSource(library: AppLibrary, previous: Installation) {
  const prior = sourceOf(library, previous);
  return prior ? host(prior.pin.url) : previous.source === "own" ? "Your original"
    : previous.receivedFrom ? "Received copy" : "Installed copy";
}

export function reviewSwitch(library: AppLibrary, previous: Installation, to: string): SwitchReview {
  return {
    previous, to,
    receipt: JSON.stringify(library.domains.receipts.get(previous.app.id)),
    from: installedSource(library, previous),
  };
}

// Switching is deliberately separate from the monotonic, same-sender update path.
// Only a reviewed independent package can replace an existing installation.
export function checkSwitch(library: AppLibrary, review: SwitchReview, next: Installation, release?: Release) {
  const old = review.previous;
  if (library.installed.find(r => r.app.id === next.app.id) !== old ||
      JSON.stringify(library.domains.receipts.get(next.app.id)) !== review.receipt)
    throw Error("This installation changed. Review the app again.");
  if (next.source !== "copy" || next.binding || next.folder || next.attachments || next.instance ||
      next.customizedFrom || Boolean(next.receivedFrom) === Boolean(release))
    throw Error("Choose an independent copy from a library.");
  if (release ? sourceOf(library, old)?.pin.url === release.pin.url : old.receivedFrom === next.receivedFrom)
    throw Error("Use the normal update from this source.");
}

// A fresh instance isolates old saves, including late sync from offline devices.
// Move only Home placements, never executable choices or connection settings.
export function movePlacements(records: CanvasRecord[], old: Installation, next: Installation) {
  const before = memberKey(old), after = memberKey(next);
  const result: CanvasMutation[] = [];
  if (before === after) return result;
  for (const {id, value, deleted, kind} of records) {
    if (deleted || kind !== "preference" || !value || typeof value !== "object") continue;
    const key = id.replace(/^:layouts\/[a-f0-9-]{36}\//, "");
    if (!key.startsWith(":launcher/")) continue;
    if (key.endsWith("/" + before)) {
      result.push(change(id, null), change(id.slice(0,-before.length) + after, value));
    } else if (key.startsWith(":launcher/dock/") && "key" in value && value.key === before) {
      result.push(change(id, { key: after }));
    } else if (key === ":launcher/quick-launch" && "slots" in value &&
               Array.isArray(value.slots) && value.slots.includes(before)) {
      result.push(change(id, { slots: value.slots.map(k => k === before ? after : k) }));
    }
  }
  return result;
}
