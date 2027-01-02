import type { ChatLine } from "./chat";

// Only a random, device-local reference is saved. A notification is never
// authority to send a copy or to install anything.
export type AppNotice = {
  kind:"app"; event:"permission"|"request"|"ready"|"declined"|"failed"|"updates";
  id:string; syncId?:string; sender:string; name:string; version?:string; count?:number; approved?:boolean;
};
export type Notice =
  | AppNotice
  | { kind: "security"; approval?:boolean; activity?:boolean; id: string; sender: string; until: number; source?:string; policy?:string; action?:import("./security").PinAction; occurred?:number }
  | { kind: "chat"; id: string; thread: string; sender: string; text: string; context?: string; at?:number }
  | { kind: "supportChat"; id: string; peer: string; sender: string; text: string }
  | { kind: "request"; id: string; sender: string; control: boolean }
  | { kind: "fleetRequest"; id: string; sender: string }
  | { kind: "approved" | "declined"; id: string; sender: string };

export const notificationPrefsKey = "ams.notifications.v1";
export const defaults = { enabled: false, chat: true, supportChat: true, approvals: true, apps:true, previews: true };
export type Preferences = typeof defaults;

export function preferences(raw: string | null): Preferences {
  const result = { ...defaults };
  try {
    const stored = JSON.parse(raw ?? "{}");
    for (const key of Object.keys(defaults) as (keyof Preferences)[]) {
      if (typeof stored?.[key] === "boolean") result[key] = stored[key];
    }
  } catch { /* use device defaults */ }
  return result;
}

// Only the main app installs a sink. Popouts receive the same node events.
let sink: ((event: Notice) => void) | undefined;
export function onNotice(receive: (event: Notice) => void) {
  sink = receive;
  return () => { if (sink === receive) sink = undefined; };
}
export function notify(event: Notice) { sink?.(event); }

// Prefer exact committed arrivals. A list refresh can already contain the
// message before its event, and a late arrival need not be the preview.
// Thread-only events remain available for nodes predating arrival IDs.
export function incomingLines(lines: ChatLine[], previous: ChatLine[], changed: Set<string>,
  me: string, mine: Set<string>, now: number, arrivals:ChatLine[] = []) {
  const last = new Map(previous.map(m => [m.thread, m.id]));
  const candidates = new Map(arrivals.map(m => [m.id,m]));
  for (const m of lines) {
    if (changed.has(m.thread) && last.get(m.thread)!==m.id) candidates.set(m.id,m);
  }
  return [...candidates.values()].filter(m => m.at >= now - 120_000 && m.author !== me &&
    !m.deleted && !m.seen && !m.removed && !m.withdrawn && (m.thread === "own" || !mine.has(m.author)));
}

type ChatNotice = Extract<Notice,{kind:"chat"}>;

// From the first arrival, allow a short window for sibling reads. Never
// restart the clock on a busy thread. A single banner represents the batch.
export class ChatBursts {
  private pending = new Map<string,{events:Map<string,ChatNotice>;timer:ReturnType<typeof setTimeout>}>();
  add(event:ChatNotice, flush:(events:ChatNotice[])=>void) {
    const {thread}=event;
    let batch=this.pending.get(thread);
    if(!batch){
      const events=new Map<string,ChatNotice>();
      const timer=setTimeout(()=>{
        this.pending.delete(thread);
        flush([...events.values()]);
      },900);
      batch={events,timer};
      this.pending.set(thread,batch);
    }
    batch.events.set(event.id,event);
  }
  clear(){
    for(const batch of this.pending.values())clearTimeout(batch.timer);
    this.pending.clear();
  }
}

export function incomingSupport(from: "client" | "technician", dialed: boolean, grantedOrActive: boolean) {
  return dialed ? from === "client" : from === "technician" && grantedOrActive;
}

function clean(raw: string, max: number) {
  const chars = Array.from(raw.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").trim());
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : chars.join("");
}

// Explicitly select what may reach the lock screen. Never pass the node
// event, peer IDs, verification codes or session metadata to the OS.
export function content(event: Notice, preview: boolean) {
  const name = clean(event.sender, 60) || "Someone";
  switch (event.kind) {
    case "app": {
      const label=clean(event.name,48)+(event.version?" v"+clean(event.version,40):"");
      if (event.event==="permission") return {title:"App permission request",
        body:preview ? label+" · Review on behalf of "+name : "Open App Library for details."};
      if (event.event==="updates") {
        const count=event.count??1;
        return {title:count===1?"App update available":count+" app updates available",
          body:"Review updates in App Library."};
      }
      const titles={request:"App request",ready:event.approved?"App request approved":"Ready to install",
        declined:"App request declined",failed:"App download failed"};
      const body={
        request:name+" wants "+label+". One copy only.",
        ready:label+" from "+name+" is ready to review.",
        declined:name+" declined your request for "+label+".",
        failed:"Retry "+label+" from "+name+"."
      };
      return {title:titles[event.event],body:preview ? body[event.event] : "Open App Library for details."};
    }
    case "security": return event.activity ? {title:"Fleet security activity",body:"Review activity in Security."} : event.approval ? {title:"Owner approval requested",body:"Review a fleet change in Security."} : { title:event.until ? "PIN lockout" : event.action ? "PIN check failed in Settings" : "Failed unlock", body: (preview ? name + " · " : "") + "Review in Security." };
    case "fleetRequest":
      return { title: "Fleet connection request", body: "Review the request in AllMyStuff → Sharing." };
    case "request":
      return { title: "Support request", body: name + " wants to " +
        (event.control ? "view and control" : "view") + " this device. Review in AllMyStuff." };
    case "approved": return { title: "Support approved", body: name + " accepted your request." };
    case "declined": return { title: "Support declined", body: name + " declined your request." };
    case "chat":
    case "supportChat": {
      const context = event.kind === "chat" ? event.context : "Support";
      return {
        title: context ? name + " · " + clean(context, 48) : name,
        body: (preview && clean(event.text, 180)) || "New message",
      };
    }
  }
}

export const historyLimit = 1000;
export const pageSize = 50;
export type HistoryItem = {
  syncScope?:string; syncKey?:string;
  securityBurst?:string;
  id: number; at: number; read: 0 | 1; kind: Notice["kind"] | "test";
  title: string; body: string; thread?: string; peer?: string; messageId?: string; bannerId?: number;
  appEvent?:AppNotice["event"]; appRef?:string; appHidden?:boolean;
};

// A presentation group only. Each attempt keeps its own read receipt, link and audit entry.
export function notificationGroups(rows: readonly HistoryItem[]) {
  const groups: HistoryItem[][] = [];
  const bursts = new Map<string,HistoryItem[]>();
  for (const item of rows) {
    const key = item.kind === "security" && item.securityBurst;
    const group = key && bursts.get(key);
    if (group) group.push(item);
    else {
      const next = [item];
      groups.push(next);
      if (key) bursts.set(key,next);
    }
  }
  return groups;
}

export function historyItem(event: Notice, id: number, at: number, preview: boolean): HistoryItem {
  return {
    id, at, read: 0, kind: event.kind, ...content(event, preview),
    ...(event.kind==="app" ? {appRef:event.id,appEvent:event.event,appHidden:!preview} : {}),
    ...(event.kind === "chat" ? { thread: event.thread, messageId: event.id } : {}),
    ...(event.kind === "security" ? { messageId:event.id, securityBurst:!event.until && event.source && event.policy ? JSON.stringify([event.source,event.policy,event.action,Math.floor((event.occurred??at)/60000)]) : undefined } : {}),
    ...(event.kind === "supportChat" ? { peer: event.peer } : {}),
  };
}

// Older history rows have no message ID. Only retire those if the archive
// confirms there are no unread messages left in that conversation.
export function readAlerts(rows: HistoryItem[], counts: Map<string,number>, seen: Set<string>) {
  return rows.filter(row => row.kind==="chat" && !row.read && row.thread && counts.has(row.thread) &&
    (row.messageId ? seen.has(row.messageId) : counts.get(row.thread)===0)).map(row=>row.id);
}

export function redact(item: HistoryItem): HistoryItem {
  if (item.kind==="app" && item.appEvent!=="updates" && !item.appHidden)
    return {...item,body:"Open App Library for details.",appHidden:true};
  return (item.kind === "chat" || item.kind === "supportChat") && item.body !== "New message"
    ? { ...item, body: "New message" } : item;
}

export function parseLimit(raw: string | null) {
  const text = raw?.trim();
  if (!text || !/^[0-9]+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export class NoticeGate {
  private seen = new Set<string>();
  private recent: number[] = [];
  private alerted = new Map<string,number>();

  accept(event: Notice, prefs: Preferences, reading: string) {
    const category = event.kind === "app" ? "apps" :
      event.kind === "chat" || event.kind === "supportChat" ? event.kind : "approvals";
    const scope = event.kind === "chat" ? event.thread : event.kind === "supportChat" ? event.peer : "";
    const key = JSON.stringify([event.kind, scope, event.id]);
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value!);
    return event.kind === "security" || prefs[category] && !(event.kind === "chat" && reading === scope);
  }

  // The OS switch and burst limit only affect banners. Keep the local inbox useful even in quiet mode.
  banner(event: Notice, prefs: Preferences, now: number) {
    if (!prefs.enabled) return false;
    if (event.kind==="app" && event.event==="declined") return false;
    // Bound banner bursts across threads. Never crowd out an approval with chat.
    if (event.kind === "chat" || event.kind === "supportChat" || event.kind==="app") {
      this.recent = this.recent.filter(t => now - t < 10_000);
      if (this.recent.length >= 5) return false;
      if(event.kind==="chat") {
        for(const [thread,at] of this.alerted) if(now-at>=15_000 || now<at)this.alerted.delete(thread);
        if(this.alerted.has(event.thread))return false;
        this.alerted.set(event.thread,now);
      }
      this.recent.push(now);
    }
    return true;
  }
}
