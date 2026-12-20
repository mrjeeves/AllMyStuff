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

async function homeScreen(t, { skipSetup = true } = {}) {
  const { host, browser } = await fixture(t);
  const origin = "http://" + host;
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
  });
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await page.routeWebSocket("**/*", () => {});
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

test("phone naming fits above the keyboard and resumes at Link after leaving Overview", async t => {
  const { page, button } = await homeScreen(t, { skipSetup: false });
  page.setDefaultTimeout(8000);
  const setup = page.getByRole("region", { name: "Set up AllMyStuff" });
  const name = setup.getByRole("textbox");
  await name.fill("Kitchen phone");
  await page.setViewportSize({ width: 360, height: 400 });
  const next = button("Next · Link to PC");
  const box = await next.boundingBox();
  assert.ok((await name.boundingBox()).y >= 0 && box.y + box.height <= 400);
  await next.tap();
  await page.setViewportSize({ width: 390, height: 844 });
  await setup.getByRole("button", { name: "Kitchen phone" }).waitFor();
  await button("Chat").tap();
  await setup.waitFor({ state: "hidden" });
  await page.reload();
  await setup.getByRole("heading", { name: "Link to your PC" }).waitFor();
  await setup.getByRole("button", { name: "Kitchen phone" }).tap();
  assert.equal(await name.inputValue(), "Kitchen phone");
  await button("Skip").tap();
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
  const rail = page.getByRole("navigation", { name: "Settings sections" });
  assert.equal(await rail.getByRole("button").count(), 8);
  assert.ok(await rail.evaluate(el => el.scrollWidth <= el.clientWidth));
  await rail.getByRole("button", { name: "Updates" }).click();
  await page.getByText("You’re on the latest browser build.").waitFor();
  assert.equal(page.url(), origin + "/app/");
  assert.deepEqual(await saved(), before);
  for (const file of ["ams-app.js", "ams-app.css", "ams-browser-core.js", "ams-browser-core_bg.wasm",
    "ams-chat-v2.js", "ams-chat-v2_bg.wasm"]) assert.ok(assets.has(file), file);

  // Use the same settings form as desktop, with the browser's signed roster.
  await rail.getByRole("button", { name: "Fleet" }).click();
  await page.locator("#new-fleet-owner").fill("Sample");
  await button("Start fleet").click();
  await page.locator("#fleet-owner-name").waitFor();
  await page.locator(".members .owner-tag").waitFor();
  assert.equal(await page.locator(".key-block, .hub-toggle, .mfa-block").count(), 0);
  await page.reload();
  await button("Settings").click();
  assert.equal(await page.locator("#fleet-owner-name").inputValue(), "Sample");
});

test("Add device shows both options on mobile and honors signed fleet roles", async t => {
  const { page, button } = await homeScreen(t);
  const picker = page.getByRole("dialog", { name: "Add device" });
  const phone = picker.getByRole("button", { name: /Phone or tablet/ });
  const other = picker.getByRole("button", { name: /Other device/ });
  await button("Add device").click();
  await other.click();
  await page.getByRole("heading", { name: "Link another computer" }).waitFor();
  await button("Close setup").click();

  // Seed a fresh, signed roster in this isolated browser. Reload through
  // the real verification path, without connecting to any external venue.
  for (const manager of [false, true]) {
    await page.evaluate(async manager => {
      const sdk = await import("/app/runtime/ams-browser.js");
      const core = await import("/app/runtime/ams-browser-core.js");
      await core.default();
      const me = await sdk.describeBrowserIdentity(await sdk.loadBrowserIdentity());
      const signer = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
      const owner = (await sdk.describeBrowserIdentity(signer)).id;
      const key = "bc".repeat(32);
      const network = core.browser_fleet_network(key);
      let proof;
      for (const action of manager ? ["found", "admit", "promote"] : ["found", "admit"]) {
        const target = action === "found" ? "" : me.id;
        const data = core.browser_fleet_payload(network, action, target);
        const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", signer.privateKey, data));
        proof = JSON.parse(core.browser_fleet_commit(network, owner, JSON.stringify(proof), action, target, 100, signature)).proof;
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
    }, manager);
    await page.reload();
    await button("Add device").click();
    await picker.waitFor();
    if (!manager) {
      await picker.getByText(/Use an owner or manager/).waitFor();
      assert.ok(await phone.isDisabled() && await other.isDisabled());
      await button("Cancel").click();
    }
  }
  await phone.click();
  await page.getByRole("heading", { name: "Add your phone" }).waitFor();
  await button("Close").click();
  await button("Add device").click();
  await other.click();
  await page.getByRole("textbox", { name: "Remote claim ID" }).waitFor();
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
  assert.equal(await page.locator(".shell .topbar").isVisible(), false);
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
  assert.equal(await page.locator(".shell .topbar").isVisible(), true);
  await visible(message);
  await visible(remove);
  await button("Overview").tap();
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

test("losing signaling preserves authenticated WebRTC and rejoining does not redial", { timeout: 45_000 }, async t => {
  const { host, relay, browser } = await fixture(t);
  let outage = false;
  let subscriptions = 0;
  let offers = 0;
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
        if (message.kind === "offer") offers++;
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
    await page.evaluate(async ({ host, name }) => {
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
      window.mesh = sdk.joinBrowserMesh(sdk.browserMeshConfig("test-mesh", "ws://" + host),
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
    }, { host, name });
    return page;
  }));
  const [alice, bob] = pages;
  async function wait(page, check) {
    try { await page.waitForFunction(check, null, { timeout: 12_000 }); }
    catch (error) {
      t.diagnostic(JSON.stringify(await page.evaluate(() => state)));
      throw error;
    }
  }
  await Promise.all(pages.map(page => wait(page, () => state.peers[0]?.dataProtection === "hybrid_tls")));
  const initial = offers;
  assert.ok(initial > 0);
  outage = true;
  for (const socket of relay.clients) socket.terminate();
  await Promise.all(pages.map(page => wait(page, () => state.disconnects === 1 && state.peers.length === 1)));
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
});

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
