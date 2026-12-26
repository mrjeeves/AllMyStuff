import type { MeshNode } from "./types";
import type { DirectConnection } from "./tauri";

/** Daemon peer statuses that mean "reachable right now". `active` is the
 *  obvious one; `shelved` is the topology selector parking a healthy link
 *  to bound connection count — its data channel stays open (heartbeats,
 *  routes and consoles all still ride it), so painting the machine
 *  offline would be wrong. Everything else is either transient
 *  (`sighted` / `handshaking` / `reconnecting`) or terminal
 *  (`offline` / `error`). */
export const CONNECTED_STATUSES = new Set(["active", "shelved"]);

/** The stable machine identity inside a mesh device id: the bare pubkey,
 *  with MyOwnMesh's 5-char display suffix (`-AB12C`) stripped. The daemon's
 *  roster/peer list reports a device by its bare pubkey, while AllMyStuff
 *  presence and `IdentityShow` report the *display id* (`pubkey-SUFFIX`).
 *  Keying graph nodes by this canonical form collapses both views of one
 *  machine into a single node. Mirrors `myownmesh-core`'s
 *  `signing::pubkey_part` (suffix = 5 alphanumeric chars after the last `-`). */
export function canonicalNodeId(id: string): string {
  const dash = id.lastIndexOf("-");
  if (dash > 0) {
    const suffix = id.slice(dash + 1);
    if (suffix.length === 5 && /^[0-9a-zA-Z]+$/.test(suffix)) return id.slice(0, dash);
  }
  return id;
}

/** Older Always On builds still send an entire remote fleet. They have no
 * evidence of individual contact beyond the original approving device. */
export function directEndpoints(link: DirectConnection): DirectConnection {
  if (link.privateContact !== undefined || link.remote.devices.length <= 1) return link;
  const remote = link.remote;
  return { ...link, remote: { ...remote, devices: remote.devices.filter(d => d.key === remote.anchor) } };
}

/** Keep the introduced devices visible between live sessions. A saved link
 * supplies a name and a route, never online status or resource grants. */
export function appendDirectDevices(nodes: MeshNode[], links: readonly DirectConnection[], localId: string) {
  if (!links.length) return;
  const known = new Set(nodes.map(node => canonicalNodeId(node.id)));
  known.add(canonicalNodeId(localId));
  for (const link of links) {
    for (const device of link.remote.devices) {
      const id = canonicalNodeId(device.key);
      if (!id || known.has(id)) continue;
      known.add(id);
      nodes.push({ id: device.key, label: device.label || shortId(device.key),
        app: true, kind: "machine", online: false, networks: ["Direct connection"],
        relationship: { kind: "unclaimed" } });
    }
  }
}

/** Project Local onto Devices only. An announcement can add a membership
 * badge, never a route, capability, claim offer or persistent catalog entry. */
export function localGraphNodes(
  nodes: MeshNode[],
  local: { key: string; label: string; on: boolean } | undefined,
  hints: readonly { id: string; number: string; label: string }[],
  exclude: (id: string) => boolean,
): MeshNode[] {
  if (!local?.on) return nodes;
  const pending = new Map(hints.map(h => [canonicalNodeId(h.id), h]));
  const numbers = new Map<string, number>();
  for (const { number } of pending.values()) numbers.set(number, (numbers.get(number) ?? 0) + 1);
  const projected = nodes.map(node => {
    const nearby = pending.delete(canonicalNodeId(node.id));
    if (node.kind !== "this" && !nearby) return node;
    if (node.networkIds?.includes(local.key)) return node;
    return { ...node, networkIds: [...(node.networkIds ?? []), local.key],
      networks: [...new Set([...(node.networks ?? []), local.label])] };
  });
  for (const [id, hint] of pending) {
    if (exclude(id) || numbers.get(hint.number) !== 1) continue;
    projected.push({
      id, kind: "machine", label: hint.label, localNumber: hint.number,
      online: true, relationship: { kind: "unclaimed" },
      networks: [local.label], networkIds: [local.key],
    });
  }
  return projected;
}

/** Keep the display or camera suffix stable across mesh display id changes. */
export function consoleVideoLayoutKey(id: string): string {
  const colon = id.indexOf(":");
  return colon < 0 ? id : canonicalNodeId(id.slice(0, colon)) + id.slice(colon);
}

// Keep names and graph visibility independent of short-lived transport state.
export const PRESENCE_GRACE_MS = 45_000;

export function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 10)}…` : id;
}

export function friendlyDeviceLabel(id: string, ...labels: (string | undefined)[]): string | undefined {
  const key = canonicalNodeId(id);
  const abbreviated = shortId(id);
  for (const candidate of labels) {
    const label = candidate?.trim();
    // An offline roster and a live session use different forms of the same
    // key. Neither form (including a previous suffix) is a friendly name.
    if (label && label !== abbreviated && label !== shortId(key) && canonicalNodeId(label) !== key) return label;
  }
  return undefined;
}

export type DevicePresence = { connectedAt: number; disconnected: boolean };

export function advanceDevicePresence(
  previous: DevicePresence | undefined,
  connected: boolean,
  disconnected: boolean,
  now: number,
): DevicePresence | undefined {
  if (connected) return { connectedAt: now, disconnected: false };
  if (!previous || now - previous.connectedAt >= PRESENCE_GRACE_MS) return undefined;
  return disconnected && !previous.disconnected ? { ...previous, disconnected: true } : previous;
}

export function devicePresenceState(presence: DevicePresence | undefined, now: number) {
  const recentlyConnected = !!presence && now - presence.connectedAt < PRESENCE_GRACE_MS;
  return { online: recentlyConnected && !presence.disconnected, recentlyConnected };
}
