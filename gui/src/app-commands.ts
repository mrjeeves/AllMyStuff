// The CLI supplies app IDs, UTF-8 packages and resource selectors only.
// Keep validation, storage, delivery, approvals and launch in Home's session.
import { Channel, invoke } from "@tauri-apps/api/core";
import { app } from "./store.svelte";
import { deviceLock } from "./device-lock.svelte";
import { catalog } from "./ui/tasks/catalog";
import { appServers, serviceBinding } from "./app-host";
import { sharedFolders } from "./app-folders";
import type { AppLibrary } from "./app-library.svelte";
import { permissions } from "./app-permissions.svelte";
import { appRequests, decision, subject, type Permission } from "./app-permissions";
import { appReadiness } from "./app-readiness";
import { launchUserApp } from "./user-app-launch";
import {
  allRefs, appAccess, artworkSize, canBundle, chatInvitation, companionState, deliveryOptions, maxPackage,
  offersBinary, parsePackage, readInstallation, readLink, sharePackage, usesServer, type Installation, type Definition,
} from "./fleet-apps";
import { compactInvitation } from "./app-icon-file";
import { appRecipients, deliverAppMessage, planAppShare, privateAudience } from "./app-sharing";

type Request = {
  op: string; id?: string; package?: string; "dry-run"?: boolean; yes?: boolean;
  service?: string; "extra-service"?: string[]; drive?: string[]; folder?: string;
  fleet?: string; mode?: string; grant?: boolean; link?: string; allow?: Permission[]; connect?: boolean;
};

const resources = () => catalog([]);
const choices = (record: Installation) => deliveryOptions(record, host => app.isMyDevice(host));

function directory() {
  const services = appServers(resources()).flatMap(item => {
    const ref = serviceBinding(item);
    return ref ? [{ key: ref.host + ":" + ref.site, label: item.title, detail: item.detail, ref }] : [];
  });
  return { services, folders: sharedFolders() };
}

function fleets() {
  return appRecipients().filter(row => row.kind === "fleet" && row.key !== "own")
    .map(row => ({ key: row.key, label: row.title, verified: !!privateAudience(row), row }));
}

function select<T extends { key: string; label: string }>(rows: T[], selector: string, kind: string) {
  const key = rows.find(row => row.key === selector);
  if (key) return key;
  const matches = rows.filter(row => row.label.toLowerCase() === selector.toLowerCase());
  if (matches.length !== 1) throw Error((matches.length ? "Ambiguous " : "Unknown ") + kind + ". Use an exact key from apps " +
    (kind === "fleet" ? "fleets" : "resources") + ".");
  return matches[0];
}

function bind(entry: Installation, request: Request) {
  const { service, folder, "extra-service": extras, drive } = request;
  if (!service && !folder && !extras && !drive) {
    if (request.op === "bind") throw Error("Specify a service, folder or setup slot.");
    return entry;
  }
  if (entry.source === "hosted" || entry.source === "client")
    throw Error("This invitation keeps its original host and connections.");
  const rows = directory();
  const server = (s: string) => select(rows.services, s, "service").ref;
  const share = (s: string) => select(rows.folders, s, "folder").ref;
  const attachments = extras || drive ? {
    services: extras?.map(server) ?? entry.attachments?.services ?? [],
    drives: drive?.map(share) ?? entry.attachments?.drives ?? [],
  } : entry.attachments;
  return readInstallation({
    ...entry,
    binding: service ? server(service) : entry.binding,
    folder: folder ? share(folder) : entry.folder,
    attachments,
  });
}

function original(text: string, previous?: Installation) {
  if (JSON.parse(text)?.format !== "ams.app/v1") throw Error("Expected an original ams.app/v1 definition.");
  const { app: def, mode } = parsePackage(text);
  if (!previous) return readInstallation({ app: def, mode, source: "own" });
  if (previous.app.id !== def.id || previous.source !== "own")
    throw Error("Update requires your own original with the same ID.");
  // Do not silently assign an existing drive to a different setup slot.
  const slots = (d: Definition) => JSON.stringify([d.setup?.services, d.setup?.drives]);
  return readInstallation({
    ...previous, app: def,
    mode: def.network.supported.includes(previous.mode) ? previous.mode : mode,
    binding: usesServer(def) ? previous.binding : undefined,
    folder: def.client ? previous.folder : undefined,
    attachments: slots(def) === slots(previous.app) ? previous.attachments : undefined,
  });
}

function describe(entry: Installation, library: AppLibrary) {
  const key = subject(entry, app.localId, app.fleetNetworkId);
  const state = (p: Permission) => decision(permissions.preferences, entry, key, p);
  return {
    record: entry, access: appAccess(entry), delivery: choices(entry),
    permissions: appRequests(entry, !!app.fleetNetworkId).map(permission => ({ permission, state: state(permission) })),
    issues: appReadiness(entry, resources(), p => state(p) === "allow", false, library.installed),
  };
}

async function share(record: Installation, req: Request, current: () => boolean) {
  if (!req.fleet || !["use-mine", "run-their-own"].includes(req.mode ?? ""))
    throw Error("Choose a fleet and sharing mode.");
  const target = select(fleets(), req.fleet, "fleet");
  const type = choices(record).find(option => (option === "copy") === (req.mode === "run-their-own"));
  if (!type) throw Error("Sharing mode unavailable. Check the app’s origin, visibility and connections.");
  if (req.grant && (type === "copy" || (!req["dry-run"] && !req.yes)))
    throw Error("Only a confirmed service invitation can grant access.");
  const invitation = sharePackage(record, type);
  const audience = record.app.visibility === "public" ? undefined : privateAudience(target.row);
  if (record.app.visibility !== "public" && !audience) throw Error("Private apps need a verified fleet chat.");
  const text = chatInvitation(await compactInvitation(invitation, audience), audience);
  const valid = () => {
    if (!current() || !choices(record).includes(type)) return false;
    const next = select(fleets(), req.fleet!, "fleet");
    return next.key === target.key && next.label === target.label &&
      (!audience || JSON.stringify(privateAudience(next.row)) === JSON.stringify(audience));
  };
  if (!valid()) throw Error("The invitation changed. Review again.");
  const plan = () => planAppShare(record, type, select(fleets(), target.key, "fleet").row);
  const review = req.grant ? plan() : undefined;
  if (!req["dry-run"]) {
    try {
      await deliverAppMessage(target.row, text, valid, review, plan);
    } catch (e) {
      if (review) throw Error("Send incomplete. Check Sharing before retrying. Access may have been saved. " + String(e));
      throw e;
    }
  }
  return { id: record.app.id, fleet: target.key, recipient: target.label, delivery: type,
    resources: allRefs(invitation), grants: review?.scopes.filter(s => !s.existing) ?? [], sent: !req["dry-run"] };
}

function accessible(library: AppLibrary) {
  return library.ready && !library.error && !deviceLock.locked && library.policy === deviceLock.policy &&
    library.securityScope === (app.fleetNetworkId ?? "");
}

export async function appCommand(library: AppLibrary, req: Request) {
  if (!accessible(library)) throw Error("Unlock AMS and wait for the current fleet to finish loading.");
  const preview = req["dry-run"] === true;
  const { op } = req;
  const fleet = app.fleetNetworkId, device = app.localId;
  const active = () => accessible(library) && fleet === app.fleetNetworkId && device === app.localId;
  const find = (id?: string) => library.installed.find(entry => entry.app.id === id);
  if (op === "list") return library.installed.map(entry => {
    const { id, name, version, view, visibility } = entry.app;
    return { id, name, version, view, visibility: visibility ?? "private", source: entry.source, delivery: choices(entry) };
  });
  if (op === "resources") return directory();
  if (op === "fleets") return fleets().map(({ key, label, verified }) => ({ key, label, verified }));
  if (op === "validate" || op === "install" || op === "create") {
    if (!req.package) throw Error("Missing package.");
    const { audience: _audience, link, ...parsed } = op === "create" ? { ...original(req.package), link: undefined, audience: undefined } : parsePackage(req.package);
    const entry = bind(parsed, req);
    const id = entry.app.id;
    if (op === "validate") return { ...describe(entry, library), link, installed: !!find(id) };
    if (new TextEncoder().encode(JSON.stringify(entry)).length - artworkSize(entry.app) > maxPackage)
      throw Error("This setup is too large. Include fewer companion apps.");
    const { changes } = library.planInstall(entry);
    if (preview) return { ...describe(entry, library), installing: changes.map(c => c.id) };
    const instance = await library.install(entry);
    const saved = find(id);
    if (!active() || !saved || saved.instance !== instance)
      throw Error("Installation changed. Inspect the app before retrying.");
    return { ...describe(saved, library), installed: true };
  }
  const record = find(req.id);
  if (!record) throw Error("Unknown app ID. Run apps list.");
  const current = () => active() && find(req.id) === record;
  if (op === "inspect") return describe(record, library);
  if (op === "program") {
    if (!offersBinary(record) || !record.instance) throw Error("This app has no installed desktop client.");
    if (!preview && !req.yes) throw Error("Confirm the trusted program with --yes.");
    return { subject: subject(record, app.localId, app.fleetNetworkId) };
  }
  if (op === "share") return share(record, req, current);
  if (op === "remove") {
    if (!preview) {
      if (!req.yes) throw Error("Confirm fleet removal with --yes.");
      await library.remove(record.app.id);
      if (!active() || find(req.id)) throw Error("Removal could not be verified. Inspect the fleet.");
    }
    return { id: record.app.id, name: record.app.name, removed: !preview, retained: ["data", "grants"] };
  }
  if (op === "bind" || op === "update") {
    const next = op === "bind" ? bind(record, req) : original(req.package ?? "", record);
    if (op === "update") {
      for (const { app: companion } of next.app.setup?.apps ?? []) {
        const source = find(companion.id);
        if (!source || !canBundle(source, next.app.visibility ?? "private") ||
            companionState([source], companion) !== "installed")
          throw Error("Install and verify the companion first: " + companion.name);
      }
    }
    if (!preview) {
      await library.save(next);
      if (!active() || JSON.stringify(find(req.id)) !== JSON.stringify(next))
        throw Error("App changed. Inspect it before retrying.");
    }
    return { ...describe(next, library), previous: record, saved: !preview };
  }
  if (op === "launch") {
    if (req.link && !readLink(req.link, record.app)) throw Error("Invalid app link.");
    const info = describe(record, library);
    const once: Partial<Record<Permission, boolean>> = {};
    for (const p of req.allow ?? []) {
      const row = info.permissions.find(r => r.permission === p);
      if (!row || row.state === "deny") throw Error("Permission blocked or not requested: " + p);
      if (row.state === "ask") once[p] = true;
    }
    if (preview) {
      const allowed = (p: Permission) => !!once[p] || info.permissions.some(r => r.permission === p && r.state === "allow");
      return { ...info, once, connect: !!req.connect,
        issues: appReadiness(record, resources(), allowed, !!req.connect, library.installed) };
    }
    const launched = await launchUserApp(library, record, resources, req.link,
      Object.keys(once).length ? once : undefined, { current, connect: !!req.connect });
    if (!launched) throw Error("Check the app’s device requirements.");
    return { id: record.app.id, launched };
  }
  throw Error("Unknown app command.");
}

export async function connectAppCommands(library: AppLibrary) {
  const channel = new Channel<{ id: string; expires: number; request: Request }>();
  let busy = false;
  channel.onmessage = async ({ id, expires, request }) => {
    let reply;
    try {
      if (busy || Date.now() > expires || !app.backendConnected) throw Error("Desktop busy or offline. Retry shortly.");
      busy = true;
      try {
        const result = await appCommand(library, request);
        reply = { ok: true, command: request.op, dryRun: request["dry-run"] === true, result };
      } finally {
        busy = false;
      }
    } catch (error) {
      reply = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    await invoke("finish_app_command", { id, reply }).catch(() => console.warn("App command expired"));
  };
  await invoke("connect_app_commands", { channel });
}
