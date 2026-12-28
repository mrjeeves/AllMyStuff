// Parse public files as data. No DOM insertion, logged-in profile, redirects,
// cross-origin dependencies or service worker execution during a review.
import type { DefaultTreeAdapterMap } from "parse5";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./tauri";
import { webUrl } from "./web-origin";
import { checkPath, hashBlob, MiB, type SourceFile } from "./app-bundle";
import { prepareIcon } from "./app-icon-file";

type Element = DefaultTreeAdapterMap["element"];
type Manifest = {
  name?: string;
  short_name?: string;
  description?: string;
  id?: string;
  start_url?: string;
  icons?: { src: string }[];
  ams_offline?: string[];
};
type Read = (url: string, limit: number) => Promise<Blob>;
const clean = (value: unknown, max: number) =>
  typeof value === "string"
    ? value
        .replace(/[\p{Cc}\p{Cf}]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";
const attr = (e: Element, name: string) => e.attrs.find((a) => a.name === name)?.value ?? "";
const rel = (e: Element, name: string) =>
  e.tagName === "link" && attr(e, "rel").toLowerCase().split(/\s+/).includes(name);
function elements(doc: DefaultTreeAdapterMap["document"]) {
  const result: Element[] = [];
  const todo = [...doc.childNodes];
  while (todo.length) {
    const n = todo.pop()!;
    if ("tagName" in n) {
      if (result.length >= 25000 || n.childNodes.length > 25000) throw Error("Page too complex to import.");
      result.push(n);
      for (let i = n.childNodes.length - 1; i >= 0; i--) todo.push(n.childNodes[i]);
    }
  }
  return result;
}

export async function readPublic(url: string, limit: number) {
  if (isTauri()) return new Blob([await invoke<ArrayBuffer>("web_import_asset", { url, limit })]);
  const response = await fetch(url, {
    credentials: "omit",
    mode: "cors",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status !== 200 || !response.body) throw Error("The file is unavailable.");
  const reader = response.body.getReader(),
    parts: BlobPart[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw Error("Web file too large.");
      parts.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return new Blob(parts);
}

function sameSite(raw: unknown, base: string) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 1024) throw Error("Invalid web app address.");
  const url = new URL(raw, base);
  if (url.origin !== new URL(base).origin) throw Error("Offline files must come from the same website.");
  return webUrl(url.href);
}

export async function inspectWeb(raw: string, read: Read = readPublic) {
  const url = webUrl(raw.trim());
  const fallback = {
    url,
    start: url,
    identity: url,
    name: new URL(url).hostname.slice(0, 48),
    description: "",
    icon: undefined as string | undefined,
    manifest: false,
    html: "",
    extras: [] as string[],
    warning: "",
  };
  let html: string;
  try {
    html = await (await read(url, 2 * MiB)).text();
  } catch {
    return {
      ...fallback,
      warning: "The site didn’t allow a preview. You can still open it online in your browser.",
    };
  }
  const { parse } = await import("parse5");
  const nodes = elements(parse(html));
  const title = nodes.find((n) => n.tagName === "title")?.childNodes[0];
  const name = title && "value" in title ? clean(title.value, 48) : "";
  const link = nodes.find((n) => rel(n, "manifest"));
  let m: Manifest = {},
    base = url,
    start = url,
    identity = url,
    manifest = false;
  if (link) {
    try {
      base = sameSite(attr(link, "href"), url);
      const value = JSON.parse(await (await read(base, 256 * 1024)).text());
      if (!value || typeof value !== "object" || Array.isArray(value)) throw Error();
      m = value;
      if (m.start_url) start = sameSite(m.start_url, base);
      identity = m.id ? sameSite(m.id, new URL("/", start).href) : start;
      manifest = true;
    } catch {
      return {
        ...fallback,
        name: name || fallback.name,
        warning: "The manifest or launch address is incompatible. Only the original address will be saved.",
      };
    }
  }
  let icon: string | undefined;
  const iconLink = nodes.find((n) => rel(n, "icon"));
  const candidate =
    Array.isArray(m.icons) &&
    m.icons.find((i) => typeof i?.src === "string" && /\.(png|jpe?g)$/i.test(i.src));
  if (candidate || iconLink) {
    try {
      const src = candidate ? sameSite(candidate.src, base) : sameSite(attr(iconLink!, "href"), url);
      const file = await read(src, 2 * MiB);
      icon = await prepareIcon(
        new File([file], "icon", { type: src.endsWith(".png") ? "image/png" : "image/jpeg" })
      );
    } catch {
      /* An optional icon never prevents an installation. */
    }
  }
  let extras: string[] = [];
  if (Array.isArray(m.ams_offline)) {
    try {
      if (m.ams_offline.length > 256) throw Error();
      extras = m.ams_offline.map((file) => sameSite(file, base));
    } catch {
      return {
        ...fallback,
        start,
        identity,
        icon,
        name: clean(m.name, 48) || name || fallback.name,
        warning: "This site’s offline file list is incompatible. You can open it online.",
      };
    }
  }
  return {
    ...fallback,
    manifest,
    start,
    identity,
    html,
    icon,
    name: clean(m.name, 48) || clean(m.short_name, 48) || name || fallback.name,
    description: clean(m.description, 180),
    extras,
  };
}
export type Website = Awaited<ReturnType<typeof inspectWeb>>;
export const webDigest = (value: unknown) => hashBlob(new Blob([JSON.stringify(value)]));

// Capture the static launch document and its declared dependencies. Extra data
// files used by fetch() may be listed in the manifest's ams_offline array.
export async function offlineFiles(site: Website, read: Read = readPublic) {
  if (!site.html || !site.manifest) throw Error("This site needs an online installation.");
  const html = site.start === site.url ? site.html : await (await read(site.start, 2 * MiB)).text();
  const { parse, serialize } = await import("parse5");
  const doc = parse(html),
    nodes = elements(doc);
  const queue = new Map<string, string>();
  const files: SourceFile[] = [];
  let size = 0;
  function enqueue(raw: string, base: string) {
    if (!raw || raw.startsWith("#") || raw.startsWith("data:")) return raw;
    const src = sameSite(raw, base);
    const path = decodeURIComponent(new URL(src).pathname.slice(1));
    checkPath(path);
    if (
      !/\.(js|mjs|css|json|png|jpg|jpeg|webp|avif|ico|svg|gif|mp3|wav|ogg|mp4|webm|woff2?|ttf|txt|wasm|bin)$/i.test(
        path
      )
    )
      throw Error("This site uses live resources. Choose Open online.");
    queue.set(src, path);
    if (queue.size > 256) throw Error("Too many offline files. Choose Open online.");
    return "/" + path.split("/").map(encodeURIComponent).join("/");
  }
  function css(text: string, base: string) {
    if (/@import\b/i.test(text)) throw Error("External CSS imports need an online installation.");
    return text.replace(
      /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
      (_, q, raw) => "url(" + q + enqueue(raw.trim(), base) + q + ")"
    );
  }
  function checkScript(text: string) {
    if (
      /\b(?:import\s*(?:\(|[{*'"]|\w+\s+from)|export\s+[^;\n]*\sfrom\s*['"]|new\s+(?:Shared)?Worker\s*\(|(?:WebSocket|EventSource|XMLHttpRequest)\s*\()/.test(
        text
      )
    )
      throw Error("This site needs a live browser or a bundled offline build.");
  }
  for (const node of nodes) {
    const tag = node.tagName;
    if (
      ["iframe", "frame", "embed", "form", "base", "object"].includes(tag) ||
      attr(node, "srcset") ||
      (tag === "meta" && attr(node, "http-equiv").toLowerCase() === "refresh")
    )
      throw Error("This app needs the live website. Choose Open online.");
    if (rel(node, "manifest") || rel(node, "icon")) node.attrs = node.attrs.filter((a) => a.name !== "href");
    for (const a of node.attrs) {
      if (
        a.name === "src" ||
        a.name === "poster" ||
        (a.name === "href" && (rel(node, "stylesheet") || rel(node, "preload")))
      )
        a.value = enqueue(a.value, site.start);
      if (a.name === "style") a.value = css(a.value, site.start);
    }
    for (const n of node.childNodes)
      if ("value" in n) {
        if (tag === "style") n.value = css(n.value, site.start);
        if (tag === "script") checkScript(n.value);
      }
  }
  for (const extra of site.extras) enqueue(extra, site.start);
  for (const [url, path] of queue) {
    const file = await read(url, 16 * MiB);
    size += file.size;
    if (size > 64 * MiB) throw Error("The offline copy exceeds 64 MiB.");
    if (/\.m?js$/i.test(path)) checkScript(await file.text());
    files.push({ path, file: /\.css$/i.test(path) ? new Blob([css(await file.text(), url)]) : file });
  }
  files.push({ path: "index.html", file: new Blob([serialize(doc)]) });
  files.push({ path: "ams-web-origin.json", file: new Blob([JSON.stringify({ start: site.start })]) });
  return files;
}
