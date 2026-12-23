import type { Installation } from "./fleet-apps";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

// Presentation changes must never invalidate the user's executable selection.
// The OS still verifies the fingerprint at every launch. A different program,
// publisher, installation, or sender always needs its own local selection.
export function programScope(r: Installation, device: string, fleet: string | null) {
  return JSON.stringify(["program/v2", device, fleet, r.instance, r.source, r.receivedFrom,
    r.app.id, r.app.publisher, r.app.view, r.app.client?.kind, r.app.client?.program]);
}

// Automation also involves the exact resources supplied to the program.
// A new endpoint, local action, or route requires deliberate setup again.
export function setupScope(r: Installation, device: string, fleet: string | null) {
  const { client, setup } = r.app;
  return JSON.stringify(["setup/v2", programScope(r,device,fleet), client?.server, client?.routes,
    client?.alternative, client?.url, setup?.launch, setup?.link, setup?.services, setup?.drives,
    r.binding, r.folder, r.attachments]);
}

// Only for identifying a program selected before the introduction of device setup.
export function legacySubject(record: Installation, device: string, fleet: string | null) {
  return JSON.stringify([
    device,
    fleet,
    record.instance,
    record.source,
    record.binding,
    record.app,
    ...(record.folder ? [record.folder] : []),
    ...(record.attachments ? [record.attachments] : []),
  ], (key, value) => typeof value === "string" && (key === "html" || (key === "icon" && value.startsWith("data:image/png;base64,")))
    ? "sha256:" + bytesToHex(sha256(new TextEncoder().encode(value))) : value);
}

// A native round trip may reorder the keys of the optional requests.
// Preserve the stored subject format while checking the reviewed content.
export function matchesReview(reviewed: Installation, installed: Installation, instance: string) {
  const comparable = (r: Installation) => {
    const { requests, ...rest } = r.app;
    return JSON.stringify([
      r.source,
      r.receivedFrom,
      r.customizedFrom,
      r.binding,
      r.folder,
      r.attachments,
      r.mode,
      rest,
      requests["fleet.name"],
      requests["device.name"],
    ]);
  };
  return installed.instance === instance && comparable(reviewed) === comparable(installed);
}
