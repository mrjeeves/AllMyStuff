import type { RouteCounter } from "../route-traffic";
import type { Route } from "../types";

type Track = RTCRtpSender | RTCRtpReceiver;
type Entry = RouteCounter & { track?: () => Track | undefined };

// Call start/end from the existing authorized route lifecycle. Data frames
// cannot add a row. Never keep messages, URLs, filenames or terminal input.
export class BrowserRouteTraffic {
  private active = new Map<string, Entry>();
  private generation = 0;

  start(route: Route, track?: Entry["track"]) {
    const { id, from, to, media } = route;
    this.active.set(id, { id, route: { id, from, to, media }, generation: ++this.generation,
      sent: 0, received: 0, track });
  }

  end(id: string) { this.active.delete(id); }

  count(id: string, direction: "received" | "sent", frame: unknown) {
    const row = this.active.get(id);
    if (!row || !frame || typeof frame !== "object") return;
    const f = frame as Record<string, unknown>;
    const data = f.data ?? f.bytes ?? f.jpeg ?? f.pcm;
    if (typeof data !== "string") return;
    // Count the underlying bytes without decoding the base64 again.
    const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
    row[direction] += Math.floor((data.length - padding) * 3 / 4);
  }

  async snapshot(): Promise<RouteCounter[]> {
    const counters: RouteCounter[] = [];
    await Promise.all(Array.from(this.active.values(), async row => {
      const { track, ...sample } = row;
      const stream = track?.();
      if (stream) {
        try {
          const stats = await stream.getStats();
          stats.forEach(stat => {
            if (stat.type === "inbound-rtp") sample.received += stat.bytesReceived ?? 0;
            if (stat.type === "outbound-rtp") sample.sent += stat.bytesSent ?? 0;
          });
        } catch { sample.unavailable = true; }
      }
      if (this.active.get(row.id) === row && track?.() === stream) counters.push(sample);
    }));
    return counters;
  }
}
