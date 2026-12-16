import { encodeBrowserFrame } from "./browser-video-frame";
import type { BrowserMeshSession } from "./index.mjs";

export interface SupportScreenCore {
  free(): void;
  teardown(): string | undefined;
  receive(peer: string, payload: string): string | undefined;
  status(sharing: boolean): string | undefined;
  frames(jpeg: Uint8Array, width: number, height: number, sourceWidth: number, sourceHeight: number): string | undefined;
}

export const supportAppControl = "allmystuff/control/v1";
const mediaChannel = "allmystuff/media/v1";
const frameInterval = 125;
const maxEdge = 1280;

export type ScreenState = "off" | "requested" | "choosing" | "sharing";

// The same single-viewer protocol and explicit browser picker serve a signed
// fleet member and an approved Support call. Neither can start capture.
export function createSupportScreen(
  peer: string,
  core: SupportScreenCore,
  link: BrowserMeshSession,
  changed: (status: ScreenState) => void,
) {
  let closed = false;
  let phase: ScreenState = "off";
  let generation = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function transition(next: ScreenState) {
    if (phase === next) return;
    phase = next;
    if (!closed) changed(next);
  }
  let capture: { stream: MediaStream; video: HTMLVideoElement; canvas: HTMLCanvasElement } | undefined;
  let route: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let encoding = false;

  function status() {
    const message = core.status(!!capture);
    if (message) link.sendChannel(peer, mediaChannel, JSON.parse(message));
  }

  function schedule() {
    if (capture && route && !timer && !encoding) {
      timer = setTimeout(() => {
        timer = undefined;
        void frame();
      }, frameInterval);
    }
  }

  async function frame() {
    const current = capture;
    const target = route;
    if (!current || !target || !link.canSendMedia(peer)) { schedule(); return; }
    const { video, stream, canvas } = current;
    const track = stream.getVideoTracks()[0];
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || track.muted || track.readyState !== "live") {
      schedule();
      return;
    }
    encoding = true;
    try {
      const image = await encodeBrowserFrame(video, canvas, maxEdge);
      if (!image) return;
      const { jpeg: bytes, width: outWidth, height: outHeight } = image;
      // The picker or encoder may finish after sharing has stopped or the
      // viewer has disconnected. Check again before handing bytes to MoM.
      if (current !== capture || target !== route || !link.canSendMedia(peer)) return;
      const messages = core.frames(bytes, outWidth, outHeight, width, height);
      if (!messages) return;
      for (const message of JSON.parse(messages)) {
        if (!link.sendChannel(peer, mediaChannel, message)) break;
      }
    } catch {
      if (capture === current) stop();
    } finally {
      encoding = false;
      schedule();
    }
  }

  function stop(reason?: string) {
    ++generation;
    clearTimeout(expiry);
    clearTimeout(timer);
    timer = undefined;
    if (capture) {
      const { stream, video } = capture;
      capture = undefined;
      stream.getTracks().forEach(track => track.stop());
      video.srcObject = null;
    }
    const id = route;
    route = null;
    if (id) {
      const teardown = core.teardown();
      if (teardown) link.sendChannel(peer, supportAppControl, reason
        ? { t: "route", kind: "reject", route_id: id, reason } : JSON.parse(teardown));
    }
    transition("off");
  }

  return {
    get routed() { return !!route; },
    receive(from: string, payload: unknown) {
      if (closed) return;
      const encoded = core.receive(from, JSON.stringify(payload));
      if (!encoded) return;
      const update = JSON.parse(encoded) as { reply: unknown[]; route: string | null };
      const previous = route;
      route = update.route;
      for (const message of update.reply) link.sendChannel(peer, supportAppControl, message);
      if (previous && !route) { stop(); return; }
      if (!route) return;
      status();
      // Repeated offers acknowledge the same route. They never re-prompt,
      // extend the deadline, or reuse a picker from an earlier connection.
      if (!previous && phase === "off") {
        expiry = setTimeout(() => stop("Screen sharing request expired."), 120_000);
        transition("requested");
      }
      schedule();
    },
    async share() {
      if (closed || phase === "choosing" || capture) return;
      const attempt = ++generation;
      transition("choosing");
      try {
        if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen sharing is unavailable in this browser.");
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 8, max: 12 } }, audio: false });
        const track = stream.getVideoTracks()[0];
        if (closed || attempt !== generation || !track || track.readyState !== "live") {
          stream.getTracks().forEach(track => track.stop());
          if (!closed && attempt === generation) stop("No screen was selected.");
          return;
        }
        const video = document.createElement("video");
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        const current = { stream, video, canvas: document.createElement("canvas") };
        capture = current;
        track.addEventListener("ended", () => { if (capture === current) stop(); }, { once: true });
        await video.play();
        if (capture !== current) return;
        clearTimeout(expiry);
        transition("sharing");
        status();
        schedule();
      } catch (error) {
        if (closed || generation !== attempt) return;
        stop("Screen sharing was cancelled or blocked.");
        throw error;
      }
    },
    stop() { stop(phase === "sharing" ? undefined : "Screen sharing was declined."); },
    close() {
      if (closed) return;
      closed = true;
      stop();
      core.free();
    },
  };
}
