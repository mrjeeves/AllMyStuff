// Notification delivery only. Each sender has a subscription under its own
// scope, but launch URLs, icons and preferences belong to the app itself.
const appRoot = new URL("./",self.location.href);
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

// A push is only a hint. Do not render arbitrary payloads, actions or URLs.
self.addEventListener("push", event => {
  event.waitUntil(Promise.all([wakeOpenChats(), notifyChat()]));
});

function appWindow(client) {
  const url = new URL(client.url);
  return url.origin === appRoot.origin &&
    (url.pathname === appRoot.pathname || url.pathname === appRoot.pathname + "index.html");
}

// The hint carries no peer data and grants no access. An open app can
// resume its authenticated outbox exchange without a click or a focus change.
async function wakeOpenChats() {
  const windows = await self.clients.matchAll({type:"window",includeUncontrolled:true});
  for (const client of windows) {
    if (!appWindow(client)) continue;
    try { client.postMessage({type:"ams-chat-wake"}); }
    catch { /* A tab may have closed. */ }
  }
}

async function notifyChat() {
  // Different paired PCs have separate worker registrations. Share the sound
  // cooldown across them. Always display a visible, replaceable notification.
  if (self.navigator?.locks) {
    return self.navigator.locks.request("ams-chat-alert", showChat);
  }
  return showChat();
}

async function showChat() {
  let silent = false;
  try {
    const marker = new URL("silent", appRoot).href;
    silent = !!await self.caches.match(marker, {cacheName:"ams-alerts-v1"});
    if (!silent && self.caches.open) {
      const cache = await self.caches.open("ams-alerts-v1");
      const key = new URL("chat-alert-at", appRoot).href;
      const previous = Number(await (await cache.match(key))?.text());
      const now = Date.now();
      silent = previous <= now && now - previous < 15000;
      if (!silent) await cache.put(key, new Response(String(now)));
    }
  } catch { /* Storage may be unavailable. */ }
  return self.registration.showNotification("AllMyStuff", {
    ...(silent ? {silent:true} : {}),
    body:"New Chat activity. Open AllMyStuff to sync messages.",
    // Every push must produce a visible notice. Replace the same Chat
    // alert without requesting another sound when multiple PCs report it.
    tag:"ams-chat", renotify:false, data:{chat:true, at:Date.now()},
    icon:new URL("icon-192.png",appRoot).href,
  });
}

self.addEventListener("notificationclick", event => {
  const { data } = event.notification;
  event.notification.close();
  event.waitUntil(openApp(data?.id, data?.chat === true));
});

async function openApp(id, chat) {
  const url = new URL(appRoot);
  // Look up the destination locally, never follow a URL supplied in a message.
  const localId = Number.isSafeInteger(id) && id > 0 ? id : 0;
  url.hash = chat ? "push-chat" : "notice=" + localId;
  const windows = await self.clients.matchAll({type:"window",includeUncontrolled:true});
  for (const client of windows) {
    if (!appWindow(client)) continue;
    try {
      await client.focus();
      client.postMessage(chat ? {type:"ams-chat"} : {type:"ams-notification", id:localId});
      return;
    } catch { /* It may have closed while focusing. */ }
  }
  await self.clients.openWindow(url.href);
}
