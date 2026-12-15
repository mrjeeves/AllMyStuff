import { callPreview } from "./chat-call";
import { untrack } from 'svelte';
import { chatAlerts, openHistory, readHistory, changeHistory, type HistoryChange, type HistoryPage } from "./notification-storage";
import { inbox } from "./chat.svelte";
import { app } from "./store.svelte";
import { isMobile, isTauri, openChatWindow } from "./tauri";
import { readAlerts, historyItem, historyLimit, pageSize, parseLimit, redact, type HistoryItem, ChatBursts, NoticeGate, onNotice, preferences, type Notice, type Preferences } from "./notifications";

const key = "ams.notifications.v1";
const desktop = isTauri() && !isMobile();
function load() {
  try { return preferences(localStorage.getItem(key), desktop); }
  catch { return preferences(null, desktop); }
}

const limitKey = key + ".limit";
function loadLimit() {
  try { return parseLimit(localStorage.getItem(limitKey)) ?? historyLimit; }
  catch { return historyLimit; }
}
const empty = (): HistoryPage => ({ page: 0, unread: 0, total: 0, rows: [], recent: [] });

// Native notification IDs are signed 32-bit integers. Keep only routing
// details for the most recent banners, independent of local retention.
const routes = new Map<number, HistoryItem>();
function activate(id: number) {
  const item = routes.get(id);
  if (item) { routes.delete(id); notifications.open(item); }
}

let next = Math.floor(Math.random() * 1_000_000_000);

async function permission(request: boolean) {
  if (desktop) return;
  if (isTauri()) {
    const plugin = await import("@tauri-apps/plugin-notification");
    if (await plugin.isPermissionGranted()) return;
    if (request && await plugin.requestPermission() === "granted") return;
  } else {
    if (!window.isSecureContext || !("Notification" in window)) {
      throw Error("This browser can’t show notifications here. Try the desktop app.");
    }
    if (Notification.permission === "granted") return;
    if (request && await Notification.requestPermission() === "granted") return;
  }
  throw Error("Allow notifications for AllMyStuff in your device or browser settings.");
}

async function show(item: HistoryItem) {
  const { title, body, peer } = item;
  const id = item.bannerId ?? ++next;
  routes.set(id, { ...item, title: "", body: "" });
  if (routes.size > 100) routes.delete(routes.keys().next().value!);
  const data = { title, body };
  if (desktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("show_os_notification", { id, ...data, supportPeer: peer ?? null, chatAlert: item.kind==="chat" ? item.id : null });
  } else if (isTauri()) {
    const plugin = await import("@tauri-apps/plugin-notification");
    plugin.sendNotification({ id, ...data });
  } else {
    const banner = new Notification(data.title, { body: data.body });
    banner.onclick = () => { window.focus(); activate(id); banner.close(); };
  }
}

class Notifications {
  prefs = $state(load());
  error = $state("");
  busy = $state(false);
  tested = $state(false);

  log = $state.raw<HistoryPage>(empty());
  limit = $state(loadLimit());
  storageError = $state(false);
  loading = $state(false);
  private db?: IDBDatabase;
  private device = "";
  private generation = 0;
  private revision = 0;
  private refreshQueued = false;
  private pending: HistoryChange[] = [];
  private lastId = 0;
  private presenting = new Map<number,Promise<void>>();

  async useDevice(device: string) {
    if (isTauri() && device === "this") device = "";
    if (this.device === device) return;
    const generation = ++this.generation;
    this.db?.close();
    this.db = undefined;
    if (this.device) {
      this.pending = [];
      routes.clear();
      this.log = empty();
    }
    this.device = device;
    this.storageError = false;
    this.loading = !!device;
    if (!device) return;
    try {
      const db = await openHistory(device);
      if (generation !== this.generation) { db.close(); return; }
      this.db = db;
      const changes = this.pending.splice(0);
      await Promise.all([...changes, { action: "trim" } as const]
        .map(change => changeHistory(db, change, this.limit)));
      if (this.db === db) await this.page(0);
    } catch {
      if (generation === this.generation) this.storageError = true;
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  async page(index: number) {
    const db = this.db;
    if (!db) return;
    const revision = ++this.revision;
    try {
      const log = await readHistory(db, index);
      if (db === this.db && revision === this.revision) this.log = log;
    } catch { if (db === this.db) this.storageError = true; }
  }

  async change(change: HistoryChange) {
    const db = this.db;
    if (!db) {
      if (!this.storageError && this.pending.length < pageSize) this.pending.push(change);
      return;
    }
    try {
      await changeHistory(db, change, this.limit);
      // Coalesce writes landing in the same burst, including bulk fleet sync.
      if (this.db === db && !this.refreshQueued) {
        this.refreshQueued = true;
        setTimeout(() => {
          this.refreshQueued = false;
          void this.page(this.log.page);
        }, 35);
      }
    } catch { if (db === this.db) this.storageError = true; }
  }

  // The service can receive a sibling's signed read while this GUI is closed.
  // Reconcile on archive changes and on opening the local notification store.
  async reconcile(counts: Map<string,number>) {
    const db=this.db;
    if(!db || !counts.size)return;
    try {
      const rows=await chatAlerts(db,counts.keys());
      if(!rows.length || db!==this.db)return;
      const seen=await inbox.readStatus(rows.flatMap(r=>r.messageId?[r.messageId]:[]));
      if(db!==this.db)return;
      const ids=readAlerts(rows,counts,seen);
      if(!ids.length)return;
      await this.change({action:"receipts",ids});
      const read=new Set(ids);
      const banners=rows.filter(r=>read.has(r.id) && r.bannerId!=null);
      if(banners.length && db===this.db)await this.dismiss(banners);
    } catch(e) { if(db===this.db)this.error=String(e); }
  }

  private async dismiss(items:HistoryItem[]) {
    // A sibling can read during OS delivery. Close only after the banner exists.
    await Promise.all(items.map(i=>this.presenting.get(i.id)));
    for(const item of items)routes.delete(item.bannerId!);
    try {
      if(desktop) {
        const {invoke}=await import("@tauri-apps/api/core");
        for(let i=0;i<items.length;i+=256) {
          await invoke("dismiss_chat_notifications",{ids:items.slice(i,i+256).map(r=>r.id)});
        }
      } else if(isTauri()) {
        const plugin=await import("@tauri-apps/plugin-notification");
        await plugin.removeActive(items.map(r=>({id:r.bannerId!})));
      }
    } catch { /* History remains authoritative when the OS cannot withdraw alerts. */ }
  }

  async setLimit(value: number) {
    if (!Number.isSafeInteger(value) || value < 1) return;
    try {
      localStorage.setItem(limitKey, String(value));
      this.limit = value;
      await this.change({ action: "trim" });
    } catch { this.storageError = true; }
  }

  private newId() {
    this.lastId = Math.max(Date.now() * 1000, this.lastId + 1);
    return this.lastId;
  }

  open(item: HistoryItem) {
    void this.change({ action: "read", id: item.id });
    if (item.kind === "test") {
      app.openSettings("notifications");
      return;
    }
    app.settingsOpen = false;
    if (item.kind === "chat" && item.thread) {
      inbox.jumpTo = item.thread;
      app.openTask("rooms");
    } else {
      app.openTask("support");
      if (item.kind === "supportChat" && item.peer && app.isCecCustomer(item.peer)) {
        if (isMobile()) app.supportChatNode = item.peer;
        else void openChatWindow(item.peer);
      }
    }
  }

  async set(option: keyof Preferences, value: boolean) {
    this.busy = true;
    this.tested = false;
    this.error = "";
    try {
      if (option === "enabled" && value) await permission(true);
      this.prefs[option] = value;
      localStorage.setItem(key, JSON.stringify(this.prefs));
      if (option === "previews" && !value) await this.change({ action: "redact" });
    } catch (e) { this.error = String(e); }
    finally { this.busy = false; }
  }

  async test() {
    this.busy = true;
    this.tested = false;
    this.error = "";
    try {
      await permission(true);
      const item: HistoryItem = { id: this.newId(), kind: "test", at: Date.now(), read: 0,
        title: "AllMyStuff", body: "Test notification · Chat and Support alerts appear here." };
      await show(item);
      void this.change({ action: "add", item });
      this.tested = true;
    } catch (e) { this.error = String(e); }
    finally { this.busy = false; }
  }

  receive(event: Notice, gate: NoticeGate, reading: string, alert = true) {
    if (!gate.accept(event, this.prefs, reading)) return;
    // A room identifier belongs in the signed conversation, never the OS preview.
    const message = event.kind === "chat" ? { ...event, text: callPreview(event.text) } : event;
    const item = historyItem(message, this.newId(), Date.now(), this.prefs.previews);
    const banner = alert && gate.banner(event, this.prefs, item.at);
    if(item.kind==="chat"){
      if(!inbox.readWindow)delete item.messageId;
      if(banner)item.bannerId=++next;
    }
    const generation=this.generation;
    const done=this.change({action:"add",item}).then(()=>{
      return banner && generation===this.generation ? this.deliver(item) : undefined;
    });
    if(item.bannerId!=null){
      this.presenting.set(item.id,done);
      void done.finally(()=>this.presenting.delete(item.id));
    }
  }

  private async deliver(item: HistoryItem) {
    const generation = this.generation;
    try {
      await permission(false);
      if (!this.prefs.enabled || generation !== this.generation) return;
      await show(this.prefs.previews ? item : redact(item));
      this.error = "";
    } catch (e) { this.error = String(e); }
  }
}
export const notifications = new Notifications();

export function startNotifications() {
  const gate = new NoticeGate();
  // Let a foreground sibling's read event cancel a redundant desktop banner.
  // Coalesce bursts per conversation without polling the fleet.
  const pending=new ChatBursts();
  const stopSync=$effect.root(()=>{
    let prior=new Map<string,string>();
    let lastUnread=0;
    $effect(()=>{
      if(!inbox.supportsChanges || notifications.loading || !notifications.log.unread){
        prior.clear();lastUnread=0;return;
      }
      const changes=new Map<string,number>(), next=new Map<string,string>();
      for(const m of inbox.latest) {
        const revision=m.seq+"/"+m.unread+"/"+!!m.seen+"/"+!!m.deleted;
        next.set(m.thread,revision);
        if(lastUnread!==notifications.log.unread || prior.get(m.thread)!==revision)
          changes.set(m.thread,m.unread??-1);
      }
      lastUnread=notifications.log.unread;
      prior=next;
      untrack(()=>void notifications.reconcile(changes));
    });
  });
  const stop = onNotice(event => {
    const focused = document.hasFocus() && !document.hidden && !app.settingsOpen;
    if (focused && event.kind === "supportChat" && app.supportChatNode === event.peer) return;
    if(event.kind==="chat" && inbox.supportsChanges){
      const account=inbox.me, fleet=app.fleetNetworkId;
      pending.add(event,async events=>{
        // The preview can be a different (even outgoing) message.
        const seen=await inbox.readStatus(events.map(e=>e.id)).catch(()=>new Set<string>());
        const {thread}=event;
        if(account!==inbox.me || fleet!==app.fleetNetworkId || !inbox.unread[thread] || inbox.quiet(thread))return;
        const reading=inbox.attentive() && !app.settingsOpen && inbox.historyReady && !inbox.error ? inbox.reading : "";
        const latest=inbox.latest.find(m=>m.thread===thread);
        const live=events.filter(e=>{
          const line=latest?.id===e.id ? latest : inbox.messages.find(m=>m.id===e.id);
          return !seen.has(e.id) && !(line?.seen || line?.deleted || line?.removed) && (!e.at || e.at>=Date.now()-120_000);
        });
        live.forEach((e,i)=>notifications.receive(e,gate,reading,i===live.length-1));
      });
      return;
    }
    notifications.receive(event, gate, focused && inbox.attentive() ? inbox.reading : "");
  });
  async function listenForClick() {
    if (desktop) {
      const { listen } = await import("@tauri-apps/api/event");
      return listen<number>("allmystuff://notification-click", e => activate(e.payload), { target: "main" });
    }
    if (isTauri()) {
      const { onAction } = await import("@tauri-apps/plugin-notification");
      const listener = await onAction(e => {
        // Native Android/iOS wrap the notification in an action envelope.
        const action = e as { actionId?: string; notification?: { id?: number } };
        const id = action.notification?.id ?? e.id;
        if (action.actionId !== "dismiss" && id != null) activate(id);
      });
      return () => listener.unregister();
    }
    return undefined;
  }
  const unlisten = listenForClick().catch(() => undefined);
  return () => { stop();stopSync();pending.clear();routes.clear(); void unlisten.then(off => off?.()); };
}
