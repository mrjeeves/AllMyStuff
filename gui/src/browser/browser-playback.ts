import type { VideoFrameMsg } from "../types";
import type { browserAudio } from "./browser-audio";

// MyOwnMesh provisions lane 0 at connection time. The browser does the RTP
// depacketization, loss recovery and decoding. Never call track.stop() here:
// the peer connection owns the receiver and reuses it on the next route.
export function playReceiver(
  receiver: RTCRtpReceiver,
  audio: ReturnType<typeof browserAudio> | undefined,
  paint: (frame: VideoFrameMsg) => void,
  failed: () => void,
) {
  const track = receiver.track;
  let player: HTMLVideoElement | undefined;
  let sink: HTMLMediaElement | undefined;
  let callback = 0;
  let ended = false;
  let firstFrame = false;
  let bytes = 0;
  let previous: number | undefined;
  let checking = false;
  let startup: ReturnType<typeof setTimeout> | undefined;
  let stats: ReturnType<typeof setInterval> | undefined;
  const fail = () => { if (!ended) failed(); };
  track.addEventListener("ended", fail);
  try {
    if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;
  } catch { /* optional browser hint */ }

  // Sample the active receiver, never the whole PeerConnection. The console's
  // bitrate meter counts compressed bytes, not decoded pixel buffers.
  async function sample() {
    if (checking || ended) return;
    checking = true;
    try {
      const report = await receiver.getStats();
      report.forEach(entry => {
        if (entry.type !== "inbound-rtp" || typeof entry.bytesReceived !== "number") return;
        const total = entry.bytesReceived;
        if (previous !== undefined) bytes += Math.max(0, total - previous);
        previous = total;
      });
    } catch { /* stats support is independent of playback */ }
    finally { checking = false; }
  }
  function next() {
    if (!player || ended) return;
    firstFrame = true;
    clearTimeout(startup);
    callback = player.requestVideoFrameCallback(next);
    if (player.videoWidth && player.videoHeight) {
      paint({ kind: "rtc", image: player, width: player.videoWidth, height: player.videoHeight, bytes });
      bytes = 0;
    }
  }

  try {
    const stream = new MediaStream([track]);
    if (audio) {
      // Chromium can receive Opus packets without pulling any samples into
      // Web Audio until a media element is playing the remote stream.
      // Keep the element muted. Only the route's Web Audio sink is audible.
      sink = new Audio();
      audio.listen(stream);
    } else {
      sink = player = document.createElement("video");
      player.playsInline = true;
      callback = player.requestVideoFrameCallback(next);
      void sample();
      stats = setInterval(sample, 1000);
      // A remote SDP match is insufficient if the host encoder produces a
      // profile this browser cannot decode. Allow one compatibility re-offer.
      const checkStartup = () => {
        if (firstFrame || ended) return;
        if (document.hidden) startup = setTimeout(checkStartup, 5000);
        else fail();
      };
      startup = setTimeout(checkStartup, 5000);
    }
    sink.muted = true;
    sink.srcObject = stream;
    sink.addEventListener("error", fail);
    void sink.play().catch(fail);
    if (track.readyState === "ended") queueMicrotask(fail);
  } catch { queueMicrotask(fail); }

  return () => {
    ended = true;
    clearTimeout(startup);
    clearInterval(stats);
    track.removeEventListener("ended", fail);
    audio?.listen(undefined);
    player?.cancelVideoFrameCallback?.(callback);
    player = undefined;
    if (sink) {
      sink.removeEventListener("error", fail);
      sink.pause();
      sink.srcObject = null;
      sink = undefined;
    }
  };
}
