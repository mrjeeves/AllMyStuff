// Packages can use a catalog symbol and palette or a bounded inline PNG.
export const symbols = {
  film: "Film",
  music: "Music",
  camera: "Camera",
  picture: "Photo",
  brush: "Paint",
  game: "Game",
  sites: "Globe",
  server: "Server",
  files: "Folder",
  terminal: "Terminal",
  code: "Code",
  mesh: "Network",
  rooms: "Chat",
  people: "People",
  list: "List",
  calendar: "Calendar",
  book: "Book",
  bolt: "Lightning",
  home: "Home",
  cube: "Box",
  performance: "Pulse",
  agents: "Sparkles",
  settings: "Gear",
  lock: "Lock",
};
export const colors = {
  indigo: ["#8987ff", "#4731b8"],
  ocean: ["#4cbcf9", "#1758c7"],
  lagoon: ["#28d5be", "#037b86"],
  leaf: ["#64cf8a", "#0b7e51"],
  sunset: ["#ffb752", "#dc4d16"],
  berry: ["#ff6d97", "#cc1756"],
  orchid: ["#d986fa", "#8633bd"],
  graphite: ["#73768c", "#272c41"],
};
export function iconStyle(key: string) {
  const [symbol, color, ...rest] = key.split(":");
  if (rest.length || !Object.hasOwn(symbols, symbol) || !Object.hasOwn(colors, color)) return;
  const [light, dark] = colors[color as keyof typeof colors];
  return { symbol, background: "linear-gradient(145deg," + light + "," + dark + ")" };
}
// Icons are static square PNGs. Keep the wire format narrow, including
// when definitions arrive from another fleet or from a hand-written file.
export const pngPrefix = "data:image/png;base64,";
export const maxIconBytes = 32 * 1024;
export const maxIconEdge = 192;
const maxIconChars = pngPrefix.length + 4 * Math.ceil(maxIconBytes / 3);

function crc32(data: string, start: number, end: number) {
  let crc = -1;
  for (let i = start; i < end; i++) {
    crc ^= data.charCodeAt(i);
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

// Discard encoder-specific metadata only for local canvas output. On
// receipt reject non-image chunks, animation and trailing data outright.
export function canonicalIcon(value: string, canvas = false): string | undefined {
  if (!value.startsWith(pngPrefix) || value.length > (canvas ? 256 * 1024 : maxIconChars)) return;
  const body = value.slice(pngPrefix.length);
  if (body.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return;
  const raw = atob(body);
  if (!raw.startsWith("\x89PNG\r\n\x1a\n") || (!canvas && raw.length > maxIconBytes)) return;
  const u32 = (i: number) =>
    ((raw.charCodeAt(i) << 24) |
      (raw.charCodeAt(i + 1) << 16) |
      (raw.charCodeAt(i + 2) << 8) |
      raw.charCodeAt(i + 3)) >>>
    0;
  let out = raw.slice(0, 8),
    data = false;
  for (let i = 8; i + 12 <= raw.length; ) {
    const n = u32(i),
      end = i + n + 12,
      tag = raw.slice(i + 4, i + 8);
    if (end > raw.length || (!canvas && n > maxIconBytes) || crc32(raw, i + 4, end - 4) !== u32(end - 4))
      return;
    if (i === 8) {
      if (
        tag !== "IHDR" ||
        n !== 13 ||
        !u32(16) ||
        u32(16) > maxIconEdge ||
        u32(16) !== u32(20) ||
        raw.charCodeAt(24) !== 8 ||
        ![2, 6].includes(raw.charCodeAt(25)) ||
        raw.charCodeAt(26) ||
        raw.charCodeAt(27) ||
        raw.charCodeAt(28)
      )
        return;
    } else if (tag === "IDAT") {
      if (n) data = true;
    } else if (tag === "IEND") {
      if (!data || n !== 0 || end !== raw.length || out.length + 12 > maxIconBytes) return;
      return pngPrefix + btoa(out + raw.slice(i, end));
    } else if (canvas && /^[a-z]/.test(tag)) {
      i = end;
      continue;
    } else return;
    out += raw.slice(i, end);
    i = end;
  }
  return;
}

export function customIcon(icon: string) {
  return icon.startsWith(pngPrefix) && canonicalIcon(icon) === icon;
}
