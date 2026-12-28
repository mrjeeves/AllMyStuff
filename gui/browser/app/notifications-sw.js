// Each sender has a subscription under its own
// scope, but launch URLs, icons and preferences belong to the app itself.
const appRoot = new URL("./",self.location.href);
// The build fills this exact list. Never intercept a file, a hosted app,
// a user response, a build check, or anything outside this static bundle.
if (self.registration.scope === appRoot.href) {
  const build = "__AMS_BUILD__";
  const files = /*__AMS_SHELL__*/[];
  const urls = new Set(files.map(file => new URL(file,appRoot).href));
  const prefix = "ams-shell-v1-";
  const cacheName = prefix + build;
  let filling;
  async function fill() {
    const cache = await self.caches.open(cacheName);
    const saved = new Set((await cache.keys()).map(req => req.url));
    const missing = [...urls].filter(url => !saved.has(url));
    if (missing.length) {
      await cache.addAll(missing.map(url => new Request(url, {cache:"reload", credentials:"omit", redirect:"error"})));
      const page = await cache.match(appRoot.href);
      if (!page || !(await page.text()).includes('name="ams-build" content="' + build + '"')) {
        await self.caches.delete(cacheName);
        throw Error("Incomplete AMS deployment");
      }
    }
  }
  function prepare() {
    filling ??= fill().finally(()=>{filling=undefined;});
    return filling;
  }
  self.addEventListener("install", event => event.waitUntil(prepare().then(()=>self.skipWaiting())));
  self.addEventListener("message", event => {
    if (event.data !== "ams-check-offline" || !event.ports[0]) return;
    event.waitUntil(prepare().then(()=>event.ports[0].postMessage({build, ready:true}),
      ()=>event.ports[0].postMessage({build, ready:false})));
  });
  self.addEventListener("activate", event => event.waitUntil((async () => {
    for (const name of await self.caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await self.caches.delete(name);
    }
    await self.clients.claim();
  })()));
  self.addEventListener("fetch", event => {
    const req = event.request;
    // Browser share sheets sometimes put the URL in text. Never put it in
    // the server request or fetch it before the user reviews it in Library.
    if (req.method==="POST" && req.mode==="navigate" && req.url===new URL("install-web",appRoot).href) {
      event.respondWith((async()=>{
        const data=await req.formData();
        const candidate=String(data.get("url")||data.get("text")||"").match(/https:\/\/\S+/i)?.[0]||"";
        const result=new URL(appRoot);
        result.hash="install-web="+(candidate.length<=512 && !/[?#@\\]/.test(candidate)?encodeURIComponent(candidate):"");
        return Response.redirect(result.href,303);
      })());
      return;
    }
    if (req.method !== "GET" || req.cache === "no-store" || req.headers.has("Range")) return;
    const url = new URL(req.url);
    // Hash destinations such as #library and a share-sheet handoff still
    // navigate to the same cached shell. Never include them in cache keys.
    url.hash = "";
    const page = req.mode === "navigate" && (url.href.split("?")[0] === appRoot.href ||
      url.href.split("?")[0] === new URL("index.html",appRoot).href);
    if (!page && url.search && url.search !== "?build=" + build) return;
    const refresh = url.searchParams.has("ams-refresh");
    url.search = "";
    const key = page ? appRoot.href : url.href;
    if (!urls.has(key)) return;
    event.respondWith((async () => {
      // Offline launches should not wait for a dead network. Only the public,
      // versioned files in this build can be returned from Cache Storage.
      const saved = await (await self.caches.open(cacheName)).match(key);
      if (saved && (!page || self.navigator?.onLine === false) && !refresh) return saved;
      try {
        const reply = await fetch(req);
        return !reply.ok && saved ? saved : reply;
      } catch (error) {
        if (!saved) throw error;
        return saved;
      }
    })());
  });
}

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
