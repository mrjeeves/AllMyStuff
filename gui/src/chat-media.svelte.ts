import { createContext } from "svelte";
import type { ChatLine } from "./chat";
import { browserCommand } from "./browser/browser-backend";
import { chatImage, fleetfilesMaterialize } from "./tauri";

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
