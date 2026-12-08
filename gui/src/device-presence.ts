// Keep names and graph visibility independent of short-lived transport state.
export const PRESENCE_GRACE_MS = 45_000;

export function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 10)}…` : id;
}

export function friendlyDeviceLabel(id: string, ...labels: (string | undefined)[]): string | undefined {
  const abbreviated = shortId(id);
  for (const candidate of labels) {
    const label = candidate?.trim();
    if (label && label !== id && label !== abbreviated) return label;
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
