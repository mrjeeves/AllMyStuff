import type { FleetIdentity } from "./fleet-order";
import type { DirectConnection } from "./tauri";
import type { OwnedMember, VirtualRoom } from "./types";

export type PendingAttachment = {name:string; path?:string; png?:string; preview?:string};
export const resourceKinds = {
  device: {title:"Device", icon:"devices", cap:null},
  folder: {title:"Shared folder", icon:"files", cap:"files"},
  drive: {title:"Drive", icon:"files", cap:"files"},
  site: {title:"Site", icon:"sites", cap:"sites"},
  screen: {title:"View screen", icon:"remote", cap:"console"},
  control: {title:"Remote Control", icon:"remote", cap:"console"},
  terminal: {title:"Terminal", icon:"terminal", cap:"terminal"},
  support: {title:"Support", icon:"support", cap:null},
} as const;
export type ResourceKind = keyof typeof resourceKinds;
export type ResourceCard = {kind:ResourceKind;device:string;item:string;title:string};
export type ChatLine = {
  inactive?:boolean; card?:ResourceCard;
  attachment?: {name:string; size:number; sha256:string; preview?:string};
  withdrawn?: string;
  removed?: boolean;
  seq: number; id: string; thread: string; author: string;
  at: number; text: string; name: string; device?: string | null; target?: string | null;
  saved?: boolean; unread?: number; replicated?:boolean; seen?:boolean;
  edited?:boolean; deleted?:boolean; bookmarked?:boolean;
  reactions?:{emoji:string;author:string}[];
  reply?:string; quote?:{name:string;author:string;text:string};
  group?: { title: string; host: string; members: string[]; policy?:{rev:number} } | null;
};
export type Contact = { id: string; label: string; online: boolean };
export type MeshContact = { key: string; thread: string; name: string };
export type Conversation = {
  key: string; title: string; kind: "fleet" | "group" | "room";
  peers: Contact[]; room?: VirtualRoom; hint?: string;
  inactive?:boolean;
  unavailable?: "offline" | "upgrade";
};
export type Directory = {
  me: string;
  mine: boolean;
  name: string;
  members: OwnedMember[];
  links: DirectConnection[];
  visible?: MeshContact[];
  legacy?: MeshContact[];
  contact: (id: string, label?: string) => Contact | null;
  canonical: (id: string) => string;
};

// Devices can resolve older fleets through their claimant chain. Reuse that
// display identity for discovery only. A verified sibling takes precedence.
export function upgradeContacts(
  candidates: string[], fleets: ReadonlyMap<string, FleetIdentity>,
  visible: MeshContact[], canonical: Directory["canonical"],
): MeshContact[] {
  const verified = new Set(visible.map(peer => fleets.get(canonical(peer.key))?.key));
  const contacts: MeshContact[] = [];
  for (const id of candidates) {
    const fleet = fleets.get(canonical(id));
    if (!fleet?.key.startsWith("fleet:") || verified.has(fleet.key)) continue;
    contacts.push({key:id, thread:"upgrade:"+fleet.key, name:fleet.label});
  }
  return contacts;
}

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
  if (mine) threads.push({key:"own",title:"My devices",kind:"fleet",
    peers:contacts(members.map(m => ({key:m.device,label:m.label}))), hint:name || "Your fleet"});
  for (const link of links) {
    if (!link.local.devices.some(d => canonical(d.key) === me)) continue;
    threads.push({ key:"fleet:" + link.id, title:link.remote.name || "Connected fleet", kind:"fleet",
      peers:contacts(link.remote.devices) });
  }
  // Only the node can assign a routable mesh conversation. Display labels
  // and cached fleet IDs are useful for finding older peers, never for sending.
  const listed = new Set(threads.flatMap(t => t.peers.map(p => p.id)));
  const meshThreads = new Map<string, Conversation>();
  for (const entry of [...(book.visible ?? []), ...(book.legacy ?? [])].sort((a,b) => a.key.localeCompare(b.key))) {
    const [device] = contacts([entry]);
    if (!device || listed.has(device.id)) continue;
    listed.add(device.id);
    const row = meshThreads.get(entry.thread) ?? {
      key:entry.thread, title:entry.name, kind:"fleet", peers:[] as Contact[],
      unavailable:entry.thread.startsWith("upgrade:") ? "upgrade" : undefined,
    };
    row.peers.push(device);
    meshThreads.set(entry.thread, row);
  }
  for (const row of meshThreads.values()) row.peers.sort((a,b) => a.label.localeCompare(b.label));
  threads.push(...[...meshThreads.values()].sort((a,b) => a.title.localeCompare(b.title) || a.key.localeCompare(b.key)));
  const own = new Set([me,...members.map(m=>canonical(m.device))]);
  for (const line of latest) {
    if (!line.group && line.thread.startsWith("fleet:mesh:") && !meshThreads.has(line.thread)) {
      threads.push({key:line.thread, title:own.has(line.author) ? "Fleet conversation" : line.name,
        kind:"fleet", peers:[], unavailable:"offline"});
    }
    if (!line.group) continue;
    threads.push({key:line.thread,title:line.group.title,kind:"group",inactive:line.inactive,
      peers:contacts(line.group.members.map(key => ({key})))});
  }
  for (const room of rooms) {
    if (!room.members.some(m => canonical(m) === me)) continue;
    threads.push({key:"room:" + room.id,title:room.name,kind:"room",
      peers:contacts(room.members.map(key => ({key}))),room});
  }
  return threads;
}

// Count only conversations Chat can open. A room has its own session
// counter, while fleet and group messages use the local history cursor.
export function unreadSummary(
  threads: Conversation[], latest: ChatLine[], unread: Record<string, number>,
  roomUnread: Record<string, number>, roomChat: Record<string, { at: number }[]>,
) {
  const previews = new Map(latest.map(m => [m.thread, m]));
  const seen = new Set<string>();
  let messages = 0, newest = "", time = -1, exact = true;
  for (const { key, room } of threads) {
    const count = room ? roomUnread[room.id] : unread[key];
    if (!count || seen.has(key)) continue;
    seen.add(key);
    messages += count;
    const preview = previews.get(key);
    if (!room && preview?.unread == null) exact = false;
    const at = (room ? roomChat[room.id]?.at(-1)?.at : preview?.at) ?? 0;
    if (at > time) { newest = key; time = at; }
  }
  const chats = seen.size;
  const chatLabel = chats === 1 ? "chat" : "chats";
  // Older nodes only report the latest line, so stick to the chat count.
  const label = exact
    ? messages.toLocaleString() + (messages === 1 ? " unread message in " : " unread messages in ") + chats.toLocaleString() + " " + chatLabel
    : chats.toLocaleString() + " unread " + chatLabel;
  return { messages, chats, newest, label, exact };
}

export function address(conversation: Conversation, target: string | null) {
  if (conversation.inactive) throw Error("You are no longer in this group.");
  if (conversation.unavailable) throw Error("No shared mesh available for this conversation.");
  if (target && (conversation.kind !== "fleet" || !conversation.peers.some(p => p.id === target))) {
    throw Error("Choose a device in this fleet.");
  }
  return {thread:conversation.key,target};
}

export function mergeHistory(previous: ChatLine[], incoming: ChatLine[]) {
  const byId = new Map(previous.map(m => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  for (const event of byId.values()) {
    const original = event.withdrawn && byId.get(event.withdrawn);
    if (original && original.attachment && original.author === event.author && original.thread === event.thread) {
      byId.set(original.id, {...original, removed:true});
    }
  }
  return [...byId.values()].sort((a,b) => a.at - b.at || a.id.localeCompare(b.id));
}

export type ChatPrefs = Partial<Record<"draft"|"mute"|"pin"|"archive"|"block"|"alias"|"unread",string>>;
export type ChatHit = Pick<ChatLine,"thread"|"id"|"seq"|"text"|"name"|"author"|"at">;

export function messageParts(text:string) {
  // Tokenize only the few formats we render. Never pass message HTML to the webview.
  return text.split(/(\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*|https?:\/\/[^\s<>"'\x60]+[\w/#=&%~-])/gi).map((value,i)=>{
    if(i%2===1){
      if(value.startsWith("\x60"))return {value:value.slice(1,-1),href:"",format:"code"};
      if(value.startsWith("**"))return {value:value.slice(2,-2),href:"",format:"bold"};
      try{
        const url=new URL(value);
        if(!url.username && !url.password && /^https?:$/.test(url.protocol))return {value,href:url.href,format:"link"};
      }catch{/* Plain text for invalid URLs. */}
    }
    return {value,href:"",format:"plain"};
  });
}

export function reactionCounts(m:ChatLine, me:string){
  const grouped=new Map<string,{emoji:string;count:number;mine:boolean}>();
  for(const {emoji,author} of m.reactions??[]){
    const item=grouped.get(emoji)??{emoji,count:0,mine:false};
    item.count++;item.mine ||= author===me;grouped.set(emoji,item);
  }
  return [...grouped.values()].sort((a,b)=>b.count-a.count||a.emoji.localeCompare(b.emoji));
}
