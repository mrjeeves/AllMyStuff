// Decode only on this device. The caller owns the abort signal, including
// while the browser is displaying a permission prompt.
export async function scanPhoneCode(video: HTMLVideoElement, signal: AbortSignal): Promise<string> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera unavailable. Use an ID instead.");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
    });
  } catch {
    throw new Error("Can’t open the camera. Allow camera access in your browser settings or use an ID instead.");
  }

  function stop() {
    stream.getTracks().forEach(track => track.stop());
    if (video.srcObject === stream) video.srcObject = null;
  }
  signal.addEventListener("abort", stop, { once: true });
  try {
    if (signal.aborted) throw new Error("Canceled");
    video.srcObject = stream;
    const [{ default: decode }] = await Promise.all([import("jsqr"), video.play()]);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Camera unavailable. Use an ID instead.");
    for (let attempt = 0; attempt < 180 && !signal.aborted; attempt++) {
      const w = video.videoWidth, h = video.videoHeight;
      if (video.readyState >= 2 && w && h) {
        // Match the square, centered preview even on a landscape camera.
        const side = Math.min(w, h);
        const size = Math.min(side, 640);
        if (canvas.width !== size) canvas.width = canvas.height = size;
        ctx.drawImage(video, (w-side)/2, (h-side)/2, side, side, 0, 0, size, size);
        const code = decode(ctx.getImageData(0, 0, size, size).data, size, size,
          { inversionAttempts: "dontInvert" });
        if (code) return code.data;
      }
      await new Promise(resolve => setTimeout(resolve, 180));
    }
    throw new Error("No code found. Fit the whole square in the camera or use an ID instead.");
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
