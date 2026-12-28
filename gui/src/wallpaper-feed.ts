import { backgrounds, readScene, preparePhoto, validPhoto, type Still } from "./app-layout";

import { prepareMovie, movieLimit, type Movie } from "./movie-wallpaper";

export type Display = Still | Movie;
export type Frame = { preset: typeof backgrounds[number]; date?: string } | { image: string; date?: string } | { movie:string; date?:string };
export type Schedule = {
  kind: "ams.wallpaper/v1";
  name: string;
  mode: "rotate" | "calendar";
  minutes?: number;
  items: Frame[];
};
export type Source = Schedule | { url: string };
export const defaultFeed: Schedule = {
  kind: "ams.wallpaper/v1", name: "Changing skies", mode: "rotate", minutes: 60,
  items: [{preset:"Aurora"}, {preset:"Lagoon"}, {preset:"Sunset"}, {preset:"Midnight"}],
};

const encoded = (value: string) => new TextEncoder().encode(value).byteLength;
const maxFeed = 256 * 1024;
const fallback: Still = {preset:"Sunset"};
const cardPrefix = "Wallpaper feed · ";

export function publicURL(input: unknown, base?: string): string {
  if (typeof input !== "string" || !input.trim() || input.length > 2048 || /[\u0000-\u001f\\]/.test(input))
    throw Error("Enter a public HTTPS address.");
  const url = new URL(input, base);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
      !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname) ||
      /\.(local|localhost|internal|lan|home|onion|test|invalid)$/.test(url.hostname) ||
      (base && url.origin !== new URL(base).origin))
    throw Error("Use public HTTPS links on one site, without logins, ports, query strings or fragments.");
  return url.href;
}

export function parseSchedule(raw: string, base?: string): Schedule {
  if (encoded(raw) > maxFeed) throw Error("Use a feed under 256 KiB.");
  const data = JSON.parse(raw);
  if (data?.kind !== "ams.wallpaper/v1" || !["calendar","rotate"].includes(data.mode) ||
      typeof data.name !== "string" || !data.name.trim() || data.name.length > 64 ||
      /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(data.name))
    throw Error("Choose a named AMS wallpaper feed.");
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > 1000)
    throw Error("Choose between 1 and 1,000 wallpapers.");
  const calendar = data.mode === "calendar";
  if (!calendar && (!Number.isInteger(data.minutes) || data.minutes < 1 || data.minutes > 525600))
    throw Error("Choose a rotation interval from one minute to one year.");
  const days = new Set<string>();
  let origin = base;
  const items: Frame[] = data.items.map((row: Record<string,unknown>) => {
    if (!row || typeof row !== "object" || ["image","movie","preset"].filter(key=>key in row).length !== 1)
      throw Error("Each entry needs one picture, movie or preset.");
    let frame: Frame;
    if ("image" in row || "movie" in row) {
      const media = publicURL("movie" in row ? row.movie : row.image, base);
      origin ??= media;
      if (new URL(media).origin !== new URL(origin).origin) throw Error("Keep pictures and movies on the same site.");
      frame = "movie" in row ? {movie:media} : {image:media};
    } else {
      const preset = readScene(row.preset);
      if (!preset) throw Error("Unknown wallpaper preset.");
      frame = {preset};
    }
    if (calendar) {
      const date = row.date;
      if (typeof date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(date) ||
          !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date || days.has(date))
        throw Error("Choose a different valid date for each wallpaper.");
      days.add(date);
      frame.date = date;
    }
    return frame;
  });
  if (calendar) items.sort((a,b) => a.date!.localeCompare(b.date!));
  return {kind:data.kind, name:data.name.trim(), mode:data.mode, minutes:calendar ? undefined : data.minutes, items};
}

export function readSource(raw: string): Source {
  const data = JSON.parse(raw);
  if (typeof data?.url === "string" && Object.keys(data).length === 1) return {url:publicURL(data.url)};
  return parseSchedule(raw);
}

export function originOf(source: Source) {
  if ("url" in source) return new URL(source.url).origin;
  const row = source.items.find(frame => !("preset" in frame));
  return row && !("preset" in row) ? new URL("movie" in row ? row.movie : row.image).origin : "";
}
export function feedTitle(source: Source) {
  return "url" in source ? new URL(source.url).hostname : source.name;
}
export function describe(source: Source) {
  if ("url" in source) return "Live subscription";
  const count = source.items.length;
  return count + (count === 1 ? " wallpaper" : " wallpapers") +
    (source.mode === "calendar" ? " · Calendar" : " · Every " + source.minutes + " min");
}
export function cardText(source: Source) {
  const checked = readSource(JSON.stringify(source));
  const text = cardPrefix + feedTitle(checked) + "\n" + JSON.stringify(checked);
  if (encoded(text) > 8192) throw Error("This list is too long for Chat. Share its published feed URL instead.");
  return text;
}
export function readWallpaperCard(text: string): Source | undefined {
  if (!text.startsWith(cardPrefix) || text.length > 8192 || encoded(text) > 8192) return;
  try {
    const source = readSource(text.slice(text.indexOf("\n") + 1));
    // Only normalize the old preset fields. Keep canonical matching for
    // the title, URLs and all other parts of a shared card.
    const normalized = text.replaceAll('"preset":"Ebb"', '"preset":"Beacon"')
      .replaceAll('"preset":"Ebb Live"', '"preset":"Beacon Live"');
    if (normalized === cardText(source)) return source;
  } catch { /* malformed cards remain ordinary text */ }
  return;
}
export function wallpaperPreview(text: string) {
  const source = readWallpaperCard(text);
  return source && cardPrefix + feedTitle(source);
}

export function dayKey(now: Date) {
  return [now.getFullYear(), String(now.getMonth()+1).padStart(2,"0"), String(now.getDate()).padStart(2,"0")].join("-");
}

export function frameAt(schedule: Schedule, now = new Date()): Frame {
  if (schedule.mode === "rotate") {
    // Every window agrees, including after a long sleep. Never persist a tick.
    const tick = Math.floor(now.getTime() / (schedule.minutes! * 60000));
    return schedule.items[((tick % schedule.items.length) + schedule.items.length) % schedule.items.length];
  }
  const today = dayKey(now);
  for (let i = schedule.items.length - 1; i >= 0; i--) {
    if (schedule.items[i].date! <= today) return schedule.items[i];
  }
  return {preset:"Sunset"};
}

// The host of a shared card must not learn who opened a conversation.
// Trust is local to the exact subscription, never copied with a layout.
const localKey = "ams.wallpaper.approved.v1";
const cacheKey = "ams.wallpaper.last.v1";
function approvals(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(localKey) ?? "[]");
    if (Array.isArray(list)) return list.filter(s=>typeof s==="string").slice(-12);
  } catch { /* storage may be disabled */ }
  return [];
}
export function approved(source: Source) {
  return !originOf(source) || approvals().includes(JSON.stringify(source));
}
export function approve(source: Source) {
  if (!originOf(source)) return;
  const key = JSON.stringify(source);
  localStorage.setItem(localKey, JSON.stringify([...approvals().filter(x=>x!==key), key].slice(-12)));
  window.dispatchEvent(new Event("ams-wallpaper-approval"));
}

async function download(url: string, maxBytes: number, signal: AbortSignal) {
  const response = await fetch(publicURL(url), {
    signal, mode:"cors", credentials:"omit", referrerPolicy:"no-referrer", redirect:"error", cache:"no-cache",
  });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes)
    throw Error("Check the public link, file size and cross-origin access.");
  const reader = response.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw Error("The wallpaper download is too large.");
      parts.push(new Uint8Array(value));
    }
  } finally { await reader.cancel().catch(()=>{}); }
  return new Blob(parts, {type:response.headers.get("content-type")?.split(";")[0]});
}

export async function fetchSchedule(source: Source, signal: AbortSignal) {
  if (!("url" in source)) return source;
  return parseSchedule(await (await download(source.url, maxFeed, signal)).text(), source.url);
}
// Applying a preview immediately mounts the wallpaper. Reuse that one
// validated download once, even when the publisher disables HTTP caching.
let preview: {url:string; value:Movie} | undefined;
let previewTimer: number | undefined;
export async function loadFrame(frame: Frame, signal: AbortSignal, previewing=false): Promise<Display> {
  if ("movie" in frame) {
    if (!previewing && preview?.url===frame.movie) {
      const value = preview.value;
      preview = undefined;
      return value;
    }
    const value = await prepareMovie(await download(frame.movie, movieLimit, signal), signal);
    if (previewing && !signal.aborted) {
      preview = {url:frame.movie,value};
      clearTimeout(previewTimer);
      previewTimer = window.setTimeout(()=>{ preview=undefined; },60000);
    }
    return value;
  }
  if ("preset" in frame) return {preset:frame.preset};
  const blob = await download(frame.image, 20 * 1024 * 1024, signal);
  const signature = new Uint8Array(await blob.slice(0,12).arrayBuffer());
  const magic = String.fromCharCode(...signature);
  if (!(blob.type==="image/jpeg" && magic.startsWith("\xff\xd8\xff") ||
        blob.type==="image/png" && magic.startsWith("\x89PNG\r\n\x1a\n") ||
        blob.type==="image/webp" && magic.startsWith("RIFF") && magic.slice(8)==="WEBP"))
    throw Error("Use a JPEG, PNG or WebP image.");
  return preparePhoto(new File([blob],"wallpaper",{type:blob.type}));
}

export function localPreview(source: Source): Still {
  if (!("url" in source)) {
    const frame = frameAt(source);
    if ("preset" in frame) return {preset:frame.preset};
  }
  try {
    const last = JSON.parse(localStorage.getItem(cacheKey) ?? "null");
    if (last?.key === JSON.stringify(source)) {
      if (typeof last.photo === "string" && validPhoto(last.photo)) return {photo:last.photo};
      const preset = readScene(last.preset);
      if (preset) return {preset};
    }
  } catch { /* use the offline fallback */ }
  return fallback;
}

export function watchWallpaper(raw: string, show: (value: Display) => void) {
  let source: Source;
  try { source = readSource(raw); } catch { show(fallback); return; }
  show(localPreview(source));
  // Another window may have applied this layout before this device approved it.
  let next = 0, frameKey = "", timer: number, stopped = false;
  let retryAt = 0;
  let schedule: Schedule | undefined, pending: AbortController | undefined;
  async function refresh() {
    clearTimeout(timer);
    pending?.abort();
    if (document.hidden || stopped || !approved(source)) return;
    const request = pending = new AbortController();
    const timeout = setTimeout(()=>request.abort(), 60000);
    try {
      if (Date.now() < retryAt) return;
      if (Date.now() >= next) {
        const loaded = await fetchSchedule(source, request.signal);
        if (request.signal.aborted) return;
        schedule = loaded;
        next = Date.now() + 3600000;
        if ("url" in source) frameKey = "";
      }
      if (!schedule) return;
      const frame = frameAt(schedule);
      const key = JSON.stringify(frame);
      if (key !== frameKey) {
        const still = await loadFrame(frame, request.signal);
        if (request.signal.aborted) return;
        frameKey = key;
        show(still);
        if (originOf(source)) {
          try { localStorage.setItem(cacheKey,JSON.stringify({key:JSON.stringify(source),...("movie" in still ? {photo:still.photo} : still)})); }
          catch { /* keep the current picture in memory */ }
        }
      }
    } catch {
      // Keep the last good frame. Offline errors are never startup toasts.
      if (pending===request) retryAt = Date.now() + 300000;
    } finally {
      clearTimeout(timeout);
      if (pending === request && !stopped && !document.hidden) {
        timer = window.setTimeout(refresh, 60050 - Date.now() % 60000);
      }
    }
  }
  function resume() {
    retryAt=0;
    void refresh();
  }
  const onStorage = (event: StorageEvent) => { if (event.key === localKey) void refresh(); };
  window.addEventListener("storage", onStorage);
  window.addEventListener("ams-wallpaper-approval", refresh);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("online", resume);
  window.addEventListener("pageshow", refresh);
  void refresh();
  return () => {
    stopped = true;
    clearTimeout(timer);
    pending?.abort();
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("ams-wallpaper-approval",refresh);
    document.removeEventListener("visibilitychange",refresh);
    window.removeEventListener("online",refresh);
    window.removeEventListener("pageshow",refresh);
  };
}
