import { encodeBrowserFrame } from "./browser-video-frame";

export type CallSource = "mic" | "cam" | "screen";
export type CapturePacket = { samples: Int16Array; rate: number } | { jpeg: Uint8Array; width: number; height: number };

// One capture and encoder per local source. Adding a participant adds a route,
// never another device prompt or encoder. Cancellation also covers a pending picker.
export async function captureCall(
  kind: CallSource, signal: AbortSignal, ended: () => void,
  photo = false,
) {
  const devices = navigator.mediaDevices;
  const stream = await (kind === "screen"
    ? devices.getDisplayMedia({ video: { frameRate: { ideal: 10, max: 15 } }, audio: false })
    : devices.getUserMedia(kind === "mic"
      ? { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }
      : { video: photo
          ? { facingMode:{ideal:"environment"}, width:{ideal:1920}, height:{ideal:1440} }
          : { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15 } } }));
  const stop = () => stream.getTracks().forEach(track => track.stop());
  if (signal.aborted) { stop(); return; }
  signal.addEventListener("abort", stop, {once: true});
  const track = stream.getTracks()[0];
  if (!track || track.readyState !== "live") throw new Error("No live media selected.");
  track.addEventListener("ended", ended, { signal, once: true });

  return track;
}

// Only set up the Web Audio worklet or canvas when an accepted destination
// needs channel frames. A pure RTP call has no second encoder or sample loop.
export async function channelFrames(
  track: MediaStreamTrack, kind: CallSource, signal: AbortSignal,
  ended: () => void, wanted: () => boolean, send: (packet: CapturePacket) => void,
) {
  const stream = new MediaStream([track]);
  if (kind === "mic") {
    const audio = new AudioContext({sampleRate: 24000, latencyHint: "interactive"});
    signal.addEventListener("abort", () => void audio.close().catch(() => {}), {once: true});
    await Promise.all([audio.resume(), audio.audioWorklet.addModule(
      new URL("./call-microphone.js", import.meta.url).href,
    )]);
    if (signal.aborted) return;
    const input = audio.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(audio, "ams-call-microphone", {
      channelCount: 1, channelCountMode: "explicit", numberOfOutputs: 0,
    });
    node.onprocessorerror = ended;
    node.port.onmessage = ({data}) => {
      if (!signal.aborted && !track.muted && audio.currentTime - data.time < 0.2 && wanted())
        send({ samples: data.samples, rate: audio.sampleRate });
    };
    input.connect(node);
    signal.addEventListener("abort", () => { input.disconnect(); node.port.close(); }, {once: true});
    return;
  }

  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  let timer: ReturnType<typeof setTimeout>;
  signal.addEventListener("abort", () => { clearTimeout(timer); video.srcObject = null; }, {once: true});
  await video.play();
  async function frame() {
    if (signal.aborted) return;
    try {
      if (wanted() && !track.muted && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        const image = await encodeBrowserFrame(video, canvas, kind === "cam" ? 720 : 1280);
        if (image && !signal.aborted && !track.muted) send(image);
      }
    } catch { if (!signal.aborted) ended(); return; }
    if (!signal.aborted) timer = setTimeout(frame, kind === "cam" ? 67 : 100);
  }
  void frame();
}
