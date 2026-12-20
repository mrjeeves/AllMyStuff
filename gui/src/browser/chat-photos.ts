import type { PendingAttachment } from "../chat";

// Phone pickers can hand out temporary files. Read each photo while the
// selection is fresh, before the input is reset, without decoding a batch
// of full-resolution images at once. Keep the original bytes for download.
export async function preparePhotos(
  selection: FileList | File[], fromLibrary: boolean,
  preview: (item: PendingAttachment) => Promise<void>,
  progress: (index: number, count: number) => void,
) {
  const files = Array.from(selection);
  const items: PendingAttachment[] = [];
  const failed: string[] = [];
  for (const [index, file] of files.entries()) {
    const name = file.name || "Photo-" + (index + 1);
    progress(index + 1, files.length);
    // Phone libraries may return a mix of photos and large videos. Never
    // feed a video into the still-image decoder or buffer the whole file.
    if (!file.type.startsWith("image/") && !/\.(heic|heif|jpe?g|png|webp|gif|avif)$/i.test(name) &&
        !(fromLibrary && !file.type && !name.includes("."))) {
      items.push({ name, blob: file });
      continue;
    }
    try {
      if (!file.size) throw Error("Empty photo");
      const bytes = await file.arrayBuffer();
      if (bytes.byteLength !== file.size) throw Error("Incomplete photo");
      const item = { name, photo: { bytes, type: file.type } };
      await preview(item);
      items.push(item);
    } catch {
      failed.push(name);
    }
  }
  return { items, failed };
}

// Capture the visible frame without leaving the installed web app.
export async function takePhoto(video: HTMLVideoElement) {
  const { videoWidth: width, videoHeight: height } = video;
  if (!width || !height || video.readyState < 2) throw Error("Wait for the camera to start.");
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 2560 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  try {
    const context = canvas.getContext("2d");
    if (!context) throw Error("Couldn’t capture this photo.");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .92));
    if (!blob?.size) throw Error("Couldn’t capture this photo.");
    return new File([blob], "Photo-" + Date.now() + ".jpg", { type: blob.type });
  } finally {
    canvas.width = canvas.height = 0;
  }
}
