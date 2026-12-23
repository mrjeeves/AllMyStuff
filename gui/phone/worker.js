// All keys are relative to this one public game. Never intercept a fleet
// request, a participant's message, a query string or another app's assets.
const base = self.registration.scope;
const prefix = "ams-page:" + base + "|";
const name = prefix + "__BUILD__";
const files = ["./","./app.amsapp","./icon.png","./icon-192.png","./manifest.webmanifest","./runtime/player.js"];
const urls = new Set(files.map(path => new URL(path,base).href));
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(name).then(cache=>cache.addAll(
    [...urls].map(url=>new Request(url,{cache:"reload",credentials:"omit"}))
  )));
});
self.addEventListener("activate",event=>{
  event.waitUntil((async()=>{
    for (const key of await caches.keys())
      if (key.startsWith(prefix) && key!==name) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch",event=>{
  const req=event.request;
  if (req.method!=="GET" || !urls.has(req.url)) return;
  event.respondWith(caches.open(name).then(async cache=>(await cache.match(req)) ?? fetch(req)));
});
