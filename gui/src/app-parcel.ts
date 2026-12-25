import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { compactInvitation } from "./app-icon-file";
import {
  audienceMatches, chatInvitation, invitedGameRoom, maxPackage, readAttachedApp, readParcel,
  type Audience, type Invitation, type Parcel,
} from "./fleet-apps";
import type { ChatLine, PendingAttachment } from "./chat";

const filename = "Application.amsapp";
const encode = (text: string) => new TextEncoder().encode(text);
const digest = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
export type AppMessage = { text: string; file?: PendingAttachment };

export async function prepareAppMessage(invite: Invitation, audience?: Audience): Promise<AppMessage> {
  const body = JSON.stringify({ ...invite, audience });
  const bytes = encode(body);
  const ref=invite.app.page?.bundle;
  if (!invite.app.page || (!ref && bytes.length <= maxPackage))
    return { text: chatInvitation(await compactInvitation(invite, audience), audience) };

  const { app, link } = readAttachedApp(body);
  let data:Blob|undefined, sha=digest(bytes);
  if(ref) {
    const {getBundle}=await import("./bundle-cache");
    const {envelope,hashBlob}=await import("./app-bundle");
    data=envelope(body,(await getBundle(ref)).archive);
    sha=await hashBlob(data);
  }
  const card: Parcel = {
    format: "ams.package/v1",
    room: invitedGameRoom(app,link),
    app: { id: app.id, name: app.name, version:app.version, visibility: app.visibility ?? "private" },
    size: data?.size??bytes.length, sha256: sha, audience,
  };
  return {
    text: "AMS app · " + app.name + "\n" + JSON.stringify(card),
    file: data ? {name:filename,blob:new File([data],filename)} : { name: filename, blob: new File([bytes], filename), appPackage: body },
  };
}

export function checkParcel(line: ChatLine, mine: Set<string>, group: boolean) {
  const header = readParcel(line.text);
  const file = line.attachment;
  if (!header || !file || file.name !== filename || file.size !== header.size ||
      file.sha256 !== header.sha256 || line.deleted || line.removed || line.withdrawn ||
      !audienceMatches(header, line.author, mine, group))
    throw Error("This app package is unavailable or addressed to another fleet.");
  return header;
}

export function verifyParcel(header: Parcel, body: string) {
  const bytes = encode(body);
  if (bytes.length !== header.size || digest(bytes) !== header.sha256)
    throw Error("The downloaded app does not match its invitation.");
  const entry = verifyDetails(header,body);
  if(entry.app.page?.bundle) throw Error("Missing package content.");
  return entry;
}
export function verifyDetails(header:Parcel,body:string) {
  const entry = readAttachedApp(body);
  if (entry.app.id !== header.app.id || entry.app.name !== header.app.name ||
      (header.room !== undefined && header.room !== invitedGameRoom(entry.app,entry.link)) ||
      (header.app.version !== undefined && entry.app.version !== header.app.version) ||
      (entry.app.visibility ?? "private") !== header.app.visibility ||
      entry.audience?.from !== header.audience?.from || entry.audience?.to !== header.audience?.to)
    throw Error("The invitation details changed.");
  return entry;
}
