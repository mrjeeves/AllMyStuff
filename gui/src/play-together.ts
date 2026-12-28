import type { RoomBinding } from "./app-room";
import type { ChatLine } from "./chat";
import { SvelteSet } from "svelte/reactivity";
import { app, canonicalNodeId } from "./store.svelte";
import { inbox } from "./chat.svelte";
import { deviceLock } from "./device-lock.svelte";
import { isTauri } from "./tauri";
import { appRecipients, privateAudience, deliverAppMessage } from "./app-sharing";
import { appKey, appLink, invitedGameRoom, mayShare, sharePackage, type Installation } from "./fleet-apps";
import { appOptions } from "./app-options.svelte";
import { prepareAppMessage } from "./app-parcel";

export function playFriends(record:Installation) {
  if (!mayShare(record)) return [];
  return appRecipients().filter(t=>t.kind==="fleet" && t.key!=="own" &&
    (record.app.visibility==="public" || privateAudience(t)));
}
export function friend(record:Installation, thread:string) {
  const row=playFriends(record).find(t=>t.key===thread);
  if (!row) throw Error("Choose an available friend in Chat.");
  return row;
}

// Never give the sandbox a conversation or a way to send an invitation.
// The only window handoff is a short-lived reference to a trusted UI tap.
export type PlayTarget = {thread:string;author?:string;code?:string};
const scope=(record:Installation)=>JSON.stringify([app.localId,app.fleetNetworkId,record.app.id,
  record.app.version,record.instance,record.mode]);
const handoff="ams.play.open";
export function openPlay(record:Installation,target:PlayTarget) {
  if(deviceLock.locked || !record.app.page?.multiplayer) throw Error("Open an available multiplayer game.");
  const ticket="play-"+crypto.randomUUID();
  localStorage.setItem(handoff,JSON.stringify({ticket,scope:scope(record),expires:Date.now()+60_000,target}));
  app.openTask("userApp",ticket,record.app.id,appOptions.get(appKey(record.app.id),"inline",record.app.desktop==="main-if-open"));
}
export function openInvitation(record:Installation,line:Pick<ChatLine,"thread"|"author">,link?:string) {
  const code=invitedGameRoom(record.app,link);
  if (!code || line.thread==="own" || inbox.ownDevices.has(line.author) || !appRecipients().some(t=>t.key===line.thread && t.kind==="fleet")) return false;
  openPlay(record,{thread:line.thread,author:line.author,code});
  return true;
}
export function takePlay(record:Installation,ticket?:string):PlayTarget|undefined {
  if(!ticket?.startsWith("play-")) return;
  try {
    const input=JSON.parse(localStorage.getItem(handoff)??"null");
    if(input?.ticket!==ticket)return;
    localStorage.removeItem(handoff);
    if(input.scope===scope(record) && Date.now()<input.expires)return input.target;
  } catch { /* A stale navigation entry must never send a new invitation. */ }
  return;
}

export async function sendGame(record:Installation,thread:string,code:string,current:()=>boolean) {
  const row=friend(record,thread);
  const identity=scope(record);
  const audience=record.app.visibility==="public" ? undefined : privateAudience(row);
  const invitation={...sharePackage(record,"copy"),link:appLink(record.app,"join",code)};
  const {text,file}=await prepareAppMessage(invitation,audience);
  const valid=()=>{
    if (deviceLock.locked || identity!==scope(record) || !current())return false;
    const next=friend(record,thread);
    return next.title===row.title && (!audience || JSON.stringify(privateAudience(next))===JSON.stringify(audience));
  };
  await deliverAppMessage(row,text,valid,undefined,undefined,file);
  return {thread,title:row.title,packageBytes:file?.blob?.size};
}

export type Check = {thread:string;device:string;data:string};
type InviteLine = Pick<ChatLine,"thread"|"author"|"id">;
const dismissed=new SvelteSet<string>();
const inviteKey=(line:InviteLine)=>JSON.stringify([app.localId,app.fleetNetworkId,line.thread,line.author,line.id]);
export function declined(line:InviteLine) { return dismissed.has(inviteKey(line)); }
export function refusal(id:string,code:string) { return JSON.stringify(["ams.decline/1",id,code]); }
export async function declineGame(line:InviteLine,id:string,code:string) {
  if(deviceLock.locked || inbox.ownDevices.has(line.author) || line.thread==="own" ||
     !appRecipients().some(t=>t.kind==="fleet" && t.key===line.thread))
    throw Error("This invitation is no longer available.");
  dismissed.add(inviteKey(line));
  // A live decline is best effort. It never queues a message or cancels
  // another player's session on this fleet.
  return inbox.play(line.thread,line.author,refusal(id,code)).catch(()=>false);
}
export type Guest = Required<PlayTarget>;
export type Seat = {thread:string;title:string;expires:number;id?:string;device?:string};
// Require both ephemeral venue signers and both session IDs. Only a direct,
// pinned Chat peer in the chosen conversation may confirm this exact pair.
export function playerCheck(record:Installation,code:string,pair:RoomBinding,answer:boolean) {
  if (![pair.hostKey,pair.guestKey].every(k=>typeof k==="string" && /^[0-9a-f]{64}$/.test(k)) ||
      ![pair.host,pair.guest].every(id=>typeof id==="string" && /^[0-9a-f-]{36}$/.test(id)) ||
      pair.host===pair.guest || pair.hostKey===pair.guestKey || !/^\d{9}$/.test(code)) return "";
  return JSON.stringify(["ams.play/1",record.app.id,record.app.version,record.mode,code,
    pair.host,pair.hostKey,pair.guest,pair.guestKey,answer]);
}
export function checkedFriend(msg:Check) {
  if(deviceLock.locked || inbox.ownDevices.has(msg.device))return;
  return appRecipients().find(t=>t.kind==="fleet" && t.key===msg.thread &&
    t.peers.some(p=>canonicalNodeId(p.id)===msg.device));
}
export function listenForPlayer(handle:(msg:Check)=>void, eventName="allmystuff://chat-play") {
  if(isTauri()) {
    let stop=false,off:(()=>void)|undefined;
    const ready=import("@tauri-apps/api/event").then(async({listen})=>{
      off=await listen<Check>(eventName,({payload})=>handle(payload));
      if(stop)off();
      return !stop;
    }).catch(()=>false);
    return Object.assign(()=>{stop=true;off?.();},{ready});
  }
  const listener=(event:Event)=>handle((event as CustomEvent<Check>).detail);
  window.addEventListener(eventName,listener);
  return Object.assign(()=>window.removeEventListener(eventName,listener),{ready:Promise.resolve(true)});
}
