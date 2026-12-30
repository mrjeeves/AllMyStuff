// Peer and file manifests use the same decoder. Executable page content
// runs only in an opaque sandbox and cannot specify native commands or grants.
export const modes = ["hubs", "ring", "full_mesh"] as const;
export type Mode = (typeof modes)[number];
export type Binding = { host: string; site: string };
export type FolderRef = { host: string; id: string };
export type Client = {
  kind: "browser" | "binary";
  server: boolean;
  alternative?: boolean;
  external?: true;
  liveService?: true;
  desktopOnly?: true;
  hardware?: string;
  url?: string;
  program?: string;
  routes?: string[];
};
export type Slot = { name: string; optional: boolean };
export type Setup = {
  launch: "client" | "manual" | "link" | "service";
  instructions?: string;
  link?: string;
  services: Slot[];
  drives: Slot[];
  apps: { app: Definition; optional: boolean }[];
};
export type Attachments = { services: Binding[]; drives: FolderRef[] };
export type Visibility = "private" | "requestable" | "public";
// Only use when authoring. Missing visibility in saved or received apps stays private.
export const newAppVisibility: Visibility = "requestable";

export function appTags(value:unknown):string[] {
  if (value===undefined) return [];
  if (!Array.isArray(value) || value.length>12) throw Error("Use up to 12 app tags.");
  const seen=new Set<string>(), tags:string[]=[];
  for (const input of value) {
    if (typeof input!=="string" || /[\p{Cc}\p{Cf},]/u.test(input)) throw Error("Invalid app tag.");
    const tag=input.normalize("NFC").trim().replace(/^#+/,"").trim().replace(/\s+/g," ");
    if (!tag || tag.length>32) throw Error("Use 1–32 characters per app tag.");
    const key=tag.toLowerCase();
    if (!seen.has(key)) tags.push(tag);
    seen.add(key);
  }
  return tags;
}
export type Audience = { from: string; to: string };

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

export const appIcon = (def: Definition) => def.icon ?? def.client?.kind ?? (def.page ? "code:lagoon" : def.view);
export const visibilityLabel = (def: Definition) =>
  def.visibility === "public" ? "Public" : def.visibility === "requestable" ? "Requestable" : "Private";
export const mayShare = (record: Installation) =>
  record.source === "own" || record.app.visibility === "public";
export const canMakeMine = (record: Installation) =>
  record.source === "own" || (record.source === "copy" && record.app.visibility === "public");
export const canBundle = (record: Installation, visibility: Visibility) =>
  mayShare(record) &&
  (visibility === "private" || record.app.visibility === "public") &&
  !record.app.setup &&
  !usesServer(record.app) &&
  !record.folder &&
  record.source !== "hosted" &&
  record.source !== "client";
export type AppCredit = { id:string; name:string; version:string; publisher:string };
export type Definition = {
  // Portable credit for the source app. Never use this as proof of identity.
  basedOn?: AppCredit;
  visibility?: Visibility;
  tags?: string[];
  icon?: string;
  setup?: Setup;
  format: "ams.app/v1";
  id: string;
  name: string;
  publisher: string;
  requests: Partial<Record<"fleet.name" | "device.name", string>>;
  version: string;
  description: string;
  desktop: "window" | "main-if-open";
  view: "checklist" | "service" | "room" | "connection" | "page";
  page?: { html: string; multiplayer: boolean; players?: number; dropIn?: boolean; bundle?: BundleRef };
  client?: Client;
  overview: { recent: boolean; attention: boolean; small: string; large: string };
  network: { supported: Mode[]; preferred?: Mode };
  // Omit signal for the built-in MyOwnMesh rendezvous.
  signal?: string;
  stun?: string;
};
export type Share = "hosted" | "client" | "copy";
export type Installation = {
  app: Definition;
  mode: Mode;
  source: Share | "own";
  instance?: string;
  // Installation metadata. Never accepted from an app definition or exported.
  receivedFrom?: string;
  customizedFrom?: string;
  originalSender?: string;
  binding?: Binding;
  folder?: FolderRef;
  attachments?: Attachments;
};
export type Invitation = {
  format: "ams.invite/v1";
  type: Share;
  link?: string;
  app: Definition;
  binding?: Binding;
  folder?: FolderRef;
  attachments?: Attachments;
};

export const modeNames = { hubs: "Hub", ring: "Ring", full_mesh: "Full Mesh" };
export const maxPackage = 6144;
// Binary packages carry a digest in place of inline source. The byte limits
// below apply only to legacy JSON packages and inline Chat invitations.
export type BundleRef = { sha256: string; bytes: number; unpacked: number; files: number };
export const maxPageBytes = 1024 * 1024;
export const maxAppFile = 2 * maxPageBytes + 256 * 1024;
export function contentSize(app: Definition) {
  return artworkSize(app) + (app.page ? new TextEncoder().encode(JSON.stringify(app.page.html)).length - 2 : 0);
}
export function artworkSize(app: Definition) {
  return [app, ...(app.setup?.apps.map((item) => item.app) ?? [])].reduce(
    (n, item) => n + (item.icon?.startsWith(pngPrefix) ? item.icon.length : 0),
    0
  );
}
export const appKey = (id: string) => "app:" + id;
export const appIdPattern = /^[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)*$/;
const invalid = (field: string): never => {
  throw Error("Invalid app " + field);
};
function fields(value: unknown, allowed: string[]): Record<string, unknown> {
  if (
    !value ||
    Array.isArray(value) ||
    typeof value !== "object" ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    invalid("fields");
  return value as Record<string, unknown>;
}
function label(x: unknown, max: number, field: string, optional = false) {
  if (x === undefined && optional) return "";
  if (typeof x !== "string" || x.length > max || /[\p{Cc}\p{Cf}]/u.test(x) || (!optional && !x.trim()))
    return invalid(field);
  return x.trim();
}
function flag(value: unknown) {
  if (value === undefined) return true;
  return typeof value === "boolean" ? value : invalid("overview flag");
}
// Manifests cannot request extra capabilities. This fixed table is shared
// by review, management and the AMS host. All capabilities are app-scoped.
export function appAccess(record: Installation) {
  const setup = record.app.setup;
  const connections = setup
    ? [
        ...setup.services.map((s) => "Connect to " + s.name + (s.optional ? " (optional)" : "")),
        ...setup.drives.map((d) => "Map " + d.name + " as a drive" + (d.optional ? " (optional)" : "")),
        ...setup.apps.map(
          (c) => "Install " + c.app.name + (c.optional ? " (optional)" : "") + " with separate setup"
        ),
      ]
    : [];
  switch (record.app.view) {
    case "page":
      return ["Run the included page in an isolated frame",
        ...(record.app.page?.multiplayer ? ["Play and chat with other players. Voice starts off. AMS keeps your microphone audio out of the game code."] : [])];
    case "checklist":
      return ["Read and edit this app’s fleet checklist"];
    case "room":
      return [
        record.app.signal
          ? "Connect to the displayed coordinator after approval"
          : "Meet through MyOwnMesh in a separate temporary room",
        "Exchange text with admitted room peers",
      ];
    case "connection":
      return [
        ...(offersBrowser(record) ? ["Open the web interface in AMS or your browser"] : []),
        ...(offersBinary(record) ? ["Launch a program you choose on this device"] : []),
        ...(record.binding ? ["Connect to the primary service through Sharing"] : []),
        ...connections,
        ...(record.folder ? ["Open one separately shared folder in Files"] : []),
        ...(record.app.client?.routes?.length
          ? ["Accept Chat links for " + record.app.client.routes.join(", ")]
          : []),
      ];
    case "service":
      return [
        ...(record.source === "hosted"
          ? []
          : ["Save a draft on this device", "Copy that draft when you press Copy"]),
        "Use the approved primary service after confirmation",
        ...connections,
      ];
  }
}

function publicHost(name: string) {
  // Reject literal IPs, single-label names and local namespaces. This is a
  // syntax policy only. The user must still approve and trust the operator.
  return (
    name.length <= 253 &&
    name.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)) &&
    /\.[a-z]{2,}$/i.test(name) &&
    !/\.(local|localhost|internal|lan|home|arpa)$/i.test(name)
  );
}

export const usesServer = (app: Definition) => app.view === "service" || app.client?.server === true;
export const offersBrowser = (record: Installation) =>
  record.app.client?.kind === "browser" || !!record.app.client?.alternative;
export const offersBinary = (record: Installation) =>
  record.source !== "hosted" && !!record.app.client?.program;
export function acceptsServicePage(client: Client | undefined) {
  return !!(
    client?.server &&
    (client.kind === "browser" || client.alternative) &&
    !client.external &&
    !client.liveService
  );
}
export function clientTitle(client: Client) {
  if (client.alternative) return "Website or desktop program with a server";
  if (client.kind === "browser") return client.server ? "Web app on a server" : "Website";
  return client.server ? "Desktop program with a server" : "Desktop program";
}
const routePattern = /^[a-z][a-z0-9_-]{0,31}$/;
export function readClient(value: unknown): Client {
  const c = fields(value, [
    "kind",
    "server",
    "alternative",
    "url",
    "program",
    "routes",
    "external",
    "liveService",
    "desktopOnly",
    "hardware",
  ]);
  const { kind, server, alternative, routes, external, liveService, desktopOnly, hardware } = c;
  const web = kind === "browser" || alternative === true;
  if (
    (kind !== "browser" && kind !== "binary") ||
    typeof server !== "boolean" ||
    (external !== undefined && (external !== true || !web)) ||
    (liveService !== undefined && (liveService !== true || !server || !web)) ||
    (desktopOnly !== undefined && (desktopOnly !== true || !web)) ||
    (alternative !== undefined && (alternative !== true || !server))
  )
    return invalid("client");
  let url: string | undefined;
  if (kind === "browser" && !server) {
    const raw = label(c.url, 512, "website");
    const target = new URL(raw);
    if (
      target.protocol !== "https:" ||
      !publicHost(target.hostname) ||
      target.port ||
      target.username ||
      target.password ||
      /[?#\\]/.test(raw)
    )
      return invalid("website. Use an HTTPS address without credentials, parameters or fragments.");
    url = target.href;
  } else if (c.url !== undefined) return invalid("unexpected website");
  let program: string | undefined;
  if (kind === "binary" || alternative) {
    program = label(c.program, 64, "program name");
    if (/[\\/:]/.test(program)) return invalid("program name. Use a display name only.");
  } else if (c.program !== undefined) return invalid("unexpected program");
  if (
    routes !== undefined &&
    (!Array.isArray(routes) ||
      !routes.length ||
      routes.length > 8 ||
      new Set(routes).size !== routes.length ||
      routes.some((r) => typeof r !== "string" || !routePattern.test(r)))
  )
    return invalid("link names. Use up to eight distinct lowercase names.");
  return {
    kind,
    server,
    alternative,
    ...(external === true ? { external: true as const } : {}),
    ...(liveService === true ? { liveService: true as const } : {}),
    ...(desktopOnly === true ? { desktopOnly: true as const } : {}),
    ...(hardware !== undefined ? { hardware: label(hardware, 96, "required hardware") } : {}),
    url,
    program,
    routes: routes ? [...routes] : undefined,
  };
}

// A service may select only an action already reviewed with the app.
// Do not accept URLs, argument vectors, paths or new resource requests.
export function launchSuggestion(record: Installation, value: unknown) {
  const hint = fields(value, ["app", "launch"]);
  if (record.app.setup?.launch !== "service" || hint.app !== record.app.id)
    return invalid("launcher response");
  if (
    hint.launch === "client" ||
    hint.launch === "manual" ||
    (hint.launch === "link" && record.app.setup.link)
  )
    return hint.launch;
  return invalid("launcher choice");
}
export function appLink(app: Definition, route: string, key = "") {
  if (app.page?.multiplayer && route === "join" && /^\d{9}$/.test(key)) return "ams://app/" + app.id + "/join/" + key;
  if (!app.client?.routes?.includes(route) || (key && !/^[A-Za-z0-9_-]{1,80}$/.test(key))) return "";
  return "ams://app/" + app.id + "/" + route + (key ? "/" + key : "");
}
export function readLink(input: string, app?: Definition) {
  const match =
    /^ams:\/\/app\/([a-z0-9._-]{1,80})\/([a-z][a-z0-9_-]{0,31})(?:\/([A-Za-z0-9_-]{1,80}))?$/.exec(input);
  if (!match || !appIdPattern.test(match[1]) || (app && input !== appLink(app, match[2], match[3]))) return;
  return { id: match[1], path: match[2] + (match[3] ? "/" + match[3] : "") };
}
// Native clients can also define a route named "join". Only an actual
// multiplayer page and its own validated destination are a game invitation.
export function invitedGameRoom(app: Definition, link?: string) {
  if (!app.page?.multiplayer || !link) return;
  return readLink(link, app)?.path.match(/^join\/(\d{9})$/)?.[1];
}
function readSetup(raw: unknown, id: string, client: Client | undefined, view: unknown): Setup {
  if (!client && view !== "service") return invalid("setup");
  const { launch, instructions, link, services, drives, apps } = fields(raw, [
    "launch",
    "instructions",
    "link",
    "services",
    "drives",
    "apps",
  ]);
  if (launch !== "client" && launch !== "manual" && launch !== "service" && launch !== "link")
    return invalid("launcher");
  if (launch === "service" && !client?.server && view !== "service") return invalid("launcher service");
  const bounded = (value: unknown): unknown[] => {
    if (!Array.isArray(value) || value.length > 4) return invalid("setup list (up to four entries)");
    return value;
  };
  const slots = (items: unknown) =>
    bounded(items).map((item) => {
      const s = fields(item, ["name", "optional"]);
      if (typeof s.optional !== "boolean") return invalid("resource requirement");
      return { name: label(s.name, 64, "resource name"), optional: s.optional };
    });
  const ids = new Set([id]);
  const companions = bounded(apps).map((item) => {
    const s = fields(item, ["app", "optional"]);
    // A dependency is a reviewed leaf definition. Never recursively install
    // a dependency tree or import another fleet's bindings and grants.
    if (typeof s.optional !== "boolean" || (s.app as Definition)?.setup !== undefined)
      return invalid("companion app");
    const app = readApp(s.app);
    if (usesServer(app) || ids.has(app.id)) return invalid("duplicate or server-dependent companion");
    ids.add(app.id);
    return { app, optional: s.optional };
  });
  if (
    link !== undefined &&
    (typeof link !== "string" || !companions.some((c) => !c.optional && readLink(link, c.app)))
  )
    return invalid("launcher link. Choose a declared destination in a required companion app.");
  if ((launch === "link" && !link) || (link !== undefined && !["link", "service"].includes(launch)))
    return invalid("launcher link");
  return {
    launch,
    services: slots(services),
    drives: slots(drives),
    apps: companions,
    ...(instructions !== undefined ? { instructions: label(instructions, 240, "launch instructions") } : {}),
    ...(typeof link === "string" ? { link } : {}),
  };
}
export function readApp(raw: unknown): Definition {
  const a = fields(raw, [
    "format",
    "id",
    "name",
    "description",
    "version",
    "publisher",
    "basedOn",
    "requests",
    "desktop",
    "view",
    "page",
    "client",
    "overview",
    "network",
    "signal",
    "stun",
    "setup",
    "visibility",
    "tags",
    "icon",
  ]);
  if (a.visibility !== undefined && a.visibility !== "public" && a.visibility !== "private" && a.visibility !== "requestable")
    return invalid("visibility");
  const tags=appTags(a.tags);
  if (a.icon !== undefined && (typeof a.icon !== "string" || !(iconStyle(a.icon) || customIcon(a.icon))))
    return invalid("icon");
  const requests = fields(a.requests ?? {}, ["fleet.name", "device.name"]);
  for (const key of Object.keys(requests)) label(requests[key], 140, "reason for " + key);
  const id = label(a.id, 80, "id");
  if (a.format !== "ams.app/v1" || !appIdPattern.test(id)) return invalid("format or id");
  let basedOn: AppCredit | undefined;
  if (a.basedOn!==undefined) {
    const base=fields(a.basedOn,["id","name","publisher","version"]);
    const parent=label(base.id,80,"original ID"), version=label(base.version,40,"original version");
    if (!appIdPattern.test(parent) || parent===id || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version))
      return invalid("original app");
    basedOn={id:parent,name:label(base.name,48,"original name"),version,publisher:label(base.publisher,80,"original publisher",true)};
  }
  const view = a.view;
  if (view !== "checklist" && view !== "service" && view !== "room" && view !== "connection" && view !== "page")
    return invalid("view");
  let page: Definition["page"];
  if (view === "page") {
    const p = fields(a.page, ["html", "multiplayer", "players", "dropIn", "bundle"]);
    let bundle: BundleRef | undefined;
    if (p.bundle !== undefined) {
      const b = fields(p.bundle, ["sha256","bytes","unpacked","files"]);
      if (p.html !== "" || typeof b.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(b.sha256) ||
          ![b.bytes,b.unpacked,b.files].every(v => typeof v === "number" && Number.isSafeInteger(v) && v > 0) ||
          Number(b.files) > 65535) return invalid("bundle");
      bundle = {sha256:b.sha256,bytes:Number(b.bytes),unpacked:Number(b.unpacked),files:Number(b.files)};
    }
    if (typeof p.html !== "string" || (!bundle && !p.html.trim()) || p.html.includes("\0") ||
        new TextEncoder().encode(p.html).length > maxPageBytes ||
        (p.multiplayer !== undefined && typeof p.multiplayer !== "boolean") ||
        Object.keys(requests).length || a.setup !== undefined) return invalid("page");
    if (p.players !== undefined && (!p.multiplayer || typeof p.players !== "number" ||
      !Number.isInteger(p.players) || p.players < 2 || p.players > 8)) return invalid("room size");
    if (p.dropIn !== undefined && (typeof p.dropIn !== "boolean" ||
      (p.dropIn && (!p.multiplayer || a.signal !== undefined)))) return invalid("drop-in rooms require built-in multiplayer");
    page = { html: p.html, ...(bundle ? {bundle} : {}), multiplayer: p.multiplayer === true,
      ...(p.dropIn ? { dropIn:true } : {}),
      ...(typeof p.players === "number" ? { players: p.players } : {}) };
  } else if (a.page !== undefined) return invalid("unexpected page");
  const multiplayer = view === "room" || !!page?.multiplayer;
  if (view !== "connection" && a.client !== undefined) return invalid("unexpected client");
  const client = view === "connection" ? readClient(a.client) : undefined;
  const desktop = a.desktop ?? "window";
  if (desktop !== "window" && desktop !== "main-if-open") return invalid("desktop preference");
  const o = fields(a.overview ?? {}, ["recent", "attention", "small", "large"]);
  const network = fields(a.network ?? { supported: view === "room" ? [...modes] : [page?.multiplayer ? "full_mesh" : "hubs"] }, [
    "supported",
    "preferred",
  ]);
  const supported = network.supported;
  if (
    !Array.isArray(supported) ||
    !supported.length ||
    supported.some((m) => !modes.includes(m)) ||
    new Set(supported).size !== supported.length ||
    (network.preferred !== undefined && !supported.includes(network.preferred))
  )
    return invalid("connection modes");
  // Only a room establishes its own peer graph. Services have one host.
  // A checklist uses the existing fleet sync transport.
  if (view !== "room" && (supported.length !== 1 || supported[0] !== (page?.multiplayer ? "full_mesh" : "hubs")))
    return invalid("network for this view");
  let signal: string | undefined;
  if (multiplayer && a.signal !== undefined) {
    const url = new URL(label(a.signal, 384, "signaling address"));
    if (
      (!(url.protocol === "wss:" && publicHost(url.hostname) && !url.port) &&
        !(url.protocol === "ws:" && ["localhost", "127.0.0.1"].includes(url.hostname))) ||
      url.username ||
      url.password ||
      url.hash ||
      url.search
    )
      return invalid("signaling address");
    signal = url.href;
  } else if (a.signal !== undefined) return invalid("signaling address");
  const stun = a.stun === undefined ? undefined : label(a.stun, 260, "STUN address");
  if (
    stun &&
    (!signal || !multiplayer || !/^stun:[a-z0-9.-]+:3478$/i.test(stun) || !publicHost(stun.split(":")[1]))
  )
    return invalid("STUN address");
  const setup = a.setup === undefined ? undefined : readSetup(a.setup, id, client, view);
  if ((a.visibility === "public" || a.visibility === "requestable") && setup?.apps.some((c) => c.app.visibility !== "public"))
    return invalid("companion. A public app can only include public apps.");
  const publisher = label(a.publisher, 80, "publisher", true);
  const version = label(a.version ?? "1.0.0", 40, "version");
  if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version)) return invalid("version");
  return {
    format: "ams.app/v1",
    id,
    publisher,
    ...(basedOn ? {basedOn} : {}),
    requests: { ...requests },
    version,
    name: label(a.name, 48, "name"),
    description: label(a.description, 180, "description", true),
    desktop,
    view,
    ...(page ? {page} : {}),
    client,
    ...(setup ? { setup } : {}),
    ...(a.visibility ? { visibility: a.visibility } : {}),
    ...(tags.length ? {tags} : {}),
    ...(a.icon ? { icon: a.icon } : {}),
    signal,
    stun,
    overview: {
      recent: flag(o.recent),
      attention: flag(o.attention),
      small: label(o.small, 48, "small tile", true),
      large: label(o.large, 120, "large tile", true),
    },
    network: { supported: [...supported], preferred: network.preferred as Mode | undefined },
  };
}
function readBinding(value: unknown) {
  const b = fields(value, ["host", "site"]);
  const host = label(b.host, 256, "host"),
    site = label(b.site, 40, "service");
  if (!/^[a-zA-Z0-9_-]+$/.test(host)) return invalid("host");
  if (!/^tcp:[1-9]\d{0,4}$/.test(site) || Number(site.slice(4)) > 65535) return invalid("service");
  return { host, site };
}
function readFolder(value: unknown) {
  const f = fields(value, ["host", "id"]);
  const host = label(f.host, 256, "folder host"),
    id = label(f.id, 128, "folder id");
  if (!/^[a-zA-Z0-9_-]+$/.test(host) || !/^[a-zA-Z0-9_-]+$/.test(id)) return invalid("folder");
  return { host, id };
}
function readAttachments(
  raw: unknown,
  setup: Setup | undefined,
  binding?: Binding,
  folder?: FolderRef
): Attachments {
  const { services, drives } = fields(raw, ["services", "drives"]);
  if (
    !setup ||
    !Array.isArray(services) ||
    services.length !== setup.services.length ||
    !Array.isArray(drives) ||
    drives.length !== setup.drives.length
  )
    return invalid("connection count");
  const refs = { services: services.map(readBinding), drives: drives.map(readFolder) };
  const keys = [binding, folder, ...refs.services, ...refs.drives]
    .filter(Boolean)
    .map((x) => JSON.stringify(x));
  if (new Set(keys).size !== keys.length)
    return invalid("duplicate resource. Choose each server and folder only once.");
  return refs;
}
export function allRefs(record: Pick<Installation, "binding" | "folder" | "attachments">) {
  return [
    record.binding,
    record.folder,
    ...(record.attachments?.services ?? []),
    ...(record.attachments?.drives ?? []),
  ].filter((r): r is Binding | FolderRef => !!r);
}
export function setupNeedsRefs(app: Definition) {
  return !!(app.setup?.services.length || app.setup?.drives.length);
}
// A compact Chat icon can differ in resolution from the same installed
// artwork. Never replace an installed definition or its icon on this basis.
function comparableDefinition(value: unknown) {
  return JSON.stringify(value, (key, field) =>
    key === "icon" && typeof field === "string" && field.startsWith(pngPrefix) ? "custom-image" : field
  );
}
export function companionState(installed: Installation[], def: Definition) {
  const current = installed.find((r) => r.app.id === def.id);
  if (!current) return "missing";
  return !current.folder &&
    !current.binding &&
    current.source !== "hosted" &&
    comparableDefinition(current.app) === comparableDefinition(def)
    ? "installed"
    : "conflict";
}
export function readInstallation(raw: unknown): Installation {
  const { app, mode, source, binding, instance, folder, attachments, receivedFrom, customizedFrom, originalSender } = fields(raw, [
    "app",
    "mode",
    "source",
    "binding",
    "instance",
    "receivedFrom",
    "customizedFrom",
    "originalSender",
    "folder",
    "attachments",
  ]);
  if (instance !== undefined && (typeof instance !== "string" || !/^[a-f0-9-]{36}$/.test(instance)))
    return invalid("installation");
  const entry = readApp(app);
  if (!entry.network.supported.includes(mode as Mode)) return invalid("mode");
  if (source !== "own" && source !== "hosted" && source !== "client" && source !== "copy")
    return invalid("source");
  if (receivedFrom !== undefined && (source === "own" || typeof receivedFrom !== "string" ||
      !/^[A-Za-z0-9_-]{1,256}$/.test(receivedFrom))) return invalid("app sender");
  if (originalSender !== undefined && (source !== "own" || !entry.basedOn || typeof originalSender !== "string" ||
      !/^[A-Za-z0-9_-]{1,256}$/.test(originalSender))) return invalid("original sender");
  if (customizedFrom !== undefined && (source === "own" || typeof customizedFrom !== "string" ||
      customizedFrom.length > 40 || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(customizedFrom)))
    return invalid("customized version");
  if (
    (source === "hosted" || (source === "client" && (usesServer(entry) || (!folder && !attachments)))) &&
    !binding
  )
    return invalid("missing server");
  if (binding !== undefined && !usesServer(entry)) return invalid("unexpected server");
  if (source === "hosted" && entry.client?.kind === "binary" && !entry.client.alternative)
    return invalid("hosted client");
  const primary = binding !== undefined ? readBinding(binding) : undefined;
  if (folder !== undefined && !entry.client) return invalid("folder");
  const share = folder !== undefined ? readFolder(folder) : undefined;
  if (!attachments && (source === "client" || source === "hosted") && setupNeedsRefs(entry))
    return invalid("missing connections");
  if (attachments !== undefined && !setupNeedsRefs(entry)) return invalid("unexpected connections");
  return {
    app: entry,
    mode: mode as Mode,
    source,
    instance,
    ...(receivedFrom ? { receivedFrom: receivedFrom as string } : {}),
    ...(originalSender ? { originalSender: originalSender as string } : {}),
    ...(customizedFrom ? { customizedFrom: customizedFrom as string } : {}),
    binding: primary,
    ...(attachments !== undefined
      ? { attachments: readAttachments(attachments, entry.setup, primary, share) }
      : {}),
    folder: share,
  };
}
// Retain both wire formats for services with a choice of client. A copy
// never carries service or drive bindings, even for an incomplete setup.
export function deliveryOptions(record: Installation, own: (id: string) => boolean): Share[] {
  if (!mayShare(record)) return [];
  if (record.source === "hosted" || record.source === "client") return [record.source];
  const refs = allRefs(record);
  if (!refs.length || (usesServer(record.app) && !record.binding) ||
      (setupNeedsRefs(record.app) && !record.attachments) || !refs.every(ref => own(ref.host))) return ["copy"];
  if (record.binding && (!record.app.client || offersBrowser(record))) {
    if (!record.app.client) return ["hosted", "client", "copy"];
    return record.app.client.program ? ["client", "hosted", "copy"] : ["hosted", "copy"];
  }
  return ["client", "copy"];
}

export function sharePackage(record: Installation, type: Share): Invitation {
  if (!mayShare(record)) throw Error("Only the creator can share a private app.");
  if ((record.source === "hosted" || record.source === "client") && type !== record.source)
    throw Error("Forward this public app with its original connection.");
  if (type === "copy") return { format: "ams.invite/v1", type, app: record.app };
  if (type === "hosted" && record.app.client && !offersBrowser(record))
    throw Error("This app requires an installed client.");
  if (setupNeedsRefs(record.app) && !record.attachments)
    throw Error("Choose the connections in App settings first.");
  if (type === "client" && !usesServer(record.app) && (record.folder || record.attachments))
    return {
      format: "ams.invite/v1",
      type,
      app: record.app,
      folder: record.folder,
      ...(record.attachments ? { attachments: record.attachments } : {}),
    };
  if (!record.binding || !usesServer(record.app)) throw Error("Choose a hosted service first.");
  return {
    format: "ams.invite/v1",
    type,
    app: record.app,
    binding: record.binding,
    ...(record.attachments ? { attachments: record.attachments } : {}),
    ...(record.folder ? { folder: record.folder } : {}),
  };
}
// One ordinary encrypted Chat message. Invitations without a link retain the original wire format.
// No link handler is registered with the OS. Opening the card only starts review.
export function chatInvitation(invite: Invitation, audience?: Audience) {
  if (invite.app.visibility !== "public" && !audience)
    throw Error("Choose a fleet for this private invitation.");
  const json = JSON.stringify({ ...invite, audience });
  parsePackageBody(json, true);
  return "AMS app · " + invite.app.name + "\n" + json;
}
export function readChatInvitation(message: string) {
  if (!message.startsWith("AMS app · ")) return;
  try {
    return parseCard(message, true);
  } catch {
    return undefined;
  }
}
export function audienceMatches(card: { audience?: Audience }, author: string, mine: Set<string>, group: boolean) {
  if (!card.audience) return true; // Public cards and previously delivered legacy cards.
  const { from, to } = card.audience;
  return !group && from === author && (mine.has(to) || mine.has(from));
}
export function privateCard(text: string) {
  const card = readAppCard(text);
  return !!card && card.app.visibility !== "public";
}
export type Parcel = {
  format: "ams.package/v1";
  app: { id: string; name: string; version?: string; visibility: Visibility };
  room?: string;
  size: number;
  sha256: string;
  audience?: Audience;
};
// A parcel header is only a preview. There is no page to install or launch
// until the original attachment has been fetched and verified.
export function readParcel(text: string): Parcel | undefined {
  if (!text.startsWith("AMS app · ") || text.length > maxPackage) return;
  try {
    const header = JSON.parse(text.slice(text.indexOf("\n") + 1));
    if (header?.format !== "ams.package/v1") return;
    if (header.room !== undefined && (typeof header.room !== "string" || !/^\d{9}$/.test(header.room))) return;
    const { app, size, sha256, audience } = header;
    if (app?.version !== undefined && (typeof app.version !== "string" || app.version.length > 40 ||
        !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(app.version))) return;
    if (!Number.isSafeInteger(size) || size < 1 || typeof sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(sha256) || !appIdPattern.test(label(app.id,80,"id")) ||
        text.split("\n",1)[0] !== "AMS app · " + label(app.name,48,"name")) return;
    if (app.visibility === "private" || app.visibility === "requestable") {
      if (![audience?.from, audience?.to].every(v => typeof v === "string" && /^[a-zA-Z0-9_-]{1,256}$/.test(v))) return;
    } else if (app.visibility !== "public" || audience !== undefined) return;
    return header;
  } catch { return; }
}
export const readAppCard = (text: string) => readChatInvitation(text) ?? readParcel(text);
export function appCardPreview(text: string, thread = false) {
  const card = readAppCard(text);
  if (!card) return;
  const room = "format" in card ? card.room : invitedGameRoom(card.app, card.link);
  if (room) return "Game invite · " + card.app.name;
  return (thread ? "AMS app · " : "") + card.app.name;
}
export function readAttachedApp(body: string) {
  const entry = parsePackageBody(body, "attachment", true);
  if (entry.source !== "copy" || !entry.app.page || (!entry.audience && entry.app.visibility !== "public"))
    return invalid("attached page");
  return entry;
}
// A destination and the intended audience belong to the message only.
export type AppReview = Installation & { link?: string; audience?: Audience };
function parseCard(text: string, chat: boolean) {
  const split = text.indexOf("\n");
  if (split < 0 || split > 60) return invalid("invitation");
  const entry = parsePackageBody(text.slice(split + 1), chat, true);
  if (entry.source === "own" || text.slice(10, split) !== entry.app.name) return invalid("invitation");
  return entry;
}
export function parsePackage(text: string): AppReview {
  return text.startsWith("AMS app · ") ? parseCard(text, false) : parsePackageBody(text, false);
}
function parsePackageBody(text: string, chat: boolean | "attachment", card = false): AppReview {
  const length = new TextEncoder().encode(text).length;
  if (length > (chat === true ? maxPackage : maxAppFile)) throw Error("The app package is too large.");
  const raw = JSON.parse(text);
  const invite =
    raw?.format === "ams.invite/v1"
      ? fields(raw, ["format", "type", "app", "binding", "folder", "link", "attachments", "audience"])
      : null;
  if (card && !invite) return invalid("invitation");
  const app = readApp(invite ? invite.app : raw);
  if (chat === true && app.page?.bundle) return invalid("package attachment required");
  if (length - contentSize(app) > maxPackage) throw Error("App metadata exceeds 6 KiB.");
  let audience: Audience | undefined;
  if (invite && (invite.audience !== undefined || app.visibility === "private" || app.visibility === "requestable")) {
    if (!chat || app.visibility === "public")
      return invalid("invitation. Open the private card in its original Chat.");
    const ids = fields(invite.audience, ["from", "to"]);
    const from = label(ids.from, 256, "sender"),
      to = label(ids.to, 256, "recipient");
    if (![from, to].every((v) => /^[a-zA-Z0-9_-]+$/.test(v))) return invalid("audience");
    audience = { from, to };
  }
  if (invite && !(["hosted", "client", "copy"] as unknown[]).includes(invite.type))
    return invalid("invitation");
  if (
    invite?.type === "copy" &&
    (invite.binding !== undefined || invite.folder !== undefined || invite.attachments !== undefined)
  )
    return invalid("copy includes a server or folder");
  const record = readInstallation({
    app,
    source: invite ? invite.type : "copy",
    binding: invite?.binding,
    folder: invite?.folder,
    attachments: invite?.attachments,
    mode: app.network.preferred ?? app.network.supported[0],
  });
  const result = audience ? { ...record, audience } : record;
  if (invite?.link === undefined) return result;
  if (typeof invite.link !== "string" || !readLink(invite.link, app)) return invalid("destination");
  return { ...result, link: invite.link };
}

// Both records have already been normalized by the decoder. The recipient's
// network preference, installation ID and local permission choices stay local.
export function sameInvitation(current: Installation, incoming: Installation) {
  const signature = (r: Installation) => {
    const { requests, ...definition } = r.app;
    return comparableDefinition([
      definition,
      requests["fleet.name"],
      requests["device.name"],
      r.binding,
      r.folder,
      r.attachments,
    ]);
  };
  return (
    (current.source === incoming.source || current.source === "own") &&
    signature(current) === signature(incoming.source === "copy"
      ? { ...incoming, binding: current.binding, folder: current.folder, attachments: current.attachments }
      : incoming)
  );
}

// Versions have already passed readApp. Compare numeric components without
// rounding long numbers. A final release follows all its pre-releases.
export function compareVersions(a: string, b: string) {
  const parts = (v: string) => {
    const dash = v.indexOf("-");
    return [v.slice(0, dash < 0 ? v.length : dash).split("."), dash < 0 ? [] : v.slice(dash + 1).split(".")];
  };
  const [release, pre] = parts(a), [other, prior] = parts(b);
  const compare = (x: string, y: string) => {
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return BigInt(x) > BigInt(y) ? 1 : BigInt(x) < BigInt(y) ? -1 : 0;
    if (nx !== ny) return nx ? -1 : 1;
    return x === y ? 0 : x < y ? -1 : 1;
  };
  for (let i = 0; i < 3; i++) {
    const order = compare(release[i], other[i]);
    if (order) return order;
  }
  if (!pre.length || !prior.length) return Number(!pre.length) - Number(!prior.length);
  for (let i = 0; i < Math.min(pre.length,prior.length); i++) {
    const order = compare(pre[i], prior[i]);
    if (order) return order;
  }
  return pre.length - prior.length;
}

export function nextVersion(version: string) {
  const [release, suffix] = version.split("-");
  if (suffix) return release;
  const [major, minor, patch] = release.split(".");
  return major + "." + minor + "." + (BigInt(patch) + BigInt(1));
}

export type MineOptions = {
  name?:string; publisher?:string; visibility?:string; desktop?:string; tags?:string; icon?:string;
};

export function myAppName(name:string) {
  return ("My "+name).slice(0,48).replace(/[\uD800-\uDBFF]$/,"").trim();
}

// Start a new original from portable content only. New ID and instance keep
// saves, multiplayer rooms, setup, widgets and future updates independent.
export function makeMine(source:Installation, options:MineOptions={}) {
  if (!canMakeMine(source)) throw Error("Choose your own app or a public, independent copy.");
  const {app}=source;
  const mode=app.network.preferred??app.network.supported[0];
  return readInstallation({
    source:"own", mode, originalSender:source.receivedFrom,
    app:{
      ...app, id:"local."+crypto.randomUUID(),version:"1.0.0",
      name:options.name??myAppName(app.name),publisher:options.publisher??"",
      visibility:options.visibility??newAppVisibility,
      desktop:options.desktop??"window",
      tags:options.tags===undefined ? app.tags : options.tags.split(",").map(t=>t.trim()).filter(Boolean),
      icon:options.icon===undefined ? app.icon : options.icon||undefined,
      basedOn:{id:app.id,name:app.name,version:source.customizedFrom??app.version,publisher:app.publisher}
    }
  });
}

// Slot names and order matter. Never silently point a new requirement at
// an old folder or service simply because it occupies the same position.
export function replaceDefinition(previous: Installation, def: Definition) {
  if (previous.source==="own" && previous.app.basedOn)
    def={...def,basedOn:previous.app.basedOn};
  const slots = (d: Definition) => JSON.stringify([d.setup?.services, d.setup?.drives]);
  return readInstallation({
    ...previous, app: def,
    mode: def.network.supported.includes(previous.mode) ? previous.mode : def.network.preferred ?? def.network.supported[0],
    binding: usesServer(def) ? previous.binding : undefined,
    folder: def.client ? previous.folder : undefined,
    attachments: slots(def) === slots(previous.app) ? previous.attachments : undefined,
  });
}

export function planSharedUpdate(current: Installation, incoming: Installation): Installation {
  if (current.source === "own") throw Error("You own this app. A shared copy can’t replace your original.");
  if (incoming.app.id !== current.app.id || incoming.source !== current.source ||
      incoming.app.view !== current.app.view || current.app.client?.kind !== incoming.app.client?.kind)
    throw Error("This ID belongs to a different app or installation type.");
  if (current.receivedFrom && current.receivedFrom !== incoming.receivedFrom)
    throw Error("Open an update from the original sender in Chat.");
  const order = compareVersions(incoming.app.version, current.customizedFrom ?? current.app.version);
  if (order < 0) throw Error("You already have a newer version of this app.");
  if (!order) throw Error("This version has different contents. Ask the sender for a newer version.");
  const updated = current.source === "copy" ? replaceDefinition(current, incoming.app) : incoming;
  return readInstallation({
    ...updated, instance: current.instance, receivedFrom: incoming.receivedFrom,
    customizedFrom: undefined,
    mode: updated.app.network.supported.includes(current.mode) ? current.mode : updated.mode,
  });
}

// Undirected logical edges for already admitted room participants. Input
// order is assigned by the coordinator, not by each client's local clock.
export function neighbors(members: string[], me: string, mode: Mode): string[] {
  const i = members.indexOf(me),
    n = members.length;
  if (i < 0) return [];
  return members.filter((peer, j) => {
    if (i === j || peer === me) return false;
    if (mode === "hubs") return i === 0 || j === 0;
    const d = Math.abs(i - j);
    return mode === "full_mesh" || Math.min(d, n - d) <= 2;
  });
}
