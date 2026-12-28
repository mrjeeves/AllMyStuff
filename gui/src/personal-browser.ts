import type { TabAction, TabReply } from "./browser-stream";

export type DesktopCall = (request: TabAction) => Promise<TabReply>;
export const desktopCodec = 'video/mp4; codecs="avc1.42C01F, mp4a.40.2"';

export function mediaEngine() {
  const safari = (globalThis as typeof globalThis & { ManagedMediaSource?: typeof MediaSource }).ManagedMediaSource;
  return [safari, globalThis.MediaSource].find(engine => engine?.isTypeSupported(desktopCodec));
}

// The host always captures 16:9. Ignore the letterbox instead of clicking
// whatever happens to be underneath the edge of the picture.
export function desktopPoint(r: { width: number; height: number; left: number; top: number }, x: number, y: number) {
  const width = Math.min(r.width, r.height * 16 / 9), height = width * 9 / 16;
  const u = (x - r.left - (r.width - width) / 2) / width;
  const v = (y - r.top - (r.height - height) / 2) / height;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? { x: u, y: v } : undefined;
}

export function desktopLink(call: DesktopCall, fail: (e: unknown) => void) {
  let closed = false;
  let session = "";
  let queue = Promise.resolve();
  let pending = 0;
  return {
    async start() {
      const result = await call({ action: "desktop-open" });
      if (typeof result.session !== "string" || !/^[0-9a-f]{32}$/.test(result.session))
        throw Error("Update the fleet host to use its Chrome desktop.");
      session = result.session;
      if (closed) {
        await call({ action: "desktop-leave", session }).catch(() => {});
        return false;
      }
      return true;
    },
    async read() {
      if (!session || closed) return;
      const result = await call({ action: "desktop-read", session });
      if (closed || !result.data) return;
      if (result.data.length > 380000) throw Error("Invalid video segment.");
      const raw = atob(result.data);
      return Uint8Array.from(raw, c => c.charCodeAt(0));
    },
    input(event: Record<string, unknown>) {
      if (!session || closed) return;
      if (pending > 2 && event.kind === "move") return;
      if (pending > 96) { fail(Error("Input is falling behind. Resume to reconnect.")); return; }
      pending++;
      queue = queue.then(async () => {
        pending--;
        if (!closed) await call({ action: "desktop-input", session, event });
      }).catch(e => { if (!closed) fail(e); });
    },
    close() {
      if (closed) return;
      closed = true;
      if (session) void call({ action: "desktop-leave", session }).catch(() => {});
    },
  };
}
