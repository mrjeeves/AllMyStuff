// Shared by the consent-based Support picker and Chat call sources.
export async function encodeBrowserFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement, maxEdge: number) {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return;
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;
  ctx.drawImage(video, 0, 0, width, height);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.65));
  if (!blob) return;
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width, height };
}
