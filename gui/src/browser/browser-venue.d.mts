export function openBrowserVenue(options: {
  mesh: string;
  relay: string;
  deviceId: string;
  signal: AbortSignal;
  discoveryOnly?: boolean;
  onMessage(message: { from: string }): void;
  onClose(message: string): void;
}): Promise<unknown>;
