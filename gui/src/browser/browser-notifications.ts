import type { HistoryItem } from "../notifications";

export const webDefaults = { tab:true, badge:true, away:true, closed:true, silent:false };
export const webOptionsKey = "ams.notifications.web.v1";
export function loadWebOptions() {
  const prefs = { ...webDefaults };
  try {
    const raw = JSON.parse(localStorage.getItem(webOptionsKey) || "{}");
    for (const k of Object.keys(prefs) as (keyof typeof prefs)[]) {
      if (typeof raw?.[k] === "boolean") prefs[k] = raw[k];
    }
  } catch { /* Keep this browser's defaults. */ }
  return prefs;
}
export function saveWebOptions(prefs:typeof webDefaults) {
  localStorage.setItem(webOptionsKey, JSON.stringify(prefs));
  if ("caches" in window) {
    const silent=prefs.silent;
    // Service workers cannot access localStorage. Share just the sound setting.
    void caches.open("ams-alerts-v1").then(async cache=>{
      const marker=new URL("./silent",location.href).href;
      if(silent) await cache.put(marker,new Response("1"));
      else await cache.delete(marker);
    }).catch(()=>{});
  }
}

export function webPermission() {
  if (!window.isSecureContext) return "insecure";
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    if (!(navigator as Navigator & { standalone?:boolean }).standalone &&
        !matchMedia("(display-mode: standalone)").matches) return "install";
  }
  return "Notification" in window ? Notification.permission : "unsupported";
}

export function isSamsungInternet() {
  return /SamsungBrowser\//i.test(navigator.userAgent);
}

// An installed Android app can return from App info with permission changed
// while its original requestPermission() promise is still pending. Only accept
// the browser's own permission value, never infer consent from a focus event.
export function requestWebPermission(signal:AbortSignal): Promise<NotificationPermission> {
  const prompt=Notification.requestPermission();
  return new Promise((resolve,reject)=>{
    prompt.then(resolve,reject);
    function check() {
      if (signal.aborted) return;
      const permission=Notification.permission;
      if (permission==="granted" || permission==="denied") resolve(permission);
    }
    window.addEventListener("focus",check,{signal});
    window.addEventListener("pageshow",check,{signal});
    document.addEventListener("visibilitychange",check,{signal});
    if (navigator.permissions?.query) {
      void navigator.permissions.query({name:"notifications"}).then(status=>{
        if (signal.aborted) return;
        status.addEventListener("change",check,{signal});
        check();
      }).catch(()=>{ /* Some browsers do not expose notification permissions here. */ });
    }
    check();
  });
}

export function webHint(current:ReturnType<typeof webPermission>) {
  switch (current) {
    case "insecure": return "Open AllMyStuff over HTTPS for system alerts.";
    case "install": return "On iPhone and iPad, add AllMyStuff to your Home Screen and open it from the icon to enable alerts.";
    case "unsupported": return "This browser supports the in-app inbox only.";
    case "denied": return "Notifications are blocked. Allow them in site or device settings.";
    case "granted": return "This browser allows system notifications.";
    default: return "Turn on system notifications to ask this browser for permission.";
  }
}

let worker:Promise<ServiceWorkerRegistration | undefined> | undefined;
export function supportsPush() {
  return "PushManager" in window && "serviceWorker" in navigator;
}

export function notificationWorker(slot="") {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return Promise.resolve(undefined);
  // One signing key per service worker registration. Extra scopes never
  // control app pages or contain fleet IDs. The root also serves local alerts.
  const root=new URL("./",location.href);
  if (!slot) return worker ??= register(root,root).catch(()=>{ worker=undefined; return undefined; });
  const scope=new URL("push/"+slot+"/",root);
  return navigator.serviceWorker.getRegistration(scope.href).then(existing=>
    existing?.scope===scope.href && existing.active ? existing : register(root,scope));
}

function register(root:URL,scope:URL) {
  return navigator.serviceWorker.register(new URL("notifications-sw.js",root), {scope:scope.href})
    .then(async registration => {
      if (registration.active) return registration;
      const pending = registration.installing ?? registration.waiting;
      if (pending) await new Promise<void>((resolve,reject) => {
        function check() {
          if (pending!.state === "activated" || pending!.state === "redundant") {
            pending!.removeEventListener("statechange",check);
            if (pending!.state === "activated") resolve();
            else reject(new Error("Notification service did not start."));
          }
        }
        pending.addEventListener("statechange",check);
        check();
      });
      return registration;
    });
}

const transient = new Map<number,Notification>();
export async function showWeb(item:HistoryItem, silent:boolean, click:()=>void) {
  const options:NotificationOptions = {
    body:item.body, icon:new URL("./icon-192.png",location.href).href,
    tag:"ams-"+item.id, data:{id:item.id}, ...(silent ? {silent:true} : {}),
  };
  // Mobile browsers generally require persistent notifications via a service worker.
  const registration = await notificationWorker();
  if (registration?.showNotification) {
    await registration.showNotification(item.title,options);
    return;
  }
  const banner = new Notification(item.title,options);
  transient.set(item.id,banner);
  banner.onclose=()=>transient.delete(item.id);
  banner.onclick = () => { window.focus(); click(); banner.close(); };
}

export async function closeWebAlerts(id?:number|number[]) {
  const ids=id==null ? null : new Set(Array.isArray(id)?id:[id]);
  for(const [key,banner] of transient)if(!ids || ids.has(key)){
    banner.close();
    transient.delete(key);
  }
  try {
    // A previous session's app banner can outlive the page that posted it.
    const registration = await (worker ?? navigator.serviceWorker?.getRegistration());
    if (!registration?.getNotifications) return;
    for (const alert of await registration.getNotifications()) {
      if (alert.tag.startsWith("ams-") && (!ids || ids.has(alert.data?.id))) alert.close();
    }
  } catch { /* Some browsers only implement showNotification. */ }
}

// Each paired sender has its own scope. A newer push may already have
// replaced this one by the time the registration lookup resolves.
export async function closeChatPush(through:number) {
  try {
    const root=new URL("./",location.href).href;
    const registrations=await navigator.serviceWorker?.getRegistrations()??[];
    for(const registration of registrations) {
      if(registration.scope!==root && !registration.scope.startsWith(root+"push/"))continue;
      const alerts=await registration.getNotifications({tag:"ams-chat"});
      for(const alert of alerts)if(alert.tag==="ams-chat" && alert.data?.chat===true &&
        (alert.data.at??0)<=through)alert.close();
    }
  } catch { /* Some platforms only support displaying a notification. */ }
}

export function listenWeb(open:(id:number)=>void, refresh:()=>void, chat:()=>void, security:()=>void=()=>{}) {
  function message(e:MessageEvent) {
    if (e.origin === location.origin && e.data?.type === "ams-security") return security();
    if (e.origin === location.origin && e.data?.type === "ams-chat") return chat();
    if (e.origin === location.origin && e.data?.type === "ams-notification" &&
        Number.isSafeInteger(e.data.id)) open(e.data.id);
  }
  function route() {
    if (location.hash==="#push-security") {
      history.replaceState(history.state,"",location.pathname+location.search);
      return security();
    }
    if (location.hash==="#push-chat") {
      history.replaceState(history.state,"",location.pathname+location.search);
      return chat();
    }
    const match = /^#notice=(\d{1,16})$/.exec(location.hash);
    if (!match) return;
    history.replaceState(history.state,"",location.pathname+location.search);
    open(Number(match[1]));
  }
  navigator.serviceWorker?.addEventListener("message",message);
  window.addEventListener("hashchange",route);
  window.addEventListener("focus",refresh);
  window.addEventListener("pageshow",refresh);
  route();
  return () => {
    navigator.serviceWorker?.removeEventListener("message",message);
    window.removeEventListener("hashchange",route);
    window.removeEventListener("focus",refresh);
    window.removeEventListener("pageshow",refresh);
  };
}

const initialTitle="AllMyStuff";
export function unreadIndicators(count:number,prefs:typeof webDefaults) {
  const title = (count && prefs.tab ? "(" + count.toLocaleString() + ") " : "") + initialTitle;
  if (document.title !== title) document.title = title;
  try {
    const op = count && prefs.badge ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.();
    void op?.catch(() => {});
  } catch { /* App icon badging requires OS support. */ }
}

// Report observable readiness. The browser can verify a subscription and
// fleet presence, but cannot see the PC's service or OS delivery policy.
type Readiness = {
  permission: ReturnType<typeof webPermission>;
  enabled: boolean;
  chat: boolean;
  closed: boolean;
  supported: boolean;
  fleet: string | null;
  online: readonly string[];
  push: ReturnType<typeof import("./fleet-push").initialPushState>;
};

export function notificationStatus({permission, enabled, chat, closed, supported, fleet, online, push}: Readiness) {
  const review = "Review settings";
  const manage = "Manage notifications";
  const status = (severity:"off"|"partial"|"unknown"|"ready", detail:string, action=review) =>
    ({severity, detail, action});
  if (permission === "install") return status("partial", "Open the Home Screen app to receive alerts.", "Add to Home Screen");
  if (permission === "denied") return status("off", "Blocked by your browser. Allow notifications in site settings.");
  if (permission === "insecure" || permission === "unsupported") return status("off", webHint(permission));
  if (push.plan?.removing && push.error) return status("off", "Some senders are still paired. Retry removal.");
  if (permission !== "granted" || !enabled) return status("off", "System alerts are off. You can still check the bell.", "Enable notifications");
  if (!chat) return status("partial", "Chat alerts are off.", manage);
  if (!closed || !supported) return status("partial", "Chat alerts work only while the app is open.", manage);
  if (!fleet) return status("partial", "Join a fleet for Chat alerts when the app is closed.");
  if (push.busy) return status("unknown", "Checking your notification senders…", manage);
  if (push.error) return status("partial", "A sender needs attention. Check pairing in Settings.");
  if (!push.plan || push.plan.removing || push.plan.fleet !== fleet)
    return status("partial", "Choose a sender for Chat alerts when the app is closed.");
  const senders = push.plan.senders;
  if (!senders.length) return status("partial", "Waiting to pair. Open AllMyStuff on a fleet PC.");
  if(senders.some(s=>push.direct?.includes(s.peer) && (!push.plan?.only || push.plan.only===s.peer)))
    return status("ready","An external manager is online for Chat and game alerts.",manage);
  if (push.plan.only?.startsWith("relay:")) {
    const provider=push.providers?.find(p=>p.key===push.plan?.only);
    return provider && push.confirmedManager===provider.key && senders.some(s=>s.peer===provider.key)
      ? status("ready", "Paired through "+provider.name+".", manage)
      : status("partial", "Waiting for the manager to reconnect.", manage);
  }
  const live = senders.filter(s => online.includes(s.peer)).length;
  if (!live && push.providers?.some(p=>p.key===push.confirmedManager && senders.some(s=>s.peer===p.key)))
    return status("ready", "An external manager can send Chat and game alerts.",manage);
  if (!live) return status("partial", senders.length === 1
    ? "Your paired PC is offline. Keep it online for Chat alerts."
    : "All paired PCs are offline. Keep one online for Chat alerts.");
  return status("ready", (live === 1 ? "1 paired PC online." : live + " paired PCs online.") +
    " Chat alerts can reach you when the app is closed.", manage);
}
