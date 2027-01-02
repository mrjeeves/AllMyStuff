import { callPreview } from "./chat-call";
import { securityPlanKey, pushPlanKey, waitForPush } from "./browser/fleet-push";
import { browserPush, securityPush } from "./browser/browser-push.svelte";
import { closeChatPush, closeWebAlerts, listenWeb, loadWebOptions, notificationWorker, requestWebPermission, saveWebOptions, showWeb, supportsPush, webOptionsKey, webHint, webPermission } from "./browser/browser-notifications";
import { untrack } from 'svelte';
import { chatAlerts, openHistory, readHistory, changeHistory, type HistoryChange, type HistoryPage } from "./notification-storage";
import { inbox } from "./chat.svelte";
import { app, canonicalNodeId } from "./store.svelte";
import { AttentionMarks } from "./attention";
import { FleetAlerts, historyKey, noticeKey, type Receipt, type Report, type Message } from "./fleet-alerts";
import { isMobile, isTauri, onBundle, openChatWindow, sendBundle } from "./tauri";
import { recentChatPush } from "./browser/chat-readiness";
import { notificationPrefsKey as key, readAlerts, historyItem, historyLimit, pageSize, parseLimit, redact, type HistoryItem, ChatBursts, NoticeGate, onNotice, preferences, type Notice, type Preferences } from "./notifications";

const desktop = isTauri() && !isMobile();
function load() {
  try { return preferences(localStorage.getItem(key)); }
  catch { return preferences(null); }
}

// A dismissed Home hint is local UI state, separate from delivery preferences.
const setupKey = key + ".setupDismissed";
function setupDismissed() {
  try { return localStorage.getItem(setupKey)==="1"; }
  catch { return false; }
}
const limitKey = key + ".limit";
const incidentKey = key + ".incident";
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

async function permission(request: boolean, signal?: AbortSignal) {
  if (desktop) return;
  if (isTauri()) {
    const plugin = await import("@tauri-apps/plugin-notification");
    if (await plugin.isPermissionGranted()) return;
    if (request && await plugin.requestPermission() === "granted") return;
  } else {
    const current = webPermission();
    if (current === "granted") return;
    if (request && current === "default") {
      // Start the prompt in the tap itself. Browsers can leave it unanswered.
      const watch = new AbortController();
      try {
        const answer = await waitForPush(requestWebPermission(watch.signal),
          "No response from the browser. Check notification permissions and try again.", { ms: 30_000, signal });
        if (answer === "granted") return;
        if (answer === "default") throw Error("Permission wasn’t granted. You can try again later.");
      } finally { watch.abort(); }
    }
    throw Error(webHint(webPermission()));
  }
  throw Error("Allow notifications for AllMyStuff in your device or browser settings.");
}

async function show(item: HistoryItem) {
  const { title, body, peer } = item;
  const id = item.kind === "test" && app.appWindow === "settings" ? -1 : item.bannerId ?? ++next;
  routes.set(id, { ...item, title: "", body: "" });
  if (routes.size > 100) routes.delete(routes.keys().next().value!);
  const data = { title, body };
  if (desktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    // Both kinds need a withdrawable OS banner tagged with the local history ID.
    await invoke("show_os_notification", { id, ...data, supportPeer: peer ?? null, chatAlert: item.kind==="chat" || item.kind==="app" ? item.id : null });
  } else if (isTauri()) {
    const plugin = await import("@tauri-apps/plugin-notification");
    plugin.sendNotification({ id, ...data });
  } else {
    await showWeb(item, notifications.web.silent, () => activate(id));
  }
}

class Notifications {
  prefs = $state(load());
  setupDismissed = $state(setupDismissed());
  dismissSetup() {
    this.setupDismissed = true;
    try { localStorage.setItem(setupKey,"1"); }
    catch { /* Keep it dismissed in this window when storage is unavailable. */ }
  }
  web = $state(loadWebOptions());
  permission:ReturnType<typeof webPermission> = $state(webPermission());
  private waiting?:number;

  refreshBrowser() {
    this.permission = webPermission();
    if (this.prefs.enabled && this.permission === "granted") void notificationWorker();
    if (this.db) void this.page(this.log.page);
    if (!browserPush.state.busy) void browserPush.checkSubscription();
    if (!securityPush.state.busy) void securityPush.checkSubscription();
  }

  updateWeb(key:keyof typeof this.web,value:boolean) {
    this.web[key] = value;
    if (key==="closed" && !value) void browserPush.remove();
    try { saveWebOptions(this.web); }
    catch { this.storageError=true; }
  }

  async openById(id:number) {
    const db = this.db;
    if (!db && !this.storageError) { this.waiting=id; return; }
    if (db && id>0) {
      try {
        const item = await new Promise<HistoryItem|undefined>((resolve,reject)=>{
          const req=db.transaction("history").objectStore("history").get(id);
          req.onsuccess=()=>resolve(req.result);
          req.onerror=()=>reject(req.error);
        });
        if (this.db!==db) return;
        if (item) { this.open(item); return; }
      } catch { this.storageError=true; }
    }
    app.settingsOpen=false;
    app.openTask("device",undefined,"notifications");
  }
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
  private readingPage = false;
  private refreshQueued = false;
  private pending: HistoryChange[] = [];
  private lastId = 0;
  private presenting = new Map<number,Promise<void>>();
  private appItems = new Map<string,HistoryItem>();

  reports = $state.raw<Report[]>([]);
  marks = $derived(new AttentionMarks(canonicalNodeId(app.localId),app.fleetNetworkId,
    (keys,seen)=>this.fleet.record(keys,seen?"seen":"unseen")));
  readonly fleet = new FleetAlerts({
    send: ({scope,peer,packet})=>{ void sendBundle(scope,peer,packet).catch(()=>{}); },
    report: reports=>this.reports=reports,
    apply: changes=>this.applyFleet(changes),
  });

  private applyFleet(changes: Receipt[]) {
    const scope=this.fleet.scope;
    const history=new Map<string,"clear"|"read">();
    const seen:string[]=[], unseen:string[]=[];
    for (const [token,action] of changes) {
      if (action==="read" || action==="clear") history.set(token,action);
      else (action==="seen" ? seen : unseen).push(token);
    }
    if (seen.length) this.marks.mark(seen,true,false);
    if (unseen.length) this.marks.mark(unseen,false,false);
    if (this.db && history.size) void this.change({action:"fleet",lookup:item=>
      scope===this.fleet.scope ? history.get(historyKey(scope,item) ?? "") : undefined});
  }

  reduceAppUpdates(ref:string,title:string) {
    const item=this.appItems.get(ref);
    if (item?.appEvent!=="updates") return;
    void this.change({action:"updateCount",id:item.id,title});
    if (item.bannerId!=null) void this.dismiss([item]);
  }

  retireApp(ref:string) {
    const item=this.appItems.get(ref);
    if (!item) return;
    this.appItems.delete(ref);
    // Remove a live request synchronously, including the bell dot. The
    // history transaction below refills the page and updates sibling windows.
    const current=this.log;
    const row=[...current.recent,...current.rows].find(r=>r.id===item.id);
    if (row) this.log={...current,rows:current.rows.filter(r=>r.id!==item.id),
      recent:current.recent.filter(r=>r.id!==item.id),total:Math.max(0,current.total-1),
      unread:Math.max(0,current.unread-(row.read?0:1))};
    void this.change({action:"retire",id:item.id});
    if (item.bannerId!=null) void this.dismiss([item]);
  }

  // Read the actual rows so retention, dismissal, redaction and read state
  // apply to the CLI exactly as they do to the bell, including older pages.
  async appHistory() {
    const db=this.db;
    if (!db || !this.appItems.size) return [];
    const store=db.transaction("history").objectStore("history");
    const rows=await Promise.all([...this.appItems.values()].map(({id})=>
      new Promise<HistoryItem|undefined>((resolve,reject)=>{
        const req=store.get(id);
        req.onsuccess=()=>resolve(req.result);
        req.onerror=()=>reject(req.error);
      })));
    if (this.db!==db) return [];
    return rows.filter((i):i is HistoryItem=>!!i?.appRef && this.appItems.get(i.appRef)?.id===i.id)
      .map(i=>this.prefs.previews?i:redact(i)).sort((a,b)=>b.id-a.id);
  }

  async useDevice(device: string, settings = false) {
    if (isTauri() && device === "this") device = "";
    if (this.device === device) return;
    const generation = ++this.generation;
    if (this.device) for (const ref of this.appItems.keys()) this.retireApp(ref);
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
      // A Settings window reads history for the limit confirmation. Only
      // the main renderer owns startup cleanup and fleet synchronization.
      if (settings) {
        await this.page(0);
        return;
      }
      const changes = this.pending.splice(0);
      const [expired]=await Promise.all([{action:"resetApps"} as const, ...changes, { action: "trim" } as const]
        .map(change => changeHistory(db, change, this.limit)));
      if (expired.length) void this.dismiss(expired);
      if (this.db === db) {
        this.fleet.replay();
        await this.page(0);
      }
    } catch {
      if (generation === this.generation) this.storageError = true;
    } finally {
      if (generation === this.generation) {
        this.loading = false;
        if (this.waiting != null) {
          const id=this.waiting;
          this.waiting=undefined;
          void this.openById(id);
        }
      }
    }
  }

  private scheduleRefresh() {
    if (!this.refreshQueued || this.readingPage) return;
    const revision = this.revision;
    setTimeout(() => {
      // A newer explicit page read already includes these committed writes.
      if (revision === this.revision) void this.page(this.log.page);
    }, 35);
  }

  async page(index: number) {
    const db = this.db;
    if (!db) return;
    const revision = ++this.revision;
    this.refreshQueued = false;
    this.readingPage = true;
    try {
      const log = await readHistory(db, index);
      if (db === this.db && revision === this.revision) this.log = log;
    } catch { if (db === this.db) this.storageError = true; }
    finally {
      if (revision === this.revision) {
        this.readingPage = false;
        // Changes committed during this read need a fresh view of the
        // page we just opened, even if navigation took longer than 35ms.
        this.scheduleRefresh();
      }
    }
  }

  async change(change: HistoryChange) {
    const db = this.db;
    if (!db) {
      if (!this.storageError && this.pending.length < pageSize) this.pending.push(change);
      return;
    }
    try {
      const scope=this.fleet.scope;
      const affected=await changeHistory(db, change, this.limit);
      if (db!==this.db) return;
      if (change.action==="fleet") {
        const banners=affected.filter(item=>item.bannerId!=null);
        if (banners.length) void this.dismiss(banners);
      } else if (affected.length && scope && scope===this.fleet.scope) {
        const keys=affected.flatMap(item=>historyKey(scope,item) ?? []);
        this.fleet.record(keys,["clear","clearRead","remove"].includes(change.action) ? "clear" : "read");
      }
      if (change.action==="add" && change.item.kind==="security") {
        // Sibling AMS windows can now read the committed notification.
        localStorage.setItem(incidentKey, String(change.item.id));
      }
      if (app.browserWorkspace) {
        if (change.action === "read" || change.action === "remove") void closeWebAlerts(change.id);
        if (["clear","redact","readAll"].includes(change.action)) void closeWebAlerts();
      }
      // Coalesce writes landing in the same burst, including bulk fleet sync.
      if (this.db === db && !this.refreshQueued) {
        this.refreshQueued = true;
        this.scheduleRefresh();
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
      } else await closeWebAlerts(items.map(r=>r.id));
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
    if (item.kind === "app") {
      app.openTask("library", undefined, item.appEvent==="updates"?"updates":item.appRef);
    } else if (item.kind === "security") {
      if (item.messageId?.startsWith("owner-")) {
        // Challenges belong to the receiving session. A new Security webview
        // would have an empty queue and no trusted copy of the request.
        void import("./owner-desk.svelte").then(({desk}) => {
          const request = desk.queue.find(r => "owner-" + r.c.nonce === item.messageId);
          if (request && request.c.expires > Date.now()) app.showTask({page:"security",selected:"owner-"+request.c.nonce});
          else app.toast("info", "Check pending requests in the original AMS window. Requests expire after two minutes.");
        });
      } else app.openTask("security", undefined, item.messageId);
    } else if (item.kind === "fleetRequest") {
      app.openTask("sharing");
    } else if (item.kind === "chat" && item.thread) {
      app.openTask("rooms", undefined, item.thread);
    } else {
      app.openTask("support");
      if (item.kind === "supportChat" && item.peer && app.isCecCustomer(item.peer)) {
        if (app.browserWorkspace || isMobile()) app.supportChatNode = item.peer;
        else void openChatWindow(item.peer);
      }
    }
  }

  async set(option: keyof Preferences, value: boolean, sender?:string, signal?:AbortSignal) {
    this.busy = true;
    this.tested = false;
    this.error = "";
    try {
      if (option === "enabled" && value) {
        await permission(true, signal);
        if (signal?.aborted) return;
      }
      if (option === "enabled" && app.browserWorkspace) {
        this.permission = webPermission();
        if (value) void notificationWorker();
        else { void closeWebAlerts(); await securityPush.remove(); }
      }
      if (app.browserWorkspace && !value && (option==="enabled" || option==="chat")) await browserPush.remove();
      this.prefs[option] = value;
      localStorage.setItem(key, JSON.stringify(this.prefs));
      if (app.browserWorkspace && sender!==undefined && this.web.closed && this.prefs.chat)
        await browserPush.enable(sender);
      if (option === "previews" && !value) await this.change({ action: "redact" });
    } catch (e) {
      if (!signal?.aborted) this.error = e instanceof Error ? e.message : String(e);
    } finally { this.busy = false; if (app.browserWorkspace) this.permission=webPermission(); }
  }

  async enablePush(only="", signal?:AbortSignal) {
    // Ask for system permission directly inside the tap, before any network I/O.
    await this.set("enabled",true,only,signal);
  }

  async test() {
    this.busy = true;
    this.tested = false;
    this.error = "";
    try {
      await permission(true);
      const item: HistoryItem = { id: this.newId(), kind: "test", at: Date.now(), read: 0,
        title: "AllMyStuff", body: "Test notification · Chat and Support alerts appear here." };
      await this.change({ action: "add", item });
      try { await show(item); }
      catch (e) { await this.change({action:"remove",id:item.id}); throw e; }
      this.tested = true;
    } catch (e) { this.error = String(e); }
    finally { this.busy = false; if (app.browserWorkspace) this.permission=webPermission(); }
  }

  receive(event: Notice, gate: NoticeGate, reading: string, alert = true) {
    if (!gate.accept(event, this.prefs, reading)) return;
    // A room identifier belongs in the signed conversation, never the OS preview.
    const message = event.kind === "chat" ? { ...event, text: callPreview(event.text) } : event;
    const item = historyItem(message, this.newId(), Date.now(), this.prefs.previews);
    const scope=this.fleet.scope;
    if (scope) {
      item.syncScope=scope;
      item.syncKey=noticeKey(scope,event);
      const state=this.fleet.status(item.syncKey);
      if (state==="clear") return;
      if (state==="read") item.read=1;
    }
    const banner = !item.read && alert && !(app.browserWorkspace && this.web.away && (event.kind==="chat" ? inbox.attentive() : document.hasFocus() && !document.hidden))
      && !(app.browserWorkspace && event.kind==="chat" && recentChatPush(item.at))
      && gate.banner(event, this.prefs, item.at);
    if(item.kind==="chat"){
      if(!inbox.readWindow)delete item.messageId;
    }
    if (banner && (item.kind==="chat" || item.kind==="app")) item.bannerId=++next;
    if (item.appRef) this.appItems.set(item.appRef,{...item,title:"",body:""});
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
      if (item.appRef && (!this.prefs.apps || this.appItems.get(item.appRef)?.id!==item.id)) return;
      await show(item.kind==="security"
        ? {...item,title:"AllMyStuff",body:"Review security activity in AMS."}
        : this.prefs.previews ? item : redact(item));
      this.error = "";
    } catch (e) { this.error = String(e); }
  }
}
export const notifications = new Notifications();

export function startNotifications() {
  const gate = new NoticeGate();
  const incidentAdded = (event:StorageEvent) => {
    if (event.key === incidentKey) void notifications.page(notifications.log.page);
  };
  window.addEventListener("storage",incidentAdded);
  // Let a foreground sibling's read event cancel a redundant desktop banner.
  // Coalesce bursts per conversation without polling the fleet.
  const pending=new ChatBursts();
  const stopSync=$effect.root(()=>{
    const fleet=notifications.fleet;
    $effect(()=>{
      const me=canonicalNodeId(app.localId), scope=app.fleetNetworkId;
      const members=app.ownedFleet?.members.map(m=>canonicalNodeId(m.device)) ?? [];
      const online=app.onlineFleetIds;
      const versions=new Map(online.map(id=>[id,app.machineByAnyId(id)?.version]));
      untrack(()=>fleet.bind(me,scope,members,online,versions));
    });
    $effect(()=>{
      let stopped=false;
      const off=onBundle<Message>(message=>{
        if (!stopped && message?.packet?.alerts===1 && typeof message.peer==="string")
          fleet.receive({...message,peer:canonicalNodeId(message.peer)});
      }).catch(()=>undefined);
      const resume=()=>fleet.tick();
      const storage=(e:StorageEvent)=>fleet.storage(e.key);
      window.addEventListener("storage",storage);
      window.addEventListener("online",resume);
      window.addEventListener("pageshow",resume);
      document.addEventListener("visibilitychange",resume);
      const interval=setInterval(resume,45000);
      void off.then(()=>{ if (!stopped) resume(); });
      return ()=>{
        stopped=true; void off.then(fn=>fn?.()); clearInterval(interval);
        window.removeEventListener("storage",storage);
        window.removeEventListener("online",resume);
        window.removeEventListener("pageshow",resume);
        document.removeEventListener("visibilitychange",resume);
      };
    });
    // The foreground already has a Review banner. Coalesce background
    // requests until the inbox clears, without sending any details to the OS.
    let waiting = false;
    $effect(() => {
      const request = app.direct.requests.find(r => r.inbound && !r.accepting);
      if (request && !waiting && (document.hidden || !document.hasFocus())) {
        untrack(() => notifications.receive({kind:"fleetRequest", id:request.ticket, sender:""}, gate, ""));
      }
      waiting = !!request;
    });
    $effect(() => {
      const sync = (event: StorageEvent) => {
        if (event.key === key) {
          const previous = notifications.prefs;
          notifications.prefs = load();
          if (previous.previews && !notifications.prefs.previews) void notifications.change({action:"redact"});
        }
        if (event.key === setupKey || event.key === null) notifications.setupDismissed = setupDismissed();
        if (event.key === limitKey) {
          notifications.limit = loadLimit();
          void notifications.change({action:"trim"});
        }
        if (!app.browserWorkspace) return;
        if (event.key === webOptionsKey) notifications.web = loadWebOptions();
        if (event.key === securityPlanKey) void securityPush.checkSubscription();
        if (event.key === pushPlanKey) void browserPush.checkSubscription();
      };
      window.addEventListener("storage",sync);
      return () => window.removeEventListener("storage",sync);
    });
    // Permission is requested only on a tap. Once allowed, enrollment,
    // a settings change or a restored session can complete setup in any order.
    $effect(()=>{
      if (app.browserWorkspace && app.fleetNetworkId && !notifications.busy && notifications.prefs.enabled &&
          notifications.prefs.chat && notifications.web.closed &&
          notifications.permission==="granted" && supportsPush())
        untrack(()=>void browserPush.ensure());
    });
    // A generic Web Push notification represents all conversations. Never
    // remove it on an empty startup snapshot or while another chat is unread.
    let previous=new Map<string,{seq:number;unread?:number;seen?:boolean;deleted?:boolean}>();
    $effect(()=>{
      if(!app.browserWorkspace || !inbox.supportsChanges || !inbox.latest.length){
        previous.clear();return;
      }
      const lines=inbox.latest;
      const caughtUp=lines.every(m=>m.unread===0);
      const revised=lines.some(m=>{
        const old=previous.get(m.thread);
        return (old?.unread??0)>0 || (m.seen && (!old?.seen || old.seq!==m.seq)) ||
          (m.deleted && (!old?.deleted || old.seq!==m.seq));
      });
      // A restored archive alone cannot confirm that a wake-up push was read.
      if(previous.size && caughtUp && revised)untrack(()=>void closeChatPush(Date.now()));
      previous=new Map(lines.map(m=>[m.thread,m]));
    });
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
    if (focused && event.kind === "supportChat" && (app.supportChatNode === event.peer ||
        (app.taskLocation.page === "support" && app.browserReceivingSupport.technician?.tech === event.peer))) return;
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
    if (app.browserWorkspace) {
      notifications.refreshBrowser();
      return listenWeb(id => void notifications.openById(id), () => notifications.refreshBrowser(), () => {
        app.settingsOpen=false;
        app.openTask("rooms");
      }, () => { app.settingsOpen=false; app.openTask("security"); });
    }
    return undefined;
  }
  const unlisten = listenForClick().catch(() => undefined);
  return () => { window.removeEventListener("storage",incidentAdded);stop();stopSync();pending.clear();routes.clear(); void unlisten.then(off => off?.()); };
}
