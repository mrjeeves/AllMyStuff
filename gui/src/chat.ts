import type { DirectConnection } from "./tauri";
import type { OwnedMember, VirtualRoom } from "./types";

export type ChatLine = {
  seq: number; id: string; thread: string; author: string;
  at: number; text: string; name: string; device?: string | null; target?: string | null;
  saved?: boolean;
  group?: { title: string; host: string; members: string[] } | null;
};
export type Contact = { id: string; label: string; online: boolean };
export type Conversation = {
  key: string; title: string; kind: "fleet" | "group" | "room";
  peers: Contact[]; room?: VirtualRoom; hint?: string;
};
export type Directory = {
  me: string;
  mine: boolean;
  name: string;
  members: OwnedMember[];
  links: DirectConnection[];
  contact: (id: string, label?: string) => Contact | null;
  canonical: (id: string) => string;
};

// A device is an attention target within one shared conversation. It never
// replaces the fleet as recipient, even when it is the only device online.
export function chatDirectory(book: Directory, rooms: VirtualRoom[], latest: ChatLine[]) {
  const threads: Conversation[] = [];
  const { me, mine, name, members, links, contact, canonical } = book;
  function contacts(devices: { key: string; label?: string }[]) {
    const result = new Map<string, Contact>();
    for (const device of devices) {
      const key = canonical(device.key);
      if (!key || key === me || result.has(key)) continue;
      const entry = contact(key, device.label);
      if (entry) result.set(key, entry);
    }
    return [...result.values()].sort((a,b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  }
  if (mine) threads.push({key:"own",title:name || "My fleet",kind:"fleet",
    peers:contacts(members.map(m => ({key:m.device,label:m.label}))), hint:"Your fleet"});
  for (const link of links) {
    if (!link.local.devices.some(d => canonical(d.key) === me)) continue;
    threads.push({ key:"fleet:" + link.id, title:link.remote.name || "Connected fleet", kind:"fleet",
      peers:contacts(link.remote.devices) });
  }
  for (const line of latest) {
    if (!line.group) continue;
    threads.push({key:line.thread,title:line.group.title,kind:"group",
      peers:contacts(line.group.members.map(key => ({key})))});
  }
  for (const room of rooms) {
    if (!room.members.some(m => canonical(m) === me)) continue;
    threads.push({key:"room:" + room.id,title:room.name,kind:"room",
      peers:contacts(room.members.map(key => ({key}))),room});
  }
  return threads;
}

export function address(conversation: Conversation, target: string | null) {
  if (target && (conversation.kind !== "fleet" || !conversation.peers.some(p => p.id === target))) {
    throw Error("Choose a device in this fleet.");
  }
  return {thread:conversation.key,target};
}

export function mergeHistory(previous: ChatLine[], incoming: ChatLine[]) {
  const byId = new Map(previous.map(m => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a,b) => a.at - b.at || a.id.localeCompare(b.id));
}
