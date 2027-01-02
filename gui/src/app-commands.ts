// The CLI supplies IDs, definitions, local package references and resource selectors.
// Keep validation, storage, delivery, approvals and launch in Home's session.
import { Channel, invoke } from "@tauri-apps/api/core";
import { gamesInChat, matchesGame } from "./game-turns";
import { opponents } from "./turn-session.svelte";
import { app } from "./store.svelte";
import { deviceLock } from "./device-lock.svelte";
import { feedScope } from "./app-feeds";
import { liveCommand } from "./app-session";
import { hash } from "./page-saves";
import { forward, openPages, refreshHere, secondaryFor, windowCommand } from "./app-windows";
import { catalog } from "./ui/tasks/catalog";
import { appServers, serviceBinding } from "./app-host";
import { sharedFolders } from "./app-folders";
import type { AppLibrary } from "./app-library.svelte";
import { preparation } from "./app-preparation";
import { appReadiness } from "./app-readiness";
import { launchUserApp, mapKey, programKey } from "./user-app-launch";
import { canPreview, setSnapshot, snapshotEnabled, snapshotKey } from "./widget-snapshot";
import { starterKeys } from "./quick-access";
import type { Widget } from "./widget-grid";
import { bundleStatus, openBundle, cacheReviewedBundle, checkSpace, storageReport, setQuota, importPackage, getBundle } from "./bundle-cache";
import { readNativePackage, stageNativePackage, discardPackage } from "./native-package";
import { checkPath, envelope, MiB } from "./app-bundle";
import { builtInKey, appOptions } from "./app-options.svelte";
import { appIds, pages } from "./task-navigation";
import { memberKey } from "./app-layout";
import { inbox } from "./chat.svelte";
import { activeRoom, roomAction, type RoomRequest } from "./page-app";
import { declineGame, friend } from "./play-together";
import { localClient } from "./tauri";
import { tick } from "svelte";
import {
  allRefs, appAccess, contentSize, audienceMatches, canBundle, readParcel, companionState, deliveryOptions, maxPackage,
  appKey, readChatInvitation, sameInvitation, invitedGameRoom, planSharedUpdate, replaceDefinition, compareVersions,
  offersBinary, newAppVisibility, parsePackage, readInstallation, readLink, sharePackage, usesServer, canMakeMine, type Installation, type MineOptions,
} from "./fleet-apps";
import { localManagers } from "./sharing-management.svelte";
import { prepareAppMessage } from "./app-parcel";
import { appRecipients, deliverAppMessage, planAppShare, privateAudience, reviewParcel } from "./app-sharing";
import { fleetLibrary as store } from "./fleet-library.svelte";
import { notifications } from "./notifications.svelte";
import { newerOriginal, previewListings } from "./app-catalog";
import { fleetLabel } from "./claim-destinations";

type Request = RoomRequest & MineOptions & {
  tab?:string;
  session?: string;
  domain?:boolean; library?:string; file?:string; url?:string; review?:string;
  path?:string; bytes?:number; inputPath?:string;
  bundleInput?:{path:string;size:number}; withFile?:boolean; clean?:boolean;"limit-mib"?:string; size?:string; snapshot?:string;
  op: string; id?: string; package?: string; "dry-run"?: boolean; yes?: boolean; before?: string;
  service?: string; "extra-service"?: string[]; drive?: string[]; folder?: string; "clear-folder"?: boolean;
  group?:string; fleet?: string; mode?: string; grant?: boolean; link?: string; connect?: boolean; use?: string;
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

async function cards(before?: number) {
  if (!inbox.supportsChanges) throw Error("Chat search is unavailable. Check the desktop and node versions.");
  const hits = await inbox.search("AMS app", false, undefined, before);
  const items = hits.flatMap(hit => {
    const thread = inbox.threads.find(t => t.key === hit.thread);
    if (!thread || thread.inactive || inbox.prefs[hit.thread]?.block === "1" ||
        inbox.ownDevices.has(hit.author) || !hit.text.startsWith("AMS app · ")) return [];
    return [{ key: hit.seq + ":" + hit.id, name: hit.text.split("\n", 1)[0].slice(10),
      from: thread.title, author: hit.author, at: hit.at, hit }];
  });
  return { items, before: hits.length === 40 ? hits[hits.length - 1].seq : undefined };
}

async function originalCard(key: string) {
  const seq = Number(key.split(":")[0]);
  if (!Number.isSafeInteger(seq) || seq <= 0) throw Error("Use a card key from apps inbox.");
  const item = (await cards(seq + 1)).items.find(row => row.key === key);
  const line = item && await inbox.originalMessage(item.hit);
  const thread = line && inbox.threads.find(t => t.key === line.thread);
  if (!line || !thread || thread.inactive || inbox.prefs[thread.key]?.block==="1" || inbox.ownDevices.has(line.author))
    throw Error("The original invitation is unavailable.");
  return {line,thread};
}

async function receivedCard(key:string) {
  const {line,thread}=await originalCard(key);
  if (readParcel(line.text))
    return {entry:{ ...(await reviewParcel(line)).entry, receivedFrom: line.author },line};
  const card = !line.attachment && readChatInvitation(line.text);
  if (!card || !audienceMatches(card, line.author, inbox.ownDevices, thread.kind === "group"))
    throw Error("The original invitation is unavailable or addressed to another fleet.");
  return {entry:{ ...card, receivedFrom: line.author },line};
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
  if (folder && request["clear-folder"]) throw Error("Choose a folder or clear its shortcut.");
  if (!service && !folder && !extras && !drive && !request["clear-folder"]) {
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
    folder: request["clear-folder"] ? undefined : folder ? share(folder) : entry.folder,
    attachments,
  });
}

function original(text: string, previous?: Installation, creation?: Pick<MineOptions,"visibility"|"desktop">) {
  if (JSON.parse(text)?.format !== "ams.app/v1") throw Error("Expected an original ams.app/v1 definition.");
  const { app: def, mode } = parsePackage(text);
  if (!previous) {
    // Edits also parse an original. Apply the default only on apps create.
    const app = creation ? {
      ...def, visibility:creation.visibility ?? def.visibility ?? newAppVisibility,
      desktop:creation.desktop ?? def.desktop,
    } : def;
    return readInstallation({ app, mode, source: "own" });
  }
  if (previous.app.id !== def.id || previous.source !== "own")
    throw Error("Update requires your own original with the same ID.");
  return replaceDefinition(previous,def);
}

function describe(entry: Installation, library: AppLibrary) {
  const scope = mapKey(entry);
  const setup = {
    launch: appOptions.get(scope,"launch",false),
    map: appOptions.get(scope,"map",false),
    mount: appOptions.get(scope,"mount",false),
  };
  const items = resources();
  return {
    record: entry, access: appAccess(entry), delivery: choices(entry),
    setup, steps: preparation(entry,items,library.installed),
    issues: appReadiness(entry, items, setup.map, library.installed),
  };
}

async function inspectDevice(entry: Installation, library: AppLibrary, connect = false) {
  const info = describe(entry,library);
  const program = offersBinary(entry) ? await localClient({subject:programKey(entry),action:"read"}) : undefined;
  if (connect) info.issues = appReadiness(entry,resources(),true,library.installed);
  if (offersBinary(entry) && !program && (entry.app.setup?.launch ?? "client") === "client")
    info.issues.push("Choose a program on this device");
  return {...info,program};
}

async function share(record: Installation, req: Request, current: () => boolean) {
  if (!req.fleet || !["use-mine", "run-their-own", "join-me"].includes(req.mode ?? ""))
    throw Error("Choose a fleet and sharing mode.");
  const target = select(fleets(), req.fleet, "fleet");
  const join = req.mode === "join-me";
  const owner = join ? await secondaryFor(record.app.id) : undefined;
  const room = (request:RoomRequest, preview:boolean) => owner
    ? remoteRoom(owner,record,request,preview,current)
    : activeRoom(record)?.(request,preview);
  const link = join ? (await room({action:"status"},true) as {link?:string}|undefined)?.link : undefined;
  if (join && (!record.app.page?.multiplayer || !link)) throw Error("Host a live app room before inviting a player.");
  const type = choices(record).find(option => (option === "copy") === (join || req.mode === "run-their-own"));
  if (!type) throw Error("Sharing mode unavailable. Check the app’s origin, visibility and connections.");
  if (req.grant && (type === "copy" || (!req["dry-run"] && !req.yes)))
    throw Error("Only a confirmed service invitation can grant access.");
  if (join) {
    if ((!owner && !activeRoom(record)) || !current()) throw Error("Host the game again.");
    const result=await room({action:"invite",fleet:target.key,yes:true},!!req["dry-run"]) as
      {sent:boolean;packageBytes?:number};
    return {id:record.app.id,fleet:target.key,recipient:target.label,delivery:type,link,
      packageBytes:result.packageBytes,resources:[],grants:[],sent:result.sent};
  }
  const invitation = sharePackage(record, type);
  const audience = record.app.visibility === "public" ? undefined : privateAudience(target.row);
  if (record.app.visibility !== "public" && !audience) throw Error("Private apps need a verified fleet chat.");
  const {text, file} = await prepareAppMessage(invitation, audience);
  const valid = () => {
    if (!current() || !choices(record).includes(type)) return false;
    const next = select(fleets(), req.fleet!, "fleet");
    return next.key === target.key && next.label === target.label &&
      (!audience || JSON.stringify(privateAudience(next.row)) === JSON.stringify(audience));
  };
  if (!valid()) throw Error("The invitation changed. Review again.");
  const managers = type !== "copy" ? await localManagers() : [];
  if (!valid()) throw Error("The invitation changed. Review again.");
  const plan = () => planAppShare(record, type, select(fleets(), target.key, "fleet").row, managers);
  const review = req.grant ? plan() : undefined;
  let managed = review?.managed;
  if (!review && managers.length) {
    try { managed = plan().managed; } catch { /* Forwarded invitations do not administer shares. */ }
  }
  if (!req["dry-run"]) {
    try {
      await deliverAppMessage(target.row, text, valid, review, plan, file);
    } catch (e) {
      if (review) throw Error("Send incomplete. Check Sharing before retrying. Access may have been saved. " + String(e));
      throw e;
    }
  }
  return { id: record.app.id, fleet: target.key, recipient: target.label, delivery: type, link,
    packageBytes: file?.blob?.size,
    resources: allRefs(invitation), managed, grants: review?.scopes.filter(s => !s.existing) ?? [], sent: !req["dry-run"] };
}

function accessible(library: AppLibrary) {
  return library.ready && !library.error && !deviceLock.locked && library.policy === deviceLock.policy &&
    library.securityScope === (app.fleetNetworkId ?? "");
}

// Resolve invitations and their Chat authors in Home. Only the renderer
// holding the live room may act on the verified request.
function roomScope(record:Installation){
  return hash(JSON.stringify([feedScope(record,app.fleetNetworkId,app.localId),record.mode,
    record.app.version,record.app.page]));
}

const waitTick=()=>new Promise(resolve=>setTimeout(resolve,50));
async function runRoom(record:Installation, req:RoomRequest, preview:boolean, current:()=>boolean){
  await tick();
  for(let i=0;i<160 && current() && !activeRoom(record);i++)await waitTick();
  const control=activeRoom(record);
  if(!current() || !control)throw Error("Check the open game and its save prompts.");
  if(!preview && ["show","turns","invite","host","join","match","nearby","local","browse","offline-host","offline-join"].includes(req.action??"")){
    for(let i=0;i<160;i++){
      if(!current() || activeRoom(record)!==control)throw Error("Reopen the current game.");
      const status=control({action:"status"},true) as {ready?:boolean;decision?:string};
      if(status.decision==="recent-room")throw Error("Choose rejoin or solo for the recent room first.");
      if(status.decision)throw Error("Resolve the "+status.decision+" prompt before starting multiplayer.");
      if(status.ready)break;
      if(i===159)throw Error("Wait for the game to load and choose a save if needed.");
      await waitTick();
    }
  }
  if(!current() || activeRoom(record)!==control)throw Error("The open game changed.");
  return control(req,preview);
}

async function remoteRoom(label:string,record:Installation,request:RoomRequest,preview:boolean,current:()=>boolean){
  if(!current())throw Error("The installed game changed.");
  const result=await forward(label,{op:"room",id:record.app.id,scope:roomScope(record),request,preview});
  if(!current())throw Error("The game changed. Check status before retrying.");
  return result;
}

type Delivery = {op:"refresh";expires:number} |
  {op:"room";id:string;expires:number;scope:string;request:RoomRequest;preview:boolean};

export async function runWindowRequest(library:AppLibrary, message:Delivery){
  if(Date.now()>message.expires || deviceLock.locked)throw Error("Unlock AMS and retry.");
  if(message.op==="refresh")return refreshHere(false);
  if(message.op!=="room" || app.appWindow!=="userApp")throw Error("Wrong window.");
  for(let i=0;i<160 && !deviceLock.locked && (!library.ready || !app.taskLocation.selected);i++)await waitTick();
  const record=library.installed.find(r=>r.app.id===message.id);
  const current=()=>app.backendConnected && accessible(library) && app.taskLocation.selected===message.id &&
    !!record && library.installed.includes(record);
  if(!current() || !record?.app.page?.multiplayer || roomScope(record)!==message.scope)
    throw Error("The open game or fleet changed. Check the current installation.");
  return runRoom(record,message.request,message.preview,current);
}

export async function connectWindowCommands(library:AppLibrary){
  const channel=new Channel<{id:string;request:Delivery}>();
  channel.onmessage=async({id,request})=>{
    let reply;
    try{reply={ok:true,result:await runWindowRequest(library,request)};}
    catch(e){reply={ok:false,error:e instanceof Error?e.message:String(e)};}
    await invoke("finish_window_command",{id,reply}).catch(()=>console.warn("Expired window request"));
  };
  await invoke("connect_window_commands",{channel});
}

export async function appCommand(library: AppLibrary, req: Request) {
  if (!accessible(library)) throw Error("Unlock AMS and wait for the current fleet to finish loading.");
  const preview = req["dry-run"] === true;
  const { op } = req;
  const fleet = app.fleetNetworkId, device = app.localId;
  const active = () => accessible(library) && fleet === app.fleetNetworkId && device === app.localId;
  const find = (id?: string) => library.installed.find(entry => entry.app.id === id);
  if (op === "live" && req.id === undefined) {
    if (req.action || req.session || req.data) throw Error("Choose an app ID for a live action.");
    // Only probe open pages. Unresponsive windows must not block discovery
    // in every other window. Ask each app for its full schema by ID.
    const pages = await openPages(library.installed);
    const results = await Promise.all(pages.map(async record=>{
      const {id,name,version}=record.app;
      const current=()=>active() && find(id)===record;
      try {
        const info=await liveCommand(feedScope(record,fleet,device),{action:"status"},current,850) as {
          state:string; permission:string; actions:string[];
        };
        return {id,name,version,state:info.state,permission:info.permission,actions:info.actions};
      } catch {
        return {id,name,version,state:"unavailable",actions:[]};
      }
    }));
    if (!active() || pages.some(record=>find(record.app.id)!==record)) throw Error("The app or fleet changed.");
    return results;
  }
  if(op==="window" || (op==="launch" && req.id?.startsWith("builtin:"))){
    if(req.link || req.connect)throw Error("Use apps launch with a custom app for links or connections.");
    return windowCommand(op==="window" ? req : {id:req.id,action:"open","dry-run":preview},library.installed,active,async id=>{
      const record=find(id);
      if(!record)throw Error("Choose an installed app.");
      if(preview)return inspectDevice(record,library,false);
      const launched=await launchUserApp(library,record,resources,undefined,
        {current:()=>active() && find(id)===record,connect:false});
      if(!launched)throw Error("Check the app’s device requirements.");
      return {id,action:"open",launched};
    });
  }
  if (op === "storage") {
    if (req.clean && req["limit-mib"] !== undefined) throw Error("Choose either --clean or --limit-mib.");
    const limit = Number(req["limit-mib"]);
    if (
      req["limit-mib"] !== undefined &&
      (!Number.isSafeInteger(limit * MiB) || !Number.isSafeInteger(limit) || limit < 1)
    )
      throw Error("Enter a positive whole number of MiB.");
    if ((req.clean || limit) && !preview && !req.yes)
      throw Error("Review storage with --dry-run and confirm with --yes.");
    if (limit && !preview) setQuota(limit);
    return {
      ...(await storageReport(!!req.clean && !preview)),
      targetMiB: limit || undefined,
      clean: !!req.clean,
    };
  }
  if (req.bundleInput) {
    const { path, size } = req.bundleInput;
    await checkSpace(size);
    const file = await readNativePackage(path, size);
    if (!file || !active()) throw Error("Package unavailable.");
    const body = await importPackage(file, parsePackage);
    if (body !== req.package || !active()) throw Error("The app changed. Review it again.");
  } else if (req.package) {
    // "inspect" returns editable metadata. It can only refer to the content
    // already installed for this ID. All new content needs a verified archive.
    const ref = parsePackage(req.package).app.page?.bundle;
    if (ref) {
      const prior = (op === "edit" || op === "update") && find(req.id)?.app.page?.bundle;
      if (
        !prior ||
        prior.sha256 !== ref.sha256 ||
        prior.bytes !== ref.bytes ||
        prior.unpacked !== ref.unpacked ||
        prior.files !== ref.files
      )
        throw Error("Supply the complete .amsapp file for new or changed content.");
    }
  }
  if (op === "widget" || op === "library" || op === "hide" || op === "show") {
    const items = [
      ...appIds.map((key) => ({ key, id: "builtin:" + key, name: pages[key], source: "builtin" })),
      ...library.installed.map((r) => ({
        key: memberKey(r),
        id: r.app.id,
        name: r.app.name,
        source: r.source,
        version: r.app.version,
      })),
    ];
    const pinKey = (item: (typeof items)[number]) =>
      item.source === "builtin" ? builtInKey(item.key) : appKey(item.id);
    const describeTile = (tile: (typeof items)[number]) => {
      const { key, ...item } = tile;
      const record = library.installed.find(r => r.app.id === item.id);
      const snapshot = record && canPreview(record) ? (snapshotEnabled(record) ? "on" : "off") : undefined;
      const widgets = (library.widgets ?? [])
        .filter((w) => w.pin.key === pinKey(tile))
        .map(({ id, size, page, column, row }) => ({ id, size, page, column, row, ...(snapshot ? {snapshot} : {}) }));
      return { ...item, hidden: library.hidden.has(key), quickLaunch: library.shortcuts.includes(key), widgets };
    };
    if (op === "library") return items.map(describeTile);
    const item = items.find((t) => t.id === req.id);
    if (!item) throw Error("Unknown app. Use an ID from apps library.");
    if (op === "widget") {
      const key = pinKey(item);
      const record = library.installed.find(r => r.app.id === item.id);
      if (req.snapshot !== undefined) {
        if (req.snapshot !== "on" && req.snapshot !== "off") throw Error("Use --snapshot on or off.");
        if (!record || !canPreview(record)) throw Error("Snapshots require a web app widget.");
      }
      const starters = starterKeys.map(
        (key, i): Widget => ({
          id: "slot-" + i,
          pin: { key, title: key },
          size: "small",
          page: 0,
          row: 0,
          column: i * 2,
        }),
      );
      const pins = library.widgets ?? starters;
      const prior = pins.find((w) => w.pin.key === key);
      const size = req.size ?? prior?.size ?? "small";
      if (size !== "small" && size !== "large") throw Error("Use --size small or large.");
      const widget: Widget = {
        id: prior?.id ?? crypto.randomUUID(),
        size,
        pin: { key, title: item.name, pinned: true },
        page: prior?.page ?? 0,
        row: prior?.row ?? 2,
        column: prior?.column ?? 0,
      };
      if (!preview) {
        await library.saveWidgets([widget, ...pins.filter((w) => w !== prior)], starters);
        if (!active() || !describeTile(item).widgets.some((w) => w.id === widget.id && w.size === size))
          throw Error("Widget changed. Check apps library before retrying.");
        if (record && req.snapshot !== undefined) {
          if (!library.installed.includes(record)) throw Error("App changed. Check apps library before retrying.");
          await setSnapshot(snapshotKey(record), req.snapshot === "on");
        }
      }
      return req.snapshot === undefined ? widget : { ...widget, snapshot: req.snapshot };
    }
    const before = describeTile(item),
      hide = op === "hide";
    if (!preview && before.hidden !== hide) {
      await library.showOnHome(item.key, !hide);
      if (!active() || describeTile(item).hidden !== hide) throw Error("Home changed. Check apps library.");
    }
    return { ...describeTile(item), targetHidden: hide, clearsQuickLaunch: hide && before.quickLaunch };
  }
  if (op === "list") return library.installed.map(entry => {
    const { id, name, version, view, visibility } = entry.app;
    return { id, name, version, view, visibility: visibility ?? "private", tags:entry.app.tags??[], source: entry.source, delivery: choices(entry),
      multiplayer:!!entry.app.page?.multiplayer,players:entry.app.page?.multiplayer ? entry.app.page.players ?? 8 : undefined,
      ...(entry.app.page?.dropIn ? {dropIn:true} : {}) };
  });
  if (op === "resources") return directory();
  if (op === "fleets") return fleets().map(({ key, label, verified, row }) => ({ key, label, verified, online:row.peers.some(p=>p.online) }));
  if (op === "inbox") {
    const before = req.before === undefined ? undefined : Number(req.before);
    if (before !== undefined && (!Number.isSafeInteger(before) || before <= 0)) throw Error("Invalid inbox cursor.");
    const {items, before: next} = await cards(before);
    if (!active()) throw Error("The current fleet changed.");
    return { items: items.map(({hit: _hit, ...row}) => row), before: next };
  }
  let download:Installation|undefined;
  if (op==="catalog") {
    const action:string=req.action??"browse";
    if(req.domain || req.request?.startsWith("domain-")){
      const {domainCommand}=await import("./domain-commands");
      return domainCommand(library,req,active);
    }
    if (action==="alerts" && req.mode!==undefined) {
      if (req.mode!=="on" && req.mode!=="off") throw Error("Choose on or off.");
      const enabled=req.mode==="on";
      if (!preview) {
        if (!req.yes) throw Error("Confirm changing App Library notifications with --yes.");
        await notifications.set("apps",enabled);
        if (notifications.error) throw Error(notifications.error);
      }
      return {action,enabled};
    }
    if (action==="alerts" || action==="read") {
      const rows=await notifications.appHistory();
      if (!active()) throw Error("The current fleet changed.");
      if (action==="read") {
        const row=rows.find(i=>String(i.id)===req.request);
        if (!row) throw Error("Choose an alert ID from catalog --action alerts.");
        if (!preview) {
          if (!req.yes) throw Error("Confirm marking the notification read with --yes.");
          await notifications.change({action:"read",id:row.id});
        }
        return {action,alert:String(row.id),event:row.appEvent};
      }
      return {enabled:notifications.prefs.apps,banners:notifications.prefs.enabled,
        updates:store.updateCount,historyUnavailable:notifications.storageError,
        items:rows.map(i=>({alert:String(i.id),event:i.appEvent,at:i.at,read:!!i.read,title:i.title,body:i.body,
          request:store.requests.find(r=>r.ref===i.appRef)?.id??store.jobs.find(j=>j.ref===i.appRef)?.nonce}))};
    }
    if (action==="preview") {
      return {title:fleetLabel(app.fleetName), own:true,
        apps:previewListings(library.installed).map(({icon:_icon,...item})=>item)};
    }
    if (action==="browse" || action==="updates") {
      store.scan();
      const until=Date.now()+6200;
      while (store.scanning && active() && Date.now()<until) await new Promise(resolve=>setTimeout(resolve,80));
      if (!active()) throw Error("The current fleet changed.");
      const fleets=store.fleets.filter(f=>!req.fleet || req.fleet===f.thread).map(f=>({
        fleet:f.thread,title:f.title,apps:f.apps.filter(a=>action==="browse" || a.availability.state==="update")
          .map(({item:{icon:_icon,...item},availability})=>({...item,availability}))
      })).filter(f=>f.apps.length);
      if(action!=="updates" || req.fleet)return fleets;
      const {updates,pinKey}=await import("./domain-library");
      const result=await updates(library);
      if(!active())throw Error("The current fleet changed.");
      return [...fleets,...result.offers.map(({page,item})=>({
        library:pinKey(page.pin.url),title:page.pin.title,url:page.pin.url,path:page.path,
        apps:[{...item,icon:undefined,availability:{state:"update"}}]
      }))];
    }
    if (action==="status") return {
      requests:store.requests.map(r=>({request:r.id,fleet:r.thread,title:r.title,id:r.record.app.id,version:r.record.app.version})),
      downloads:store.jobs.map(j=>({request:j.nonce,fleet:j.thread,title:j.title,id:j.item.id,version:j.item.version,
        state:j.state,bytes:j.done,total:j.size,error:j.error,availability:j.availability}))
    };
    if (action==="get" || action==="request") {
      const offer=store.fleets.find(f=>f.thread===req.fleet)?.apps.find(a=>a.item.id===req.id);
      if (!offer || (offer.item.visibility==="public")!==(action==="get"))
        throw Error("Browse first. Use get for public apps and request for apps that need approval.");
      if (offer.availability.state!=="available" && offer.availability.state!=="update")
        throw Error("No compatible update from this source. Check catalog --action updates.");
      const plan={action,fleet:offer.thread,id:offer.item.id,version:offer.item.version,grants:[],availability:offer.availability};
      if (preview) return plan;
      if (!req.yes) throw Error("Confirm the download or request with --yes.");
      return {...plan,request:store.request(offer)};
    }
    if (action==="retry" || action==="dismiss") {
      const j=store.jobs.find(j=>j.nonce===req.request);
      if (!j) throw Error("Choose a download from catalog --action status.");
      const offer=action==="retry"?store.retryOffer(j.nonce):undefined;
      const plan={action,fleet:j.thread,id:j.item.id,version:j.item.version,state:j.state,visibility:j.item.visibility};
      if (preview) return plan;
      if (!req.yes) throw Error("Confirm the download action with --yes.");
      if (offer) return {...plan,request:store.request(offer)};
      store.dismiss(j.nonce);
      return {...plan,dismissed:true};
    }
    if (action==="approve" || action==="decline") {
      const r=store.requests.find(r=>r.id===req.request);
      if (!r) throw Error("Check the pending requests with catalog --action status.");
      const plan={action,fleet:r.thread,title:r.title,id:r.record.app.id,version:r.record.app.version,grants:[]};
      if (preview) return plan;
      if (!req.yes) throw Error("Confirm the decision with --yes.");
      await store.decide(r,action==="approve");
      return {...plan,answered:true};
    }
    if (action!=="install") throw Error("Unknown catalog action.");
    download=store.review(req.request??"");
  }
  if (op === "validate" || op === "install" || op === "create" || op === "receive" || download) {
    if (!download && op !== "receive" && !req.package) throw Error("Missing package.");
    const { audience: _audience, link, ...parsed } = download ? {...download,link:undefined,audience:undefined} :
      op === "receive" ? (await receivedCard(req.id ?? "")).entry :
      op === "create" ? { ...original(req.package!, undefined, req), link: undefined, audience: undefined } : parsePackage(req.package!);
    if (!active()) throw Error("The current fleet changed.");
    let entry = bind(parsed, req);
    const id = entry.app.id;
    const existing = op === "receive" || op === "install" || download ? find(id) : undefined;
    if (op === "receive" || existing || download) {
      if (existing && sameInvitation(existing,entry)) {
        if (!preview && req.yes) {
          await cacheReviewedBundle(existing);
          const saved = find(id);
          if (!active() || !saved || !sameInvitation(saved,entry))
            throw Error("Installation changed. Inspect the app before retrying.");
        }
        return { ...describe(existing, library), installed: true, link };
      }
      if (existing) {
        if (req.service || req.folder || req["extra-service"] || req.drive)
          throw Error("Update first, then use apps bind to change connections.");
        entry = planSharedUpdate(existing,entry);
      }
      if (!preview && !req.yes) throw Error("Review with --dry-run, then confirm with --yes.");
    }
    if (op === "validate") return { ...describe(entry, library), link, installed: !!find(id) };
    if (new TextEncoder().encode(JSON.stringify(entry)).length - contentSize(entry.app) > maxPackage)
      throw Error("This setup is too large. Include fewer companion apps.");
    const { changes } = library.planInstall(entry, [], existing);
    const update = existing ? { from: existing.app.version, to: entry.app.version,
      replacesEdits: !!existing.customizedFrom, senderVerified: !!existing.receivedFrom } : undefined;
    if (preview) return { ...describe(entry, library), link, installing: changes.map(c => c.id), update };
    const instance = await library.install(entry, [], existing);
    const saved = find(id);
    if (!active() || !saved || saved.instance !== instance)
      throw Error("Installation changed. Inspect the app before retrying.");
    if (download) {
      store.dismiss(req.request!);
      app.toast("ok",saved.app.name+(update?" updated to v"+saved.app.version:" installed"));
    }
    return { ...describe(saved, library), installed: true, link, update };
  }
  // Declining an invitation never needs to fetch or install a game.
  if(op==="room" && req.action==="decline" && req.request?.includes(":")) {
    const {line,thread}=await originalCard(req.request);
    const parcel=line.attachment ? readParcel(line.text) : undefined;
    const card=!line.attachment ? readChatInvitation(line.text) : undefined;
    const code=parcel?.room ?? (card && invitedGameRoom(card.app,card.link));
    const entry=parcel ?? card;
    if(!active() || !entry || !code || entry.app.id!==req.id || thread.kind!=="fleet" || thread.key==="own" ||
        !audienceMatches(entry,line.author,inbox.ownDevices,false))throw Error("Choose a direct game invitation from apps inbox.");
    const plan={action:"decline",id:entry.app.id,thread:thread.key,author:line.author};
    if(preview)return plan;
    if(!req.yes)throw Error("Confirm declining the invitation with --yes.");
    return {...plan,declined:true,notified:await declineGame(line,entry.app.id,code)};
  }
  const record = find(req.id);
  if (!record) throw Error("Unknown app ID. Run apps list.");
  const current = () => active() && find(req.id) === record;
  if (op === "live") {
    if (!record.app.page) throw Error("Choose a self-contained app.");
    const scope=feedScope(record,fleet,device);
    // Live apps supply their own action names beyond the built-in room verbs.
    const action:string=req.action ?? "status";
    if (preview) {
      const {permission}=await liveCommand(scope, {action:"status"}, current) as {permission:string};
      return { id:req.id, action, permission,
        requiresApproval:action==="connect" && (permission==="unset" || permission==="ask") };
    }
    return liveCommand(scope, {
      action, session:req.session, data:typeof req.data==="string" ? req.data : undefined,
    }, current);
  }
  if(op==="data"){
    if(!record.app.page)throw Error("Select a self-contained app.");
    const volume=library.data(record,fleet,device);
    const action=String(req.action??"status");
    const status=await volume.status(action==="status");
    if(action==="status")return status;
    const path=req.path;
    if(path!==undefined)checkPath(path);
    const existing=status.files.find(f=>f.path===path);
    if(["remove","export"].includes(action) && !existing)throw Error("Choose an existing path from apps data ID.");
    if(action==="import" && (!path || !Number.isSafeInteger(req.bytes) || req.bytes!<0))throw Error("Supply a file and path.");
    if(action==="sync" && (!status.available || !["on","off"].includes(req.mode??"") ||
        (req.use && (req.mode!=="on" || !status.conflicts.flat().some(c=>c.id===req.use)))))
      throw Error("Review the fleet and available versions with apps data ID.");
    const mib=req["limit-mib"]==="auto" ? null : Number(req["limit-mib"]);
    if(action==="quota" && mib!==null && (!Number.isInteger(mib)||mib<1||mib*MiB<status.used))
      throw Error("Choose a positive limit above current usage, or auto.");
    if(!["quota","sync","cache","import","export","remove"].includes(action))throw Error("Unknown data operation.");
    if(preview)return {...status,action,path,requestedMiB:action==="quota"?mib:undefined,
      mode:req.mode,use:req.use,incoming:req.bytes,replacing:action==="import" && !!existing};
    if(!current() || !req.yes)throw Error("Review with --dry-run and confirm with --yes.");
    if(action==="quota")await volume.quota(mib);
    if(action==="sync")await volume.sync(req.mode==="on",req.use);
    if(action==="cache"){await volume.sync();await volume.cache(path);}
    if(action==="remove")await volume.request({action,path,expected:existing!.revision});
    if(action==="import"){
      if(!req.inputPath)throw Error("Missing input file.");
      await volume.request({action:"write",path,expected:existing?.revision},{
        size:req.bytes!,part:async pos=>new Blob([await invoke<ArrayBuffer>("app_package_read",{
          path:req.inputPath,offset:pos+8,size:req.bytes!+8})])});
    }
    if(action==="export"){
      if(!req.withFile)throw Error("Supply --out FILE.");
      const blob=await volume.request({action:"read",path,expected:existing!.revision});
      if(!(blob instanceof Blob))throw Error("File unavailable.");
      const {token}=await stageNativePackage(blob);
      if(!current()){await discardPackage(token);throw Error("App changed.");}
      return {path,bytes:blob.size,__stage:token};
    }
    if(action==="import" || action==="remove")await volume.flush();
    if(!current())throw Error("App changed.");
    return volume.status();
  }
  if (op === "sync") {
    if (!record.app.page) throw Error("Only self-contained apps can sync saved progress.");
    const saves = library.progress(record,fleet,device);
    const status = saves.status();
    if (req.mode === undefined && req.use === undefined) return status;
    if (!status.available) throw Error("Join a fleet before syncing progress.");
    if (req.mode !== "on" && req.mode !== "off") throw Error("Choose --mode on or off.");
    if (req.use !== undefined && (req.mode !== "on" || !status.choices.some(c => c.id === req.use)))
      throw Error("Check available saves with apps sync ID before selecting one.");
    if (preview) return {...status, requested:req.mode, use:req.use};
    if (req.yes !== true) throw Error("Review sync with --dry-run and confirm with --yes.");
    await saves.configure(req.mode === "on",req.use);
    if (!current()) throw Error("App changed. Check sync status again.");
    return saves.status();
  }
  if (op === "cache") {
    const ref = record.app.page?.bundle;
    if (!record.app.page) throw Error("Only self-contained pages use the app cache.");
    if (ref && !preview) await openBundle(ref);
    const status = ref ? await bundleStatus(ref) : { ready: true, partialBytes: 0 };
    if (!current()) throw Error("The app changed.");
    return { bundle: ref, inline: !ref, ...status };
  }
  if (op === "inspect") return {...await inspectDevice(record, library),domain:(await import("./domain-library")).sourceOf(library,record),canMakeMine:canMakeMine(record),
    newerOriginal:newerOriginal(record,library.installed,store.fleets)};
  if (op === "make-mine") {
    if (!preview && !req.yes) throw Error("Preview with --dry-run, then confirm with --yes.");
    const saved=await library.createMine(record,req,!!preview);
    if (!active()) throw Error("The current fleet changed.");
    return {...describe(saved,library),installed:!preview,grants:[]};
  }
  if (op === "export") {
    if (!choices(record).includes("copy")) throw Error("This installation cannot be exported as a copy.");
    const def = sharePackage(record, "copy").app;
    if (def.page?.bundle && !preview) {
      if (!req.withFile) throw Error("Use --out FILE to export a complete app.");
      const { archive } = await getBundle(def.page.bundle);
      const { token } = await stageNativePackage(envelope(JSON.stringify(def), archive));
      if (!current()) {
        await discardPackage(token);
        throw Error("App changed.");
      }
      return { ...def, __stage: token };
    }
    return def;
  }
  if (op === "room") {
    if (!record.app.page?.multiplayer) throw Error("This app has no multiplayer room.");
    // Never accept an asserted Chat identity from the caller. Resolve the
    // original signed conversation and verify the installed game again.
    req={...req,guest:undefined,lobby:req.action==="host"};
    if(req.action==="join" && req.request) {
      const {entry:card,line:hit}=await receivedCard(req.request);
      const code=invitedGameRoom(card.app,card.link);
      if(!current() || !hit || !code || req.code || card.app.id!==record.app.id || !sameInvitation(record,card))
        throw Error("Review and install the matching game with apps receive first.");
      if(preview)return {action:"join",id:record.app.id,thread:hit.thread,author:hit.author,code};
      if(!req.yes)throw Error("Confirm joining the invitation with --yes.");
      await cacheReviewedBundle(record);
      if(!current())throw Error("The app changed. Review the invitation again.");
      req={...req,code,guest:hit.thread==="own" ? undefined : {thread:hit.thread,author:hit.author,code}};
    }
    if(req.action==="chats"){
      const cards=gamesInChat(inbox.latest,inbox.ownDevices).cards;
      return opponents().map(({key,title,kind})=>{
        const head=cards.get(inbox.latest.find(row=>row.thread===key)?.id ?? "");
        const latest=head && !head.conflict && matchesGame(record,head.move) ?
          {game:head.move.game,number:head.move.number,player:head.player,players:head.players,
           yourTurn:head.yourTurn,finished:head.move.done} : undefined;
        return {key,title,kind,latest};
      });
    }
    if(req.action==="invite" || req.action==="turns"){
      if(req.action==="turns"){
        const target=opponents().find(t=>t.key===(req.group ?? req.fleet) && t.kind===(req.group?"group":"fleet"));
        if(!target)throw Error("Choose a conversation from apps room ID --action chats.");
        req={...req,fleet:target.key};
      }else{
        const target=select(fleets(),req.fleet??"","fleet");
        req={...req,fleet:target.key};
        friend(record,target.key);
        if(!preview && !req.yes)throw Error("Confirm sending the invitation with --yes.");
        if(preview && !activeRoom(record) && !await secondaryFor(record.app.id))return {action:"invite",id:record.app.id,thread:target.key,recipient:target.label,
          createsRoom:true,included:true,grants:[],sent:false};
      }
    }
    const owner=await secondaryFor(record.app.id);
    if(owner)return remoteRoom(owner,record,req,preview,current);
    if(!current())throw Error("The app changed.");
    if (!activeRoom(record)) {
      const action = ["show","invite","turns","browse","nearby","local","offline-host","offline-join"].includes(req.action??"")
        ? req.action : roomAction(req,undefined);
      if (action==="status" || preview) return {action,status:"Offline",connected:0};
      await app.openTask("userApp",undefined,record.app.id,
        appOptions.get(appKey(record.app.id),"inline",record.app.desktop==="main-if-open"));
      const opened=await secondaryFor(record.app.id);
      if(opened)return remoteRoom(opened,record,req,preview,current);
    }
    return runRoom(record,req,preview,current);
  }
  if (op === "setup") {
    const binary = offersBinary(record) && (record.app.setup?.launch ?? "client")==="client";
    const map = !!record.binding || !!record.attachments?.services.length;
    const mount = !!record.attachments?.drives.length;
    if (!record.instance || (!binary && !map && !mount))
      throw Error("This app has no local actions to set up.");
    if ((usesServer(record.app) && !record.binding) || (record.app.setup?.drives.length || record.app.setup?.services.length) && !record.attachments)
      throw Error("Bind the required connections before setting up launch.");
    const program = binary ? await localClient({subject:programKey(record),action:"read"}) : undefined;
    if (!current()) throw Error("App changed. Inspect it again.");
    const actions = [
      ...(map ? ["Connect services"] : []),
      ...(mount ? ["Mount drives"] : []),
      ...(binary ? ["Launch chosen program"] : []),
    ];
    const result = {id:record.app.id,program,connections:allRefs(record),actions,saved:!preview};
    if (preview) return result;
    if (!req.yes || (binary && !program)) throw Error("Select the local program with apps program, then confirm setup with --yes.");
    if (record.app.client?.alternative) {
      appOptions.set(appKey(record.app.id),"native",true);
      if (appOptions.error) throw Error(appOptions.error);
    }
    appOptions.setup(mapKey(record), map, mount, binary);
    return result;
  }
  if (op === "program") {
    if (!offersBinary(record) || !record.instance) throw Error("This app has no installed desktop client.");
    if (!preview && !req.yes) throw Error("Confirm the trusted program with --yes.");
    return { subject: programKey(record) };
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
  if (op === "bind" || op === "update" || op === "edit") {
    let next: Installation;
    if (op === "bind") next = bind(record, req);
    else if (op === "edit") {
      const def = original(req.package ?? "").app;
      if (def.id !== record.app.id || def.view !== record.app.view || def.client?.kind !== record.app.client?.kind ||
          compareVersions(def.version, record.app.version) <= 0)
        throw Error("Use the same app ID and type with a newer version.");
      if (record.source !== "own" && (record.source !== "copy" || def.visibility !== record.app.visibility))
        throw Error("Only independent copies can be edited. Keep their original visibility.");
      next = replaceDefinition(record,def);
      if (record.source === "copy") next = readInstallation({...next,customizedFrom:record.customizedFrom ?? record.app.version});
    } else next = original(req.package ?? "", record);
    if (op !== "bind") {
      next = bind(next,req);
      for (const { app: companion } of next.app.setup?.apps ?? []) {
        // Editing a copy may retain the exact companions it arrived with.
        if (record.source === "copy" && record.app.setup?.apps.some(c =>
            JSON.stringify(c.app) === JSON.stringify(companion))) continue;
        const source = find(companion.id);
        if (!source || !canBundle(source, next.app.visibility ?? "private") ||
            companionState([source], companion) !== "installed")
          throw Error("Install and verify the companion first: " + companion.name);
      }
    }
    if (!preview) {
      if (op === "edit") await library.install(next, [], record);
      else await library.save(next);
      if (!active() || JSON.stringify(find(req.id)) !== JSON.stringify(next))
        throw Error("App changed. Inspect it before retrying.");
    }
    return { ...describe(next, library), previous: record, saved: !preview };
  }
  if (op === "launch") {
    if (req.link && !readLink(req.link, record.app)) throw Error("Invalid app link.");
    if ("allow" in req) throw Error("Use apps setup for local actions and Sharing for resource access.");
    if (preview) return {...await inspectDevice(record,library,!!req.connect),connect:!!req.connect};
    const launched = await launchUserApp(library, record, resources, req.link, { current, connect: !!req.connect });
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
