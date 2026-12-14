import { inbox } from "./chat.svelte";
import { app } from "./store.svelte";
import { isMobile, isTauri, openChatWindow } from "./tauri";
import { content, NoticeGate, onNotice, preferences, type Notice, type Preferences } from "./notifications";

const key = "ams.notifications.v1";
const desktop = isTauri() && !isMobile();
function load() {
  try { return preferences(localStorage.getItem(key), desktop); }
  catch { return preferences(null, desktop); }
}

type Route = { thread?: string; peer?: string };
const routes = new Map<number, Route>();
let next = Math.floor(Math.random() * 1_000_000_000);

function activate(id: number) {
  const target = routes.get(id);
  if (!target) return;
  routes.delete(id);
  app.settingsOpen = false;
  if (target.thread) {
    inbox.jumpTo = target.thread;
    app.openTask("rooms");
  } else {
    app.openTask("support");
    if (target.peer && app.isCecCustomer(target.peer)) {
      if (isMobile()) app.supportChatNode = target.peer;
      else void openChatWindow(target.peer);
    }
  }
}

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

async function show(data: { title: string; body: string }, route?: Route) {
  const id = ++next;
  if (route) {
    routes.set(id, route);
    if (routes.size > 100) routes.delete(routes.keys().next().value!);
  }
  if (desktop) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("show_os_notification", { id, ...data, supportPeer: route?.peer ?? null });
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

  async set(option: keyof Preferences, value: boolean) {
    this.busy = true;
    this.tested = false;
    this.error = "";
    try {
      if (option === "enabled" && value) await permission(true);
      this.prefs[option] = value;
      localStorage.setItem(key, JSON.stringify(this.prefs));
    } catch (e) { this.error = String(e); }
    finally { this.busy = false; }
  }

  async test() {
    this.busy = true;
    this.tested = false;
    this.error = "";
    try {
      await permission(true);
      await show({ title: "AllMyStuff", body: "Test notification · Chat and Support alerts appear here." });
      this.tested = true;
    } catch (e) { this.error = String(e); }
    finally { this.busy = false; }
  }

  async deliver(event: Notice) {
    try {
      await permission(false);
      if (!this.prefs.enabled) return;
      const route = event.kind === "chat" ? { thread: event.thread }
        : event.kind === "supportChat" ? { peer: event.peer } : {};
      await show(content(event, this.prefs.previews), route);
      this.error = "";
    } catch (e) { this.error = String(e); }
  }
}
export const notifications = new Notifications();

export function startNotifications() {
  const gate = new NoticeGate();
  const stop = onNotice(event => {
    const focused = document.hasFocus() && !document.hidden && !app.settingsOpen;
    if (focused && event.kind === "supportChat" && app.supportChatNode === event.peer) return;
    if (gate.accept(event, notifications.prefs, focused ? inbox.reading : "", Date.now())) {
      void notifications.deliver(event);
    }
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
  return () => { stop(); routes.clear(); void unlisten.then(off => off?.()); };
}
