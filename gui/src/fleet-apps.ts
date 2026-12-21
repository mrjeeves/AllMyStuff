// These are data-only packages. Values from a peer and from a file go
// through exactly the same decoder. A package cannot supply JS, HTML,
// commands, file paths, grants, credentials or native invocation names.
export const modes = ["hubs", "ring", "full_mesh"] as const;
export type Mode = (typeof modes)[number];
export type Binding = { host: string; site: string };
export type FolderRef = { host: string; id: string };
export type Client = {
  kind: "browser" | "binary";
  server: boolean;
  alternative?: boolean;
  external?: true;
  url?: string;
  program?: string;
  routes?: string[];
};
export type Definition = {
  format: "ams.app/v1";
  id: string;
  name: string;
  publisher: string;
  requests: Partial<Record<"fleet.name" | "device.name", string>>;
  version: string;
  description: string;
  desktop: "window" | "main-if-open";
  view: "checklist" | "service" | "room" | "connection";
  client?: Client;
  overview: { recent: boolean; attention: boolean; small: string; large: string };
  network: { supported: Mode[]; preferred?: Mode };
  // Public rooms require a separately operated signaling endpoint.
  signal?: string;
  stun?: string;
};
export type Share = "hosted" | "client" | "copy";
export type Installation = {
  app: Definition;
  mode: Mode;
  source: Share | "own";
  instance?: string;
  binding?: Binding;
  folder?: FolderRef;
};
export type Invitation = {
  format: "ams.invite/v1";
  type: Share;
  link?: string;
  app: Definition;
  binding?: Binding;
  folder?: FolderRef;
};

export const modeNames = { hubs: "Hub", ring: "Ring", full_mesh: "Full Mesh" };
export const maxPackage = 6144;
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
  switch (record.app.view) {
    case "checklist":
      return ["Read and edit this app’s fleet checklist"];
    case "room":
      return ["Connect to the displayed coordinator after approval", "Exchange text with admitted room peers"];
    case "connection":
      return [
        ...(offersBrowser(record) ? ["Open the web interface in AMS or your browser"] : []),
        ...(offersBinary(record) ? ["Launch a program you choose on this device"] : []),
        ...(record.binding ? ["Use one service after approval"] : []),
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
        "Use one approved service after confirmation",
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
export const offersBinary = (record: Installation) => record.source !== "hosted" && !!record.app.client?.program;
export function clientTitle(client: Client) {
  const name = client.kind === "browser" ? "Browser" : "Binary";
  return client.server ? (client.alternative ? "Browser or binary" : name) + " client + binary server" : name;
}
const routePattern = /^[a-z][a-z0-9_-]{0,31}$/;
function readClient(value: unknown): Client {
  const c = fields(value, ["kind", "server", "alternative", "url", "program", "routes", "external"]);
  const { kind, server, alternative, routes, external } = c;
  if (
    (kind !== "browser" && kind !== "binary") ||
    typeof server !== "boolean" ||
    (external !== undefined && (external !== true || (kind !== "browser" && !alternative))) ||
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
    url,
    program,
    routes: routes ? [...routes] : undefined,
  };
}

export function appLink(app: Definition, route: string, key = "") {
  if (!app.client?.routes?.includes(route) || (key && !/^[A-Za-z0-9_-]{1,80}$/.test(key))) return "";
  return "ams://app/" + app.id + "/" + route + (key ? "/" + key : "");
}
export function readLink(input: string, app?: Definition) {
  const match = /^ams:\/\/app\/([a-z0-9._-]{1,80})\/([a-z][a-z0-9_-]{0,31})(?:\/([A-Za-z0-9_-]{1,80}))?$/.exec(
    input
  );
  if (!match || !appIdPattern.test(match[1]) || (app && input !== appLink(app, match[2], match[3]))) return;
  return { id: match[1], path: match[2] + (match[3] ? "/" + match[3] : "") };
}
export function readApp(raw: unknown): Definition {
  const a = fields(raw, [
    "format",
    "id",
    "name",
    "description",
    "version",
    "publisher",
    "requests",
    "desktop",
    "view",
    "client",
    "overview",
    "network",
    "signal",
    "stun",
  ]);
  const requests = fields(a.requests ?? {}, ["fleet.name", "device.name"]);
  for (const key of Object.keys(requests)) label(requests[key], 140, "reason for " + key);
  const id = label(a.id, 80, "id");
  if (a.format !== "ams.app/v1" || !appIdPattern.test(id)) return invalid("format or id");
  const view = a.view;
  if (view !== "checklist" && view !== "service" && view !== "room" && view !== "connection")
    return invalid("view");
  if (view !== "connection" && a.client !== undefined) return invalid("unexpected client");
  const client = view === "connection" ? readClient(a.client) : undefined;
  const desktop = a.desktop ?? "window";
  if (desktop !== "window" && desktop !== "main-if-open") return invalid("desktop preference");
  const o = fields(a.overview ?? {}, ["recent", "attention", "small", "large"]);
  const network = fields(a.network ?? { supported: view === "room" ? [...modes] : ["hubs"] }, [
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
  if (view !== "room" && (supported.length !== 1 || supported[0] !== "hubs"))
    return invalid("network for this view");
  let signal: string | undefined;
  if (view === "room") {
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
  if (stun && (view !== "room" || !/^stun:[a-z0-9.-]+:3478$/i.test(stun) || !publicHost(stun.split(":")[1])))
    return invalid("STUN address");
  const publisher = label(a.publisher, 80, "publisher", true);
  const version = label(a.version ?? "1.0.0", 40, "version");
  if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(version)) return invalid("version");
  return {
    format: "ams.app/v1",
    id,
    publisher,
    requests: { ...requests },
    version,
    name: label(a.name, 48, "name"),
    description: label(a.description, 180, "description", true),
    desktop,
    view,
    client,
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
export function readInstallation(raw: unknown): Installation {
  const { app, mode, source, binding, instance, folder } = fields(raw, [
    "app",
    "mode",
    "source",
    "binding",
    "instance",
    "folder",
  ]);
  if (instance !== undefined && (typeof instance !== "string" || !/^[a-f0-9-]{36}$/.test(instance)))
    return invalid("installation");
  const entry = readApp(app);
  if (!entry.network.supported.includes(mode as Mode)) return invalid("mode");
  if (source !== "own" && source !== "hosted" && source !== "client" && source !== "copy")
    return invalid("source");
  if ((source === "hosted" || (source === "client" && (usesServer(entry) || !folder))) && !binding)
    return invalid("missing server");
  if (binding !== undefined && !usesServer(entry)) return invalid("unexpected server");
  if (source === "hosted" && entry.client?.kind === "binary" && !entry.client.alternative)
    return invalid("hosted client");
  let share: FolderRef | undefined;
  if (folder !== undefined) {
    const f = fields(folder, ["host", "id"]);
    const host = label(f.host, 256, "folder host"),
      id = label(f.id, 128, "folder id");
    if (!entry.client || !/^[a-zA-Z0-9_-]+$/.test(host) || !/^[a-zA-Z0-9_-]+$/.test(id)) return invalid("folder");
    share = { host, id };
  }
  return {
    app: entry,
    mode: mode as Mode,
    source,
    instance,
    binding: binding !== undefined ? readBinding(binding) : undefined,
    folder: share,
  };
}
export function sharePackage(record: Installation, type: Share): Invitation {
  if (record.source === "hosted" || record.source === "client") throw Error("Ask the host to share this app.");
  if (type === "copy") return { format: "ams.invite/v1", type, app: record.app };
  if (type === "hosted" && record.app.client && !offersBrowser(record))
    throw Error("This app requires an installed client.");
  if (type === "client" && !usesServer(record.app) && record.folder)
    return { format: "ams.invite/v1", type, app: record.app, folder: record.folder };
  if (!record.binding || !usesServer(record.app)) throw Error("Choose a hosted service first.");
  return {
    format: "ams.invite/v1",
    type,
    app: record.app,
    binding: record.binding,
    ...(record.folder ? { folder: record.folder } : {}),
  };
}
// One ordinary encrypted Chat message. Invitations without a link retain the original wire format.
// No link handler is registered with the OS. Opening the card only starts review.
export function chatInvitation(invite: Invitation) {
  const json = JSON.stringify(invite);
  parsePackage(json);
  return "AMS app · " + invite.app.name + "\n" + json;
}
export function readChatInvitation(message: string) {
  if (!message.startsWith("AMS app · ")) return;
  try {
    const entry = parsePackage(message);
    if (entry.source !== "own") return entry;
  } catch {
    /* Leave malformed messages as regular text. */
  }
  return undefined;
}
// A destination belongs to this message, never to the fleet installation.
export type AppReview = Installation & { link?: string };
export function parsePackage(text: string): AppReview {
  if (text.startsWith("AMS app · ")) {
    const split = text.indexOf("\n");
    if (split < 0 || split > 60) return invalid("invitation");
    const entry = parsePackageBody(text.slice(split + 1));
    if (entry.source === "own" || text.slice(10, split) !== entry.app.name) return invalid("invitation");
    return entry;
  }
  return parsePackageBody(text);
}
function parsePackageBody(text: string): AppReview {
  if (new TextEncoder().encode(text).length > maxPackage) throw Error("The app definition exceeds 6 KiB.");
  const raw = JSON.parse(text);
  const invite =
    raw?.format === "ams.invite/v1" ? fields(raw, ["format", "type", "app", "binding", "folder", "link"]) : null;
  const app = readApp(invite ? invite.app : raw);
  if (invite && !(["hosted", "client", "copy"] as unknown[]).includes(invite.type)) return invalid("invitation");
  if (invite?.type === "copy" && (invite.binding !== undefined || invite.folder !== undefined))
    return invalid("copy includes a server or folder");
  const record = readInstallation({
    app,
    source: invite ? invite.type : "own",
    binding: invite?.binding,
    folder: invite?.folder,
    mode: app.network.preferred ?? app.network.supported[0],
  });
  if (invite?.link === undefined) return record;
  if (typeof invite.link !== "string" || !readLink(invite.link, app)) return invalid("destination");
  return { ...record, link: invite.link };
}

// Both records have already been normalized by the decoder. The recipient's
// network preference, installation ID and local permission choices stay local.
export function sameInvitation(current: Installation, incoming: Installation) {
  const signature = (r: Installation) => {
    const { requests, ...definition } = r.app;
    return JSON.stringify([definition, requests["fleet.name"], requests["device.name"], r.binding, r.folder]);
  };
  return (
    (current.source === incoming.source || current.source === "own") && signature(current) === signature(incoming)
  );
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
