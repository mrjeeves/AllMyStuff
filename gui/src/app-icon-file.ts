import {
  artworkSize,
  canonicalIcon,
  customIcon,
  maxIconEdge,
  maxPackage,
  pngPrefix,
  type Audience,
  type Invitation,
} from "./fleet-apps";

// Inspect dimensions before asking the platform to allocate a pixel buffer.
// Do not rely on file extensions, declared MIME types or the input filter.
function checkSource(bytes: DataView, type: string) {
  const fits = (w: number, h: number) => w > 0 && h > 0 && w <= 2048 && h <= 2048;
  if (bytes.byteLength < 32) return false;
  if (
    type === "image/png" &&
    bytes.getUint32(0) === 0x89504e47 &&
    bytes.getUint32(4) === 0x0d0a1a0a &&
    bytes.getUint32(8) === 13 &&
    bytes.getUint32(12) === 0x49484452 &&
    fits(bytes.getUint32(16), bytes.getUint32(20))
  ) {
    for (let i = 33; i + 12 <= bytes.byteLength; ) {
      const tag = bytes.getUint32(i + 4);
      if (tag === 0x6163544c) return false; // APNG acTL
      i += 12 + bytes.getUint32(i);
      if (tag === 0x49454e44) return i === bytes.byteLength;
    }
  }
  if (type === "image/jpeg" && bytes.getUint16(0) === 0xffd8) {
    for (let i = 2; i + 9 <= bytes.byteLength; ) {
      const marker = bytes.getUint16(i),
        length = bytes.getUint16(i + 2);
      if (length < 2 || marker < 0xff00 || marker === 0xffda) return false;
      if (marker === 0xffc0 || marker === 0xffc2) return fits(bytes.getUint16(i + 5), bytes.getUint16(i + 7));
      i += length + 2;
    }
  }
  return false;
}

function render(image: ImageBitmap, budget: number, maxEdge: number) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("Image processing is unavailable on this device.");
  for (const size of [192, 160, 128, 96, 80, 64, 48, 40, 32, 24, 20, 16]) {
    if (size > maxEdge) continue;
    canvas.width = canvas.height = size;
    const scale = size / Math.max(image.width, image.height);
    const w = image.width * scale,
      h = image.height * scale;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h);
    // A small palette reduction often preserves the full resolution of
    // logos with antialiasing or gradients, even for a compact Chat card.
    for (const step of [1, 8, 32]) {
      if (step > 1) {
        const pixels = ctx.getImageData(0, 0, size, size);
        for (let i = 0; i < pixels.data.length; i++) {
          const v = pixels.data[i];
          if (v !== 255) pixels.data[i] = Math.round(v / step) * step;
        }
        ctx.putImageData(pixels, 0, 0);
      }
      const value = canvas.toDataURL("image/png");
      if (value.length > budget + 512) continue;
      const result = canonicalIcon(value, true);
      if (result && result.length <= budget) return result;
    }
  }
  throw Error("This icon is too detailed. Choose a simpler image.");
}

export async function prepareIcon(file: File) {
  if (file.size > 2 * 1024 * 1024 || !checkSource(new DataView(await file.arrayBuffer()), file.type))
    throw Error("Choose a still PNG or JPEG up to 2 MiB and 2048 × 2048 pixels.");
  const image = await createImageBitmap(file);
  try {
    if (image.width > 2048 || image.height > 2048) throw Error("Choose an image up to 2048 × 2048 pixels.");
    return render(image, Infinity, maxIconEdge);
  } finally {
    image.close();
  }
}

// File export and fleet storage retain the original. A Chat card must fit
// one message, including the recipient binding and any deep link.
export async function compactInvitation(invite: Invitation, audience?: Audience) {
  const bytes = new TextEncoder().encode(JSON.stringify({ ...invite, audience })).length;
  if (bytes <= maxPackage) return invite;
  const copy = structuredClone(invite);
  const images = [copy.app, ...(copy.app.setup?.apps.map((c) => c.app) ?? [])].filter(
    (a) => a.icon && customIcon(a.icon)
  );
  let remaining = maxPackage - bytes + artworkSize(copy.app);
  for (const [i, app] of images.entries()) {
    const budget = Math.floor(remaining / (images.length - i));
    if (app.icon!.length > budget) {
      const data = atob(app.icon!.slice(pngPrefix.length));
      const bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(data, (c) => c.charCodeAt(0))], { type: "image/png" })
      );
      try {
        app.icon = render(bitmap, budget, Math.min(maxIconEdge, bitmap.width));
      } finally {
        bitmap.close();
      }
    }
    remaining -= app.icon!.length;
  }
  return copy;
}
