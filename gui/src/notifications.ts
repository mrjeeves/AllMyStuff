import type { ChatLine } from "./chat";

export type Notice =
  | { kind: "chat"; id: string; thread: string; sender: string; text: string; context?: string }
  | { kind: "supportChat"; id: string; peer: string; sender: string; text: string }
  | { kind: "request"; id: string; sender: string; control: boolean }
  | { kind: "approved" | "declined"; id: string; sender: string };

export const defaults = { enabled: true, chat: true, supportChat: true, approvals: true, previews: true };
export type Preferences = typeof defaults;

export function preferences(raw: string | null, desktop: boolean): Preferences {
  const result = { ...defaults, enabled: desktop };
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

// A chat update is an invalidation, including on history sync. A plain list
// refresh (boot, discovery, receipt, identity change) must never page the user.
export function incomingLines(lines: ChatLine[], previous: ChatLine[], changed: Set<string>,
  me: string, mine: Set<string>, now: number) {
  if (!changed.size) return [];
  const last = new Map(previous.map(m => [m.thread, m.id]));
  return lines.filter(m => changed.has(m.thread) && last.get(m.thread) !== m.id &&
    m.at >= now - 120_000 && m.author !== me && (m.thread === "own" || !mine.has(m.author)));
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
  id: number; at: number; read: 0 | 1; kind: Notice["kind"] | "test";
  title: string; body: string; thread?: string; peer?: string;
};

export function historyItem(event: Notice, id: number, at: number, preview: boolean): HistoryItem {
  return {
    id, at, read: 0, kind: event.kind, ...content(event, preview),
    ...(event.kind === "chat" ? { thread: event.thread } : {}),
    ...(event.kind === "supportChat" ? { peer: event.peer } : {}),
  };
}

export function redact(item: HistoryItem): HistoryItem {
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

  accept(event: Notice, prefs: Preferences, reading: string) {
    const category = event.kind === "chat" || event.kind === "supportChat" ? event.kind : "approvals";
    const scope = event.kind === "chat" ? event.thread : event.kind === "supportChat" ? event.peer : "";
    const key = JSON.stringify([event.kind, scope, event.id]);
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value!);
    return prefs[category] && !(event.kind === "chat" && reading === scope);
  }

  // The OS switch and burst limit only affect banners. Keep the local inbox useful even in quiet mode.
  banner(event: Notice, prefs: Preferences, now: number) {
    if (!prefs.enabled) return false;
    // Bound banner bursts across threads. Never crowd out an approval with chat.
    if (event.kind === "chat" || event.kind === "supportChat") {
      this.recent = this.recent.filter(t => now - t < 10_000);
      if (this.recent.length >= 5) return false;
      this.recent.push(now);
    }
    return true;
  }
}
