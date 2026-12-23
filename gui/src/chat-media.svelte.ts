import { createContext } from "svelte";
import type { ChatLine } from "./chat";
import { browserCommand } from "./browser/browser-backend";
import { chatImage, fleetfilesMaterialize } from "./tauri";
import type HomeActions from "./ui/tasks/HomeActions.svelte";
import { app } from "./store.svelte";

export const maxPhoto = 64 * 1024 * 1024;
export function imageType(name: string) {
  const type = name.match(/\.(png|jpe?g|gif|webp|bmp|avif|heic|heif)$/i)?.[1]?.toLowerCase();
  return type && "image/" + (type === "jpg" ? "jpeg" : type);
}

export class Photo {
  original = $state("");
  received = $state(0);
  phase = $state<"download" | "decode" | null>(null);
  status = $state("");
  private request = new AbortController();
  private url = "";
  users = 0;

  async load(id: string, file: NonNullable<ChatLine["attachment"]>, mime: string,
    peer: string | null, cached: boolean, local?: string) {
    const {signal} = this.request;
    this.phase = peer !== null ? "download" : "decode";
    this.status = peer !== null ? "Downloading original…" : "Loading original…";
    try {
      let blob: Blob;
      if (peer !== null) {
        const fetchImage = browserCommand("chat_attachment");
        const body = await fetchImage?.({id, peer, signal, preview:true,
          progress:(bytes: number) => { if (!signal.aborted) this.received = bytes; }});
        if (!(body instanceof Blob)) throw Error("The original isn’t available yet.");
        blob = body;
      } else if (cached) {
        blob = await chatImage("", file.size, file.sha256, id);
      } else {
        if (/[\\/]/.test(id + file.name)) throw Error("Invalid photo name.");
        const path = local ?? (await fleetfilesMaterialize("Desktop/Attachments/" + id + "--" + file.name)).path;
        if (signal.aborted) return;
        if (!path) throw Error("The photo isn’t available on this device.");
        blob = await chatImage(path, file.size, file.sha256);
      }
      if (signal.aborted) return;
      this.phase = "decode";
      this.url = URL.createObjectURL(blob.slice(0, blob.size, mime));
      const probe = new Image();
      probe.src = this.url;
      await probe.decode();
      if (signal.aborted) return;
      this.original = this.url;
      this.status = "Original image";
    } catch {
      if (signal.aborted) return;
      this.status = file.preview ? "Thumbnail only · Couldn’t load the original" : "Couldn’t load the original";
    } finally {
      this.phase = null;
    }
  }

  dispose() {
    this.request.abort();
    if (this.url) URL.revokeObjectURL(this.url);
  }
}

// Scoped to this Chat view. The message, Details and the dialog borrow the
// same transfer. Keep only the last viewed photo when everything is collapsed.
export class ChatMedia {
  menu = $state.raw<HomeActions>();
  current = $state.raw<ChatLine>();
  last = $state("");
  video?: Blob;
  private photos = new Map<string, Photo>();

  show(line:ChatLine, video?:Blob) {
    this.last = line.id;
    this.video = video;
    this.current = line;
  }
  close() {
    this.current = undefined;
    this.video = undefined;
  }
  acquire(...args: Parameters<Photo["load"]>) {
    const key = args[0] + ":" + args[1].sha256;
    let photo = this.photos.get(key);
    if (!photo) {
      photo = new Photo();
      this.photos.set(key, photo);
      void photo.load(...args);
    }
    const shared = photo;
    shared.users++;
    return { photo, release: () => {
      // A size transition can detach and attach during one Svelte update.
      if (--shared.users === 0) queueMicrotask(() => {
        if (shared.users) return;
        shared.dispose();
        this.photos.delete(key);
      });
    }};
  }
}

export const [getChatMedia, setChatMedia] = createContext<ChatMedia>();

// The desktop transfer is event-driven. Join the viewer's existing fetch
// instead of downloading another copy or reading a partial file.
export function waitForPhoto(token: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = $effect.root(() => {
      $effect(() => {
        const row = app.sharedDownloads[token];
        if (row?.state === "fetching") return;
        stop();
        if (row?.state === "done") resolve();
        else reject(row ? Error(row.note) : new DOMException("Download canceled", "AbortError"));
      });
    });
  });
}

export async function copyPhoto(original: () => Promise<Blob>) {
  async function png() {
    const image = await createImageBitmap(await original());
    try {
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("Can’t copy this image.");
      ctx.drawImage(image, 0, 0);
      return await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(blob => blob ? resolve(blob) : reject(Error("Can’t copy this image.")), "image/png"));
    } finally { image.close(); }
  }
  // Start the clipboard request during the user gesture, even when the
  // original is still on the sender's device.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png() })]);
}
