// Exercise the generated browser runtime with real WebRTC and a loopback
// Nostr relay. No real account, device, external venue, STUN or TURN.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { test } from "node:test";
import { chromium } from "playwright-core";
import { WebSocketServer } from "ws";
import { checkAttachmentRelays } from "./test-chat-transfer.mjs";

test("offline browser upgrade preserves the IndexedDB device and signs both TLS roles", async t => {
  const browser = await chromium.launch({ channel: process.env.AMS_TEST_BROWSER || "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({serviceWorkers:"block"});
  const loaded = new Map();
  // No loopback server, sockets or external network. Serve the shipped WASM
  // bindings from memory with the same paths as the offline app.
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://offline.invalid") return route.abort();
    if (url.pathname === "/") return route.fulfill({
      contentType:"text/html",body:'<!doctype html><html data-ams-build="offline"></html>',
    });
    const file = url.pathname.match(/^\/app\/runtime\/([\w.-]+\.(?:m?js|wasm))$/)?.[1];
    if (!file) return route.abort();
    const path = file === "browser-tls.mjs" ? "./src/browser/" : "./dist-browser/app/runtime/";
    loaded.set(file,url.search);
    return route.fulfill({
      body:await readFile(new URL(path + file,import.meta.url)),
      contentType:file.endsWith(".wasm") ? "application/wasm" : "text/javascript",
    });
  });
  await page.goto("https://offline.invalid/");
  const initial = await page.evaluate(async () => {
    const sdk = await import("/app/runtime/ams-browser.js");
    const legacy = {name:"Studio", ...await crypto.subtle.generateKey("Ed25519",true,["sign","verify"])};
    await new Promise((resolve,reject)=>{
      const request = indexedDB.open("allmystuff-browser",1);
      request.onupgradeneeded = () => request.result.createObjectStore("identity");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction("identity","readwrite");
        tx.objectStore("identity").put(legacy,"current");
        tx.oncomplete = () => { request.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    });
    const before = await sdk.describeBrowserIdentity(legacy);
    const upgraded = await sdk.loadBrowserIdentity();
    if (upgraded.privateKey.extractable) throw Error("Still exportable");
    return before;
  });
  await page.reload();
  const restored = await page.evaluate(async () => {
    const sdk = await import("/app/runtime/ams-browser.js");
    const { createBrowserTls } = await import("/app/runtime/browser-tls.mjs");
    const local = await sdk.loadBrowserIdentity();
    const remote = {name:"Peer", ...await crypto.subtle.generateKey("Ed25519",false,["sign","verify"])};
    if (local.privateKey.extractable) throw Error("Migration did not persist");
    const me = await sdk.describeBrowserIdentity(local);
    const peer = await sdk.describeBrowserIdentity(remote);
    for (const [a,b] of [[{...local,...me},{...remote,...peer}],[{...remote,...peer},{...local,...me}]]) {
      const client = await createBrowserTls(a,b.id,true);
      const server = await createBrowserTls(b,a.id,false);
      try {
        await server.open(client.flight());
        await client.open(server.flight());
        await server.open(client.flight());
        const bytes = await client.open(server.seal(Uint8Array.of(42)));
        if (bytes?.[0] !== 42) throw Error("Protected record failed");
      } finally { client.free(); server.free(); }
    }
    return me;
  });
  assert.deepEqual(restored,initial);
  // TLS loads on the first protected connection, independently of settings.
  for (const file of ["ams-tls.js","ams-tls_bg.wasm"]) {
    assert.equal(loaded.get(file),"?build=offline");
  }
});

test("Chat fetches an attachment through one or both fleets", { timeout: 45_000 }, async t => {
  const { browser } = await fixture(t);
  await checkAttachmentRelays(browser);
});

async function fixture(t) {
  const server = createServer(async (req, res) => {
    if (req.url === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    const file = req.url.slice(1);
    if (/^[\w.-]+\.(js|wasm)$/.test(file)) {
      try {
        const data = await readFile(new URL("./dist-browser/app/runtime/" + file, import.meta.url));
        return res.writeHead(200, { "Content-Type": file.endsWith(".wasm") ? "application/wasm" : "text/javascript" }).end(data);
      } catch { /* 404 below */ }
    }
    res.writeHead(404).end();
  });
  const relay = new WebSocketServer({ server });
  t.after(() => {
    for (const socket of relay.clients) socket.terminate();
    relay.close();
    server.closeAllConnections();
    server.close();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const host = "127.0.0.1:" + server.address().port;
  const browser = await chromium.launch({ channel: process.env.AMS_TEST_BROWSER || "chrome", headless: true });
  t.after(() => browser.close());
  return { host, relay, browser };
}

async function homeScreen(t, { skipSetup = true, desktop = false, roomRelay } = {}) {
  const { host, browser } = await fixture(t);
  const origin = "http://" + host;
  const page = await browser.newPage(desktop ? {viewport:{width:1200,height:830}} : {
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
  });
  if (!desktop) await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  if (roomRelay) await page.addInitScript(() => {
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor() { super({ iceServers: [] }); }
    };
  });
  await page.routeWebSocket("**/*", roomRelay ?? (() => {}));
  const assets = new Set();
  const server = { next: false, offline: false };
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname === "/app/" ? "/app/index.html" : url.pathname;
    if (server.offline && path === "/app/index.html") return route.fulfill({ status: 503 });
    if (url.search.endsWith("+0123456789abcdef")) assets.add(path.split("/").pop());
    const file = new URL("./dist-browser" + path, import.meta.url);
    if (server.next && (path === "/app/index.html" || path === "/assets/browser-app.js")) {
      const body = (await readFile(file, "utf8")).replaceAll(/\+[0-9a-f]{16}/g, "+0123456789abcdef");
      return route.fulfill({ body, contentType: path.endsWith(".html") ? "text/html" : "text/javascript" });
    }
    return route.fulfill({ path: fileURLToPath(file) });
  });
  const button = name => page.getByRole("button", { name, exact: true }).first();
  await page.goto(origin + "/app/");
  if (skipSetup) await button("Skip").click();
  return { page, origin, assets, server, button };
}

test("pairing banners open QR or Connect Number setup without probing the LAN after upgrade", async t => {
  const {page,button} = await homeScreen(t);
  page.setDefaultTimeout(8500);
  let attempts=0;
  await page.routeWebSocket("ws://ams.local:47837/**",()=>{ attempts++; });
  await page.addInitScript(()=>{
    localStorage.setItem("allmystuff.nearby.v1","on");
    const query=navigator.permissions.query.bind(navigator.permissions);
    window.lanChecks=0;
    navigator.permissions.query=async d=>{
      if (d.name!=="local-network" && d.name!=="local-network-access") return query(d);
      window.lanChecks++;
      return Object.assign(new EventTarget(),{state:"granted"});
    };
  });
  await page.reload();
  await button("Link to PC").waitFor();
  await page.evaluate(()=>{
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new StorageEvent("storage",{key:"allmystuff.nearby.v1",newValue:"on"}));
  });
  await button("Link to PC").tap();
  const setup = page.getByRole("region",{name:"Set up AllMyStuff"});
  if (await setup.getByRole("textbox",{name:"Device name"}).isVisible()) {
    await setup.getByRole("textbox",{name:"Device name"}).fill("Kitchen phone");
    await button("Next · Link to PC").tap();
  }
  await button("Scan PC QR code").waitFor();
  const field = setup.getByLabel("PC’s Connect Number");
  const send = button("Ask to join");
  await field.waitFor();
  await send.waitFor();
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Denied","NotAllowedError"); }; });
  await button("Scan PC QR code").tap();
  await setup.getByRole("alert").filter({hasText:/camera/}).waitFor();
  await field.fill("012-345-678");
  assert.equal(await field.inputValue(), "012 345 678");
  assert.ok(await send.isEnabled());
  assert.equal(await page.locator(".setup .secret").count(),0);
  await button("Skip").tap();
  await button("Add device").tap();
  const picker=page.getByRole("dialog",{name:"Add device"});
  await picker.getByRole("button",{name:/Phone or tablet/}).waitFor();
  await picker.getByRole("button",{name:"Cancel"}).tap();
  await button("Settings").tap();
  await page.getByRole("navigation",{name:"Settings sections"}).getByRole("button",{name:"Networking"}).tap();
  const pairing=page.getByRole("region",{name:"Device pairing"});
  await pairing.getByRole("button",{name:"Link to PC"}).tap();
  await button("Scan PC QR code").waitFor();
  assert.equal(await page.evaluate(()=>window.lanChecks),0);
  assert.equal(attempts,0);
});

test("dismissing the pairing banner leaves Add device available without a LAN permission API",async t=>{
  const {page,button}=await homeScreen(t);
  page.setDefaultTimeout(8000);
  await page.addInitScript(()=>{
    Object.defineProperty(navigator, "permissions", {value:undefined});
    localStorage.setItem("allmystuff.nearby.v1","on");
  });
  let attempts=0;
  await page.routeWebSocket("ws://ams.local:47837/**",()=>{attempts++;});
  await page.reload();
  await button("Not now").tap();
  await button("Link to PC").waitFor({state:"hidden"});
  await button("Add device").tap();
  const picker=page.getByRole("dialog",{name:"Add device"});
  await picker.getByRole("button",{name:/Phone or tablet/}).tap();
  await button("I opened the app").waitFor();
  assert.equal(await button("Find nearby").count(),0);
  assert.equal(attempts,0);
});

test("Devices filters the PWA by mesh without changing the browser's connections", async t => {
  const {page,button} = await homeScreen(t);
  page.setDefaultTimeout(9000);
  const history = () => page.evaluate(async () => (await import("/app/runtime/ams-browser.js")).loadBrowserMeshHistory());
  await page.evaluate(async () => {
    const sdk = await import("/app/runtime/ams-browser.js");
    for (const [mesh,enabled] of [["study",true],["games",true],["parked",false]]) {
      await sdk.saveBrowserMeshSelection(sdk.browserMeshConfig(mesh,"wss://example.invalid"),enabled);
    }
  });
  await page.reload();
  await button("Devices").click();
  const before = await history();
  const map = page.locator(".device-map");
  const picker = map.getByRole("button",{name:/^Filter meshes/});
  const toggle = name => map.getByRole("switch",{name:"Filter by " + name}).tap();
  await picker.tap();
  await toggle("study");
  await toggle("games");
  assert.equal(await map.locator(".mesh-filter svg circle").count(),0);
  await page.keyboard.press("Escape");
  await map.locator(".mesh-list").getByRole("button",{name:"study + games · 1"}).waitFor();
  assert.equal(await map.locator(".node.list").count(),1);
  assert.deepEqual(await map.locator(".mesh-badges > span").allTextContents(),["study","games"]);
  const views = map.getByRole("group",{name:"Device views"});
  const venn = views.getByRole("button",{name:"Venn diagram"});
  assert.equal(await views.locator("button[aria-pressed]").nth(2).getAttribute("aria-label"), "Venn diagram");
  assert.equal(await venn.locator("svg circle").count(),3);
  await venn.tap();
  await map.locator(".mesh-region").getByRole("button",{name:"study + games · 1"}).waitFor();
  assert.equal(await map.locator(".node.grid").count(),1);
  assert.equal(await map.locator("[data-mesh-area]").count(),2);
  await views.getByRole("button",{name:/^Grid view/}).tap();
  assert.equal(await map.locator(".mesh-region").count(),0);
  assert.deepEqual(await map.locator(".mesh-badges > span").allTextContents(),["study","games"]);
  await venn.tap();
  await button("Clear filter").tap();
  await map.locator(".mesh-region").first().waitFor();
  assert.equal(await venn.getAttribute("aria-pressed"),"true");
  await views.getByRole("button",{name:/^List view/}).tap();
  await picker.tap();
  await toggle("parked");
  await page.keyboard.press("Escape");
  await map.getByText("No devices on the selected meshes").waitFor();
  await button("Show all devices").tap();
  await map.locator(".node.list").first().waitFor();
  assert.deepEqual(await history(),before);
});

test("The website history matches the bundled releases and excludes pending notes", async () => {
  const read = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
  const published = await read("./dist-browser/assets/releases.json");
  assert.deepEqual(published, [await read("./changes/current.json"), ...await read("./changes/history.json")]);
  assert.equal(published[0].version, (await read("./package.json")).version);
});

test("What’s changed skips setup, appears once per release and can be reopened", async t => {
  const {page, button} = await homeScreen(t);
  page.setDefaultTimeout(8000);
  const { version } = JSON.parse(await readFile(new URL("./package.json", import.meta.url), "utf8"));
  const key = "allmystuff.whatsChanged." + version;
  const dialog = page.getByRole("dialog", { name: "What’s changed" });
  assert.equal(await page.evaluate(k => localStorage.getItem(k), key), "setup");
  // Simulate an existing browser profile upgrading from an earlier version.
  await page.evaluate(k => localStorage.removeItem(k), key);
  await page.reload();
  await dialog.getByText("AllMyStuff " + version, {exact:true}).waitFor();
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth));
  await button("Got it").click();
  await dialog.waitFor({state:"hidden"});
  await page.reload();
  await button("Settings").click();
  await button("Updates").click();
  await button("What’s changed").click();
  await dialog.waitFor();
  await button("Timeline").click();
  const history = dialog.getByRole("list", {name:"Release timeline"});
  await history.waitFor();
  await dialog.getByRole("searchbox").fill("versioned fleetfiles");
  await history.getByText("Versioned Fleetfiles", {exact:true}).click();
  await history.getByRole("button", {name:"View 0.2.103 on GitHub"}).waitFor();
  assert.ok(await history.evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await button("What’s changed").waitFor();
});

test("Home moves suppress pull-to-refresh through release and restore it after Done", async t => {
  const {page, button} = await homeScreen(t);
  page.setDefaultTimeout(7000);
  await button("Launcher menu").click();
  await button("Arrange").click();
  const client = await page.context().newCDPSession(page);
  const drag = (type, ...touchPoints) => client.send("Input.dispatchTouchEvent", {type,touchPoints});
  // Drag a visible grid icon regardless of which apps are in Quick launch.
  const target = await page.locator(".grid:not([inert]) .tile[data-app]:enabled").first().boundingBox();
  const x=target.x+target.width/2, y=target.y+target.height/2;
  await drag("touchStart",{x,y});
  await page.locator(".ghost").waitFor();
  await drag("touchMove",{x,y:y+140});
  assert.equal(await page.locator(".pull-refresh").isVisible(),false);
  await drag("touchEnd");
  await button("Done").click();
  await page.locator("[data-home-moving]").waitFor({state:"detached"});
  const header=await page.locator(".launcher h1").boundingBox();
  await drag("touchStart",{x:header.x+10,y:header.y+10});
  await drag("touchMove",{x:header.x+10,y:header.y+68});
  await page.getByText("Pull to refresh",{exact:true}).waitFor();
  await drag("touchCancel");
  await client.detach();
});

test("A new mobile browser can switch Sharing views before its first connection", async t => {
  const {page,button}=await homeScreen(t);
  page.setDefaultTimeout(6000);
  await button("Sharing").tap();
  const panel=page.locator("#ams-inline-sharing");
  const view=panel.getByRole("group",{name:"Sharing view"});
  await view.getByRole("button",{name:"List",pressed:true}).waitFor();
  await view.getByRole("button",{name:"Map"}).tap();
  await panel.locator(".overview .local-fleet").waitFor();
  assert.equal(await panel.locator(".wire, .share-hub").count(),0);
  await page.setViewportSize({width:320,height:700});
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await panel.getByRole("button",{name:"Find a fleet"}).tap();
  const finder = page.getByRole("dialog",{name:"Find a fleet"});
  await finder.getByRole("button",{name:"Scan QR code"}).waitFor();
  await finder.getByLabel("Their Connect Number").waitFor();
  await finder.getByRole("button",{name:"Send request"}).waitFor();
});

test("Mobile app headers bring Home’s refresh into the open window", async t => {
  const {page, button} = await homeScreen(t);
  page.setDefaultTimeout(10_000);
  const refresh = page.locator(".topbar, .app-title, .panel[aria-label=Settings] > header")
    .getByRole("button", {name:"Refresh", exact:true});
  const title = page.locator(".app-title");
  const checkHeader = async bar => {
    const control = bar.getByRole("button", {name:"Refresh", exact:true});
    await control.waitFor();
    assert.equal(await refresh.count(), 1);
    const bounds = await bar.boundingBox();
    const back = await bar.getByRole("button", {name:"Back", exact:true}).boundingBox();
    const box = await control.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44);
    const inset = bounds.x + bounds.width - box.x - box.width;
    assert.ok(inset >= 0 && inset <= 18, "Refresh stays at the right edge");
    assert.ok(Math.abs(back.y - box.y) < 4, "Refresh stays on the Back row");
    assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth));
  };

  await button("Devices").tap();
  await checkHeader(title);
  const original = await page.evaluate(() => performance.timeOrigin);
  await refresh.tap();
  await page.locator(".refresh-panel").getByText("This window", {exact:true}).waitFor();
  assert.ok(await refresh.isDisabled());
  await page.locator(".refresh-panel .check.done").getByText("This window", {exact:true}).waitFor();
  await title.locator("button.refresh:enabled").waitFor();
  assert.equal(await page.evaluate(() => performance.timeOrigin), original);
  assert.equal(await title.locator("strong").innerText(), "Devices");
  await button("Back").tap();
  await page.locator(".topbar .refresh").waitFor();
  assert.equal(await refresh.count(), 1);

  await page.setViewportSize({width:320, height:700});
  await button("Remote control").tap();
  await checkHeader(title);
  await title.getByRole("button", {name:"Add device"}).tap({trial:true});
  await button("Back").tap();
  await button("Settings").tap();
  await checkHeader(page.locator('.panel[aria-label="Settings"] > header'));
  await page.getByRole("navigation", {name:"Settings sections"}).waitFor();
});

test("Mobile pulls on the app name and title bar refresh independently of list scroll", async t => {
  const {page, button} = await homeScreen(t);
  page.setDefaultTimeout(7000);
  await button("Devices").click();
  const title = page.locator(".app-title");
  const client = await page.context().newCDPSession(page);
  const touch = (type, ...touchPoints) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
  const pull = async (x,y) => {
    await touch("touchStart", {x,y});
    await touch("touchMove", {x,y:y+52});
    await touch("touchMove", {x,y:y+135});
    await page.getByText("Release to refresh",{exact:true}).waitFor();
  };
  const list = page.locator(".device-map .list-scroll");
  await list.evaluate(el=>{
    const filler=document.createElement("div");
    filler.style.height="2000px";
    el.append(filler);
    el.scrollTop=123;
  });
  const name = await title.locator("strong").boundingBox();
  await pull(name.x+6,name.y+6);
  await touch("touchCancel");
  assert.equal(await page.locator(".pull-refresh").isVisible(),false);
  assert.ok(await list.evaluate(el=>el.scrollTop>0));
  const bar=await title.boundingBox();
  await pull(bar.x+bar.width-10,bar.y+bar.height/2);
  const loaded = page.waitForEvent("load");
  await touch("touchEnd");
  await loaded;
  await page.locator("#app:not([hidden])").waitFor();
  await client.detach();
});

test("mobile Networking opens the picker first, then the page from either button", async t => {
  const {page, button} = await homeScreen(t);
  page.setDefaultTimeout(6000);
  const menu = page.getByRole("menu", {name:"Your meshes"});
  const networking = button("Networking");
  const settings = page.getByRole("region",{name:"Settings",exact:true});
  const panel = settings.locator(".content.networking");
  await networking.tap();
  const manage = menu.getByRole("button",{name:"Manage Networking"});
  await manage.waitFor();
  assert.equal(await panel.count(),0);
  await networking.tap();
  await panel.getByRole("region",{name:"Join a mesh"}).waitFor();
  assert.equal(await menu.count(),0);
  await button("Back").tap();
  await networking.tap();
  await manage.tap();
  await panel.getByRole("region",{name:"Join a mesh"}).waitFor();
  assert.equal(await menu.count(),0);
  await page.goBack();
  await settings.waitFor({state:"hidden"});
  await networking.waitFor();
});

test("phone naming fits above the keyboard and resumes at Link after leaving Home", async t => {
  const { page, button } = await homeScreen(t, { skipSetup: false });
  page.setDefaultTimeout(8000);
  const setup = page.getByRole("region", { name: "Set up AllMyStuff" });
  const name = setup.getByRole("textbox");
  await name.fill("Kitchen phone");
  await page.setViewportSize({ width: 360, height: 400 });
  const next = button("Next · Link to PC");
  assert.equal(await button("Find nearby").count(),0);
  const box = await next.boundingBox();
  assert.ok((await name.boundingBox()).y >= 0 && box.y + box.height <= 400);
  await next.tap();
  await page.setViewportSize({ width: 390, height: 844 });
  await setup.getByRole("button", { name: "Kitchen phone" }).waitFor();
  await button("Scan PC QR code").waitFor();
  const entry = setup.getByLabel("PC’s Connect Number");
  await entry.focus();
  for (const width of [320,360,375,390]) {
    await page.setViewportSize({width,height:400});
    const submit = await button("Ask to join").boundingBox();
    assert.ok((await entry.boundingBox()).y >= 0 && submit.y + submit.height <= 400, "Submit visible at "+width);
  }
  await page.setViewportSize({width:390,height:844});
  await button("Home").tap();
  await button("Chat").tap();
  await setup.waitFor({ state: "hidden" });
  await page.reload();
  await setup.getByRole("heading", { name: "Link to your PC" }).waitFor();
  await setup.getByRole("button", { name: "Kitchen phone" }).tap();
  assert.equal(await name.inputValue(), "Kitchen phone");
  await button("Skip").tap();
  await button("Not now").tap();
  await button("Add your first computer").tap();
  await setup.getByRole("heading", { name: "Name this phone" }).waitFor();
});

test("Home Screen refresh finds a new web build and preserves saved identity and meshes", async t => {
  const { page, origin, assets, server, button } = await homeScreen(t);
  const saved = () => page.evaluate(async () => {
    const sdk = await import("/app/runtime/ams-browser.js");
    const identity = await sdk.describeBrowserIdentity(await sdk.loadBrowserIdentity());
    return [identity.id, (await sdk.loadBrowserMeshHistory()).meshes[0].mesh];
  });
  await page.evaluate(async () => {
    const sdk = await import("/app/runtime/ams-browser.js");
    await sdk.saveBrowserMeshSelection(sdk.browserMeshConfig("sample", "wss://example.invalid"), false);
  });
  const before = await saved();
  server.next = true;
  await button("Refresh").click();
  await page.getByText("App updates", { exact: true }).waitFor();
  await button("Update details").click();
  await page.locator(".browser-update").waitFor();
  server.offline = true;
  await button("Reload & update").click();
  await page.getByText(/Couldn't reload the app/).waitFor();
  assert.deepEqual(await saved(), before);
  server.offline = false;
  await Promise.all([page.waitForEvent("domcontentloaded"), button("Reload & update").click()]);
  await button("Settings").click();
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  const tabs = await sections.getByRole("button").evaluateAll(items => items.map(tab => tab.getAttribute("aria-label")));
  assert.deepEqual(tabs, [
    "This Device", "Fleet", "Networking", "Devices", "Notifications",
    "Font Size", "Apps", "Storage", "Updates", "Danger Zone",
  ]);
  await sections.getByRole("button", { name: "Danger Zone" }).click();
  await page.getByText("Purge Apps tombstones", {exact:true}).waitFor();
  assert.equal(await page.getByText("Factory reset",{exact:true}).count(),0);
  await button("Back").click();
  await sections.getByRole("button", { name: "This Device", exact:true }).click();
  await button("Back").click();
  assert.equal(await sections.locator(".tab[aria-current]").getAttribute("aria-label"),"This Device");
  await sections.getByRole("button", { name: "Apps", exact: true }).waitFor();
  assert.ok(await sections.evaluate(el => el.scrollWidth <= el.clientWidth));
  await sections.getByRole("button", { name: "Updates" }).click();
  await page.getByText("You’re on the latest browser build.").waitFor();
  assert.equal(page.url(), origin + "/app/");
  assert.deepEqual(await saved(), before);
  for (const file of ["ams-app.js", "ams-app.css", "ams-browser-core.js", "ams-browser-core_bg.wasm",
    "ams-chat-v2.js", "ams-chat-v2_bg.wasm"]) assert.ok(assets.has(file), file);

  // Use the same settings form as desktop, with the browser's signed roster.
  await button("Back").click();
  await sections.getByRole("button", { name: "Fleet" }).click();
  await page.locator("#new-fleet-owner").fill("Sample");
  await button("Start fleet").click();
  await page.locator("#fleet-owner-name").waitFor();
  const count = page.getByText("1 device in your fleet", { exact:true });
  await count.waitFor();
  const claim = page.locator("summary").filter({hasText:"Device claiming"});
  await claim.getByText(/Connect Number/).waitFor();
  assert.ok(await claim.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  await page.getByRole("button", {name:"Set up notifications", exact:true}).waitFor();
  const owner = page.locator(".members .owner-tag");
  assert.ok(await owner.isHidden());
  await count.click();
  await owner.waitFor();
  await count.press("Space");
  await owner.waitFor({ state:"hidden" });
  assert.equal(await page.locator(".key-block, .hub-toggle, .mfa-block").count(), 0);
  const settings = page.getByRole("region", {name:"Settings"});
  await claim.click();
  await settings.getByLabel("Their Connect Number").waitFor();
  assert.ok(await settings.locator(".content").evaluate(el => el.scrollWidth <= el.clientWidth));
  await page.reload();
  await button("Settings").click();
  await sections.getByRole("button", { name: "Fleet" }).click();
  assert.equal(await page.locator("#fleet-owner-name").inputValue(), "Sample");
});

async function seedTestFleet(page, manager, withMember = false) {
  await page.evaluate(async ({manager, withMember}) => {
    const sdk = await import("/app/runtime/ams-browser.js");
    const core = await import("/app/runtime/ams-browser-core.js");
    await core.default();
    const me = await sdk.describeBrowserIdentity(await sdk.loadBrowserIdentity());
    const signer = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const owner = (await sdk.describeBrowserIdentity(signer)).id;
    const key = "bc".repeat(32);
    const network = core.browser_fleet_network(key);
    let proof;
    const changes = [["found",""], ["admit",me.id]];
    if (manager) changes.push(["promote",me.id]);
    if (withMember) {
      const member = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
      changes.push(["admit",(await sdk.describeBrowserIdentity(member)).id]);
    }
    for (const [action,target] of changes) {
      const change = core.browser_fleet_prepare(network, owner, JSON.stringify(proof), action, target, 100);
      const sign = async data => new Uint8Array(await crypto.subtle.sign("Ed25519", signer.privateKey, data));
      const witness = change.witness_payload();
      const signature = await sign(change.payload());
      const evidence = witness ? await sign(witness) : new Uint8Array();
      proof = JSON.parse(change.commit(signature, evidence)).proof;
    }
    await new Promise((resolve, reject) => {
      const db = indexedDB.open("allmystuff-browser");
      db.onsuccess = () => {
        const tx = db.result.transaction("identity", "readwrite");
        tx.objectStore("identity").put({ owner, key, proof }, ["browser-fleet", me.id]);
        tx.oncomplete = () => { db.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
      db.onerror = () => reject(db.error);
    });
  }, {manager, withMember});
  await page.reload();
}

test("phone Device directory shows the signed fleet and opens the existing device setup", async t => {
  const {page, button} = await homeScreen(t);
  page.setDefaultTimeout(7500);
  await seedTestFleet(page, true, true);
  await button("Settings").click();
  await page.getByRole("navigation", {name:"Settings sections"}).getByRole("button", {name:"Devices", exact:true}).click();
  const directory = page.getByRole("region", {name:"Device directory"});
  await directory.getByRole("group", {name:"Filter devices"}).getByRole("button", {name:/Your fleet.*3/}).click();
  assert.equal(await directory.getByRole("article").count(),3);
  await directory.getByRole("button", {name:/2 offline/}).click();
  assert.equal(await directory.getByRole("article").count(),2);
  await directory.getByRole("article").first().getByRole("button").first().click();
  await directory.getByRole("button", {name:"Manage fleet"}).waitFor();
  assert.equal(await directory.getByRole("button", {name:/Forget/}).count(),0);
  await page.setViewportSize({width:320,height:700});
  assert.ok(await directory.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await directory.getByRole("button", {name:"Add device"}).click();
  await page.getByRole("dialog", {name:"Add device", exact:true}).waitFor();
});

test("phone Fleet locks explain access and a signed manager can manage another manager", async t => {
  const {page, button} = await homeScreen(t);
  page.setDefaultTimeout(7500);
  const settings = page.getByRole("region", {name:"Settings"});
  async function openFleet() {
    await button("Settings").click();
    await settings.getByRole("navigation", {name:"Settings sections"}).getByRole("button", {name:"Fleet"}).click();
    await settings.getByText("3 devices in your fleet", {exact:true}).click();
    await settings.locator(".members li").first().waitFor();
  }
  await seedTestFleet(page, false, true);
  await button("Networking").tap();
  await button("Manage Networking").tap();
  const fleet = page.getByRole("region", {name:"Fleet", exact:true});
  await fleet.getByText("1 of 3 online").waitFor();
  await fleet.locator("button.identity").tap();
  const connectionLock = settings.getByRole("button", {name:"Connection type locked"});
  await connectionLock.getByRole("tooltip", {name:"Owners only"}).waitFor();
  assert.ok(await connectionLock.evaluate(el => el.matches(":focus") && el.getBoundingClientRect().top >= 0));
  await page.keyboard.press("Escape"); // dismiss the role hint
  await page.keyboard.press("Escape");
  await settings.locator(".content.networking").waitFor();
  assert.equal(await page.getByRole("region", {name:"Device claiming"}).count(), 0);
  await button("Back").tap();
  await openFleet();
  const locked = settings.getByRole("button", {name:"Device claiming locked"});
  await locked.scrollIntoViewIfNeeded();
  const box = await locked.boundingBox();
  await page.touchscreen.tap(box.x + box.width - 20, box.y + box.height / 2);
  await locked.getByRole("tooltip", {name:"Owners and managers"}).waitFor();
  assert.equal(await settings.locator(".manage, .options .discovery").count(), 0);
  await seedTestFleet(page, true, true);
  await button("Networking").tap();
  await button("Networking").tap();
  await page.getByRole("region", {name:"Device claiming"}).getByLabel("Their Connect Number").waitFor();
  await button("Back").tap();
  await openFleet();
  await settings.locator("summary").filter({hasText:"Device claiming"}).waitFor();
  assert.equal(await settings.getByRole("button", {name:"Manage", exact:true}).count(), 1);
  await button("Manage").click();
  await button("Make manager").click();
  await button("Confirm manager?").click();
  await button("Make member").waitFor();
  await page.reload();
  await openFleet();
  await button("Manage").click();
  await button("Make member").click();
  await button("Confirm demotion?").click();
  await button("Make manager").waitFor();
  await button("Remove").click();
  await button("Confirm removal?").click();
  await settings.getByText("2 devices in your fleet", {exact:true}).waitFor();
  assert.equal(await settings.locator(".manage").count(), 0);
});

for (const desktop of [false, true]) test("Add device returns from both setup paths on " + (desktop ? "desktop" : "mobile"), async t => {
  const { page, button } = await homeScreen(t, { desktop });
  page.setDefaultTimeout(6500);
  const add = page.getByRole("dialog", { name: "Add device", exact: true });
  const field = add.getByRole("textbox", { name: "Their Connect Number" });
  await button("Add device").click();
  await field.fill("012345");
  for (const [path, title] of [["Phone or tablet setup", "Add your phone"], ["Other device", "Link another computer"]]) {
    const child = page.getByRole("dialog", { name: title });
    const enter = add.getByRole("button", { name: path, exact: true });
    await enter.click();
    const back = child.getByRole("button", { name: "Back", exact: true });
    await back.waitFor();
    assert.ok(await child.evaluate(el => el.scrollWidth <= el.clientWidth));
    await back.click();
    await field.waitFor();
    assert.equal(await field.inputValue(), "012 345");
    await enter.click();
    await back.waitFor();
    await page.keyboard.press("Escape");
    await field.waitFor();
    assert.equal(await field.inputValue(), "012 345");
    assert.equal(await page.locator("dialog[open]").count(), 1);
  }
  await button("Cancel").click();
  await button("Add device").click();
  assert.equal(await field.inputValue(), "");
});

test("Add device shows both options on mobile and honors signed fleet roles", async t => {
  const { page, button } = await homeScreen(t);
  const picker = page.getByRole("dialog", { name: "Add device" });
  const phone = picker.getByRole("button", { name: /Phone or tablet/ });
  const other = picker.getByRole("button", { name: /Other device/ });
  await button("Add device").click();
  await other.click();
  const guide = page.getByRole("dialog", { name: "Link another computer" });
  await guide.getByRole("textbox",{name:"Their Connect Number"}).waitFor();
  await guide.getByRole("button",{name:"Scan QR code"}).waitFor();
  assert.equal(await guide.getByRole("button",{name:"Where is it?"}).count(),0);
  await guide.getByRole("button",{name:"More options"}).click();
  await guide.getByText("Use a remote claim ID", {exact:true}).waitFor();
  await guide.getByText("Set up the other device", { exact: true }).click();
  await guide.getByRole("button", { name: "Copy download link" }).waitFor();
  await guide.getByText("Find the Connect Number", { exact: true }).first().waitFor();
  await button("Back to options").click();
  await button("Back to Connect Number").click();
  await guide.getByRole("textbox", { name: "Their Connect Number" }).waitFor();
  await button("Close setup").click();

  // Seed a fresh, signed roster in this isolated browser. Reload through
  // the real verification path, without connecting to any external venue.
  for (const manager of [false, true]) {
    await seedTestFleet(page, manager);
    await button("Add device").click();
    await picker.waitFor();
    if (!manager) {
      await picker.getByText(/Use an owner or manager/).waitFor();
      assert.ok(await phone.isDisabled() && await other.isDisabled());
      await button("Cancel").click();
    }
  }
  await phone.click();
  const setup = page.getByRole("dialog", { name: "Add your phone" });
  const iphone = setup.getByRole("button", { name: "iPhone", exact: true });
  const android = setup.getByRole("button", { name: "Android", exact: true });
  assert.equal(await iphone.getAttribute("aria-pressed"), "true");
  await setup.getByText("Safari", { exact: true }).waitFor();
  await android.tap();
  assert.equal(await iphone.getAttribute("aria-pressed"), "false");
  assert.equal(await android.getAttribute("aria-pressed"), "true");
  await setup.getByText("Chrome", { exact: true }).waitFor();
  await setup.getByRole("button", { name: "Back", exact: true }).tap();
  await phone.tap();
  assert.equal(await android.getAttribute("aria-pressed"), "true");
  await setup.getByRole("button", { name: "I opened the app" }).tap();
  await picker.getByRole("button", {name:/Phone or tablet/}).tap();
  assert.equal(await android.getAttribute("aria-pressed"), "true");
  await button("Close").click();
  await button("Add device").click();
  await other.click();
  // Signed managers get the same guide and claim form without opening Settings.
  await guide.getByRole("button",{name:"More options"}).click();
  await guide.getByRole("button",{name:"Find on a mesh"}).click();
  await guide.getByRole("textbox", { name: "Mesh name or invite" }).waitFor();
  assert.equal(await guide.getByRole("button", {name:"Join mesh"}).isDisabled(), true);
  await button("Back to options").click();
  await button("Back to Connect Number").click();
  assert.equal(await guide.getByRole("button",{name:"Start with just this computer"}).count(), 0);
  await guide.getByRole("textbox", { name: "Their Connect Number" }).waitFor();
  assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth));
  await guide.getByRole("button", {name:"Back",exact:true}).tap();
  await phone.waitFor();
  await button("Cancel").tap();
  await button("Add device").waitFor();
});

test("Networking remembers an independent venue after reloading the web app", async t => {
  const { page, button } = await homeScreen(t, {desktop:true});
  page.setDefaultTimeout(6500);
  await button("Networking").click();
  await button("+ Add venue").click();
  await page.getByLabel("Venue name").fill("Studio");
  await page.getByLabel("Signaling relay").fill("wss://studio.example");
  await button("Add venue").click();
  await page.getByRole("textbox", {name:"Mesh name or invite"}).fill("project-lab");
  await button("Join mesh").click();
  const studio = page.getByRole("button",{name:"Sync Lock for project-lab at Studio"});
  const switches = page.getByRole("switch",{name:"project-lab mesh"});
  await studio.click();
  await button("Unlock").click();
  await switches.first().click();
  await page.locator('button[role=switch][aria-label="project-lab mesh"][aria-checked=false]').waitFor();
  await page.reload();
  await button("Networking").click();
  await studio.waitFor();
  assert.equal(await studio.getAttribute("aria-pressed"),"false");
  assert.equal(await switches.count(),2);
  assert.equal(await switches.first().getAttribute("aria-checked"),"false");
  assert.equal(await switches.last().getAttribute("aria-checked"),"true");
});

test("a browser owner can review Fleet switches without losing the last venue", async t => {
  const {page, button} = await homeScreen(t,{desktop:true});
  page.setDefaultTimeout(6500);
  await button("Add device").click();
  await page.getByRole("button",{name:/Other device/}).click();
  await button("Start with just this computer").click();
  await page.getByLabel("This computer’s name").fill("Office");
  await page.getByLabel("Your name",{exact:true}).fill("Casey");
  await button("Start my fleet").click();
  await button("Done").click();
  await button("Networking").click();
  await page.getByRole("region", {name:"Fleet",exact:true}).locator("button.identity").click();
  const section = page.locator("details[open]").filter({hasText:"Connection type"});
  await section.getByText(/Use the desktop app on an owner device/).waitFor();
  assert.equal(await section.getByText("Checking…").count(), 0);
  await page.keyboard.press("Escape");
  await button("+ Add venue").click();
  await page.getByLabel("Venue name").fill("Studio");
  await page.getByLabel("Signaling relay").fill("wss://studio.example");
  await button("Add venue").click();
  const studio = page.getByRole("switch",{name:/fleet at Studio/});
  const pub = page.getByRole("switch",{name:/fleet at Public/});
  await studio.click();
  await page.getByText(/Make your fleet discoverable at Studio/).waitFor();
  assert.equal(await studio.getAttribute("aria-checked"),"false");
  await button("Continue").click();
  await page.getByRole("switch",{name:/fleet at Studio/,checked:true}).waitFor();
  await pub.click();
  await page.getByText(/may disappear from view/).waitFor();
  await button("Continue").click();
  await page.getByRole("switch",{name:/fleet at Public/,checked:false}).waitFor();
  await page.reload();
  await button("Networking").click();
  await studio.click();
  await page.getByText(/Keep one Fleet Venue on/).waitFor();
  assert.equal(await pub.getAttribute("aria-checked"),"false");
});

test("desktop Add device offers a first fleet and keeps discovery open for an existing owner", async t => {
  const { page, button } = await homeScreen(t, { desktop:true });
  page.setDefaultTimeout(6000);
  const guide = page.getByRole("dialog", { name:"Link another computer" });
  async function open() {
    await button("Add device").click();
    await page.getByRole("button", { name:/Other device/ }).click();
    await guide.getByRole("textbox",{name:"Their Connect Number"}).waitFor();
    assert.equal(await page.locator("#fleet-owner-name").count(), 0);
  }
  await open();
  await button("Start with just this computer").click();
  await page.getByLabel("This computer’s name").fill("Office");
  await page.getByLabel("Your name", {exact:true}).fill("Casey");
  await button("Start my fleet").click();
  await button("Done").click();
  await open();
  assert.equal(await guide.getByRole("button",{name:"Start with just this computer"}).count(), 0);
  await guide.getByRole("button",{name:"More options"}).click();
  await guide.getByRole("button",{name:"Find on a mesh"}).click();
  const invite = guide.getByRole("textbox", {name:"Mesh name or invite"});
  await invite.fill("office-lab#incomplete");
  await guide.getByRole("button", {name:"Join mesh"}).click();
  await guide.getByText(/invite looks incomplete/).waitFor();
  await invite.fill("office-lab");
  await guide.getByRole("button", {name:"Join mesh"}).click();
  await guide.getByText(/is on. Make the new device claimable/).waitFor();
  await guide.getByText("Looking for devices to claim").waitFor();
  await button("Back to options").click();
  await button("Back to Connect Number").click();
  await guide.getByRole("textbox", {name:"Their Connect Number"}).waitFor();
  await button("Close setup").click();
});

test("phone Chat sends local app shortcuts without installing or granting access", async t => {
  const {page,button}=await homeScreen(t);
  page.setDefaultTimeout(8000);
  await seedTestFleet(page,true);
  await button("Chat").tap();
  await page.locator(".chat .person").first().tap();
  const picker = page.getByRole("dialog",{name:"Add to message"});
  const share = page.getByRole("dialog",{name:"Share app",exact:true});
  for(const name of ["Remote control", "Settings"]){
    await button("Attach files").tap();
    await picker.getByRole("button",{name:"Photos and videos"}).waitFor();
    await picker.getByRole("button",{name:"Share app"}).tap();
    await share.getByRole("button",{name, exact:true}).tap();
    if(name==="Settings") await share.getByLabel("Open at").selectOption("fleet");
    await button("Send to Chat").tap();
    await share.waitFor({state:"hidden"});
    await button(name==="Settings"?"Open Settings › Fleet":"Open Remote control").waitFor();
  }
  await button("Open Remote control").tap();
  await page.locator(".app-title strong").filter({hasText:"Remote control"}).waitFor();
  assert.equal(await page.locator("dialog[open]").count(),0);
  await page.locator(".app-title").getByRole("button",{name:"Back"}).tap();
  await button("Open Settings › Fleet").tap();
  await page.locator(".panel header strong").filter({hasText:"Fleet"}).waitFor();
  await button("Back").tap();
  await button("Open Remote control").waitFor();
  await button("Send an AllMyStuff resource").tap();
  await button("App").tap();
  await share.getByText("Built-in shortcuts").waitFor();
});

test("Chat fills the Home Screen again after switching apps with the keyboard up", async t => {
  const { page, button } = await homeScreen(t);
  page.setDefaultTimeout(6000);
  await button("Chat").tap();
  const search = page.getByRole("searchbox", { name: "Search chats" });
  await search.fill("Laptop");
  await page.evaluate(() => {
    Object.defineProperties(visualViewport, {
      height: { configurable: true, value: 470 },
      offsetTop: { configurable: true, value: 37 },
    });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  const header = page.locator(".shell .app-title");
  await header.waitFor({ state: "hidden" });

  // The keyboard disappears in the background. WebKit can retain its last
  // panned rectangle on return, even through a subsequent scroll event.
  await search.evaluate(el => {
    const visibility = state => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    visibility("hidden");
    el.blur();
    visibility("visible");
    visualViewport.dispatchEvent(new Event("scroll"));
  });
  await header.waitFor();
  await page.waitForFunction(() => {
    const rect = document.querySelector(".shell").getBoundingClientRect();
    return rect.top === 0 && rect.bottom === innerHeight;
  });
  assert.equal(await search.inputValue(), "Laptop");

  // A new tap can open the keyboard at exactly the same size as before.
  await search.tap();
  await page.waitForFunction(() => {
    const rect = document.querySelector(".shell").getBoundingClientRect();
    return rect.top === 37 && rect.height === 470;
  });

  // A restored page can keep focus but lose the keyboard without a resize.
  // Let the ordinary focus animation finish so only pageshow can repair it.
  await page.waitForTimeout(650);
  await page.evaluate(() => {
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await header.waitFor();
  assert.equal(await search.evaluate(el => document.activeElement === el), true);
});

test("Chat keeps its draft above a panned iPhone keyboard on focus, resume and a second tap", async t => {
  const { page, button } = await homeScreen(t);
  page.setDefaultTimeout(6000);
  await seedTestFleet(page, true);
  await button("Chat").tap();
  await page.locator(".chat .person").first().tap();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("First line\nStill typing");
  const draft = await message.inputValue();
  const shell = page.locator(".mobile-chat");

  // The layout viewport remains 844px tall. WebKit can report the smaller
  // innerHeight at the same time as it pans to the focused field.
  await page.evaluate(() => {
    window.originalHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 470 });
    Object.defineProperties(visualViewport, {
      height: { configurable: true, value: 470 },
      offsetTop: { configurable: true, value: 374 },
      pageTop: { configurable: true, value: 374 },
    });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  async function check(top) {
    await page.waitForFunction(top => {
      const shell = document.querySelector(".mobile-chat").getBoundingClientRect();
      const footer = document.querySelector(".chat footer").getBoundingClientRect();
      const log = document.querySelector(".chat .log").getBoundingClientRect();
      return Math.abs(shell.top - top) < 1 && Math.abs(footer.bottom - (top + 470)) < 1 &&
        log.height > 0 && log.top >= top && log.bottom <= footer.top + 1;
    }, top);
    assert.equal(await message.inputValue(), draft);
    assert.ok(await message.evaluate(el => document.activeElement === el));
  }
  await check(374);
  // Standalone WebKit sometimes leaves offsetTop at zero. pageTop is in
  // document coordinates. A restored page scroll must not displace Chat.
  await page.evaluate(() => {
    document.body.style.height = "1300px";
    window.scrollTo(0, 300);
    Object.defineProperties(visualViewport, {
      offsetTop: { configurable: true, value: 0 },
      pageTop: { configurable: true, get: () => 321 + scrollY },
    });
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await check(321);
  assert.equal(await page.evaluate(() => scrollY), 0);

  // Tapping an already focused field can move the keyboard without focusin
  // or resize. Wait for the previous transition to finish before the tap.
  await page.waitForTimeout(650);
  await message.evaluate(el => {
    el.addEventListener("pointerup", () => requestAnimationFrame(() => {
      Object.defineProperty(visualViewport, "pageTop", { configurable: true, value: 282 });
    }), { once: true });
  });
  await message.tap();
  await check(282);
  await message.evaluate(el => {
    el.blur();
    document.body.style.height = "";
    if (window.originalHeight) Object.defineProperty(window, "innerHeight", window.originalHeight);
    else delete window.innerHeight;
    delete visualViewport.height;
    delete visualViewport.offsetTop;
    delete visualViewport.pageTop;
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await shell.locator(".app-title").waitFor();
  assert.equal((await shell.boundingBox()).height, 844);
  assert.equal(await message.inputValue(), draft);
});

test("A long fleet conversation keeps the mobile reply box reachable across bad keyboard readings", async t => {
  const { page, button } = await homeScreen(t);
  page.setDefaultTimeout(8000);
  await seedTestFleet(page, true);
  await button("Chat").tap();
  await page.locator(".chat .person").first().tap();
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  const send = button("Send message");
  // Make the history taller than the screen. An unbounded shell can look
  // fine in an empty conversation while pushing the composer below the fold.
  await message.fill("Earlier message\n".repeat(45));
  await send.tap();
  await page.locator(".chat .msg").first().waitFor();
  await message.tap();
  const log = page.getByRole("log", { name: "Messages" });
  const screen = page.viewportSize().height;
  for (const [height, offsetTop, bottom] of [
    [455, 38, 493], [screen, 207, screen], [960, 0, screen], [-12, 0, screen],
  ]) {
    await page.evaluate(async ({height, offsetTop}) => {
      Object.defineProperties(visualViewport, {
        height: {configurable:true, value:height},
        offsetTop: {configurable:true, value:offsetTop},
      });
      visualViewport.dispatchEvent(new Event("resize"));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, {height, offsetTop});
    assert.ok(await log.evaluate(el => el.scrollHeight > el.clientHeight), "history must scroll inside Chat");
    for (const control of [message, send]) {
      const box = await control.boundingBox();
      assert.ok(box && box.height > 0 && box.y >= 0 && box.y + box.height <= bottom, String(control));
    }
  }
  await message.tap();
  await page.keyboard.type("Reply from phone");
  await send.tap();
  await log.getByText("Reply from phone", { exact:true }).waitFor();
  assert.equal(await message.inputValue(), "");
});

test("Chat follows the visible mobile keyboard edge through typing, emoji, files and rotation", async t => {
  const { page, button } = await homeScreen(t);
  page.setDefaultTimeout(6000);
  await button("Chat").tap();
  await button("New group").tap();
  const message = page.getByRole("textbox", {name:"Message", exact:true});
  const emoji = page.getByRole("dialog", {name:"Emoji", exact:true});
  const files = page.getByRole("dialog", {name:"Add to message"});
  const input = "Could you look at the attached notes?";
  await message.fill(input);

  // iOS pans the visible rectangle without necessarily resizing the window.
  async function keyboard(height, top, event = "resize") {
    await page.evaluate(({height, top, event}) => {
      Object.defineProperties(visualViewport, {
        height: { configurable: true, value: height },
        offsetTop: { configurable: true, value: top },
      });
      visualViewport.dispatchEvent(new Event(event));
    }, {height, top, event});
    await docked();
  }
  async function docked() {
    await page.waitForFunction(() => {
      const rect = document.querySelector(".shell").getBoundingClientRect();
      return Math.abs(rect.top - visualViewport.offsetTop) < 1 &&
        Math.abs(rect.height - visualViewport.height) < 1 &&
        Math.abs(document.querySelector(".chat footer").getBoundingClientRect().bottom -
          (visualViewport.offsetTop + visualViewport.height)) < 1;
    });
  }
  async function visible(locator) {
    await locator.waitFor();
    assert.ok(await locator.evaluate(el => {
      const r = el.getBoundingClientRect(), v = visualViewport;
      return r.height > 0 && r.top >= v.offsetTop - 1 && r.bottom <= v.offsetTop + v.height + 1 &&
        r.left >= -1 && r.right <= v.width + 1;
    }), String(locator));
  }

  // WebKit can settle after focus without delivering a final resize event.
  await message.evaluate(el => {
    el.blur();
    el.focus();
    requestAnimationFrame(() => Object.defineProperties(visualViewport, {
      height: {configurable:true, value:470}, offsetTop:{configurable:true, value:37}
    }));
  });
  await page.waitForFunction(() => visualViewport.height === 470);
  await docked();
  assert.ok(await message.evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16));
  await keyboard(440, 0);
  assert.equal(await page.locator(".shell .app-title").isVisible(), false);
  await visible(message);
  await button("Choose emoji").tap();
  await visible(emoji);
  await keyboard(420, 68);
  await keyboard(420, 92, "scroll");
  await visible(emoji);
  await page.getByRole("searchbox", {name:"Search emoji"}).fill("smile");
  const face = emoji.locator(".results button").first();
  await visible(face);
  await face.tap();
  assert.ok((await message.inputValue()).length > input.length);
  await button("Choose emoji").tap();

  await button("Attach files").tap();
  await visible(files);
  await keyboard(395, 50);
  await visible(files);
  const chooser = page.waitForEvent("filechooser");
  await button("Choose files").tap();
  await (await chooser).setFiles({name:"Notes.txt", mimeType:"text/plain", buffer:Buffer.from("test")});
  const remove = button("Remove Notes.txt");
  await visible(remove);
  await message.tap();
  await visible(message);
  await button("Choose emoji").tap();
  await visible(emoji);
  await visible(remove);
  assert.ok(await emoji.evaluate(e => e.getBoundingClientRect().bottom <=
    document.querySelector(".pending").getBoundingClientRect().top));
  await page.setViewportSize({width:844,height:390});
  await keyboard(165, 60);
  await visible(emoji);
  await visible(face);
  await button("Choose emoji").tap();
  await visible(message);
  await visible(remove);
  await visible(button("Send message"));
  await button("Attach files").tap();
  await visible(files);
  await visible(button("Choose files"));
  await button("Cancel").tap();

  await page.setViewportSize({width:390,height:844});
  await keyboard(844, 0);
  assert.equal(await page.locator(".shell .app-title").isVisible(), true);
  await visible(message);
  await visible(remove);
  const back = page.locator(".app-title").getByRole("button", {name:"Back"});
  await back.tap();
  await button("New group").waitFor();
  await back.tap();
  await button("Chat").waitFor();
  await page.waitForFunction(() => !document.querySelector(".mobile-chat"));
  assert.equal(await page.locator(".shell").evaluate(el => el.style.getPropertyValue("--chat-height")), "");
});

test("an upgraded socket is not a join, and an empty mesh backs off through short connections", async t => {
  const { host, relay, browser } = await fixture(t);
  const page = await browser.newPage();
  const attempts = [];
  relay.on("connection", socket => {
    attempts.push(Date.now());
    socket.on("message", raw => {
      const [kind, sub] = JSON.parse(raw);
      if (kind !== "REQ" || !sub.endsWith("/presence")) return;
      if (attempts.length === 1) {
        socket.send('["NOTICE","too many connections from your address"]');
        socket.close();
      } else {
        socket.send(JSON.stringify(["EOSE", sub]));
        if (attempts.length === 2) socket.close();
      }
    });
  });
  await page.goto("http://" + host);
  await page.evaluate(async host => {
    const sdk = await import("/ams-browser.js");
    const key = await sdk.createBrowserIdentity("mobile");
    window.statuses = [];
    window.mesh = sdk.joinBrowserMesh(sdk.browserMeshConfig("saved-mesh", "ws://" + host),
      { ...key, ...await sdk.describeBrowserIdentity(key) }, {
        onStatus(state) { statuses.push(state); },
        onRetry(detail) { statuses.push(detail); },
        onDevices() {}, onChannel() {},
      });
  }, host);
  await page.waitForFunction(() => statuses.length >= 5, null, { timeout: 15_000 });
  assert.deepEqual(await page.evaluate(() => { mesh.close(); return statuses.slice(0, 5); }),
    ["connecting", "The venue reached its connection limit for this network.", "joined", "The venue disconnected.", "joined"]);
  // Shared MyOwnMesh 2s → 4s backoff with ±15% jitter, allowing timer rounding.
  assert.ok(attempts[1] - attempts[0] >= 1650);
  assert.ok(attempts[2] - attempts[1] >= 3350);
});

test(
  "built-in public app rooms use the mesh venue for matching and number joins",
  { timeout: 60000 },
  async (t) => {
    const presence = new Map(),
      sockets = new Set();
    function roomRelay(socket) {
      sockets.add(socket);
      socket.onClose(() => sockets.delete(socket));
      socket.onMessage((raw) => {
        const [op, data] = JSON.parse(raw);
        if (op === "REQ") {
          if (data === "presence")
            for (const event of presence.values()) socket.send(JSON.stringify(["EVENT", data, event]));
          socket.send(JSON.stringify(["EOSE", data]));
        } else if (op === "EVENT") {
          const packet = JSON.parse(data.content);
          const announce = packet.kind === "announce";
          if (announce) presence.set(packet.from, data);
          for (const peer of sockets)
            if (peer !== socket)
              peer.send(JSON.stringify(["EVENT", announce ? "presence" : "negotiation", data]));
        }
      });
    }
    const room = async (definition={ format: "ams.app/v1", id: "studio.chat", view: "room", name: "Studio Chat" }) => {
      const { page, button } = await homeScreen(t, { desktop: true, roomRelay });
      page.setDefaultTimeout(12000);
      await button("Launcher menu").click();
      await button("Apps").click();
      await button("Install app").click();
      const dialog = page.locator("dialog[open]").last();
      await dialog.locator("textarea").fill(JSON.stringify(definition));
      await button("Review invitation").click();
      await button("Install").click();
      await button("Open").click();
      if (definition.page) await button("Play together").click();
      await button(definition.page ? "Find a match" : "Go Online").waitFor();
      return { page, button };
    };
    const [a, b] = await Promise.all([room(), room()]);
    for (const action of ["match", "number"]) {
      if (action === "match") {
        await Promise.all([a.button("Go Online").click(), b.button("Go Online").click()]);
        await a.page.getByRole("button", {name:/Online Play$/}).click();
      } else {
        for (const p of [a,b]) await p.page.getByText("Private room",{exact:true}).click();
        await a.button("Create room").click();
        await b.page.getByLabel("Room number").fill(await a.page.locator("h2 strong").innerText());
        await b.button("Join").click();
      }
      if (action === "number") await a.button("Accept").click();
      assert.equal(await a.page.getByText(/1 direct links/).count(), 0);
      await b.button("Accept").click();
      await a.page.getByLabel("Message", { exact: true }).fill("Hello " + action);
      await a.button("Send").click();
      await b.page.getByText("Peer · Hello " + action).waitFor();
      await a.button("Leave").click();
      await b.button("Go Online").waitFor();
    }

    // The example needs no separately hosted game service. Exercise the
    // production WASM venue, opaque page frames and both consent prompts.
    const source = file => readFile(new URL("./examples/ecosystem/"+file,import.meta.url),"utf8");
    const game = JSON.parse(await source("high-tide.json"));
    game.page.html = await source("high-tide.html");
    const [host, guest] = await Promise.all([room(game), room(game)]);
    const hand = p => p.page.frameLocator('iframe[title="High Tide"]');
    for (const p of [host,guest]) await p.page.getByText("More ways to connect",{exact:true}).click();
    await host.button("Host").click();
    const copy=host.page.getByRole("button",{name:/Copy link · \d{9}/});
    await guest.page.getByLabel("Room number").fill((await copy.innerText()).match(/\d{9}/)[0]);
    await guest.button("Join").click();
    await host.button("Accept").click();
    await guest.button("Accept").click();
    for(const player of [host,guest]) await hand(player).getByText(/Paired!/).waitFor();
    await hand(host).locator("#hand button").last().click();
    await hand(guest).locator("#hand button").first().click();
    await hand(host).getByText("Your point!").waitFor();
    await hand(guest).getByText("Their point.").waitFor();
    await host.button("Play together").click();
    await host.button("Leave").click();
    await hand(guest).getByText(/Practice solo/).waitFor();
  }
);

test("public fallback is per mesh and survives an unstable primary on resume", async t => {
  const { host, browser } = await fixture(t);
  const page = await browser.newPage();
  await page.clock.install();
  await page.goto("http://" + host);
  await page.evaluate(async () => {
    // All public endpoints are intercepted before a socket is created.
    const sdk = await import("/ams-browser.js");
    const key = await sdk.createBrowserIdentity("handoff");
    window.sockets = [];
    window.WebSocket = class extends EventTarget {
      static OPEN = 1;
      readyState = 0;
      constructor(url) {
        super();
        this.url = url;
        sockets.push(this);
        queueMicrotask(() => {
          this.readyState = 1;
          this.dispatchEvent(new Event("open"));
        });
      }
      send(raw) {
        const [kind, sub] = JSON.parse(raw);
        if (kind === "REQ" && sub.endsWith("/presence")) {
          this.admit = () => this.dispatchEvent(new MessageEvent("message", {
            data: JSON.stringify(["EOSE", sub]),
          }));
          if (this.url.includes("myownmesh.com") && !window.onlineAgain) this.close();
          else queueMicrotask(this.admit);
        }
      }
      close() {
        if (this.readyState > 1) return;
        this.readyState = 3;
        queueMicrotask(() => this.dispatchEvent(new Event("close")));
      }
    };
    const identity = { ...key, ...await sdk.describeBrowserIdentity(key) };
    const callbacks = { onStatus() {}, onDevices() {}, onRetry() {}, onChannel() {} };
    window.settings = { ...sdk.browserMeshConfig("handoff", ""), denylist: ["relay.snort.social"] };
    window.mesh = sdk.joinBrowserMesh(settings, identity, callbacks);
  });
  await page.waitForFunction(() => sockets.length > 0);
  const fallback = () => page.evaluate(() => sockets.filter(s => s.readyState === 1 &&
    !s.url.includes("myownmesh.com") && !s.url.includes("second.example")).map(s => s.url).sort());
  await page.clock.runFor(18_000);
  assert.deepEqual(await fallback(), []);
  await page.clock.runFor(3000);
  const allowed = ["wss://nos.lol/", "wss://relay.primal.net/"];
  assert.deepEqual(await fallback(), allowed);
  await page.evaluate(() => {
    window.onlineAgain = true;
    mesh.setVenues({ ...settings, relays: ["wss://myownmesh.com", "wss://second.example"], publicFallback: true });
  });
  await page.clock.runFor(6000);
  await page.evaluate(() => {
    sockets.find(s => s.url.includes("second.example")).close();
    window.dispatchEvent(new Event("online"));
  });
  await page.clock.runFor(3000);
  assert.deepEqual(await fallback(), allowed);
  await page.clock.runFor(20_000);
  assert.deepEqual(await fallback(), []);
  await page.evaluate(() => {
    mesh.setVenues({ ...settings, publicFallback: false });
    window.onlineAgain = false;
    for (const socket of sockets) socket.close();
  });
  await page.clock.runFor(65_000);
  assert.deepEqual(await fallback(), []);
  await page.evaluate(() => mesh.close());
  await page.clock.runFor(120_000);
  assert.equal(await page.evaluate(() => sockets.some(s => s.readyState === 1)), false);
});

test("losing signaling preserves authenticated WebRTC and rejoining does not redial",
  { timeout: 45_000 }, t => exerciseRecovery(t, false));
test("missing answer and trickle recover on the same offer across asymmetric Venues",
  { timeout: 60_000 }, t => exerciseRecovery(t, true));

async function exerciseRecovery(t, asymmetric) {
  const { host, relay, browser } = await fixture(t);
  let outage = false;
  let subscriptions = 0;
  let offers = 0;
  const offerIds = new Set();
  let answers = 0;
  let secondary;
  if (asymmetric) {
    // Alice can only reach the second Venue. Bob reaches both. The
    // primary accepts subscriptions but cannot carry Alice's traffic.
    const primary = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await once(primary, "listening");
    secondary = "ws://127.0.0.1:" + primary.address().port;
    primary.on("connection", socket => socket.on("message", raw => {
      const [kind, sub] = JSON.parse(raw);
      if (kind === "REQ") socket.send(JSON.stringify(["EOSE", sub]));
    }));
    t.after(() => {
      for (const socket of primary.clients) socket.terminate();
      primary.close();
    });
  }
  const presence = new Map();
  relay.on("connection", socket => {
    if (outage) return socket.close();
    socket.on("message", raw => {
      const [kind, data] = JSON.parse(raw);
      if (kind === "REQ") {
        if (data === "presence") {
          subscriptions++;
          for (const event of presence.values()) socket.send(JSON.stringify(["EVENT", data, event]));
        }
        socket.send(JSON.stringify(["EOSE", data]));
      } else if (kind === "EVENT") {
        const message = JSON.parse(data.content);
        if (message.kind === "offer") {
          offers++;
          offerIds.add(message.offer_id);
        }
        if (message.kind === "answer") answers++;
        if (asymmetric && ((message.kind === "answer" && answers === 1) || message.kind === "candidate")) return;
        const announce = message.kind === "announce";
        if (announce) presence.set(message.from, data);
        for (const peer of relay.clients) {
          if (socket !== peer && peer.readyState === 1) {
            peer.send(JSON.stringify(["EVENT", announce ? "presence" : "negotiation", data]));
          }
        }
      }
    });
  });
  const pages = await Promise.all(["alice", "bob"].map(async name => {
    const page = await browser.newPage();
    page.on("pageerror", error => t.diagnostic(error.message));
    await page.goto("http://" + host);
    if (name === "alice" && secondary) await page.clock.install();
    await page.evaluate(async ({ host, name, secondary }) => {
      const sdk = await import("/ams-browser.js");
      const key = await sdk.createBrowserIdentity(name);
      const identity = { ...key, ...await sdk.describeBrowserIdentity(key) };
      window.state = { peers: [], lost: 0, disconnects: 0, messages: [], status: [] };
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          this.addEventListener("close", () => state.disconnects++);
        }
      };
      window.config = sdk.browserMeshConfig("test-mesh", "ws://" + host);
      if (name === "bob" && secondary) config.relays = [secondary, config.relay];
      window.mesh = sdk.joinBrowserMesh(config,
        identity, {
          onDevices(peers) {
            if (state.peers.length && !peers.length) state.lost++;
            state.peers = peers;
          },
          onStatus(phase, detail) { state.status.push([phase, detail]); },
          onChannel(_id, channel, payload) {
            if (channel === "test") state.messages.push(payload);
          },
        });
    }, { host, name, secondary });
    return page;
  }));
  const [alice, bob] = pages;
  async function wait(page, check) {
    try { await page.waitForFunction(check, null, { timeout: 24_000 }); }
    catch (error) {
      t.diagnostic(JSON.stringify(await page.evaluate(() => state)));
      throw error;
    }
  }
  await Promise.all(pages.map(page => wait(page, () => state.peers[0]?.dataProtection === "hybrid_tls")));
  if (asymmetric) {
    assert.ok(answers >= 2, "cached answer replayed");
    assert.equal(offerIds.size, 1, "single ICE generation");
    // Simulate a frozen mobile tab. The healthy peer and transport stay
    // live. On return the browser must probe before declaring a timeout.
    await alice.clock.fastForward(130_000);
    await alice.evaluate(() => mesh.probe(state.peers[0].id));
    assert.equal(await alice.evaluate(() => state.lost), 0);
    await bob.evaluate(() => mesh.setVenues({ ...config, relays: [config.relay] }));
    await wait(bob, () => state.disconnects === 1);
  }
  const initial = offers;
  assert.ok(initial > 0);
  outage = true;
  for (const socket of relay.clients) socket.terminate();
  await wait(alice, () => state.disconnects === 1 && state.peers.length === 1);
  await wait(bob, asymmetric ? () => state.disconnects === 2 && state.peers.length === 1
    : () => state.disconnects === 1 && state.peers.length === 1);
  assert.equal(await alice.evaluate(() => mesh.sendChannel(state.peers[0].id, "test", "during outage")), true);
  await wait(bob, () => state.messages[0] === "during outage");
  assert.equal(await bob.evaluate(() => mesh.sendChannel(state.peers[0].id, "test", "reply")), true);
  await wait(alice, () => state.messages[0] === "reply");
  assert.equal(relay.clients.size, 0);
  outage = false;
  const start = Date.now();
  while (subscriptions < 4 && Date.now() - start < 10_000) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(subscriptions >= 4, "both signaling subscriptions recovered");
  assert.equal(await alice.evaluate(() => mesh.sendChannel(state.peers[0].id, "test", "after reconnect")), true);
  await wait(bob, () => state.messages[1] === "after reconnect");
  assert.equal(offers, initial, "no new SDP negotiation");
  for (const page of pages) {
    assert.equal(await page.evaluate(() => state.lost), 0);
    assert.equal(await page.evaluate(() => state.status.filter(([s]) => s === "joined").length), 1);
  }
  await Promise.all(pages.map(page => page.evaluate(() => mesh.close())));
}

test("two saved rooms share only a capable relay and resume without redialing", { timeout: 30_000 }, async t => {
  const { host, relay, browser } = await fixture(t);
  const page = await browser.newPage();
  const requests = new Set();
  const closes = new Set();
  let connections = 0, refreshes = 0;
  relay.on("connection", socket => {
    connections++;
    socket.on("message", raw => {
      const [kind, id] = JSON.parse(raw);
      if (kind === "REQ") {
        if (requests.has(id)) refreshes++;
        requests.add(id);
        socket.send(JSON.stringify(["EOSE", id, "mom-room-v1"]));
      }
      if (kind === "CLOSE") closes.add(id);
    });
  });
  await page.goto("http://" + host);
  await page.evaluate(async host => {
    const sdk = await import("/ams-browser.js");
    const key = await sdk.createBrowserIdentity("phone");
    const device = { ...key, ...await sdk.describeBrowserIdentity(key) };
    window.joined = [];
    window.sessions = ["one", "two"].map(name => sdk.joinBrowserMesh(
      sdk.browserMeshConfig(name, "ws://" + host), device, {
        onStatus(phase) { if (phase === "joined") joined.push(name); },
        onRetry() {}, onDevices() {}, onChannel() {},
      }));
  }, host);
  await page.waitForFunction(() => joined.length === 2);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const wait = async condition => {
    for (let i = 0; i < 100 && !condition(); i++) await new Promise(r => setTimeout(r, 20));
    assert.ok(condition());
  };
  await wait(() => refreshes === 2);
  assert.equal(requests.size, 4);
  assert.equal(connections, 1);
  await page.evaluate(() => sessions[0].close());
  await wait(() => closes.size === 2);
  assert.equal(relay.clients.size, 1);
  await page.evaluate(() => sessions[1].close());
  await wait(() => relay.clients.size === 0);
});

test("a saved fleet keeps its retry history through short-lived admissions", { timeout: 35_000 }, async t => {
  const { host, browser } = await fixture(t);
  const page = await browser.newPage();
  const origin = "http://" + host;
  // Create the signed roster through the real Home Screen setup flow.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname === "/app/" ? "/app/index.html" : url.pathname;
    return route.fulfill({ path: fileURLToPath(new URL("./dist-browser" + path, import.meta.url)) });
  });
  let starting = false, room;
  const attempts = [];
  await page.routeWebSocket("**/*", socket => {
    socket.onMessage(raw => {
      const [verb, sub, filter] = JSON.parse(raw);
      if (verb !== "REQ") return;
      socket.send(JSON.stringify(["EOSE", sub]));
      if (!starting || !sub.endsWith("presence")) return;
      room ??= filter["#r"][0];
      if (filter["#r"][0] !== room) return;
      attempts.push(Date.now());
      if (attempts.length <= 2) void socket.close();
    });
  });
  const button = name => page.getByRole("button", { name, exact: true }).first();
  await page.goto(origin + "/app/");
  await button("Skip").click();
  await button("Settings").click();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Fleet" }).click();
  await page.locator("#new-fleet-owner").fill("Sample");
  starting = true;
  await button("Start fleet").click();
  await page.locator("#fleet-owner-name").waitFor();
  for (let i = 0; i < 150 && attempts.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(attempts.length, 3);
  assert.ok(attempts[1] - attempts[0] >= 1650);
  assert.ok(attempts[2] - attempts[1] >= 3350, "the second retry should keep the 4s backoff");
});

// Wrap our own VP8 frames in Matroska with a PCM audio track that
// must be converted for WebM. No camera, encoder install or network.
async function cameraClip(webm) {
  const {Input, BufferSource, WEBM, Output, MkvOutputFormat, BufferTarget,
    EncodedAudioPacketSource, EncodedVideoPacketSource, EncodedPacketSink, EncodedPacket} = await import("mediabunny");
  const input = new Input({formats:[WEBM], source:new BufferSource(webm)});
  const track = await input.getPrimaryVideoTrack();
  const target = new BufferTarget();
  const output = new Output({format:new MkvOutputFormat(), target});
  const video = new EncodedVideoPacketSource("vp8");
  const audio = new EncodedAudioPacketSource("pcm-s16");
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  await output.start();
  const decoderConfig = await track.getDecoderConfig();
  for await (const packet of new EncodedPacketSink(track).packets()) {
    await video.add(packet, {decoderConfig});
    await audio.add(new EncodedPacket(new Uint8Array(4096),"key",packet.timestamp,0.256),
      {decoderConfig:{codec:"pcm-s16", sampleRate:8000, numberOfChannels:1}});
  }
  await output.finalize();
  input.dispose();
  return Buffer.from(target.buffer);
}

test("Chat videos play inline from the verified download and release the source on close", async t => {
  const {page, button} = await homeScreen(t);
  page.setDefaultTimeout(8000);
  await seedTestFleet(page, true);
  await button("Chat").tap();
  await page.locator(".chat .person").first().tap();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  // Four solid colors, 240 × 136, VP8, just over one second.
  const clip = await readFile(new URL("./test-fixtures/chat-colors.webm", import.meta.url));
  async function attach(name, buffer) {
    await button("Attach files").tap();
    const chooser = page.waitForEvent("filechooser");
    const camera = name.endsWith(".MKV");
    await button(camera ? "Photos and videos" : "Choose files").tap();
    await (await chooser).setFiles({name, mimeType:camera ? "video/x-matroska" : "video/webm", buffer});
    await button("Remove " + name).waitFor();
    await button("Send message").tap();
    const card = page.locator(".chat .card").filter({hasText:name});
    await card.waitFor();
    return card;
  }
  const card = await attach("Clip.webm", clip);
  const player = card.locator("video");
  assert.equal(await player.count(), 0);
  const download = page.waitForEvent("download");
  await card.getByRole("button",{name:"Download"}).tap();
  assert.deepEqual(await readFile(await (await download).path()), clip);
  await player.waitFor();
  await page.waitForFunction(() => document.querySelector(".chat video")?.videoWidth === 240);
  const url = await player.evaluate(v => v.src);
  assert.ok(await player.evaluate(v => v.paused && v.controls && v.playsInline &&
    v.getBoundingClientRect().right <= window.innerWidth && v.clientWidth >= 190));
  await player.evaluate(v => v.play());
  await page.waitForFunction(() => document.querySelector(".chat video").currentTime > 0.05);
  await button("Close video").tap();
  await player.waitFor({state:"detached"});
  assert.equal(await page.evaluate(src => fetch(src).then(() => true, () => false), url), false);
  await card.getByRole("button",{name:"Watch here"}).tap();
  await player.waitFor();
  await button("Close video").tap();
  // Simulate a webview rejecting the original container. The local fallback
  // must play real frames and leave the download pointing to the original.
  const mkv = await attach("Phone.MKV", await cameraClip(clip));
  await mkv.getByRole("button",{name:"Watch here"}).tap();
  const movie = mkv.locator("video");
  await movie.waitFor({state:"attached"});
  const original = await mkv.getByRole("link",{name:"Download"}).getAttribute("href");
  // Native controls may also be visible when only audio failed.
  assert.ok(await button("Try compatible preview").isVisible());
  await movie.evaluate(v => v.dispatchEvent(new Event("error")));
  await button("Try compatible preview").tap();
  await movie.waitFor();
  await page.waitForFunction(src => {
    const v = document.querySelector(".chat video");
    return v && v.src !== src && v.videoWidth === 240;
  }, original);
  assert.equal(await mkv.getByRole("link",{name:"Download"}).getAttribute("href"), original);
  await movie.evaluate(v => v.play());
  await page.waitForFunction(() => document.querySelector(".chat video").currentTime > 0.05);
  const [remuxed, bytes] = await movie.evaluate(async v => [v.src, Array.from(new Uint8Array(await (await fetch(v.src)).arrayBuffer()))]);
  const {Input, BufferSource, WEBM} = await import("mediabunny");
  const converted = new Input({formats:[WEBM], source:new BufferSource(new Uint8Array(bytes))});
  assert.equal(await (await converted.getPrimaryVideoTrack()).getCodec(), "vp8");
  assert.equal(await (await converted.getPrimaryAudioTrack()).getCodec(), "opus");
  converted.dispose();
  await button("Use original video").tap();
  assert.equal(await movie.evaluate(v => v.src), original);
  await button("Close video").tap();
  await movie.waitFor({state:"detached"});
  assert.equal(await page.evaluate(src => fetch(src).then(() => true, () => false), remuxed), false);
  const bad = await attach("Broken.webm", Buffer.from("not a video"));
  await bad.getByRole("button",{name:"Watch here"}).tap();
  await bad.getByRole("alert").waitFor();
  await button("Try compatible preview").tap();
  await bad.getByRole("alert").filter({hasText:"another player"}).waitFor();
  assert.ok(await bad.getByRole("link",{name:"Download"}).isVisible());
  await button("Close video").tap();
  await button("Details").tap();
  await button("Media").tap();
  await page.locator("article .card").filter({hasText:"Phone.MKV"}).waitFor();
  assert.deepEqual(errors, []);
});

for (const desktop of [false,true]) test("Chat gallery follows mixed media on " + (desktop ? "desktop" : "mobile"), async t => {
  const { page, button } = await homeScreen(t, {desktop});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(5000);
  await seedTestFleet(page,true);
  const click = element => desktop ? element.click() : element.tap();
  await click(button("Chat"));
  await click(page.locator(".chat .person").first());
  const clip = await readFile(new URL("./test-fixtures/chat-colors.webm", import.meta.url));
  const pixels = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 8; canvas.height = 4;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#016087"; ctx.fillRect(0,0,8,4);
    ctx.fillStyle = "#34eadc"; ctx.fillRect(1,1,3,2);
    return canvas.toDataURL().split(",")[1];
  });
  const photo = name => ({name,mimeType:"image/png",buffer:Buffer.from(pixels,"base64")});
  const chooser = page.waitForEvent("filechooser");
  await click(button("Attach files"));
  if (!desktop) await click(button("Choose files"));
  await (await chooser).setFiles([photo("First.png"), {name:"Notes.txt",mimeType:"text/plain",buffer:Buffer.from("skip")},
    {name:"Movie.webm",mimeType:"video/webm",buffer:clip}, photo("Last.png")]);
  await button("Remove Last.png").waitFor();
  await click(button("Send message"));
  const thumb = page.locator(".msg .thumbnail").filter({has:page.getByAltText("Last.png")});
  await thumb.waitFor();
  const item = name => page.getByRole("menuitem", {name, exact:true});
  if (desktop) {
    // Exercise the real download, but keep the clipboard and Save As inside this page.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {value:{write:async ([item]) => {
        const image = await createImageBitmap(await item.getType("image/png"));
        window.copiedSize = [image.width, image.height];
        image.close();
      }}});
      window.showSaveFilePicker = async ({suggestedName}) => ({
        createWritable: async () => ({
          write: async blob => { window.savedPhoto = [suggestedName, blob.size]; },
          close: async () => { window.savedPhoto.push("closed"); },
        }),
      });
    });
    await thumb.click({button:"right"});
    await item("View image").waitFor();
    assert.equal(await page.getByRole("menuitem", {name:/Show in/}).count(), 0);
    assert.equal(await page.getByRole("dialog", {name:"Message options"}).count(), 0);
    const landing = page.waitForEvent("download");
    await item("Download").click();
    const saved = await landing;
    assert.equal(saved.suggestedFilename(), "Last.png");
    assert.deepEqual(await readFile(await saved.path()), photo("Last.png").buffer);
    await thumb.click({button:"right"});
    await item("Save as…").click();
    await page.waitForFunction(() => window.savedPhoto?.length === 3);
    assert.deepEqual(await page.evaluate(() => window.savedPhoto), ["Last.png", photo("Last.png").buffer.length, "closed"]);
    await thumb.click({button:"right"});
    await item("Copy image").click();
    await page.waitForFunction(() => !!window.copiedSize);
    assert.deepEqual(await page.evaluate(() => window.copiedSize), [8,4]);
    await thumb.click({button:"right"});
    await item("Message options…").click();
    await button("Reply").waitFor();
    await page.keyboard.press("Escape");
    await button("Reply").waitFor({state:"hidden"});
    assert.equal(await thumb.getAttribute("aria-expanded"), "false");
  }
  const dialog = page.locator("dialog[open]").filter({has:page.getByRole("navigation",{name:"Gallery"})});
  const at = name => dialog.locator("header strong").filter({hasText:name}).waitFor();
  const previous = button("Previous media"), next = button("Next media");
  // Hold the original just before display. The thumbnail and tracker must
  // survive small -> medium -> gallery -> small without a second decode.
  await page.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode;
    const wait = new Promise(resolve => window.finishPhoto = resolve);
    window.decodes = 0;
    HTMLImageElement.prototype.decode = async function() {
      if (this.src.startsWith("blob:")) { window.decodes++; await wait; }
      return decode.call(this);
    };
  });
  const small = await thumb.boundingBox();
  const thumbURL = await thumb.locator("img").getAttribute("src");
  await click(thumb);
  await thumb.locator(".image-progress").waitFor();
  const medium = await thumb.boundingBox();
  assert.ok(medium.width > small.width && medium.height > small.height, "tiny photo expands before decoding");
  await click(thumb);
  await at("Last.png");
  await dialog.locator(".image-progress").waitFor();
  assert.ok((await dialog.locator(".stage").boundingBox()).width > medium.width);
  assert.equal(await dialog.locator(".stage img").getAttribute("src"), thumbURL);
  await click(dialog.locator(".stage"));
  await dialog.waitFor({state:"hidden"});
  assert.equal(await thumb.getAttribute("aria-expanded"), "false");
  await thumb.locator(".image-progress").waitFor();
  await page.evaluate(() => window.finishPhoto());
  await thumb.locator(".image-progress").waitFor({state:"hidden"});
  const full = await thumb.locator("img").getAttribute("src");
  assert.match(full,/^blob:/);
  await thumb.scrollIntoViewIfNeeded();
  const box = await thumb.boundingBox();
  if (desktop) await thumb.dblclick();
  else for (let i=0;i<2;i++) await page.touchscreen.tap(box.x+box.width/2, box.y+box.height/2);
  await at("Last.png");
  assert.equal(await dialog.locator(".stage img").getAttribute("src"), full);
  assert.equal(await page.evaluate(()=>window.decodes),1);
  if (desktop) {
    await dialog.locator(".stage").click({button:"right"});
    await item("Download").waitFor();
    assert.equal(await item("View image").count(), 0);
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Escape");
    await at("Last.png");
  }
  await click(previous);
  await at("Movie.webm");
  await dialog.locator("video").waitFor();
  await click(next);
  await at("Last.png");
  assert.equal(await dialog.locator("video").count(),0);
  if (desktop) {
    // At the end Chromium can blur the now-disabled Next button.
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press("ArrowLeft");
    await at("Movie.webm");
    await page.keyboard.press("ArrowLeft");
  } else {
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (x1,x2) => {
      for (const [type,x] of [["touchStart",x1],["touchMove",(x1+x2)/2],["touchMove",x2],["touchEnd",x2]]) {
        await cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x,y:320}]});
        await page.evaluate(() => new Promise(requestAnimationFrame));
      }
    };
    await click(button("Zoom in"));
    await swipe(65,325);
    await at("Last.png");
    await click(button("Fit"));
    await dialog.locator("output").filter({hasText:"100%"}).waitFor();
    await swipe(65,325);
    await at("Movie.webm");
    await dialog.locator("video").waitFor();
    await swipe(65,325);
  }
  await at("First.png");
  assert.ok(await previous.isDisabled());
  await click(button("Close gallery"));
  await click(button("Details"));
  await click(button("Media"));
  const tile = page.locator("article .thumbnail").filter({has:page.getByAltText("First.png")});
  if (desktop) {
    await tile.click({button:"right"});
    await item("View image").click();
  } else {
    await click(tile); await click(tile);
  }
  await at("First.png");
  await click(next);
  await at("Movie.webm");
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  assert.ok(await button("Media").isVisible());
  assert.deepEqual(errors,[]);
});

test("Chat mesh cards opt into custom venues and activate only the chosen mesh", async t=>{
  const {page,button} = await homeScreen(t);
  page.setDefaultTimeout(6000);
  await seedTestFleet(page,true);
  const chat = async()=>{
    await page.getByRole("region",{name:"Settings",exact:true}).getByRole("button",{name:"Back"}).tap();
    await button("Chat").tap();
    await page.locator(".chat .person").first().tap();
  };
  const networking = async()=>{
    const back=page.locator(".app-title").getByRole("button",{name:"Back"});
    // Chat thread → conversation list → Home.
    for(let i=0; i<2 && await back.count(); i++) await back.tap();
    await button("Networking").tap();
    await button("Manage Networking").tap();
  };
  const join = async key=>{
    await page.getByRole("textbox",{name:"Mesh name or invite"}).fill(key);
    await button("Join mesh").click();
    await page.getByRole("switch",{name:key+" mesh"}).first().waitFor();
  };
  const composer=page.getByRole("dialog",{name:"Send an AllMyStuff resource"});
  const invitation = key=>page.getByRole("group",{name:"Mesh invitation "+key,exact:true});
  const send = async(key,include,warning)=>{
    await button("Send an AllMyStuff resource").tap();
    await button("Mesh").tap();
    await composer.getByLabel("Mesh to share").selectOption(key);
    const option=composer.getByLabel("Include venue settings");
    assert.equal(await option.isChecked(),false);
    if (include) await option.check();
    assert.equal(await composer.getByRole("alert").count(),warning ? 1 : 0);
    assert.equal(await composer.getByText(/private TURN/).count(),0);
    await button("Send card ↑").click();
    await composer.waitFor({state:"hidden"});
    await invitation(key).getByRole("button",{name:"Active on this device"}).first().waitFor();
  };
  const switches = key=>page.getByRole("switch",{name:key+" mesh"});
  await networking();
  await join("public-lab");
  await join("unrelated");
  await button("+ Add venue").click();
  await page.getByLabel("Venue name").fill("Studio");
  await page.getByLabel("Signaling relay").fill("wss://studio.example");
  await button("Add venue").click();
  await join("studio-lab");
  await chat();
  await send("public-lab",true,false);
  await send("studio-lab",false,false);
  await send("studio-lab",true,true);
  await send("unrelated",false,false);
  const download = async (invitation,key) => {
    const downloading = page.waitForEvent("download");
    await invitation.getByText("OR:",{exact:true}).waitFor();
    const save = invitation.getByRole("button",{name:"Export Mesh",exact:true});
    await save.locator("svg").waitFor();
    await save.click();
    const result = await downloading;
    assert.equal(result.suggestedFilename(),key+".network-settings.json");
    const payload=JSON.parse(await readFile(await result.path(),"utf8"));
    assert.equal(payload.network_id,key);
    assert.equal(payload.kind,"allmystuff.network-settings");
    assert.deepEqual(payload.turn_servers,[]);
    return payload;
  };
  const nameOnly = await download(invitation("studio-lab").filter({hasText:"Saved venues or Public"}),"studio-lab");
  assert.deepEqual(nameOnly.signaling_servers,[]);
  assert.equal(nameOnly.venues,undefined);
  const builtin = await download(invitation("public-lab"),"public-lab");
  assert.equal(builtin.public_venue,true);
  const plain = await download(invitation("unrelated"),"unrelated");
  await networking();
  await switches("public-lab").first().click();
  await switches("unrelated").first().click();
  await button("Edit meshes").click();
  await button("Remove studio-lab mesh").click();
  await button("Remove mesh").click();
  await button("Remove studio-lab mesh").waitFor({state:"hidden"});
  await button("Edit venues").click();
  await button("Remove Studio venue").click();
  await button("Remove venue").click();
  await button("Remove Studio venue").waitFor({state:"hidden"});
  await chat();
  const activate=invitation("public-lab").getByRole("button",{name:"Activate Mesh"});
  await activate.click();
  await activate.waitFor({state:"hidden"});
  const card=invitation("studio-lab").filter({hasText:"studio.example"});
  const joinAction=card.getByRole("button",{name:"Join Mesh",exact:true});
  await joinAction.waitFor();
  // Both choices should have equal visual weight.
  const [connect,save] = await card.getByRole("button").evaluateAll(buttons=>buttons.map(button=>{
    const {width,height}=button.getBoundingClientRect();
    const {backgroundColor,fontSize,fontWeight}=getComputedStyle(button);
    return {width,height,backgroundColor,fontSize,fontWeight};
  }));
  assert.deepEqual(connect,save);
  const file = await download(card,"studio-lab");
  assert.equal(file.venues.length,1);
  assert.equal(file.venues[0].label,"Studio");
  assert.ok(file.signaling_servers.includes("wss://studio.example"));
  // Exporting the invitation must leave Join Mesh available.
  await joinAction.click();
  await card.getByRole("button",{name:"Active on this device"}).waitFor();
  await networking();
  assert.equal(await switches("unrelated").first().getAttribute("aria-checked"),"false");
  assert.equal(await switches("public-lab").first().getAttribute("aria-checked"),"true");
  assert.equal(await switches("studio-lab").count(),2);
  await page.getByRole("button",{name:"Sync Lock for studio-lab at Studio"}).waitFor();

  // Re-import into a clean browser via Settings, independently of Chat.
  const other = await homeScreen(t);
  other.page.setDefaultTimeout(8000);
  await other.button("Settings").tap();
  await other.page.getByRole("navigation",{name:"Settings sections"}).getByRole("button",{name:"Networking"}).tap();
  const joinPanel = other.page.getByRole("region",{name:"Join a mesh"});
  await joinPanel.waitFor();
  const importFile=async env=>{
    await joinPanel.locator('input[type="file"]').setInputFiles({
      name:env.network_id+".network-settings.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(env))
    });
    await other.page.getByRole("switch",{name:env.network_id+" mesh"}).first().waitFor();
  };
  await importFile(builtin);
  await importFile(plain);
  await importFile(file);
  await other.page.getByRole("button",{name:"Sync Lock for studio-lab at Studio"}).waitFor();
  assert.equal(await other.page.getByRole("switch",{name:"studio-lab mesh"}).count(),2);
  assert.ok(await other.page.locator(".content.networking").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
});
