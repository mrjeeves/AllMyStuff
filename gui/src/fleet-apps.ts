// These are data-only packages. Values from a peer and from a file go
// through exactly the same decoder. A package cannot supply JS, HTML,
// commands, file paths, grants, credentials or native invocation names.
export const modes = ["hubs", "ring", "full_mesh"] as const;
export type Mode = (typeof modes)[number];
export type Binding = { host: string; site: string };
export type Definition = {
  format: "ams.app/v1";
  id: string;
  name: string;
  publisher: string;
  requests: Partial<Record<"fleet.name" | "device.name", string>>;
  version: string;
  description: string;
  desktop: "window" | "main-if-open";
  view: "checklist" | "service" | "room";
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
};
export type Invitation = { format: "ams.invite/v1"; type: Share; app: Definition; binding?: Binding };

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
  if (view !== "checklist" && view !== "service" && view !== "room") return invalid("view");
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
  const { app, mode, source, binding, instance } = fields(raw, ["app", "mode", "source", "binding", "instance"]);
  if (instance !== undefined && (typeof instance !== "string" || !/^[a-f0-9-]{36}$/.test(instance)))
    return invalid("installation");
  const entry = readApp(app);
  if (!entry.network.supported.includes(mode as Mode)) return invalid("mode");
  if (source !== "own" && source !== "hosted" && source !== "client" && source !== "copy")
    return invalid("source");
  if ((source === "hosted" || source === "client") && !binding) return invalid("missing server");
  if (binding && entry.view !== "service") return invalid("unexpected server");
  return {
    app: entry,
    mode: mode as Mode,
    source,
    instance,
    binding: binding ? readBinding(binding) : undefined,
  };
}
export function sharePackage(record: Installation, type: Share): Invitation {
  if (record.source === "hosted" || record.source === "client") throw Error("Ask the host to share this app.");
  if (type === "copy") return { format: "ams.invite/v1", type, app: record.app };
  if (!record.binding || record.app.view !== "service") throw Error("Choose a hosted service first.");
  return { format: "ams.invite/v1", type, app: record.app, binding: record.binding };
}
export function parsePackage(text: string): Installation {
  if (new TextEncoder().encode(text).length > maxPackage) throw Error("The app definition exceeds 6 KiB.");
  const raw = JSON.parse(text);
  const invite = raw?.format === "ams.invite/v1" ? fields(raw, ["format", "type", "app", "binding"]) : null;
  const app = readApp(invite ? invite.app : raw);
  if (invite && !(["hosted", "client", "copy"] as unknown[]).includes(invite.type)) return invalid("invitation");
  if (invite?.type === "copy" && invite.binding !== undefined) return invalid("copy includes a server");
  return readInstallation({
    app,
    source: invite ? invite.type : "own",
    binding: invite?.binding,
    mode: app.network.preferred ?? app.network.supported[0],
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
