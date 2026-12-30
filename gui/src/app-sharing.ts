import { app, canonicalNodeId } from "./store.svelte";
import { inbox } from "./chat.svelte";
import { address, type Conversation, type ChatLine, type PendingAttachment } from "./chat";
import { isTauri, fleetfilesMaterialize, chatDownloadExists } from "./tauri";
import { browserCommand } from "./browser/browser-backend";
import { readAttachedApp } from "./fleet-apps";
import { checkSpace,importPackage } from "./bundle-cache";
import { hashBlob } from "./app-bundle";
import { readNativePackage,stageNativePackage,discardPackage } from "./native-package";
import { checkParcel, verifyParcel, verifyDetails } from "./app-parcel";
import { waitForPhoto } from "./chat-media.svelte";
import { sharedFolders } from "./app-folders";
import { isAppNode, type Grant } from "./types";
import { allRefs, sharePackage, type Installation, type Share } from "./fleet-apps";

import type { Management } from "./sharing-overview";

type Change = {
  sender: string;
  original: Grant[];
  additions: Grant[];
};
type Plan = {
  receiver: string;
  route: string;
  fleet: string;
  identity: string;
  managed?: "owners" | "owners-and-managers";
  scopes: { label: string; host: string; source: string; choice: string; existing: boolean }[];
  changes: Change[];
};

// Only Chat's verified directory can associate a conversation with a Sharing
// route. A group, a display alias and an archived thread are never authority.
export function privateAudience(row: Conversation) {
  if (row.key === "own") return { from: inbox.me, to: inbox.me };
  const target = destination(row, true);
  if (target) return { from: inbox.me, to: canonicalNodeId(target.receiver) };
  return undefined;
}

export function appRecipients() {
  return inbox.threads.filter(t => !t.inactive && (!t.unavailable || t.viaFleet) && inbox.prefs[t.key]?.block !== "1");
}

// Both Home and the CLI must re-check the audience after any host replies.
export async function deliverAppMessage(
  row: Conversation,
  text: string,
  valid: () => boolean,
  plan?: Plan,
  current?: () => Plan | undefined,
  file?: PendingAttachment
) {
  const params = address(row);
  const check = () => valid() && appRecipients().some(t => t.key === row.key &&
    JSON.stringify(address(t)) === JSON.stringify(params)) && (!isTauri() || inbox.encryptedChat);
  if (isTauri() && !inbox.encryptedChat) throw Error("Update the AMS node to send encrypted messages.");
  if (plan) await grantAppShare(plan, () => check() ? current?.() : undefined);
  if (!check()) throw Error("The app or chat changed. Review again.");
  if(isTauri() && file?.blob && !file.appPackage) {
    const staged=await stageNativePackage(file.blob);
    try{
      if(!check())throw Error("The app or chat changed. Review again.");
      return await inbox.send(params,text,{name:file.name,path:staged.path});
    }finally{await discardPackage(staged.token);}
  }
  return inbox.send(params, text, file);
}

// No automatic downloads on rendering a card. Both Review and CLI receive
// use the original Chat message and recheck the conversation after transfer.
export async function reviewParcel(line: ChatLine) {
  const fleet = app.fleetNetworkId, me = inbox.me;
  const check = (message?: ChatLine) => {
    const conversation = appRecipients().find(t => t.key === line.thread);
    if (!conversation || !message || message.text !== line.text || me !== inbox.me || fleet !== app.fleetNetworkId)
      throw Error("The conversation changed. Review the original message again.");
    return checkParcel(message, inbox.ownDevices, conversation.kind === "group");
  };
  const header = check(line);
  const { name, size, sha256 } = line.attachment!;
  const host = app.machineByAnyId(line.author)?.id ?? line.author;
  await checkSpace(size);
  let body = "", data:Blob|undefined;
  if (app.browserWorkspace) {
    const file = await browserCommand("chat_attachment")?.({
      id: line.id, peer: host, preview: true, signal: new AbortController().signal, progress: () => {},
    });
    if (!(file instanceof Blob) || file.size !== size) throw Error("Couldn’t download this app.");
    data=file;
  } else {
    const token = "chat:" + line.id;
    const saved = app.sharedDownloads[token];
    let path: string | null | undefined;
    if (inbox.ownDevices.has(line.author)) {
      if (/[\\/:]/.test(line.id)) throw Error("Invalid attachment.");
      path = (await fleetfilesMaterialize("Desktop/Attachments/" + line.id + "--" + name)).path;
    } else if (saved?.state === "done" && saved.note && await chatDownloadExists(saved.note, size)) {
      path = saved.note;
    } else {
      await app.downloadSharedFile(host, { token, name, size });
      await waitForPhoto(token);
      path = app.sharedDownloads[token]?.note;
    }
    if (!path) throw Error("The download is unavailable.");
    const { invoke } = await import("@tauri-apps/api/core");
    data=await readNativePackage(path,size);
    if(!data) body = await invoke<string>("chat_action", { payload: { action: "read_app_package", path, sha256 } });
  }
  if(data){
    if(await hashBlob(data)!==sha256)throw Error("The downloaded app does not match its invitation.");
    body=await importPackage(data,readAttachedApp);
  }
  check(await inbox.originalMessage(line));
  return { body, entry: data ? verifyDetails(header,body) : verifyParcel(header, body) };
}
function destination(row: Conversation, audienceOnly = false) {
  if (row.kind !== "fleet" || row.unavailable || row.inactive || row.key === "own") return;
  const link = app.direct.links.find((l) => "fleet:" + l.id === row.key);
  if (link && !link.local.devices.some((d) => canonicalNodeId(d.key) === inbox.me)) return;
  const visible = inbox.visible.filter((peer) => peer.thread === row.key);
  const candidates = row.peers.map((peer) => peer.id).sort();
  if (link && candidates.includes(link.remote.anchor)) candidates.unshift(link.remote.anchor);
  for (const id of candidates) {
    const node = app.machineByAnyId(id);
    if (!node || canonicalNodeId(node.id) !== id || !isAppNode(node) || app.isKvm(node) || app.isMyDevice(id))
      continue;
    const route = app.shareRoute(node.id);
    const mesh = visible.find((peer) => canonicalNodeId(peer.key) === id);
    // A private app invitation addresses one verified peer. Service grants
    // still require their own exact relationship and source checks.
    const alternate = audienceOnly && mesh?.insteadOf === "fleet:" + route;
    if (link ? route !== link.id : !mesh || !row.key.startsWith("fleet:mesh:") || (route !== "mesh:" + id && !alternate))
      continue;
    const anchor = link?.remote.anchor ?? id;
    const fleet = link?.remote.name || mesh?.name || row.title;
    const identity = JSON.stringify([
      inbox.me,
      app.fleetNetworkId,
      row.key,
      route,
      anchor,
      fleet,
      link?.remote.devices.map((d) => d.key).sort(),
    ]);
    return { receiver: node.id, route, anchor, fleet, identity };
  }
  return undefined;
}

// Rebuild from the publisher's installed record, never from a received
// message. Use the same scoped grants and optimistic concurrency as Sharing.
export function planAppShare(record: Installation, type: Share, row: Conversation, links: Management[] = []): Plan {
  if (record.source === "client" || record.source === "hosted")
    throw Error("Only the host can grant service access.");
  const invite = sharePackage(record, type);
  if (app.browserWorkspace) throw Error("Use desktop Sharing to grant access.");
  if (row.kind === "group") throw Error("Use a fleet chat to grant access. A group may include several fleets.");
  const target = destination(row);
  if (!target) throw Error("No verified Sharing route for this chat. Check the connection in Sharing.");
  const { receiver, anchor } = target;
  // Only an agreement granting THEM management of us supersedes our outgoing
  // shares. An agreement in the opposite direction confers no access here.
  if (links.length) {
    const fleet = app.receiverFleet(receiver)?.key;
    const manager = links.find(link => link.side === "out" && link.contact.fleet && link.contact.peer &&
      (fleet?.startsWith("fleet:id:") ? fleet === "fleet:id:" + link.contact.fleet :
       [anchor, canonicalNodeId(receiver)].includes(link.contact.peer)));
    if (manager) return {...target, managed: manager.include ? "owners-and-managers" : "owners",
      changes:[], scopes:[]};
  }
  const scopes: Plan["scopes"] = [];
  const changes: Change[] = [];
  for (const ref of allRefs(invite)) {
    if (!ref) continue;
    const source = app.machineByAnyId(ref.host);
    if (!source || canonicalNodeId(source.id) !== ref.host || !app.shareSourceReady(source.id, receiver)) {
      throw Error("Check that you manage the host and it’s online in Sharing.");
    }
    const sender = source.id;
    let change = changes.find((c) => c.sender === sender);
    if (!change) {
      change = { sender, original: app.deviceSelection(sender, receiver), additions: [] };
      changes.push(change);
    }
    const person = "person:" + anchor;
    let existing: boolean, label: string, grant: Grant;
    if ("site" in ref) {
      const site = app.availableShareSites(sender).find((s) => s.id === ref.site && "tcp:" + s.port === ref.site);
      if (!site) throw Error("This service is no longer exposed. Check Services.");
      label = "Service · " + site.label + " · " + site.port;
      existing = app.existingShareSites(sender, receiver).some((s) => s.id === site.id);
      [grant] = app.shareCapGrants(person, "sites", sender, source.label, [], [site]);
    } else {
      const folder = sharedFolders().find((f) => f.ref.host === ref.host && f.ref.id === ref.id);
      if (!folder) throw Error("This folder is no longer available. Check Files & drives.");
      label = "Folder · " + folder.label;
      existing = app.existingShareFolders(sender, receiver).some((f) => f.id === ref.id);
      [grant] = app.shareCapGrants(
        person,
        "files",
        sender,
        source.label,
        [{ id: ref.id, label: folder.label, path: "" }],
        []
      );
    }
    scopes.push({ label, host: source.label, source: sender, existing,
      choice: "site" in ref ? "site:" + ref.site : "folder:" + ref.id });
    if (!existing) change.additions.push(grant);
  }
  return { ...target, scopes, changes: changes.filter((c) => c.additions.length) };
}

export async function grantAppShare(review: Plan, current: () => Plan | undefined) {
  const verify = () => {
    const next = current();
    if (
      !next ||
      next.scopes.length !== review.scopes.length ||
      next.identity !== review.identity ||
      next.managed !== review.managed ||
      next.receiver !== review.receiver ||
      next.scopes.some(
        (scope, i) =>
          scope.label !== review.scopes[i]?.label ||
          scope.host !== review.scopes[i]?.host ||
          scope.source !== review.scopes[i]?.source ||
          scope.choice !== review.scopes[i]?.choice ||
          (review.scopes[i]?.existing && !scope.existing)
      )
    ) {
      throw Error("The recipient or resources changed. Review again.");
    }
    return next;
  };
  for (const change of review.changes) {
    const next = verify().changes.find((c) => c.sender === change.sender);
    if (JSON.stringify(next) !== JSON.stringify(change)) throw Error("Sharing changed. Review again.");
    const saved = await app.replaceDeviceShare(
      change.sender,
      review.receiver,
      [...change.original, ...change.additions],
      change.original.map((g) => g.id),
      review.route
    );
    if (!saved) throw Error("Couldn’t confirm access on the host.");
  }
  verify();
}
