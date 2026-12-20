import { sha256 } from "@noble/hashes/sha2.js";
import { canonicalNodeId, CONNECTED_STATUSES } from "./device-presence";
import type { PeerInfo } from "./types";
import type { Link } from "./claim-destinations";
import type { ManagedPage } from "./managed-controls.svelte";
import { isOlderVersion } from "./types";

export const MOVE_VERSION = "0.5.9";

export interface BridgeHost {
  id: string;
  label: string;
  online: boolean;
  role?: string | null;
  version?: string;
}

export function bridgeVersion(raw: unknown) {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().replace(/^v/i, "");
  return v && /^\d+\.\d+\.\d+(?:[-+][0-9a-z.+-]+)?$/i.test(v) ? v : undefined;
}

// Only a verified, one-hop roster can identify the other end of a link.
// 0.5.8 omitted access flags in roster replies, but enforced the saved
// device grant when opening a session. Never infer access from a name.
export function bridgeSigner(link: Link, page: ManagedPage) {
  const signer = page.devices.find(d => d.signer && d.id === link.contact.peer);
  if (!signer || page.home.peer !== link.contact.peer || page.home.fleet !== link.contact.fleet)
    throw new Error("Bridge host changed. Refresh Fleet settings.");
  return {
    label: signer.label,
    version: bridgeVersion(page.host_version),
    // The first move-capable release also started reporting per-device
    // access. This distinguishes a bridge-only 0.5.8 signer from a
    // missing/offline profile without guessing an exact version.
    legacy: signer.device_access == null,
    canConnect: link.device_access === true && page.device_access !== false &&
      signer.device_access !== false && !signer.fixed && signer.role !== "available",
  };
}

export function bridgeStatus(host: BridgeHost, legacy = false) {
  if (!host.online) return "offline";
  const v = bridgeVersion(host.version);
  if (v) return isOlderVersion(v, MOVE_VERSION) ? "update" : "ready";
  return legacy ? "update" : "unknown";
}

export function canConfirmMove(current: BridgeHost, other: BridgeHost, target: BridgeHost | undefined,
  legacySource: boolean, legacySigner: boolean) {
  // A private bridge can work without a presence advert. Leave unknown
  // versions to the existing non-committing handoff check on the service.
  const allowed = (host: BridgeHost, legacy = false) => {
    const state = bridgeStatus(host, legacy);
    return state === "ready" || state === "unknown";
  };
  return !!target && target.id !== current.id && allowed(current, legacySource) &&
    allowed(other, legacySigner) && allowed(target);
}

// Mirror Link::network in mesh/management/bridge.rs. A move rotates the
// private mesh without changing the grant ID. Roster and shared routes
// to the same computer say nothing about this bridge's connectivity.
export function bridgeNetwork(link: Link): string | undefined {
  if (link.moving || (link.bridge ?? "on") !== "on") return;
  const key = "ams-mgr-" + (link.pin?.epoch ?? link.id);
  const bytes = sha256(new TextEncoder().encode(key)).subarray(0, 24);
  return "ams-mgr-" + btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_");
}

export function connectedBridgePeer(link: Link, peers: PeerInfo[]) {
  return peers.some(p => canonicalNodeId(p.device_id) === link.contact.peer && CONNECTED_STATUSES.has(p.status));
}
